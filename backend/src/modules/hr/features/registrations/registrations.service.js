// Professional registrations on a staff record (docs/decisions/
// 0005-professional-registration.md). HR enters one
// (hr.staff.manage); a second person verifies it through the approvals
// engine (registration.kind.js); HR revokes a verified one. A clinical role
// counts only while its profession's registration is current (R9, R10: the
// admin API, the database and the permission loader).
//
// - Nobody enters, verifies or revokes their own registration (R2, R8: 403
//   self_change_forbidden; the database refuses it too).
// - One waiting registration per staff member and profession (R6), under the
//   hr.registration lock; a renewal may be entered while one is current.
// - Nothing new for exited staff (R12); revoking stays allowed.
// - A revocation takes access away at once (D5): NOTIFY for the person's
//   login in the same transaction, the cached session check dropped after.
//   A council reason (suspended by the council, removed from the register)
//   revokes every verified registration of that profession, whatever its
//   number or council (a renewal may have left two); entered in error and
//   other revoke only the chosen one. The answer says whether a current one
//   of that profession remains (stillCurrent), so the screen never claims a
//   role stopped working when it did not.
// - A registration counts only under the staff name it was entered with
//   (registeredName); a rename makes it NAME_CHANGED until HR enters it again.
//
// Lock order, everywhere in this feature and in the kind's apply: the
// idempotency key, the hr.registration lock, the staff row, the request row
// (the engine's), the registration row.
import { PROBLEM } from "@his/shared/problems";
import { notifyUserAccess } from "#platform/admin/index.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { isCurrentRegistration } from "#platform/authz/registrations.js";
import * as repo from "./registrations.repo.js";
import {
  COUNCIL_REVOKE_REASONS,
  isExpiringSoon,
  REGISTRATION_KIND,
  REGISTRATION_LOCK,
  REGISTRATION_LOCK_TIMEOUT,
  registrationStatus,
  registrationSummary,
} from "./registration.policy.js";

/** 403: your own staff record (R2, R8). `what` is "add" or "revoke". */
export const ownRegistration = (what) =>
  new HttpProblem(
    403,
    PROBLEM.SELF_CHANGE_FORBIDDEN,
    what === "verify"
      ? "You cannot verify your own professional registration; another HR colleague must"
      : `You cannot ${what} a professional registration on your own staff record; ask another HR colleague`,
  );

/** 409: an exited staff member gets nothing new (R12). */
export const staffExited = (detail = "This staff member has left; no new registration can be added") => problems.conflict(detail);

const who = (id, displayName) => (id === null ? null : { id, displayName: displayName ?? null });

/**
 * A registration row (registrations.repo) -> Registration (spec section 4):
 * { id, staffId, profession, council, registrationNo, registeredOn,
 * validUntil, registeredName, status, current, expiringSoon, enteredAt,
 * enteredBy, verifiedAt, verifiedBy, revokedAt, revokedBy, revokeReason,
 * revokeNote, approvalId }, status and current on `today` (the hospital
 * date). registeredName: the staff name it was entered under.
 */
export function toRegistration(row, today) {
  return {
    id: row.id,
    staffId: row.staffId,
    profession: row.profession,
    council: row.council,
    registrationNo: row.registrationNo,
    registeredOn: row.registeredOn ?? null,
    validUntil: row.validUntil ?? null,
    registeredName: row.registeredName,
    status: registrationStatus(row, today),
    current: isCurrentRegistration(row, today),
    expiringSoon: isExpiringSoon(row, today),
    enteredAt: row.enteredAt,
    enteredBy: who(row.enteredById, row.enteredByName),
    verifiedAt: row.verifiedAt ?? null,
    verifiedBy: who(row.verifiedById ?? null, row.verifiedByName),
    revokedAt: row.revokedAt ?? null,
    revokedBy: who(row.revokedById ?? null, row.revokedByName),
    revokeReason: row.revokeReason ?? null,
    revokeNote: row.revokeNote ?? null,
    approvalId: row.approvalId ?? null,
  };
}

/** GET /hr/staff/:id/registrations: { data: Registration[] }, newest first. 404 for an unknown staff member. */
export async function listRegistrations(db, staffId, today) {
  const rows = await repo.registrationsOfStaff(db, staffId);
  if (rows.length === 0 && !(await repo.staffExists(db, staffId))) throw problems.notFound();
  return { data: rows.map((r) => toRegistration(r, today)) };
}

/** GET /hr/staff/:id/registrations/:registrationId: the Registration; 404 unless it is this staff member's. */
export async function getRegistration(db, { staffId, registrationId }, today) {
  const row = await repo.findRegistration(db, registrationId);
  if (!row || row.staffId !== staffId) throw problems.notFound();
  return toRegistration(row, today);
}

/** Bounds every lock wait of a registration write (503 try_again when it runs out). */
export async function setRegistrationLockTimeout(tx) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${REGISTRATION_LOCK_TIMEOUT}, true)`;
}

/**
 * Inside the maker's withTx `tx` (acting as `makerId`, lock_timeout set, the
 * Idempotency-Key claimed when there is one): takes the hr.registration lock
 * and the staff row, refuses what R2, R6 and R12 refuse, inserts the
 * registration and asks for its verification. `body` is a parsed
 * createRegistrationRequest whose date rules have passed. Returns
 * { registrationId, approvalId, payloadHash }. The API and the demo seed
 * both enter registrations through here.
 */
export async function enterRegistration(tx, { approvals, makerId, staffId, body }) {
  await lockByName(tx, REGISTRATION_LOCK);
  const staff = await repo.lockStaff(tx, staffId);
  if (!staff) throw problems.notFound();
  if (staff.loginId !== null && staff.loginId === makerId) throw ownRegistration("add");
  if (staff.status === "EXITED") throw staffExited();
  const waiting = await repo.waitingRequestFor(tx, { staffId, profession: body.profession });
  if (waiting) {
    throw new HttpProblem(409, PROBLEM.CONFLICT, "A registration of this profession is already waiting for verification", { approvalId: waiting });
  }
  const registrationId = await repo.insertRegistration(tx, { staffId, ...body });
  const approval = await approvals.requestApproval(tx, {
    kind: REGISTRATION_KIND,
    subjectId: registrationId,
    summary: registrationSummary({ profession: body.profession, employeeNo: staff.employeeNo }),
  });
  return { registrationId, approvalId: approval.id, payloadHash: approval.payloadHash };
}

/**
 * POST /hr/staff/:id/registrations: a new registration and its verification
 * request, once per Idempotency-Key. `body` is a parsed
 * createRegistrationRequest whose date rules (checkNewRegistration) have
 * passed. Returns { status: 201, replayed, registration: Registration,
 * approval: { id, status } } (a replay shows the request as it is now).
 */
export async function createRegistration({ prisma, approvals, ctx, idem, staffId, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await setRegistrationLockTimeout(tx);
    return idempotent(tx, idem, async () => {
      const { registrationId } = await enterRegistration(tx, { approvals, makerId: ctx.userId, staffId, body });
      return { status: 201, resourceId: registrationId };
    });
  });
  const row = await repo.findRegistration(prisma, out.resourceId);
  // A key replayed under another staff member's URL is the fingerprint's 422
  // (the URL's id is part of it), so this is a broken guarantee.
  if (!row || row.staffId !== staffId) throw new Error("createRegistration: the registration cannot be read back");
  return {
    status: out.status,
    replayed: out.replayed,
    registration: toRegistration(row, today),
    approval: { id: row.approvalId, status: row.approvalStatus },
  };
}

/** Whether `rows` (registrations.repo rows of one staff member) hold a current one (R5) of `profession` on `today`. */
const holdsCurrent = (rows, profession, today) => rows.some((r) => r.profession === profession && isCurrentRegistration(r, today));

/**
 * POST /hr/staff/:id/registrations/:registrationId/revoke: the parsed
 * revokeRegistrationRequest `body`. A council reason (COUNCIL_REVOKE_REASONS)
 * revokes, in the same transaction, every verified, unrevoked registration
 * of this staff member and profession (any number, council or last valid
 * day, so none can count again, not even after a rename back); another
 * reason revokes only this one. Returns { registration, revoked: [ids
 * revoked by this call, in id order], stillCurrent (the staff member still
 * holds a current registration of that profession), changed }: an already
 * revoked registration answers as it is (revoked [], changed false). 404
 * unless it is this staff member's; 403 your own record; 409 never verified.
 */
export async function revokeRegistration({ prisma, auth, ctx, staffId, registrationId, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await setRegistrationLockTimeout(tx);
    await lockByName(tx, REGISTRATION_LOCK);
    const staff = await repo.lockStaff(tx, staffId);
    if (!staff) throw problems.notFound();
    const chosen = await repo.lockRegistration(tx, registrationId);
    if (!chosen || chosen.staffId !== staffId) throw problems.notFound();
    if (staff.loginId !== null && staff.loginId === ctx.userId) throw ownRegistration("revoke");
    const stillCurrent = async () => holdsCurrent(await repo.registrationsOfStaff(tx, staffId), chosen.profession, today);
    if (chosen.revokedAt !== null) return { revoked: [], stillCurrent: await stillCurrent(), loginId: null };
    if (chosen.verifiedAt === null) {
      throw problems.conflict("This registration was never verified; withdraw or reject its request instead");
    }
    const change = { userId: ctx.userId, reason: body.reason, note: body.note };
    const revoked = COUNCIL_REVOKE_REASONS.includes(body.reason)
      ? await repo.markRevokedAllOf(tx, { staffId, profession: chosen.profession }, change)
      : await repo.markRevoked(tx, registrationId, change);
    if (!revoked.includes(registrationId)) throw new Error("revokeRegistration: the locked registration was not revoked"); // a bug
    if (staff.loginId !== null) await notifyUserAccess(tx, staff.loginId); // D5
    return { revoked, stillCurrent: await stillCurrent(), loginId: staff.loginId };
  });
  if (out.loginId) auth.cache.invalidateUser(out.loginId);
  return {
    changed: out.revoked.length > 0,
    revoked: out.revoked,
    stillCurrent: out.stillCurrent,
    registration: await getRegistration(prisma, { staffId, registrationId }, today),
  };
}
