// Death (slice 25, E6): record the death, sign and amend the certificate of cause of death, relatives informed, the body leaving the ward (which ends the stay), the body
// handover, the registrar report and the proposal that a death was recorded in error. Lock order, as everywhere: Idempotency-Key, admission FOR UPDATE, its encounter, then the
// end record, the orders, the diet order and the bed; a counter last. The guards (HIS33) are the backstop for each rule checked here.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { bodyMayGoTo, REVIEW_KIND_OF_END } from "@his/shared/stay-end-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { markPatientDeceased } from "#modules/patients/index.js";
import { openReviewCase } from "#modules/quality/index.js";
import { holds, iso, lockTimeout, person } from "../../internal/common.js";
import { lockAdmission } from "../../internal/write.js";
import { requireStaff } from "../nursing/observations.service.js";
import { cancelPendingOrders, closeAdviceAndPass, conflict, endDietOrder, endTheStay, lockInWard, refuseIfRecorded, stopMedicineOrders } from "./end-machinery.js";
import * as repo from "./stay-end.repo.js";
import * as death from "./death.repo.js";
import { END, endRowOr404 } from "./stay-end.scope.js";
import { checkTime, fieldProblem, printed, staleRecord, viewOf } from "./stay-ends.service.js";
import "./death.view.js"; // registers the DEATH part of the end record's view

export const DEATH_SCOPE = "inpatient.end.death";
export const CERTIFICATE_SIGN_SCOPE = "inpatient.end.certificate_sign";
export const CERTIFICATE_AMEND_SCOPE = "inpatient.end.certificate_amend";
export const RELATIVES_SCOPE = "inpatient.end.relatives";
export const BODY_LEFT_SCOPE = "inpatient.end.body_left";
export const BODY_HANDOVER_SCOPE = "inpatient.end.body_handover";
export const REGISTRAR_SCOPE = "inpatient.end.registrar";
export const DEATH_VOID_SCOPE = "inpatient.end.death_void";

const LIVE = ["RECORDED", "ENDED"];

/** The death record of an end record id with its admission locked (admission first, then the record), or a 404. Any admission status. */
async function lockedDeath(tx, id, { caller, codes, status = LIVE }) {
  const admissionId = await repo.admissionOfRecord(tx, id);
  if (!admissionId) throw problems.notFound();
  const row = await endRowOr404(tx, admissionId, caller, codes);
  const locked = await lockAdmission(tx, admissionId);
  const record = await repo.lockRecord(tx, id);
  if (!record || record.kind !== "DEATH") throw problems.notFound();
  if (!status.includes(record.status)) throw staleRecord();
  return { admissionId, row, locked, record };
}

// ---- Record death (E6.1)
/**
 * POST /admissions/:id/death (IK) -> { replayed, status: 201, endRecord }. A doctor of the patient. The medico-legal flag turns on from the admission's emergency case (ed_case.is_mlc,
 * never the MLC record) or from the doctor, and never back. In the same transaction: medicine orders stop (Died), the diet order ends, orders not started are cancelled, the live
 * advice is closed and a valid gate pass voided, the patient is marked deceased, future appointments are cancelled and the death review is opened. The admission stays IN_WARD
 * until the body leaves the ward.
 */
export async function recordDeath({ prisma, ctx, idem, caller, id, body, now, opd }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const row = await endRowOr404(tx, id, caller, END.DEATH);
      const locked = await lockInWard(tx, id);
      if (!(await repo.doctorMay(tx, { admissionId: id, userId: caller.userId, permission: END.DEATH }))) throw problems.notFound();
      await refuseIfRecorded(tx, id);
      checkTime(body.timeOfDeath, { wardArrivedAt: row.wardArrivedAt, now });
      const endId = await repo.insertRecord(tx, { admissionId: id, patientId: locked.patientId, kind: "DEATH", eventAt: body.timeOfDeath, staffId: caller.staffId });
      await death.insertDeathDetail(tx, endId, body);
      await closeAdviceAndPass(tx, { admissionId: id, kind: "DEATH", staffId: caller.staffId });
      const record = await repo.lockRecord(tx, endId);
      await stopMedicineOrders(tx, { admissionId: id, kind: "DEATH" });
      await cancelPendingOrders(tx, { admissionId: id, encounterId: locked.encounterId, kind: "DEATH", opd });
      await endDietOrder(tx, id);
      await markPatientDeceased(tx, { patientId: locked.patientId, at: body.timeOfDeath, source: "INPATIENT_DEATH", sourceId: endId });
      await opd.cancelFutureAppointmentsOf(tx, { patientId: locked.patientId, today: hospitalDate(now) });
      const detail = await death.deathOf(tx, endId);
      await openReviewCase(tx, { kind: REVIEW_KIND_OF_END.DEATH, source: { endRecordId: endId }, patientId: locked.patientId, departmentId: locked.departmentId, eventAt: record.eventAt, medicoLegal: detail.medicoLegal });
      return { status: 201, resourceId: endId };
    });
    return { replayed: out.replayed, status: out.status, endRecord: await viewOf(tx, out.resourceId, { caller, now }) };
  });
}

// ---- The certificate (E6.2)
/** POST /end-records/:id/certificate/sign (IK) { version } -> 201 { endRecord }: version 1 states the recorded cause. A second signature is 409 record_signed. */
export async function signCertificate({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { admissionId, record } = await lockedDeath(tx, id, { caller, codes: [END.CERTIFY] });
      if (!(await death.doctorMay(tx, { admissionId, userId: caller.userId, permission: END.CERTIFY }))) throw problems.notFound();
      if (record.version !== body.version) throw staleRecord();
      if ((await death.certificatesOf(tx, id)).length > 0) throw conflict(PROBLEM.RECORD_SIGNED, "The certificate is already signed: amend it as a new version");
      const d = await death.deathOf(tx, id);
      const cause = {
        immediate: { text: d.causeImmediate, interval: d.causeImmediateInterval },
        antecedentB: d.causeB ? { text: d.causeB, interval: d.causeBInterval } : null,
        antecedentC: d.causeC ? { text: d.causeC, interval: d.causeCInterval } : null,
        otherConditions: d.otherConditions,
        mannerOfDeath: d.mannerOfDeath,
      };
      await death.insertCertificate(tx, { endRecordId: id, versionNo: 1, cause, amendmentReason: null, staffId: caller.staffId });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, endRecord: await viewOf(tx, id, { caller, now }) };
  });
}

/** POST /end-records/:id/certificate/amend (IK) { basedOnVersionNo, reason, cause } -> 201 { endRecord }: a new signed version. 409 note_version_stale when the latest version moved. */
export async function amendCertificate({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { admissionId } = await lockedDeath(tx, id, { caller, codes: [END.CERTIFY] });
      if (!(await death.doctorMay(tx, { admissionId, userId: caller.userId, permission: END.CERTIFY }))) throw problems.notFound();
      const versions = await death.certificatesOf(tx, id);
      if (versions.length === 0) throw conflict(PROBLEM.CERTIFICATE_NOT_SIGNED, "Sign the certificate before amending it");
      if (versions[0].versionNo !== body.basedOnVersionNo) throw conflict(PROBLEM.NOTE_VERSION_STALE, "The certificate was amended since you opened it: reload it");
      await death.insertCertificate(tx, { endRecordId: id, versionNo: versions[0].versionNo + 1, cause: body.cause, amendmentReason: body.reason, staffId: caller.staffId });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, endRecord: await viewOf(tx, id, { caller, now }) };
  });
}

/** GET /end-records/:id/certificate/print -> { endRecord, certificate, printedAt, printedBy, layout }. 409 certificate_not_signed before the first signature. Writes an ACCESS row. */
export async function printCertificate({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const endRecord = await viewOf(tx, id, { caller, now });
    if (endRecord.kind !== "DEATH" || !endRecord.death) throw problems.notFound();
    if (!holds(caller, END.CERTIFY) && !holds(caller, END.READ)) throw problems.forbidden();
    const certificate = endRecord.death.certificate.versions[0];
    if (!certificate) throw conflict(PROBLEM.CERTIFICATE_NOT_SIGNED, "The certificate has not been signed yet");
    await recordAccess(tx, "admission", endRecord.admissionId);
    return { endRecord, certificate, ...(await printed(tx, { caller, now })) };
  });
}

// ---- Relatives informed (E6.3)
/** POST /end-records/:id/relatives-informed (IK) -> 201 { endRecord }: a relative who was told, or "No relative known" with a note. Once. By the nurse or the doctor of the patient. */
export async function relativesInformed({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { admissionId, record } = await lockedDeath(tx, id, { caller, codes: [END.RELEASE, END.DEATH] });
      const base = { admissionId, userId: caller.userId };
      const nurse = holds(caller, END.RELEASE) && (await death.nurseMay(tx, base));
      const doctor = holds(caller, END.DEATH) && (await death.doctorMay(tx, { ...base, permission: END.DEATH }));
      if (!nurse && !doctor) throw problems.notFound();
      const d = await death.deathOf(tx, id);
      if (d.relativesRecordedAt) throw staleRecord();
      if (body.informedAt) checkTime(body.informedAt, { wardArrivedAt: record.eventAt, now });
      const informedById = body.informedById ?? caller.staffId;
      if (!(await repo.servingStaff(tx, informedById))) throw fieldProblem("informedById", "Choose a member of staff who is serving");
      if ((await death.setRelativesInformed(tx, { endRecordId: id, b: body, informedById })) !== 1) throw staleRecord();
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, endRecord: await viewOf(tx, id, { caller, now }) };
  });
}

// ---- The body leaves the ward (E6.4) and the handover (E6.5)
const mlcRefusal = () => conflict(PROBLEM.BODY_RELEASE_MLC, "A medico-legal death is handed only to the police");

async function checkHandover(tx, { handover, medicoLegal, now, eventAt }) {
  if (!bodyMayGoTo({ medicoLegal, handedTo: handover.handedTo })) throw mlcRefusal();
  checkTime(handover.handedAt, { wardArrivedAt: eventAt, now });
  if (!(await repo.servingStaff(tx, handover.witnessStaffId))) throw fieldProblem("handover.witnessStaffId", "Choose a member of staff who is serving");
}

/**
 * POST /end-records/:id/body-left (IK) { version, leftAt, destination, handover } -> 201 { endRecord, end, admission, bed }. The nurse of the ward. Ends the stay: the bed goes to
 * vacant-to-clean, the admission is ENDED and the record ENDED. A medico-legal death goes to the mortuary or is handed to the police. A body is never held for dues (SE8).
 */
export async function bodyLeft({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const admissionId = await repo.admissionOfRecord(tx, id);
      if (!admissionId) throw problems.notFound();
      await endRowOr404(tx, admissionId, caller, END.RELEASE);
      const locked = await lockInWard(tx, admissionId);
      const record = await repo.lockRecord(tx, id);
      if (!record || record.kind !== "DEATH") throw problems.notFound();
      if (!(await death.nurseMay(tx, { admissionId, userId: caller.userId }))) throw problems.notFound();
      if (record.status !== "RECORDED" || record.version !== body.version) throw staleRecord();
      const d = await death.deathOf(tx, id);
      if (new Date(body.leftAt) < new Date(record.eventAt)) throw fieldProblem("leftAt", "The body cannot leave the ward before the time of death");
      const row = await repo.endRow(tx, id);
      checkTime(body.leftAt, { wardArrivedAt: row.wardArrivedAt, now });
      if (body.handover) await checkHandover(tx, { handover: body.handover, medicoLegal: d.medicoLegal, now, eventAt: record.eventAt });
      if (await repo.openTransferExists(tx, admissionId)) throw conflict(PROBLEM.CONFLICT, "A transfer is open for this patient: cancel it before the body leaves the ward");
      if ((await death.setBodyLeft(tx, { endRecordId: id, leftAt: body.leftAt, destination: body.destination, staffId: caller.staffId })) !== 1) throw staleRecord();
      if (body.handover) await death.insertHandover(tx, { endRecordId: id, h: body.handover, staffId: caller.staffId });
      await endTheStay(tx, { locked, record, staffId: caller.staffId });
      return { status: 201, resourceId: id };
    });
    const endRecord = await viewOf(tx, id, { caller, now });
    const joined = await repo.endRow(tx, id);
    const admissionId = await repo.admissionOfRecord(tx, id);
    return {
      replayed: out.replayed,
      status: out.status,
      endRecord,
      end: { kind: "DEATH", endedAt: iso(joined.endedAt), recordedBy: person(joined.endedById, joined.endedByName) },
      admission: { id: admissionId, status: "ENDED" },
      bed: endRecord.bed ? { id: endRecord.bed.id, code: endRecord.bed.code, state: "VACANT_DIRTY" } : null,
    };
  });
}

/** POST /end-records/:id/body-handover (IK) { version, handover } -> 201 { endRecord }: from the mortuary, after the body left the ward. Once. A medico-legal death only to the police. */
export async function bodyHandover({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { admissionId, record } = await lockedDeath(tx, id, { caller, codes: [END.RELEASE], status: ["ENDED"] });
      if (!(await death.nurseMay(tx, { admissionId, userId: caller.userId }))) throw problems.notFound();
      if (record.version !== body.version) throw staleRecord();
      const d = await death.deathOf(tx, id);
      if (!d.bodyLeftAt || (await death.handoverOf(tx, id))) throw staleRecord();
      await checkHandover(tx, { handover: body.handover, medicoLegal: d.medicoLegal, now, eventAt: record.eventAt });
      await death.insertHandover(tx, { endRecordId: id, h: body.handover, staffId: caller.staffId });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, endRecord: await viewOf(tx, id, { caller, now }) };
  });
}

// ---- The registrar report (E6.6)
/** POST /end-records/:id/registrar-report (IK) { version, reportedOn, registrationReference, certificateCopySent } -> 201 { endRecord }. Once; the medical records officer. */
export async function registrarReport({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { record } = await lockedDeath(tx, id, { caller, codes: [END.REGISTRAR, END.READ] });
      if (!(await death.registrarMay(tx, caller.userId))) throw problems.notFound();
      if (record.version !== body.version) throw staleRecord();
      if (await death.registrationOf(tx, id)) throw conflict(PROBLEM.REGISTRAR_REPORT_EXISTS, "The registrar report is already recorded");
      if (body.reportedOn > hospitalDate(now)) throw fieldProblem("reportedOn", "The report cannot be dated in the future");
      if (body.reportedOn < hospitalDate(record.eventAt)) throw fieldProblem("reportedOn", "The report cannot be dated before the day of the death");
      await death.insertRegistration(tx, { endRecordId: id, b: body, staffId: caller.staffId });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, endRecord: await viewOf(tx, id, { caller, now }) };
  });
}

// ---- A death recorded in error (E6, SE16)
/**
 * POST /end-records/:id/death-void (IK) { version, reason } -> 201 { approvalRequest }. A treating doctor or the head of department, before the body leaves the ward
 * (409 death_void_too_late); one proposal waits at a time (409 death_void_pending). The medical superintendent decides in Approvals (kind inpatient.death_void).
 */
export async function proposeDeathVoid({ prisma, ctx, idem, caller, id, body, now, approvals }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const admissionId = await repo.admissionOfRecord(tx, id);
      if (!admissionId) throw problems.notFound();
      const row = await endRowOr404(tx, admissionId, caller, END.VOID_PROPOSE);
      const locked = await lockAdmission(tx, admissionId);
      const record = await repo.lockRecord(tx, id);
      if (!record || record.kind !== "DEATH") throw problems.notFound();
      if (!(await death.doctorMay(tx, { admissionId, userId: caller.userId, permission: END.VOID_PROPOSE }))) throw problems.notFound();
      if (record.status === "ENDED" || locked.status !== "IN_WARD") throw conflict(PROBLEM.DEATH_VOID_TOO_LATE, "The body has left the ward: a death can no longer be voided here");
      if (record.status !== "RECORDED" || record.version !== body.version) throw staleRecord();
      const pending = await death.pendingVoidProposal(tx, id);
      if (pending) throw new HttpProblem(409, PROBLEM.DEATH_VOID_PENDING, "A correction of this death already waits for the medical superintendent", { approvalRequestId: pending.approvalRequestId });
      const proposalId = await death.insertVoidProposal(tx, { endRecordId: id, reason: body.reason, staffId: caller.staffId });
      const req = await approvals.requestApproval(tx, { kind: "inpatient.death_void", subjectId: proposalId, summary: `Death recorded in error (${row.admissionNo})` });
      return { status: 201, resourceId: req.id };
    });
    return { replayed: out.replayed, status: out.status, approvalRequestId: out.resourceId, now };
  });
}
