// Referrals (spec slice 7, V4): another department (and optionally a doctor)
// the patient is sent to at the end of a visit. OPEN until a visit is made from
// it in the referred department (VISITED), or the doctor changes the outcome
// (CANCELLED). Front office sees the list without the reason (V7); the reason
// travels only inside the outcome, for holders of opd.note.read.
import { PROBLEM } from "@his/shared/problems";
import { patientFamilyIds } from "#modules/patients/index.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { liveAppointmentsOfReferrals } from "../appointments/appointments.service.js";
import * as repo from "./referrals.repo.js";

/** The most referrals one list returns. */
export const MAX_REFERRALS = 500;

/** GET /opd/referrals?status=: { referrals }, never with the reason. */
export async function listReferrals(prisma, status) {
  const rows = await repo.listByStatus(prisma, status, MAX_REFERRALS);
  // Slice 18: the live appointment made from each referral, if any.
  const appointments = await liveAppointmentsOfReferrals(prisma, rows.map((r) => r.id));
  return {
    referrals: rows.map((r) => ({
      id: r.id,
      version: r.version,
      patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
      toDepartment: { id: r.departmentId, name: r.departmentName },
      toDoctor: r.doctorId ? { staffId: r.doctorId, fullName: r.doctorName } : null,
      fromDoctor: { fullName: r.fromDoctorName },
      referredOn: r.referredOn,
      appointment: appointments.get(r.id) ?? null,
    })),
  };
}

/** For the outcome: raises a referral for the visit; its id. */
export const createReferral = (tx, referral) => repo.insert(tx, referral);

/** For the outcome: the referral locked, or null. */
export const loadReferralForOutcome = (tx, id) => repo.lockById(tx, id);

/** For the outcome: the referral as the outcome view shows it (the reason only when `clinical`), or null. */
export async function referralSummary(db, id, { clinical }) {
  const r = await repo.summaryById(db, id);
  if (!r) return null;
  const out = {
    id: r.id,
    status: r.status,
    department: { id: r.departmentId, name: r.departmentName },
    doctor: r.doctorId ? { staffId: r.doctorId, fullName: r.doctorName } : null,
  };
  if (clinical) out.reason = r.reason;
  return out;
}

/**
 * For the outcome: cancels a referral the doctor's changed outcome no longer
 * wants. Already cancelled: nothing to do. Already used for a visit: 409
 * invalid_state, the outcome cannot take it back.
 */
export async function cancelReferralForOutcomeChange(tx, locked) {
  if (locked.status === "CANCELLED") return;
  if (locked.status !== "OPEN") {
    throw new HttpProblem(409, PROBLEM.INVALID_STATE, "A visit was already started from this referral: the outcome cannot be changed", { status: locked.status });
  }
  const changed = await repo.move(tx, { id: locked.id, version: locked.version, status: "CANCELLED" });
  if (changed !== 1) throw new Error("referral: the locked referral did not change");
}

/**
 * For visit creation: the referral a new visit is made from, locked. It must be
 * this patient's, to this department (422 on referralId), OPEN and written by a
 * finished visit (409 invalid_state { status }).
 */
export async function lockReferralForVisit(tx, { referralId, patientId, departmentId }) {
  const r = await repo.lockById(tx, referralId);
  // A referral written before a merge belongs to the merged record; the survivor's visit may be made from it (slice 15: the family).
  if (!r || !(await patientFamilyIds(tx, patientId)).includes(r.patientId)) {
    throw problems.validation([{ field: "referralId", message: "Choose one of this patient's open referrals" }]);
  }
  if (r.toDepartmentId !== departmentId) {
    throw problems.validation([{ field: "referralId", message: "This referral is to another department" }]);
  }
  if (r.status !== "OPEN" || r.fromStatus !== "COMPLETED") {
    throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This referral is no longer open", { status: r.status });
  }
  return r;
}

/** For visit creation: the referral is VISITED by the new visit (same transaction, after the visit is written). */
export async function markReferralVisited(tx, { referral, encounterId }) {
  const changed = await repo.move(tx, { id: referral.id, version: referral.version, status: "VISITED", visitedEncounterId: encounterId });
  if (changed !== 1) throw new Error("referral: the locked referral did not change");
}
