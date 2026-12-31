// The other ways a stay ends, the first part (slice 25, E2 to E5, E7): record LAMA, refer out and record absconding; withdraw; "Patient left" after a LAMA or a referral;
// the medical superintendent's acknowledgement; the end record's views and the LAMA form and referral letter print data.
// Lock order, as everywhere: Idempotency-Key, admission FOR UPDATE, its encounter, then the end record, the orders, the diet order and the bed; a counter last.
// The guards (HIS33) and the partial unique index are the backstop for each rule checked here.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { clinicalTimeProblem, isUnder18At, lamaRelativeRequired, LAMA_RELATIVE_REQUIRED_TEXT, mayRecordDeparture, REVIEW_KIND_OF_END, STAY_END_TIME_PROBLEM_TEXT } from "@his/shared/stay-end-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { openReviewCase, voidReviewCase } from "#modules/quality/index.js";
import { holds, iso, lockTimeout, person } from "../../internal/common.js";
import { requireStaff } from "../nursing/observations.service.js";
import { headOf, signedSections } from "../discharge/summary.sections.js";
import * as dischargeRepo from "../../internal/stay-end-reads.js";
import { DISCHARGE } from "../discharge/discharge.scope.js";
import { cancelPendingOrders, conflict, endDietOrder, endTheStay, closeAdviceAndPass, lockInWard, refuseIfRecorded, requireRecordState, stopMedicineOrders } from "./end-machinery.js";
import { endRecordView } from "./end-view.js";
import * as repo from "./stay-end.repo.js";
import { END, endRow, endRowOr404, RECORD_CODE } from "./stay-end.scope.js";

export const LAMA_SCOPE = "inpatient.end.lama";
export const REFERRAL_SCOPE = "inpatient.end.referral";
export const ABSCOND_SCOPE = "inpatient.end.abscond";

export const staleRecord = () => conflict(PROBLEM.END_RECORD_STATE_CHANGED, "Someone changed this record since you opened it: reload and try again");
const timeProblem = (reason) => new HttpProblem(422, PROBLEM.STAY_END_TIME_INVALID, STAY_END_TIME_PROBLEM_TEXT[reason], { reason });
export const fieldProblem = (field, message) => problems.validation([{ field, message }]);

/** 422 stay_end_time_invalid when a clinical time is not a real instant, is in the future or is before the patient reached the ward. */
export function checkTime(at, { wardArrivedAt, now }) {
  const reason = clinicalTimeProblem(at, { wardArrivedAt, now });
  if (reason) throw timeProblem(reason);
}

// ---- The views
/** The record as EndRecordView, read in the caller's transaction (the admission must be visible to the caller: a 404 otherwise). */
export async function viewOf(tx, endRecordId, { caller, now }) {
  const joined = await repo.endRow(tx, endRecordId);
  if (!joined) throw problems.notFound();
  const row = await endRow(tx, joined.id, caller, [DISCHARGE.READ, END.READ, RECORD_CODE[joined.kind], END.ACKNOWLEDGE, END.DEPARTURE]);
  if (!row) throw problems.notFound();
  return endRecordView(tx, { ...joined, ...pickLastBed(row) }, { caller, today: hospitalDate(now), now });
}
const pickLastBed = (row) => ({ bedId: row.bedId, bedCode: row.bedCode, bedUnitId: row.bedUnitId, bedUnitName: row.bedUnitName });

/**
 * GET /admissions/:id/end-record -> { endRecord | null, youCan }: the live record of how the stay ended and, when there is none, the buttons that record one.
 * Writes an ACCESS row.
 */
export async function getAdmissionEndRecord({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await endRow(tx, id, caller, [DISCHARGE.READ, END.READ, END.LAMA, END.REFERRAL, END.DEATH, END.ABSCOND]);
    if (!row) throw problems.notFound();
    await recordAccess(tx, "admission", id);
    const live = await repo.liveEndRow(tx, id);
    const inWard = row.status === "IN_WARD";
    const userId = caller.userId;
    const base = { admissionId: id, userId };
    const may = async (code, check) => (inWard && live === null && holds(caller, code) && userId ? check(code) : false);
    const doctor = (code) => repo.doctorMay(tx, { ...base, permission: code });
    const [recordLama, referOut, recordDeath, recordAbsconding] = await Promise.all([
      may(END.LAMA, doctor),
      may(END.REFERRAL, doctor),
      may(END.DEATH, doctor),
      may(END.ABSCOND, (code) => repo.nurseMay(tx, { ...base, permission: code })),
    ]);
    const endRecord = live ? await endRecordView(tx, { ...live, ...pickLastBed(row) }, { caller, today: hospitalDate(now), now }) : null;
    return { endRecord, youCan: { recordLama, referOut, recordDeath, recordAbsconding, ...(endRecord ? flagsOf(endRecord.youCan) : emptyFlags()) } };
  });
}
const FLAGS = ["withdraw", "patientLeft", "acknowledge", "signCertificate", "amendCertificate", "recordRelativesInformed", "recordBodyLeft", "recordBodyHandover", "recordRegistrarReport", "proposeVoid", "printLamaForm", "printReferralLetter", "printCertificate", "printDeathSummary"];
const emptyFlags = () => Object.fromEntries(FLAGS.map((f) => [f, false]));
const flagsOf = (y) => Object.fromEntries(FLAGS.map((f) => [f, y[f] === true]));

/** GET /end-records/:id -> { endRecord }. Writes an ACCESS row for the admission. */
export async function getEndRecord({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const admissionId = await repo.admissionOfRecord(tx, id);
    if (!admissionId) throw problems.notFound();
    const endRecord = await viewOf(tx, id, { caller, now });
    await recordAccess(tx, "admission", admissionId);
    return { endRecord };
  });
}

// ---- Record LAMA (E3)
/**
 * POST /admissions/:id/lama (IK) -> { replayed, status: 201, endRecord }. The doctor of the patient's department (or the ICU doctor of the unit). 404 outside the scope;
 * 409 admission_not_in_ward, end_record_exists; 422 stay_end_time_invalid, lama_relative_required { reason }, witness_same_as_recorder. Recording closes the live discharge advice
 * and voids a valid gate pass, and opens the LAMA review case; nothing else changes until the nurse records that the patient left.
 */
export async function recordLama({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const row = await endRowOr404(tx, id, caller, END.LAMA);
      const locked = await lockInWard(tx, id);
      if (!(await repo.doctorMay(tx, { admissionId: id, userId: caller.userId, permission: END.LAMA }))) throw problems.notFound();
      await refuseIfRecorded(tx, id);
      checkTime(body.formSignedAt, { wardArrivedAt: row.wardArrivedAt, now });
      const required = lamaRelativeRequired({ under18: isUnder18At(row.birthDate, new Date(body.formSignedAt)), unableToSign: body.patientUnableToSign });
      if (required && body.formSignedBy !== "RELATIVE") throw new HttpProblem(422, PROBLEM.LAMA_RELATIVE_REQUIRED, LAMA_RELATIVE_REQUIRED_TEXT[required], { reason: required });
      if (body.witnessStaffId === caller.staffId) throw new HttpProblem(422, PROBLEM.WITNESS_SAME_AS_RECORDER, "The witness must be another member of staff, not the person recording the form");
      const counsellorId = body.counselledById ?? caller.staffId;
      if (!(await repo.servingStaff(tx, counsellorId))) throw fieldProblem("counselledById", "Choose a member of staff who is serving");
      if (!(await repo.servingStaff(tx, body.witnessStaffId))) throw fieldProblem("witnessStaffId", "Choose a member of staff who is serving");
      const endId = await repo.insertRecord(tx, { admissionId: id, patientId: locked.patientId, kind: "LAMA", eventAt: body.formSignedAt, staffId: caller.staffId });
      await repo.insertLama(tx, endId, body, counsellorId);
      await closeAdviceAndPass(tx, { admissionId: id, kind: "LAMA", staffId: caller.staffId });
      await openReviewCase(tx, { kind: REVIEW_KIND_OF_END.LAMA, source: { endRecordId: endId }, patientId: locked.patientId, departmentId: locked.departmentId, eventAt: body.formSignedAt });
      return { status: 201, resourceId: endId };
    });
    return { replayed: out.replayed, status: out.status, endRecord: await viewOf(tx, out.resourceId, { caller, now }) };
  });
}

// ---- Refer out (E4)
/** POST /admissions/:id/referral-out (IK) -> { replayed, status: 201, endRecord }. As recordLama; the event time is the server's. */
export async function recordReferral({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const row = await endRowOr404(tx, id, caller, END.REFERRAL);
      const locked = await lockInWard(tx, id);
      if (!(await repo.doctorMay(tx, { admissionId: id, userId: caller.userId, permission: END.REFERRAL }))) throw problems.notFound();
      await refuseIfRecorded(tx, id);
      if (body.acceptanceConfirmedAt) checkTime(body.acceptanceConfirmedAt, { wardArrivedAt: row.wardArrivedAt, now });
      const eventAt = now;
      checkTime(eventAt, { wardArrivedAt: row.wardArrivedAt, now });
      const endId = await repo.insertRecord(tx, { admissionId: id, patientId: locked.patientId, kind: "REFERRED", eventAt, staffId: caller.staffId });
      await repo.insertReferral(tx, endId, body);
      await closeAdviceAndPass(tx, { admissionId: id, kind: "REFERRED", staffId: caller.staffId });
      await openReviewCase(tx, { kind: REVIEW_KIND_OF_END.REFERRED, source: { endRecordId: endId }, patientId: locked.patientId, departmentId: locked.departmentId, eventAt });
      return { status: 201, resourceId: endId };
    });
    return { replayed: out.replayed, status: out.status, endRecord: await viewOf(tx, out.resourceId, { caller, now }) };
  });
}

// ---- Absconded (E5)
/**
 * POST /admissions/:id/absconding (IK) -> { replayed, status: 201, endRecord }. The ward nurse of the unit (or the nursing superintendent). The record ends the stay at once:
 * medicine orders stop (Absconded), orders not started are cancelled, the diet order ends, the bed goes to vacant-to-clean and the admission is ENDED. 409 conflict while a
 * transfer is open (cancel it first).
 */
export async function recordAbsconding({ prisma, ctx, idem, caller, id, body, now, opd }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const row = await endRowOr404(tx, id, caller, END.ABSCOND);
      const locked = await lockInWard(tx, id);
      if (!(await repo.nurseMay(tx, { admissionId: id, userId: caller.userId, permission: END.ABSCOND }))) throw problems.notFound();
      await refuseIfRecorded(tx, id);
      checkTime(body.noticedAt, { wardArrivedAt: row.wardArrivedAt, now });
      checkTime(body.msInformedAt, { wardArrivedAt: row.wardArrivedAt, now });
      if (body.relativeInformedAt) checkTime(body.relativeInformedAt, { wardArrivedAt: row.wardArrivedAt, now });
      if (await repo.openTransferExists(tx, id)) throw conflict(PROBLEM.CONFLICT, "A transfer is open for this patient: cancel it before recording that the patient has gone");
      const endId = await repo.insertRecord(tx, { admissionId: id, patientId: locked.patientId, kind: "ABSCONDED", eventAt: body.noticedAt, staffId: caller.staffId });
      await repo.insertAbscond(tx, endId, body);
      await closeAdviceAndPass(tx, { admissionId: id, kind: "ABSCONDED", staffId: caller.staffId });
      const record = await repo.lockRecord(tx, endId);
      await stopMedicineOrders(tx, { admissionId: id, kind: "ABSCONDED" });
      await cancelPendingOrders(tx, { admissionId: id, encounterId: locked.encounterId, kind: "ABSCONDED", opd });
      await endDietOrder(tx, id);
      await endTheStay(tx, { locked, record, staffId: caller.staffId });
      return { status: 201, resourceId: endId };
    });
    return { replayed: out.replayed, status: out.status, endRecord: await viewOf(tx, out.resourceId, { caller, now }) };
  });
}

// ---- Withdraw (E3, E4)
/** POST /end-records/:id/withdraw { version, reason } -> { endRecord }. A LAMA or a referral before the patient leaves; its review case becomes VOID. */
export async function withdrawEnd({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const admissionId = await repo.admissionOfRecord(tx, id);
    if (!admissionId) throw problems.notFound();
    const kind = (await repo.endRow(tx, id)).kind;
    if (kind !== "LAMA" && kind !== "REFERRED") throw problems.notFound();
    await endRowOr404(tx, admissionId, caller, RECORD_CODE[kind]);
    await lockInWard(tx, admissionId);
    const record = await repo.lockRecord(tx, id);
    requireRecordState(record, { kinds: ["LAMA", "REFERRED"], version: body.version });
    if (!(await repo.doctorMay(tx, { admissionId, userId: caller.userId, permission: RECORD_CODE[record.kind] }))) throw problems.notFound();
    if ((await repo.markWithdrawn(tx, { id, version: body.version, staffId: caller.staffId, reason: body.reason })) !== 1) throw staleRecord();
    await voidReviewCase(tx, { endRecordId: id });
    return { endRecord: await viewOf(tx, id, { caller, now }) };
  });
}

// ---- Patient left after a LAMA or a referral (E3, E4)
/**
 * POST /end-records/:id/departure { version } -> { end, admission, bed, endRecord }. The nurse of the unit (inpatient.departure.record). No gate pass. The medicine orders stop
 * (LAMA or Referred out), orders not started are cancelled, the diet order and the bed stay end, the bed goes to vacant-to-clean, the admission is ENDED. A referral needs its
 * latest summary signed (409 referral_summary_unsigned). 409 end_record_state_changed (withdrawn, left already, or the version moved), conflict (a transfer is open).
 */
export async function recordEndDeparture({ prisma, ctx, caller, id, body, now, opd }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const admissionId = await repo.admissionOfRecord(tx, id);
    if (!admissionId) throw problems.notFound();
    await endRowOr404(tx, admissionId, caller, END.DEPARTURE);
    const locked = await lockInWard(tx, admissionId);
    const record = await repo.lockRecord(tx, id);
    if (!record || !mayRecordDeparture(record.kind, record.status)) {
      if (!record || !["LAMA", "REFERRED"].includes(record.kind)) throw problems.notFound();
      throw staleRecord();
    }
    if (record.version !== body.version) throw staleRecord();
    if (!(await repo.departureMay(tx, { admissionId, userId: caller.userId }))) throw problems.notFound();
    if (await repo.openTransferExists(tx, admissionId)) throw conflict(PROBLEM.CONFLICT, "A transfer is open for this patient: cancel it before the patient leaves");
    if (record.kind === "REFERRED" && !(await repo.latestSummarySigned(tx, admissionId))) {
      throw conflict(PROBLEM.REFERRAL_SUMMARY_UNSIGNED, "Sign the referral summary before the patient leaves");
    }
    // The orders that follow the patient end first (their guards read the open stay's unit and the recorded end), then the diet, the stay, the bed and the admission.
    await stopMedicineOrders(tx, { admissionId, kind: record.kind });
    await cancelPendingOrders(tx, { admissionId, encounterId: locked.encounterId, kind: record.kind, opd });
    await endDietOrder(tx, admissionId);
    const { bed } = await endTheStay(tx, { locked, record, staffId: caller.staffId });
    const joined = await repo.endRow(tx, id);
    return {
      end: { kind: record.kind, endedAt: iso(joined.endedAt), recordedBy: person(joined.endedById, joined.endedByName) },
      admission: { id: admissionId, status: "ENDED" },
      bed,
      endRecord: await viewOf(tx, id, { caller, now }),
    };
  });
}

// ---- The medical superintendent's acknowledgement (E5)
/** POST /end-records/:id/ms-acknowledge { version, note } -> { endRecord }. The record stays ENDED; who and when are the server's. 409 end_record_state_changed when already acknowledged. */
export async function acknowledgeAbsconding({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const admissionId = await repo.admissionOfRecord(tx, id);
    if (!admissionId) throw problems.notFound();
    await endRowOr404(tx, admissionId, caller, END.ACKNOWLEDGE);
    const record = await repo.lockRecord(tx, id);
    if (!record || record.kind !== "ABSCONDED") throw problems.notFound();
    if (record.status !== "ENDED" || record.version !== body.version) throw staleRecord();
    if (!(await repo.wideMay(tx, { userId: caller.userId, permission: END.ACKNOWLEDGE }))) throw problems.notFound();
    if ((await repo.acknowledgeAbscond(tx, { id, staffId: caller.staffId, note: body.note })) !== 1) throw staleRecord();
    return { endRecord: await viewOf(tx, id, { caller, now }) };
  });
}

// ---- Prints (ACCESS rows)
export async function printed(tx, { caller, now }) {
  const [me] = await tx.$queryRaw`SELECT full_name AS "fullName" FROM staff WHERE id = ${caller.staffId}::uuid`;
  return { printedAt: now.toISOString(), printedBy: person(caller.staffId, me?.fullName ?? "Unknown"), layout: "A4" };
}

/** GET /end-records/:id/lama-form/print -> { endRecord, printedAt, printedBy, layout }. A withdrawn LAMA prints nothing (409 end_record_state_changed). */
export async function printLamaForm({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const endRecord = await viewOf(tx, id, { caller, now });
    if (endRecord.kind !== "LAMA") throw problems.notFound();
    if (!holds(caller, END.LAMA) && !holds(caller, END.READ)) throw problems.forbidden();
    if (endRecord.status === "WITHDRAWN") throw staleRecord();
    await recordAccess(tx, "admission", endRecord.admissionId);
    return { endRecord, ...(await printed(tx, { caller, now })) };
  });
}

/** GET /end-records/:id/referral-letter/print -> { endRecord, summary: { head, sections } | null, printedAt, printedBy, layout }: the latest signed referral summary, or null. */
export async function printReferralLetter({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const endRecord = await viewOf(tx, id, { caller, now });
    if (endRecord.kind !== "REFERRED") throw problems.notFound();
    if (!holds(caller, END.REFERRAL) && !holds(caller, END.READ)) throw problems.forbidden();
    if (endRecord.status === "WITHDRAWN") throw staleRecord();
    await recordAccess(tx, "admission", endRecord.admissionId);
    const versions = await dischargeRepo.summaryVersionsOf(tx, endRecord.admissionId);
    const signed = versions.find((v) => v.status === "SIGNED") ?? null;
    return { endRecord, summary: signed ? { head: headOf(signed), sections: signedSections(signed.sections, signed.frozen) } : null, ...(await printed(tx, { caller, now })) };
  });
}
