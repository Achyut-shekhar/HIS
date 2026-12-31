// The hr.professional_registration approval kind (spec section 3): a second
// person verifies a professional registration HR entered.
//
// Who may approve: hr.registration.verify hospital-wide (the HR manager), a
// recent re-authentication (D6), not the requester (the engine's rule, and
// approval_request's own CHECK) and not the registered person (403
// self_change_forbidden; professional_registration_guard refuses it too).
//
// apply runs inside the approving transaction as the approver, after the
// engine has recorded the decision (the database's guard looks for that
// APPROVED request): it locks the staff row, refuses an exited staff member
// (409 conflict { reason: "staff_exited" }), a staff member whose name is no
// longer the one the registration was entered under (409 conflict
// { reason: "staff_renamed" }: the verifier checked the council's register
// under that name, and signed it in the payload) and a registration past its
// last valid day (409 registration_expired), marks the registration verified, and makes the
// person's clinical grants count at once (D5: NOTIFY, then the cached
// session check dropped after commit). Any refusal rolls the decision back:
// the request stays PENDING.
import { PROBLEM } from "@his/shared/problems";
import { notifyUserAccess } from "#platform/admin/index.js";
import { HttpProblem } from "#platform/http/problem.js";
import * as repo from "./registrations.repo.js";
import { enteredUnderCurrentName, REGISTRATION_KIND, REGISTRATION_LOCK, registrationBlockedBy, registrationStatus } from "./registration.policy.js";
import { ownRegistration } from "./registrations.service.js";

/** How many registrations of other staff with the same number the verifier is shown (R7). */
export const SAME_NUMBER_LIMIT = 10;

async function loadRegistration(db, id) {
  const row = await repo.findForApproval(db, id);
  if (!row) throw new Error("hr.professional_registration: no such registration"); // never deleted: a bug
  return row;
}

/**
 * What the approver signs: what HR entered (dates as YYYY-MM-DD or null) and
 * the staff name it was entered under, which the council's register must
 * show. The guard freezes every field.
 */
async function payload(db, subjectId) {
  const r = await loadRegistration(db, subjectId);
  return {
    staffId: r.staffId,
    registeredName: r.registeredName,
    profession: r.profession,
    council: r.council,
    registrationNo: r.registrationNo,
    registeredOn: r.registeredOn ?? null,
    validUntil: r.validUntil ?? null,
  };
}

/** Whether `actor` is the registered person: their login belongs to the registration's staff record. */
async function isRegisteredPerson(db, staffId, actor) {
  return (await repo.staffOfLogin(db, actor.userId)) === staffId;
}

/** The registered person cannot approve or reject their own registration (403 self_change_forbidden). */
async function checkDecider(tx, request, actor) {
  const r = await loadRegistration(tx, request.subjectId);
  if (await isRegisteredPerson(tx, r.staffId, actor)) throw ownRegistration("verify");
}

/** Map<requestId, boolean>: false for the registered person. */
async function canDecideFor(db, requests, actor) {
  const rows = await repo.findManyForApproval(db, requests.map((r) => r.subjectId));
  const staffOf = new Map(rows.map((r) => [r.id, r.staffId]));
  const own = await repo.staffOfLogin(db, actor.userId);
  return new Map(requests.map((r) => [r.id, own === null || staffOf.get(r.subjectId) !== own]));
}

/** For lists: blockedBy when the request can no longer be approved (staff_exited, staff_renamed, registration_expired). */
async function annotate(db, requests, { today }) {
  const rows = await repo.findManyForApproval(db, requests.map((r) => r.subjectId));
  const bySubject = new Map(rows.map((r) => [r.id, r]));
  return new Map(
    requests.map((r) => {
      const row = bySubject.get(r.subjectId);
      return [r.id, { blockedBy: row ? registrationBlockedBy(row, today) : null }];
    }),
  );
}

/**
 * The detail GET /approvals/:id shows: the staff member (their name now), the
 * registration as entered (with the name it was entered under), and R7's
 * other staff with the same profession and number.
 */
async function describe(db, request, { today }) {
  const r = await loadRegistration(db, request.subjectId);
  const elsewhere = await repo.sameNumberElsewhere(db, {
    staffId: r.staffId,
    profession: r.profession,
    registrationNo: r.registrationNo,
    limit: SAME_NUMBER_LIMIT,
  });
  return {
    staff: {
      id: r.staffId,
      employeeNo: r.employeeNo,
      fullName: r.fullName,
      designation: { code: r.designationCode, name: r.designationName },
      department: r.departmentCode === null ? null : { code: r.departmentCode, name: r.departmentName },
      status: r.staffStatus,
    },
    registration: {
      registeredName: r.registeredName,
      profession: r.profession,
      council: r.council,
      registrationNo: r.registrationNo,
      registeredOn: r.registeredOn ?? null,
      validUntil: r.validUntil ?? null,
    },
    sameNumberElsewhere: elsewhere.map((e) => ({
      staffId: e.staffId,
      employeeNo: e.employeeNo,
      fullName: e.fullName,
      council: e.council,
      status: registrationStatus(e, today),
    })),
  };
}

/** Verifies the registration inside the approving transaction, as the approver. Returns null. */
async function apply(tx, request, { today, actor, onCommit }) {
  const r = await loadRegistration(tx, request.subjectId);
  const staff = await repo.lockStaff(tx, r.staffId);
  if (!staff) throw new Error("hr.professional_registration: the staff record is gone"); // never deleted: a bug
  if (staff.status === "EXITED") {
    throw new HttpProblem(409, PROBLEM.CONFLICT, "This staff member has left; reject this request", { reason: "staff_exited" });
  }
  if (!enteredUnderCurrentName({ registeredName: r.registeredName, staffName: staff.fullName })) {
    throw new HttpProblem(409, PROBLEM.CONFLICT, "The staff member's name has changed since this registration was entered; reject it, and HR enters it again under the current name", {
      reason: "staff_renamed",
    });
  }
  if (r.validUntil !== null && r.validUntil < today) {
    throw new HttpProblem(409, PROBLEM.REGISTRATION_EXPIRED, "This registration's last valid day has passed; reject it, and HR enters the renewed one", {
      validUntil: r.validUntil,
      today,
    });
  }
  if ((await repo.markVerified(tx, r.id, actor.userId)) !== 1) {
    throw new Error("hr.professional_registration: the registration was already verified"); // one request per registration: a bug
  }
  if (staff.loginId !== null) {
    await notifyUserAccess(tx, staff.loginId); // D5: a clinical grant may count from now
    onCommit((auth) => auth?.cache?.invalidateUser(staff.loginId));
  }
  return null;
}

export const registrationKind = Object.freeze({
  kind: REGISTRATION_KIND,
  title: "Professional registration",
  approvePermission: "hr.registration.verify",
  readPermission: "hr.staff.read",
  lockName: REGISTRATION_LOCK,
  requiresTwoFactor: false,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  checkDecider,
  canDecideFor,
  apply,
});

