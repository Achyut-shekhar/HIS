// The visit outcome (spec slice 7, V1-V3, V7): what happens to the patient
// after the consultation, one of NONE, FOLLOW_UP (a date), REFERRAL (another
// department) or ADMISSION (an admission request). The visit's own doctor writes
// it while the visit is IN_CONSULTATION and may change it until the visit is
// finished; changing it away from a referral or an admission request cancels
// what it had started (and is refused once the front desk made a visit from the
// referral, or the admission desk recorded the patient as admitted). Finishing
// the visit needs an outcome (queue.service).
//
// Lock order: the visit FOR UPDATE (as every doctor-side write), then the
// referral or admission request it points to, then the new rows.
import { addDays } from "@his/shared/dates";
import { FOLLOW_UP_MAX_DAYS } from "@his/shared/contracts/outcome";
import { PROBLEM } from "@his/shared/problems";
import { loadDoctorFacts } from "#modules/hr/index.js";
import { cancelForOutcomeChange, createAdmissionRequest, loadRequestForOutcome, summariesOfRequests } from "#modules/inpatient/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { cancelReferralForOutcomeChange, createReferral, loadReferralForOutcome, referralSummary } from "../referrals/referrals.service.js";
import { visitDoctorProblem } from "../visits/visits.policy.js";
import { lockVisit, OPD_LOCK_TIMEOUT, refuseEmergency } from "../visits/visits.service.js";
import { toOutcomeView } from "./outcome.policy.js";
import * as repo from "./outcome.repo.js";

const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${OPD_LOCK_TIMEOUT}, true)`;

/** The outcome view of a visit (null when there is none), inside the caller's transaction. */
async function loadView(db, visit, { clinical }) {
  const row = await repo.findByEncounter(db, visit.id);
  if (!row) return { row: null, outcome: null };
  const referral = row.referralId ? await referralSummary(db, row.referralId, { clinical }) : null;
  const admission = row.admissionRequestId ? (await summariesOfRequests(db, [row.admissionRequestId], { clinical })).get(row.admissionRequestId) : null;
  return { row, outcome: toOutcomeView(row, { referral, admission, clinical }) };
}

/**
 * GET /opd/visits/:id/outcome: { visitId, outcome }. The clinical parts only
 * when `clinical`; reading them logs an access to the outcome.
 */
export async function getOutcome({ prisma, ctx, visitId, clinical }) {
  return withTx(prisma, ctx, async (tx) => {
    const visit = await repo.visitFacts(tx, visitId);
    if (!visit) throw problems.notFound();
    const { row, outcome } = await loadView(tx, visit, { clinical });
    if (row && clinical) await recordAccess(tx, "visit_outcome", row.id);
    return { visitId: visit.id, outcome };
  });
}

const sameReferral = (locked, r) => locked.status === "OPEN" && locked.toDepartmentId === r.departmentId && locked.toDoctorStaffId === r.doctorStaffId && locked.reason === r.reason;
const sameAdmission = (locked, a) =>
  locked.status === "REQUESTED" &&
  locked.departmentId === a.departmentId &&
  locked.consultantId === a.consultantStaffId &&
  locked.wardType === a.wardType &&
  locked.urgency === a.urgency &&
  locked.diagnosisCode === a.diagnosisCode &&
  locked.diagnosisText === a.diagnosisText &&
  locked.note === a.note;

/** 422 unless `staffId` is an eligible doctor of `departmentId` now. */
async function assertEligibleDoctor(tx, { staffId, departmentId, now, field }) {
  const [facts] = await loadDoctorFacts(tx, { staffIds: [staffId], now });
  if (!facts || visitDoctorProblem(facts, departmentId, now) !== null) {
    throw problems.validation([{ field, message: "Choose a doctor who takes OPD visits in this department" }]);
  }
}

/** The new links of the outcome (a referral and an admission request) are written; returns { referralId, admissionRequestId }. */
async function applyKind(tx, { visit, facts, body, existing, now }) {
  let referralId = null;
  let admissionRequestId = null;

  // What the outcome had started: the old referral or request, locked once.
  const oldReferral = existing?.referralId ? await loadReferralForOutcome(tx, existing.referralId) : null;
  const oldAdmission = existing?.admissionRequestId ? await loadRequestForOutcome(tx, existing.admissionRequestId) : null;

  if (body.kind === "FOLLOW_UP") {
    if (body.followUpDate <= facts.serviceDate || body.followUpDate > addDays(facts.serviceDate, FOLLOW_UP_MAX_DAYS)) {
      throw problems.validation([{ field: "followUpDate", message: `Choose a date after today and within ${FOLLOW_UP_MAX_DAYS} days` }]);
    }
  }

  let referral = null;
  if (body.kind === "REFERRAL") {
    referral = { departmentId: body.referral.departmentId, doctorStaffId: body.referral.doctorStaffId, reason: body.referral.reason };
    if (referral.departmentId === facts.departmentId) {
      throw problems.validation([{ field: "referral.departmentId", message: "Refer the patient to another department" }]);
    }
    if (!(await repo.activeDepartment(tx, referral.departmentId))) {
      throw problems.validation([{ field: "referral.departmentId", message: "Choose a department" }]);
    }
    if (referral.doctorStaffId) {
      await assertEligibleDoctor(tx, { staffId: referral.doctorStaffId, departmentId: referral.departmentId, now, field: "referral.doctorStaffId" });
    }
  }

  let admission = null;
  if (body.kind === "ADMISSION") {
    admission = { ...body.admission };
    if (!(await repo.activeDepartment(tx, admission.departmentId))) {
      throw problems.validation([{ field: "admission.departmentId", message: "Choose a department" }]);
    }
    await assertEligibleDoctor(tx, { staffId: admission.consultantStaffId, departmentId: admission.departmentId, now, field: "admission.consultantStaffId" });
    if (admission.diagnosisCode !== null && !(await repo.activeIcdCode(tx, admission.diagnosisCode))) {
      throw problems.validation([{ field: "admission.diagnosisCode", message: "Choose a diagnosis from the hospital's ICD-10 list" }]);
    }
  }

  // The old referral stays when the new outcome is the same referral; otherwise it is cancelled.
  if (oldReferral) {
    if (referral && sameReferral(oldReferral, referral)) referralId = oldReferral.id;
    else await cancelReferralForOutcomeChange(tx, oldReferral);
  }
  if (oldAdmission) {
    if (admission && sameAdmission(oldAdmission, admission)) admissionRequestId = oldAdmission.id;
    else await cancelForOutcomeChange(tx, oldAdmission);
  }

  if (referral && !referralId) {
    referralId = await createReferral(tx, { patientId: visit.patientId, fromEncounterId: visit.id, toDepartmentId: referral.departmentId, toDoctorStaffId: referral.doctorStaffId, reason: referral.reason });
  }
  if (admission && !admissionRequestId) {
    admissionRequestId = await createAdmissionRequest(tx, {
      patientId: visit.patientId,
      encounterId: visit.id,
      departmentId: admission.departmentId,
      consultantStaffId: admission.consultantStaffId,
      wardType: admission.wardType,
      urgency: admission.urgency,
      diagnosisCode: admission.diagnosisCode,
      diagnosisText: admission.diagnosisText,
      note: admission.note,
    });
  }
  return { referralId, admissionRequestId };
}

/** PUT /opd/visits/:id/outcome: the visit's own doctor, while the visit is IN_CONSULTATION. Answers { visitId, outcome } as GET does, clinical parts included. */
export async function putOutcome({ prisma, ctx, visitId, staffId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!staffId) throw problems.notFound();
    await lockTimeout(tx);
    const locked = await lockVisit(tx, visitId, { doctorStaffId: staffId });
    if (!locked) throw problems.notFound();
    refuseEmergency(locked); // an emergency case ends with its disposition
    if (locked.status !== "IN_CONSULTATION") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "The outcome is recorded while the patient is with the doctor", { status: locked.status });
    }
    const facts = await repo.visitFacts(tx, locked.id);
    const existing = await repo.findByEncounter(tx, locked.id);
    if (body.version !== (existing?.version ?? 0)) throw problems.conflict();

    const { referralId, admissionRequestId } = await applyKind(tx, { visit: { id: locked.id, patientId: locked.patientId }, facts, body, existing, now });
    const fields = {
      kind: body.kind,
      followUpDate: body.kind === "FOLLOW_UP" ? body.followUpDate : null,
      referralId,
      admissionRequestId,
      note: body.note,
    };
    if (existing) {
      const changed = await repo.replace(tx, { id: existing.id, version: existing.version, ...fields });
      if (changed !== 1) throw problems.conflict();
    } else {
      await repo.insert(tx, { encounterId: locked.id, patientId: locked.patientId, staffId, ...fields });
    }
    const { outcome } = await loadView(tx, { id: locked.id }, { clinical: true });
    return { visitId: locked.id, outcome };
  });
}

/** For finishing a visit (queue.service): whether the visit has an outcome. */
export async function hasOutcome(db, visitId) {
  return (await repo.findByEncounter(db, visitId)) !== null;
}
