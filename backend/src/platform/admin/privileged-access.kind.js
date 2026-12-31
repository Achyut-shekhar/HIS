// The platform.privileged_access approval kind (spec section 10): granting a
// role whose grantNeedsApproval is true, or resetting the password or two-step
// login of a login holding such a role.
//
// Who may approve: platform.roles.manage hospital-wide, two-step login
// enrolled, a recent re-authentication (D6), not the requester (the engine's
// rule) and not the target (403 self_change_forbidden).
//
// apply runs inside the approving transaction as the approver (so created_by_id
// is the approver), re-checking D1/D2/D3/M2a, R9 (a clinical role needs a
// current professional registration) and target status, recording the
// security event with detail.approvalId, sending NOTIFY and invalidating the
// target's session cache. For RESET_PASSWORD, the one-time password is returned
// once to the approver in result.
import { PROBLEM } from "@his/shared/problems";
import { hashPassword, resetTwoStepLogin } from "../auth/index.js";
import { HttpProblem, problems } from "../http/problem.js";
import { adminCounts, ADMINS_LOCK, assertNotLastAdmin, notifyUserAccess } from "./access.js";
import { assertMayHoldRole, professionsHeldBy } from "./clinical.js";
import { grantExists, SEPARATED_DUTIES, separationOfDuties } from "./grants.service.js";
import * as repo from "./logins.repo.js";
import { ADMIN_EVENT, endAllSessions, notAStaffLogin, selfChangeForbidden } from "./logins.service.js";
import { newOneTimePassword } from "./one-time-password.js";
import { PRIVILEGED_ACCESS_KIND, PRIVILEGED_ACTION } from "./privileged-access.policy.js";

async function loadRequest(db, subjectId) {
  const row = await repo.findPrivilegedRequest(db, subjectId);
  if (!row) throw new Error("platform.privileged_access: no such request");
  return row;
}

/** What the approver signs: the action, target and optional role grant details. */
async function payload(db, subjectId) {
  const row = await loadRequest(db, subjectId);
  return {
    action: row.action,
    targetUserId: row.targetUserId,
    roleId: row.roleId ?? null,
    unitId: row.unitId ?? null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
  };
}

/** The target login cannot approve or reject a request about itself (403 self_change_forbidden). */
async function checkDecider(tx, request, actor) {
  const row = await loadRequest(tx, request.subjectId);
  if (row.targetUserId === actor.userId) throw selfChangeForbidden();
}

/** Map<requestId, boolean>: false when the viewer is the target user. */
async function canDecideFor(db, requests, actor) {
  const rows = await repo.findPrivilegedRequests(db, requests.map((r) => r.subjectId));
  const bySubject = new Map(rows.map((r) => [r.id, r]));
  return new Map(requests.map((r) => [r.id, bySubject.get(r.subjectId)?.targetUserId !== actor.userId]));
}

/** Why `row` can no longer be approved at `now`, or null. */
async function blockedReason(db, row, now) {
  if (!row) return null;
  if (!row.targetUser || row.targetUser.kind !== "HUMAN" || row.targetUser.status === "DISABLED") {
    return "target_disabled";
  }
  if (row.action === PRIVILEGED_ACTION.GRANT_ROLE) {
    if (!row.role) return "role_missing";
    if (row.unitId !== null && (!row.unit || !row.unit.active)) return "unit_inactive";
    if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) return "expiry_passed";
    const current = await repo.openGrantFor(db, { userId: row.targetUserId, roleId: row.roleId, unitId: row.unitId });
    if (current && (current.expiresAt === null || current.expiresAt.getTime() > now.getTime())) return "grant_exists";
    if (await repo.wouldCombineDuties(db, { userId: row.targetUserId, roleId: row.roleId, at: now.toISOString(), ...SEPARATED_DUTIES })) {
      return "separation_of_duties";
    }
    const needs = row.role.requiredProfession ?? null;
    if (needs !== null && !(await professionsHeldBy(db, row.targetUserId, now)).has(needs)) return "registration_required";
  } else if (row.action === PRIVILEGED_ACTION.RESET_TWO_STEP) {
    const counts = await adminCounts(db, row.targetUserId, now);
    if (counts.target && counts.others === 0) return "last_admin";
  }
  return null;
}

/** For lists: blockedBy when the request can no longer apply. */
async function annotate(db, requests, { now }) {
  const rows = await repo.findPrivilegedRequests(db, requests.map((r) => r.subjectId));
  const bySubject = new Map(rows.map((r) => [r.id, r]));
  const out = new Map();
  for (const r of requests) {
    out.set(r.id, { blockedBy: await blockedReason(db, bySubject.get(r.subjectId), now) });
  }
  return out;
}

/** The detail GET /approvals/:id shows: target (with staff), role, unit, expiry, requester and blockedBy. */
async function describe(db, request, { now }) {
  const row = await loadRequest(db, request.subjectId);
  const requester = await repo.findUserSummaryById(db, request.createdById);
  const blockedBy = request.status === "PENDING" ? await blockedReason(db, row, now) : null;
  const u = row.targetUser;
  return {
    action: row.action,
    target: u
      ? {
          id: u.id,
          username: u.username,
          displayName: u.displayName,
          status: u.status,
          staff: u.staff
            ? {
                id: u.staff.id,
                employeeNo: u.staff.employeeNo,
                fullName: u.staff.fullName,
                status: u.staff.status,
                designation: u.staff.designation ? { id: u.staff.designation.id, code: u.staff.designation.code, name: u.staff.designation.name } : null,
                department: u.staff.department ? { id: u.staff.department.id, code: u.staff.department.code, name: u.staff.department.name } : null,
              }
            : null,
        }
      : null,
    role: row.role
      ? {
          id: row.role.id,
          code: row.role.code,
          name: row.role.name,
          requiresTwoFactor: row.role.requiresTwoFactor,
          clinical: (row.role.requiredProfession ?? null) !== null,
          requiredProfession: row.role.requiredProfession ?? null,
          grantNeedsApproval: row.role.grantNeedsApproval,
        }
      : null,
    unit: row.unit ? { id: row.unit.id, code: row.unit.code, name: row.unit.name } : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    requestedBy: requester ? { id: requester.id, username: requester.username, displayName: requester.displayName } : null,
    blockedBy,
  };
}

/** Executes the approved action inside the approval transaction as the approver. */
async function apply(tx, request, { now, actor, ip, onCommit }) {
  const row = await loadRequest(tx, request.subjectId);
  const target = await repo.lockUser(tx, row.targetUserId);
  if (!target) throw problems.notFound();
  if (target.kind !== "HUMAN") throw notAStaffLogin();
  if (target.id === actor.userId) throw selfChangeForbidden(); // D2 (checkDecider also checks)
  if (target.status === "DISABLED") {
    throw new HttpProblem(409, PROBLEM.CONFLICT, "This login is disabled; reject this request", { reason: "target_disabled" });
  }

  let result;
  let eventKind;
  let detail;

  if (row.action === PRIVILEGED_ACTION.GRANT_ROLE) {
    const role = await repo.findRole(tx, row.roleId);
    if (!role) throw new HttpProblem(409, PROBLEM.CONFLICT, "That role no longer exists; reject this request", { reason: "role_missing" });
    if (row.unitId !== null) {
      const unit = await repo.findUnit(tx, row.unitId);
      if (!unit || !unit.active) {
        throw new HttpProblem(409, PROBLEM.CONFLICT, "That unit is no longer active; reject this request", { reason: "unit_inactive" });
      }
    }
    if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) {
      throw new HttpProblem(409, PROBLEM.CONFLICT, "The expiry date has already passed; reject this request", { reason: "expiry_passed" });
    }
    const current = await repo.openGrantFor(tx, { userId: target.id, roleId: row.roleId, unitId: row.unitId });
    if (current && (current.expiresAt === null || current.expiresAt.getTime() > now.getTime())) throw grantExists();
    if (await repo.wouldCombineDuties(tx, { userId: target.id, roleId: row.roleId, at: now.toISOString(), ...SEPARATED_DUTIES })) {
      throw separationOfDuties();
    }
    // R9, again at approval: the registration may have been revoked or run
    // out since the request was made (the database's HIS10 is the backstop).
    await assertMayHoldRole(tx, target.id, role, now);
    if (current) await repo.revokeGrant(tx, current.id, now);
    const grant = await repo.insertGrant(tx, { userId: target.id, roleId: row.roleId, unitId: row.unitId, expiresAt: row.expiresAt });
    eventKind = ADMIN_EVENT.ROLE_GRANTED;
    detail = {
      by: actor.userId,
      approvalId: request.id,
      grant: grant.id,
      role: row.roleId,
      unit: row.unitId,
      ...(current ? { replaced: current.id } : {}),
    };
    result = { grantId: grant.id };
  } else if (row.action === PRIVILEGED_ACTION.RESET_PASSWORD) {
    const oneTimePassword = newOneTimePassword();
    const passwordHash = await hashPassword(oneTimePassword);
    await endAllSessions(tx, target, now, ADMIN_EVENT.PASSWORD_RESET, { passwordHash, passwordChangedAt: now, mustChangePassword: true });
    eventKind = ADMIN_EVENT.PASSWORD_RESET;
    detail = { by: actor.userId, approvalId: request.id };
    result = { oneTimePassword };
  } else if (row.action === PRIVILEGED_ACTION.RESET_TWO_STEP) {
    await assertNotLastAdmin(tx, target.id, now);
    const reset = await resetTwoStepLogin(tx, { userId: target.id, at: now });
    await endAllSessions(tx, target, now, ADMIN_EVENT.MFA_RESET);
    eventKind = ADMIN_EVENT.MFA_RESET;
    detail = { by: actor.userId, approvalId: request.id, hadTwoStep: reset.hadTwoStep === true };
    result = { reset: true };
  } else {
    throw new Error(`platform.privileged_access: unknown action ${row.action}`);
  }

  await repo.recordSecurityEvent(tx, {
    kind: eventKind,
    userId: target.id,
    sessionId: actor.sessionId,
    ip,
    detail,
  });
  await notifyUserAccess(tx, target.id);
  onCommit((auth) => auth?.cache?.invalidateUser(target.id));
  return result;
}

export const privilegedAccessKind = Object.freeze({
  kind: PRIVILEGED_ACCESS_KIND,
  title: "Privileged access",
  approvePermission: "platform.roles.manage",
  readPermission: "platform.roles.manage",
  lockName: ADMINS_LOCK,
  requiresTwoFactor: true,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  checkDecider,
  canDecideFor,
  apply,
});
