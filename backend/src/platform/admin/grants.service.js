// Role grants (spec section 4, Admin): granting a role to a staff login,
// hospital-wide or for one unit, optionally until a time; and revoking a
// grant. Nobody grants or revokes their own roles (D2; the database refuses
// a self-grant too, HIS07). No login holds both duties that D1 keeps apart
// (409 separation_of_duties; the database refuses it too, HIS09). Revoking
// the last IT administrator's grant is refused (D3). Each change is a
// security event and a NOTIFY (D5).
//
// One live grant per user, role and unit (the database's partial unique
// indexes). An expired grant that was never revoked still holds that place,
// so granting the same role again revokes it first, in the same transaction.
//
// A clinical role (one with a required profession) needs a current verified
// professional registration on the login's staff record (R9: 409
// registration_required; the database refuses it too, HIS10).
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "../db/tx.js";
import { HttpProblem, problems } from "../http/problem.js";
import { fingerprint, idempotent } from "../idempotency/index.js";
import { ACCESS_LOCK_TIMEOUT, ADMIN_ROLE, assertNotLastAdmin, notifyUserAccess } from "./access.js";
import { toGrant } from "./admin.view.js";
import { assertMayHoldRole, professionsHeldBy } from "./clinical.js";
import * as repo from "./logins.repo.js";
import { ADMIN_EVENT, changeLogin, notAStaffLogin, selfChangeForbidden } from "./logins.service.js";
import { createPrivilegedSummary, PRIVILEGED_ACCESS_KIND, PRIVILEGED_ACTION } from "./privileged-access.policy.js";

/** The Idempotency-Key scope of POST /admin/users/:id/grants. */
export const GRANT_SCOPE = "admin.role_grant";

/**
 * The idempotency record for a grant: the login's id is in the URL, not the
 * body, so it is part of the fingerprint (the same key and body for another
 * login is a different request).
 */
export function grantIdempotency(idem, userId, body) {
  return Object.freeze({ ...idem, requestHash: fingerprint(GRANT_SCOPE, { userId, ...body }) });
}

export const grantExists = () =>
  new HttpProblem(409, PROBLEM.GRANT_EXISTS, "This login already holds this role there; revoke it first to change its end");

/**
 * D1, separation of duties: no login holds, at the same time, a live grant
 * of a role that keeps staff records and one of a role that gives out
 * access, for any unit; otherwise one person could invent an employee and
 * give them a login (two IT administrators granting each other an HR role,
 * say). The migration harden_two_step lists the same permissions (HIS09).
 */
export const SEPARATED_DUTIES = Object.freeze({
  staffRecords: Object.freeze(["hr.staff.manage"]),
  access: Object.freeze(["platform.users.manage", "platform.roles.manage"]),
});

export const separationOfDuties = () =>
  new HttpProblem(
    409,
    PROBLEM.SEPARATION_OF_DUTIES,
    "This login would both keep staff records and give out access; separation of duties keeps them with different people",
  );

/** A grant as Grant, read back after it was written (it exists: grants are never deleted). */
async function readGrant(db, grantId, now) {
  const row = await repo.findGrant(db, grantId);
  if (!row) throw new Error("admin: the grant cannot be read back"); // a bug
  return toGrant(row, now, await professionsHeldBy(db, row.userId, now));
}

/**
 * POST /admin/users/:id/grants { roleId, unitId, expiresAt }, once per
 * Idempotency-Key. Returns { status: 201, replayed, grant: Grant }, or
 * { status: 202, replayed, approval: { id, status } } when the role requires
 * a second IT administrator's approval (spec section 10).
 */
export async function grantRole({ prisma, auth, ctx, ip, idem, userId, body, now, approvals }) {
  if (userId === ctx.userId) throw selfChangeForbidden(); // D2 (the database's HIS07 is the backstop)
  const t = now();
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${ACCESS_LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      // The login's row is locked: grants to one login happen one at a time.
      const target = await repo.lockUser(tx, userId);
      if (!target) throw problems.notFound();
      if (target.kind !== "HUMAN") throw notAStaffLogin(); // D13
      const errors = [];
      const role = await repo.findRole(tx, body.roleId);
      if (!role) errors.push({ field: "roleId", message: "There is no such role" });
      let unit = null;
      if (body.unitId !== null) {
        unit = await repo.findUnit(tx, body.unitId);
        if (!unit || !unit.active) errors.push({ field: "unitId", message: "There is no such active unit" });
      }
      if (role?.code === "icu_doctor" && (unit === null || unit.kind !== "ICU")) errors.push({ field: "unitId", message: "The ICU doctor is granted for an ICU unit: choose the ICU or the HDU" });
      const expiresAt = body.expiresAt === null ? null : new Date(body.expiresAt);
      if (expiresAt !== null && expiresAt.getTime() <= t.getTime()) errors.push({ field: "expiresAt", message: "Choose an end in the future" });
      if (errors.length > 0) throw problems.validation(errors);

      const current = await repo.openGrantFor(tx, { userId, roleId: body.roleId, unitId: body.unitId });
      if (current && (current.expiresAt === null || current.expiresAt.getTime() > t.getTime())) throw grantExists();
      // D1, read after the login's row lock: grants to one login are made one at a time.
      if (await repo.wouldCombineDuties(tx, { userId, roleId: body.roleId, at: t.toISOString(), ...SEPARATED_DUTIES })) {
        throw separationOfDuties();
      }
      // R9: a clinical role needs a current verified registration, checked
      // before anything is written or sent for approval (the approval's apply
      // checks again; the database's HIS10 is the backstop).
      await assertMayHoldRole(tx, userId, role, t);

      if (role.grantNeedsApproval) {
        const pending = await repo.findPendingPrivilegedRequest(tx, { targetUserId: userId, action: PRIVILEGED_ACTION.GRANT_ROLE });
        if (pending) {
          throw new HttpProblem(409, PROBLEM.CONFLICT, "A request to give a privileged role to this login is already waiting for approval", {
            approvalId: pending.id,
          });
        }
        const reqRow = await repo.insertPrivilegedRequest(tx, {
          action: PRIVILEGED_ACTION.GRANT_ROLE,
          targetUserId: userId,
          roleId: body.roleId,
          unitId: body.unitId,
          expiresAt,
        });
        const summary = createPrivilegedSummary({
          action: PRIVILEGED_ACTION.GRANT_ROLE,
          targetUsername: target.username,
          roleName: role.name,
          unitCode: unit?.code ?? null,
        });
        const approval = await approvals.requestApproval(tx, { kind: PRIVILEGED_ACCESS_KIND, subjectId: reqRow.id, summary });
        return { status: 202, resourceId: approval.id };
      }

      if (current) await repo.revokeGrant(tx, current.id, t); // expired, never revoked: it gives way
      const grant = await repo.insertGrant(tx, { userId, roleId: body.roleId, unitId: body.unitId, expiresAt });
      await repo.recordSecurityEvent(tx, {
        kind: ADMIN_EVENT.ROLE_GRANTED,
        userId,
        sessionId: ctx.sessionId,
        ip,
        detail: { by: ctx.userId, grant: grant.id, role: body.roleId, unit: body.unitId, ...(current ? { replaced: current.id } : {}) },
      });
      await notifyUserAccess(tx, userId); // D5
      return { status: 201, resourceId: grant.id };
    });
  });
  if (out.status === 202) {
    const approval = (await repo.findApprovalStatus(prisma, out.resourceId)) ?? { id: out.resourceId, status: "PENDING" };
    return { status: 202, replayed: out.replayed, approval };
  }
  if (!out.replayed) auth.cache.invalidateUser(userId);
  return { status: out.status, replayed: out.replayed, grant: await readGrant(prisma, out.resourceId, now()) };
}

/**
 * POST /admin/users/:id/grants/:grantId/revoke: the grant stops at once.
 * Another login's grant: 404. Already revoked: nothing changes. The last IT
 * administrator's hospital-wide it_admin grant: 409 last_admin (D3).
 * Returns { grant: Grant }.
 */
export async function revokeRole(args, { grantId }) {
  await changeLogin({ ...args, canRemoveAdmin: true }, async (tx, target, t) => {
    const grant = await repo.lockGrant(tx, grantId);
    if (!grant || grant.userId !== target.id) throw problems.notFound();
    if (grant.revokedAt !== null) return { kind: null };
    if (grant.roleCode === ADMIN_ROLE && grant.unitId === null) await assertNotLastAdmin(tx, target.id, t);
    await repo.revokeGrant(tx, grant.id, t);
    return { kind: ADMIN_EVENT.ROLE_REVOKED, detail: { grant: grant.id, role: grant.roleId, unit: grant.unitId } };
  });
  return { grant: await readGrant(args.prisma, grantId, args.now()) };
}
