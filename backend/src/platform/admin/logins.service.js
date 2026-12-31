// Staff logins (spec section 4, Admin): listing and opening them, creating
// one for a staff member, and the actions on one (reset the password,
// disable, enable, unlock, end its sessions, end one session, reset its
// two-step login). Only HUMAN logins: SYSTEM, SERVICE and DEVICE users are
// listed nowhere and refused by every action (D13).
//
// Every action, in one transaction:
//   [platform.admins lock, when the action can remove an IT administrator]
//   -> the login's row lock -> 404 / D13 -> the action's own rules (D3) ->
//   the change -> a security event (ids and codes only in detail) -> NOTIFY
// and, after the commit, this process forgets the user's cached sessions.
// Nobody acts on their own login here (D2): refused before anything is read.
import { PROBLEM } from "@his/shared/problems";
import { hashPassword, resetTwoStepLogin } from "../auth/index.js";
import { pgCode, withTx } from "../db/tx.js";
import { HttpProblem, problems, uniqueViolationFields } from "../http/problem.js";
import { idempotent } from "../idempotency/index.js";
import { ACCESS_LOCK_TIMEOUT, assertNotLastAdmin, lockAdmins, notifySessionEnded, notifyUserAccess } from "./access.js";
import { toLoginDetail, toLoginSummary } from "./admin.view.js";
import { currentRegistrationsOf, professionsHeldByLogins } from "./clinical.js";
import * as repo from "./logins.repo.js";
import { newOneTimePassword } from "./one-time-password.js";
import { createPrivilegedSummary, PRIVILEGED_ACCESS_KIND, PRIVILEGED_ACTION } from "./privileged-access.policy.js";

/** Logins per page of GET /admin/users. */
export const LOGINS_PAGE = 50;
/** Security events shown on a login's page. */
export const RECENT_EVENTS = 20;
/** The Idempotency-Key scope of POST /admin/users. */
export const CREATE_LOGIN_SCOPE = "admin.login_create";
/** Staff statuses for which a login may be created (and kept: auth.policy.js). */
export const STAFF_STATUSES_WITH_ACCESS = Object.freeze(["ACTIVE", "NOTICE"]);

/** The security_event kinds the admin API writes (spec section 4). */
export const ADMIN_EVENT = Object.freeze({
  LOGIN_CREATED: "login_created",
  PASSWORD_RESET: "password_reset_by_admin",
  DISABLED: "user_disabled",
  ENABLED: "user_enabled",
  UNLOCKED: "user_unlocked",
  SESSIONS_ENDED: "sessions_ended_by_admin",
  ROLE_GRANTED: "role_granted",
  ROLE_REVOKED: "role_revoked",
  MFA_RESET: "mfa_reset_by_admin",
});

// A page cursor is the last username shown (usernames are unique, lower-case, and the order).
const CURSOR = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export const selfChangeForbidden = () =>
  new HttpProblem(403, PROBLEM.SELF_CHANGE_FORBIDDEN, "You cannot change your own login or roles here; ask another IT administrator");
export const notAStaffLogin = () =>
  new HttpProblem(403, PROBLEM.NOT_A_STAFF_LOGIN, "This is a system, service or device account; it is not managed here");
const staffHasLogin = () => new HttpProblem(409, PROBLEM.STAFF_HAS_LOGIN, "This staff member already has a login");

/** The unique index that allows one login per staff member (migration platform_foundation). */
const STAFF_LOGIN_INDEX = "app_user_staff_id_key";

/**
 * Whether `err` is the unique index on app_user.staff_id refusing a second
 * login for one staff member. Prisma names the index (driver adapter) or the
 * columns; pg names the constraint.
 */
export function isSecondLoginForStaff(err) {
  if (pgCode(err) !== "23505") return false;
  const index = err?.meta?.driverAdapterError?.cause?.constraint?.index ?? err?.constraint;
  if (index === STAFF_LOGIN_INDEX) return true;
  const fields = uniqueViolationFields(err);
  return Array.isArray(fields) && fields.some((f) => f === "staff_id" || f === "staffId");
}

const failsOf = (config) => config.LOGIN_FAILS_PER_USER;

/** GET /admin/users: { data: LoginSummary[], nextCursor }. A cursor this server did not make is 422. */
export async function listLogins(db, { q, status, cursor, now, config }) {
  if (cursor !== undefined && cursor !== null && !CURSOR.test(cursor)) {
    throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const rows = await repo.searchLogins(db, {
    q: q ?? null,
    status: status ?? null,
    afterUsername: cursor ?? null,
    at: now.toISOString(),
    failsPerUser: failsOf(config),
    limit: LOGINS_PAGE + 1,
  });
  const shown = rows.slice(0, LOGINS_PAGE);
  // A clinical role without a current registration is shown as not in effect (R10), as on the login's page.
  const held = await professionsHeldByLogins(db, shown, now);
  return {
    data: shown.map((row) => toLoginSummary(row, held.get(row.id) ?? new Set())),
    nextCursor: rows.length > LOGINS_PAGE ? shown.at(-1).username : null,
  };
}

/** One login as LoginDetail, or null when there is no such user. Throws 403 not_a_staff_login for any other kind. */
export async function loadLogin(db, id, { now, config }) {
  const row = await repo.findLogin(db, id, { at: now.toISOString(), failsPerUser: failsOf(config) });
  if (!row) return null;
  if (row.kind !== "HUMAN") throw notAStaffLogin();
  const [grants, sessions, events, pendingRequests, registrations] = await Promise.all([
    repo.openGrants(db, id),
    repo.liveSessions(db, id, now.toISOString()),
    repo.recentEvents(db, id, RECENT_EVENTS),
    repo.pendingPrivilegedRequests(db, id),
    currentRegistrationsOf(db, id, now),
  ]);
  return toLoginDetail(row, { grants, sessions, events, pendingRequests, registrations }, now);
}

/** GET /admin/users/:id: the LoginDetail, or 404. */
export async function getLogin(db, id, opts) {
  const login = await loadLogin(db, id, opts);
  if (!login) throw problems.notFound();
  return login;
}

/** The summary of a login just written (it exists: rows are never deleted). */
async function readBack(db, id, opts) {
  const login = await loadLogin(db, id, opts);
  if (!login) throw new Error("admin: the login cannot be read back"); // a bug
  return login;
}

/**
 * POST /admin/users: a login for staff member `staffId` (ACTIVE or NOTICE,
 * without a login yet) with a one-time password (D4), once per
 * Idempotency-Key. Returns { status, replayed, user: LoginDetail,
 * oneTimePassword }; a replay answers oneTimePassword null: it was shown
 * once and is not kept (reset the password to issue another).
 */
export async function createLogin({ prisma, ctx, ip, idem, body, now, config }) {
  const oneTimePassword = newOneTimePassword();
  const passwordHash = await hashPassword(oneTimePassword); // argon2id: never inside a transaction
  const t = now();
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${ACCESS_LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      // Locked, so two requests for one staff member make one login: the
      // second waits here, then sees the first one's login.
      const staff = await repo.lockStaff(tx, body.staffId);
      if (!staff) throw problems.validation([{ field: "staffId", message: "There is no such staff member" }]);
      if (staff.loginId !== null) throw staffHasLogin();
      if (!STAFF_STATUSES_WITH_ACCESS.includes(staff.status)) {
        throw new HttpProblem(409, PROBLEM.STAFF_NOT_ACTIVE, "A login is created only for staff who are active or serving notice");
      }
      if (await repo.usernameTaken(tx, body.username)) {
        throw new HttpProblem(409, PROBLEM.DUPLICATE, "This username is taken; choose another", { fields: ["username"] });
      }
      const user = await repo.insertLogin(tx, {
        username: body.username,
        displayName: staff.fullName,
        passwordHash,
        passwordChangedAt: t,
        mustChangePassword: true,
        staffId: staff.id,
      });
      await repo.recordSecurityEvent(tx, {
        kind: ADMIN_EVENT.LOGIN_CREATED,
        userId: user.id,
        sessionId: ctx.sessionId,
        ip,
        detail: { by: ctx.userId, staffId: staff.id },
      });
      return { status: 201, resourceId: user.id };
    });
  }).catch((err) => {
    // The unique index on app_user.staff_id is the backstop for a login
    // made some other way meanwhile: it means the same thing.
    throw isSecondLoginForStaff(err) ? staffHasLogin() : err;
  });
  const user = await readBack(prisma, out.resourceId, { now: now(), config });
  return { status: out.status, replayed: out.replayed, user, oneTimePassword: out.replayed ? null : oneTimePassword };
}

/**
 * Runs `fn(tx, target, t)` on login `targetId` as the shared action
 * pipeline (the file comment). `fn` returns { kind: null } when nothing
 * changed (no event, no NOTIFY), or { kind, detail?, sessionId?, ...extra }:
 * the event to record and, with sessionId, the one session that ended (its
 * NOTIFY is 's:<id>'; otherwise 'u:<user id>'). Resolves to fn's result.
 */
export async function changeLogin({ prisma, auth, ctx, ip, targetId, now, canRemoveAdmin = false }, fn) {
  if (targetId === ctx.userId) throw selfChangeForbidden(); // D2
  const t = now();
  const result = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${ACCESS_LOCK_TIMEOUT}, true)`;
    if (canRemoveAdmin) await lockAdmins(tx); // lock order: platform.admins, then the row
    const target = await repo.lockUser(tx, targetId);
    if (!target) throw problems.notFound();
    if (target.kind !== "HUMAN") throw notAStaffLogin(); // D13
    const out = await fn(tx, target, t);
    if (out.kind === null) return out;
    await repo.recordSecurityEvent(tx, {
      kind: out.kind,
      userId: target.id,
      sessionId: ctx.sessionId,
      ip,
      detail: { by: ctx.userId, ...(out.detail ?? {}) },
    });
    if (out.sessionId) await notifySessionEnded(tx, out.sessionId);
    else await notifyUserAccess(tx, target.id); // D5: in this transaction, so only a committed change is announced
    return out;
  });
  if (result.kind !== null) {
    if (result.sessionId) auth.cache.invalidateSession(result.sessionId);
    else auth.cache.invalidateUser(targetId);
  }
  return result;
}

/** Ends every session of `target` as of `t`: a new token version and every session and refresh token revoked. */
export async function endAllSessions(tx, target, t, reason, data = {}) {
  await repo.updateLogin(tx, target.id, { ...data, endSessions: true });
  await repo.revokeSessionsOfUser(tx, target.id, t, reason);
}

/**
 * POST /admin/users/:id/reset-password: for a non-privileged login, a new
 * one-time password (D4), which must be changed at the next login; every
 * session ends; returns { oneTimePassword }. For a privileged login (spec
 * section 10), creates a pending approval request and returns
 * { approval: { id, status: "PENDING" } }.
 */
export async function resetPassword(args) {
  if (args.targetId === args.ctx.userId) throw selfChangeForbidden(); // before the hash: refused at once
  const maybePrivileged = await repo.isPrivileged(args.prisma, args.targetId, args.now().toISOString());
  let oneTimePassword = null;
  let passwordHash = null;
  if (!maybePrivileged) {
    oneTimePassword = newOneTimePassword();
    passwordHash = await hashPassword(oneTimePassword);
  }
  const out = await changeLogin(args, async (tx, target, t) => {
    if (await repo.isPrivileged(tx, target.id, t.toISOString())) {
      const pending = await repo.findPendingPrivilegedRequest(tx, { targetUserId: target.id, action: PRIVILEGED_ACTION.RESET_PASSWORD });
      if (pending) {
        throw new HttpProblem(409, PROBLEM.CONFLICT, "A password reset request for this login is already waiting for approval", {
          approvalId: pending.id,
        });
      }
      const reqRow = await repo.insertPrivilegedRequest(tx, { action: PRIVILEGED_ACTION.RESET_PASSWORD, targetUserId: target.id });
      const summary = createPrivilegedSummary({ action: PRIVILEGED_ACTION.RESET_PASSWORD, targetUsername: target.username });
      const approval = await args.approvals.requestApproval(tx, { kind: PRIVILEGED_ACCESS_KIND, subjectId: reqRow.id, summary });
      return { kind: null, approval: { id: approval.id, status: "PENDING" } };
    }
    if (!passwordHash) {
      oneTimePassword = newOneTimePassword();
      passwordHash = await hashPassword(oneTimePassword);
    }
    await endAllSessions(tx, target, t, ADMIN_EVENT.PASSWORD_RESET, { passwordHash, passwordChangedAt: t, mustChangePassword: true });
    return { kind: ADMIN_EVENT.PASSWORD_RESET };
  });
  return out.approval ? { approval: out.approval } : { oneTimePassword };
}

/** POST /admin/users/:id/disable { reason }: DISABLED, every session ended. D3. Already disabled: nothing changes. */
export function disableLogin(args, { reason }) {
  return changeLogin({ ...args, canRemoveAdmin: true }, async (tx, target, t) => {
    if (target.status === "DISABLED") return { kind: null };
    await assertNotLastAdmin(tx, target.id, t);
    await endAllSessions(tx, target, t, ADMIN_EVENT.DISABLED, { status: "DISABLED" });
    return { kind: ADMIN_EVENT.DISABLED, detail: { reason } };
  });
}

/** POST /admin/users/:id/enable: DISABLED -> ACTIVE. Already active: nothing changes. Locked: 409 (unlock it instead). */
export function enableLogin(args) {
  return changeLogin(args, async (tx, target) => {
    if (target.status === "ACTIVE") return { kind: null };
    if (target.status !== "DISABLED") throw problems.conflict("This login is locked, not disabled: unlock it instead");
    await repo.updateLogin(tx, target.id, { status: "ACTIVE" });
    return { kind: ADMIN_EVENT.ENABLED };
  });
}

/**
 * POST /admin/users/:id/unlock: LOCKED -> ACTIVE, and the username's
 * failed-login counter is cleared, so the person can try again at once.
 * A disabled login: 409 (enable it instead).
 */
export function unlockLogin(args) {
  return changeLogin(args, async (tx, target) => {
    if (target.status === "DISABLED") throw problems.conflict("This login is disabled, not locked: enable it instead");
    if (target.status === "LOCKED") await repo.updateLogin(tx, target.id, { status: "ACTIVE" });
    await repo.clearLoginCounter(tx, target.username);
    return { kind: ADMIN_EVENT.UNLOCKED };
  });
}

/** POST /admin/users/:id/end-sessions: every session ends (a new token version). */
export function endSessions(args) {
  return changeLogin(args, async (tx, target, t) => {
    await endAllSessions(tx, target, t, ADMIN_EVENT.SESSIONS_ENDED);
    return { kind: ADMIN_EVENT.SESSIONS_ENDED };
  });
}

/** POST /admin/users/:id/sessions/:sessionId/end: that session ends. Another login's session: 404. Already ended: nothing changes. */
export function endSession(args, { sessionId }) {
  return changeLogin(args, async (tx, target, t) => {
    const session = await repo.lockSession(tx, sessionId);
    if (!session || session.userId !== target.id) throw problems.notFound();
    if (session.revokedAt !== null) return { kind: null };
    await repo.revokeSession(tx, sessionId, t, ADMIN_EVENT.SESSIONS_ENDED);
    return { kind: ADMIN_EVENT.SESSIONS_ENDED, detail: { session: sessionId }, sessionId };
  });
}

/**
 * POST /admin/users/:id/reset-mfa: for a non-privileged login, two-step login
 * back to "not set up" (nothing deleted: auth's resetTwoStepLogin), every
 * session ended; a login whose role requires it must enrol again at the next
 * login. D3. For a privileged login (spec section 10), creates a pending
 * approval request and returns { approval: { id, status: "PENDING" } }.
 */
export function resetMfa(args) {
  return changeLogin({ ...args, canRemoveAdmin: true }, async (tx, target, t) => {
    await assertNotLastAdmin(tx, target.id, t);
    if (await repo.isPrivileged(tx, target.id, t.toISOString())) {
      const pending = await repo.findPendingPrivilegedRequest(tx, { targetUserId: target.id, action: PRIVILEGED_ACTION.RESET_TWO_STEP });
      if (pending) {
        throw new HttpProblem(409, PROBLEM.CONFLICT, "A two-step login reset request for this login is already waiting for approval", {
          approvalId: pending.id,
        });
      }
      const reqRow = await repo.insertPrivilegedRequest(tx, { action: PRIVILEGED_ACTION.RESET_TWO_STEP, targetUserId: target.id });
      const summary = createPrivilegedSummary({ action: PRIVILEGED_ACTION.RESET_TWO_STEP, targetUsername: target.username });
      const approval = await args.approvals.requestApproval(tx, { kind: PRIVILEGED_ACCESS_KIND, subjectId: reqRow.id, summary });
      return { kind: null, approval: { id: approval.id, status: "PENDING" } };
    }
    const reset = await resetTwoStepLogin(tx, { userId: target.id, at: t });
    await endAllSessions(tx, target, t, ADMIN_EVENT.MFA_RESET);
    return { kind: ADMIN_EVENT.MFA_RESET, detail: { hadTwoStep: reset.hadTwoStep === true } };
  });
}

/** The LoginDetail after an action (for the response). */
export function loginAfter(db, id, { now, config }) {
  return readBack(db, id, { now: now(), config });
}
