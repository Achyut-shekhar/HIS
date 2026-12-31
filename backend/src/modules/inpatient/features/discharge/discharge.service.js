// Planned discharge, the clinical part (slice 24, D2 to D4): the advice, the discharge summary in versions, the two clearances, and the Discharge tab that
// shows them. Lock order: Idempotency-Key, admission FOR UPDATE, encounter FOR UPDATE. The guards (HIS32) and the partial unique indexes are the
// backstop for each rule checked here. Gate pass, final bill and departure belong to the other parts of the slice and join through `extras`.
import { adviceClock, CLEARANCE_KINDS, clearanceBlockText, expectedDepartureProblem, EXPECTED_DEPARTURE_PROBLEM_TEXT, FOLLOW_UP_PROBLEM_TEXT, followUpDateProblem, mayProposeSign, SUMMARY_BLOCK_TEXT, summarySignProblems } from "@his/shared/discharge-rules";
import { hospitalDate } from "@his/shared/dates";
import { deviceLabel } from "@his/shared/icu-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { holds, iso, lockTimeout, patientView as patientViewOf, person } from "../../internal/common.js";
import { notInWard } from "../../internal/ward-care.js";
import { lockAdmission } from "../../internal/write.js";
import { requireStaff } from "../nursing/observations.service.js";
import { DISCHARGE, dischargeRowOr404 } from "./discharge.scope.js";
import { gatePassReadiness, finalBillReadiness, NO_BILL_FACTS } from "./discharge.readiness.js";
import { draftSections, frozenOf, headOf, medicineLinesFromOrders, serverParts, signedSections, typedOf } from "./summary.sections.js";
import { recordedEndNeedsSummary } from "../../internal/stay-end-reads.js";
import * as repo from "./discharge.repo.js";

export const ADVICE_SCOPE = "inpatient.discharge.advice";
export const SUMMARY_SCOPE = "inpatient.discharge.summary";
export const CLEARANCE_SCOPE = "inpatient.discharge.clearance";

const conflict = (code, title, extra = {}) => new HttpProblem(409, code, title, extra);
const stale = () => conflict(PROBLEM.NOTE_VERSION_STALE, "Someone changed this since you opened it: reload and try again");

/**
 * The admission locked for a write: visible under `code` (404 otherwise), locked FOR UPDATE with its encounter, and IN_WARD (409 admission_not_in_ward).
 * Returns { row, locked }.
 */
async function lockedDischarge(tx, id, caller, code) {
  const row = await dischargeRowOr404(tx, id, caller, code);
  const locked = await lockAdmission(tx, id);
  if (!locked) throw problems.notFound();
  if (locked.status !== "IN_WARD") throw notInWard(locked.status);
  await tx.$queryRaw`SELECT 1 FROM encounter WHERE id = ${locked.encounterId}::uuid FOR UPDATE`;
  return { row, locked };
}

/** The doctor's rule of the database (ipd_doctor_may) for the permission: a 404 instead of a guard error. */
async function requireDoctor(tx, caller, id, code) {
  if (!(await repo.mayDraftOrSign(tx, { admissionId: id, userId: caller.userId, permission: code }))) throw problems.notFound();
}

// ---- Views
async function adviceView(db, r) {
  const ids = [...new Set(r.changes.map((c) => c.byStaffId))];
  const names = await repo.staffNames(db, ids);
  return toAdvice(r, names);
}
function toAdvice(r, names) {
  return {
    id: r.id,
    version: r.version,
    admissionId: r.admissionId,
    status: r.status,
    adviceAt: iso(r.adviceAt),
    expectedDepartureAt: iso(r.expectedDepartureAt),
    note: r.note,
    advisedBy: person(r.advisedById, r.advisedByName),
    withdrawal: r.status === "WITHDRAWN" ? { at: iso(r.withdrawnAt), by: person(r.withdrawnById, r.withdrawnByName), reason: r.withdrawReason } : null,
    changes: r.changes.map((c) => ({
      at: new Date(c.at).toISOString(),
      by: person(c.byStaffId, names.get(c.byStaffId) ?? "Unknown"),
      previousExpectedDepartureAt: new Date(c.previousExpectedDepartureAt).toISOString(),
      reason: c.reason ?? null,
    })),
  };
}
function toClearance(r) {
  return {
    id: r.id,
    version: r.version,
    kind: r.kind,
    admissionId: r.admissionId,
    recordedBy: person(r.recordedById, r.recordedByName),
    recordedAt: iso(r.recordedAt),
    ticks: r.kind === "NURSING" ? r.ticks : null,
    undone: r.undoneAt ? { at: iso(r.undoneAt), by: person(r.undoneById, r.undoneByName), reason: r.undoReason } : null,
  };
}

// ---- The Discharge tab
/**
 * GET /admissions/:id/discharge. `extras(tx, row, { caller, now })` is the gate pass, final bill and departure part: it returns
 * { bill (billing's readiness facts), gatePass, end, youCan: { issueGatePass, recordDeparture } }; without it there is none yet.
 */
export async function getDischarge({ prisma, ctx, caller, id, now, extras = null }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await dischargeRowOr404(tx, id, caller, DISCHARGE.READ);
    await recordAccess(tx, "admission", id);
    return { ...(await tabOf(tx, row, { caller, now, extras })) };
  });
}

export async function tabOf(tx, row, { caller, now, extras }) {
  const today = hospitalDate(now);
  const inWard = row.status === "IN_WARD";
  const [adviceRows, versionRows, clearanceRows, devices, returnsPending, labels, ex] = await Promise.all([
    repo.adviceOf(tx, row.id),
    repo.summaryVersionsOf(tx, row.id),
    repo.clearancesOf(tx, row.id),
    repo.devicesInPlace(tx, row.id),
    repo.pendingReturns(tx, row.id),
    repo.openLabels(tx, row.id),
    extras ? extras(tx, row, { caller, now }) : Promise.resolve(null),
  ]);
  const names = await repo.staffNames(tx, [...new Set(adviceRows.flatMap((a) => a.changes.map((c) => c.byStaffId)))]);
  const advices = adviceRows.map((a) => toAdvice(a, names));
  const advice = advices.find((a) => a.status === "LIVE") ?? null;
  const clearances = clearanceRows.map(toClearance);
  const live = (kind) => clearances.find((c) => c.kind === kind && c.undone === null) ?? null;
  const nursing = live("NURSING");
  const pharmacy = live("PHARMACY");
  const latest = versionRows[0] ?? null;
  const latestSigned = versionRows.find((v) => v.status === "SIGNED") ?? null;
  const draftRow = latest && latest.status === "DRAFT" ? latest : null;
  const gate = ex?.gatePass ?? null;
  const gateIssued = gate !== null && (gate.status === "VALID" || gate.status === "USED");
  const end = ex?.end ?? null;

  const expectedAt = advice?.expectedDepartureAt ?? null;
  const summary =
    versionRows.length === 0
      ? null
      : {
          latestVersion: headOf(latest),
          latestSigned: latestSigned ? headOf(latestSigned) : null,
          versions: versionRows.map(headOf),
          draft: draftRow ? await draftSections(tx, row, draftRow.sections, { today, expectedAt }) : null,
          signed: latestSigned ? signedSections(latestSigned.sections, latestSigned.frozen) : null,
        };

  const [mayAdvise, mayWrite, maySign, mayNurse, mayPharmacy] = await Promise.all([
    inWard && caller.userId && holdsAt(caller, row, DISCHARGE.ADVISE) ? repo.mayDraftOrSign(tx, { admissionId: row.id, userId: caller.userId, permission: DISCHARGE.ADVISE }) : false,
    inWard && holdsAt(caller, row, DISCHARGE.WRITE) ? repo.mayDraftOrSign(tx, { admissionId: row.id, userId: caller.userId, permission: DISCHARGE.WRITE }) : false,
    inWard && holdsAt(caller, row, DISCHARGE.SIGN) ? repo.mayDraftOrSign(tx, { admissionId: row.id, userId: caller.userId, permission: "sign" }) : false,
    inWard && holdsAt(caller, row, DISCHARGE.NURSING) ? repo.nurseMay(tx, { admissionId: row.id, userId: caller.userId, permission: DISCHARGE.NURSING }) : false,
    inWard && holdsAt(caller, row, DISCHARGE.PHARMACY) ? repo.pharmacistMay(tx, { userId: caller.userId, permission: DISCHARGE.PHARMACY }) : false,
  ]);
  const holdsSign = holds(caller, DISCHARGE.SIGN);
  const signerOk = mayProposeSign({ holdsSign, isConsultant: maySign, isHeadOfDepartment: maySign });

  const billFacts = ex?.bill ?? NO_BILL_FACTS;
  const finalReasons = inWard ? await finalBillReadiness(tx, row, now) : [];
  const gateReasons = inWard
    ? await gatePassReadiness(tx, row, { bill: billFacts, summarySigned: latestSigned !== null, nursingCleared: nursing !== null, pharmacyCleared: pharmacy !== null, hasLiveAdvice: advice !== null })
    : [];
  const clock = advice ? adviceClock(advice.adviceAt, end?.endedAt ?? now) : null;
  const bed = row.bedId ? { id: row.bedId, code: row.bedCode, unitId: row.bedUnitId, unitName: row.bedUnitName } : null;

  return {
    admissionId: row.id,
    ipNo: row.admissionNo,
    status: row.status,
    patient: (({ id: pid, uhid, fullName, sex, ageText, ageYears }) => ({ id: pid, uhid, fullName, sex, ageText, ageYears }))(patientViewOf(row, today)),
    department: { id: row.departmentId, name: row.departmentName },
    consultant: person(row.consultantStaffId, row.consultantName),
    bed,
    ward: row.bedUnitId ? { id: row.bedUnitId, name: row.bedUnitName } : null,
    advice,
    adviceHistory: advices.filter((a) => a.status !== "LIVE"),
    clock,
    summary,
    clearances: { nursing, pharmacy },
    clearanceHistory: clearances.filter((c) => c.undone !== null),
    devicesActive: devices.map((d) => ({ id: d.id, label: deviceLabel(d) })),
    returnsPending,
    openLabels: labels,
    readiness: { finalBill: { ready: finalReasons.length === 0, reasons: finalReasons }, gatePass: { ready: gateReasons.length === 0, reasons: gateReasons } },
    gatePass: gate,
    end,
    youCan: {
      advise: mayAdvise && advice === null,
      change: mayAdvise && advice !== null,
      withdraw: mayAdvise && advice !== null && !gateIssued,
      writeSummary: mayWrite && (draftRow !== null || versionRows.length === 0),
      signSummary: signerOk && draftRow !== null,
      amend: mayWrite && latestSigned !== null && latest.status === "SIGNED",
      print: latestSigned !== null,
      recordNursingClearance: mayNurse && advice !== null && nursing === null && !gateIssued,
      recordPharmacyClearance: mayPharmacy && advice !== null && pharmacy === null && !gateIssued,
      undoNursingClearance: mayNurse && nursing !== null && !gateIssued,
      undoPharmacyClearance: mayPharmacy && pharmacy !== null && !gateIssued,
      issueGatePass: ex?.youCan?.issueGatePass === true,
      recordDeparture: ex?.youCan?.recordDeparture === true,
    },
  };
}

/** Whether the caller holds the permission with a scope that reaches the admission row (the tab's own buttons; the guard is asked next). */
function holdsAt(caller, row, code) {
  const scope = caller.perms?.get(code);
  if (!scope) return false;
  return scope.all || (row.bedUnitId !== null && scope.units.has(row.bedUnitId));
}

// ---- Advice (D2)
const expectedInvalid = (reason) => problems.validation([{ field: "expectedDepartureAt", message: EXPECTED_DEPARTURE_PROBLEM_TEXT[reason] }]);

/** POST /admissions/:id/discharge-advice (IK) -> { replayed, status, advice }. 409 advice_already_live { adviceId }; 422 validation_failed on expectedDepartureAt. */
export async function adviseDischarge({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { locked } = await lockedDischarge(tx, id, caller, DISCHARGE.ADVISE);
      await requireDoctor(tx, caller, id, DISCHARGE.ADVISE);
      const live = await repo.liveAdviceId(tx, id);
      if (live) throw conflict(PROBLEM.ADVICE_ALREADY_LIVE, "Discharge is already advised for this patient", { adviceId: live });
      const problem = expectedDepartureProblem(body.expectedDepartureAt, now);
      if (problem) throw expectedInvalid(problem);
      const adviceId = await repo.insertAdvice(tx, { admissionId: id, patientId: locked.patientId, staffId: caller.staffId, expectedDepartureAt: body.expectedDepartureAt, note: body.note });
      return { status: 201, resourceId: adviceId };
    });
    if (out.replayed) await recordAccess(tx, "admission", id);
    return { replayed: out.replayed, status: out.status, advice: await adviceView(tx, await repo.adviceRow(tx, out.resourceId)) };
  });
}

/** The advice and its admission locked: 404 outside the caller's scope. */
async function lockedAdvice(tx, caller, adviceId) {
  const admissionId = await repo.admissionOfAdvice(tx, adviceId);
  if (!admissionId) throw problems.notFound();
  await lockedDischarge(tx, admissionId, caller, DISCHARGE.ADVISE);
  await requireDoctor(tx, caller, admissionId, DISCHARGE.ADVISE);
  const a = await repo.adviceRow(tx, adviceId); // read again under the admission lock
  return { admissionId, advice: a };
}

/** POST /discharge-advice/:id/change { version, expectedDepartureAt, reason } -> { advice } (the same live advice; adviceAt does not move). */
export async function changeExpectedDeparture({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const { advice: a } = await lockedAdvice(tx, caller, id);
    if (a.status !== "LIVE") throw conflict(PROBLEM.DISCHARGE_NOT_ADVISED, "This advice was withdrawn");
    if (a.version !== body.version) throw stale();
    const problem = expectedDepartureProblem(body.expectedDepartureAt, now);
    if (problem) throw expectedInvalid(problem);
    if (new Date(body.expectedDepartureAt).getTime() === new Date(a.expectedDepartureAt).getTime()) throw problems.validation([{ field: "expectedDepartureAt", message: "Enter a different time" }]);
    const changes = [...a.changes, { at: now.toISOString(), byStaffId: caller.staffId, previousExpectedDepartureAt: new Date(a.expectedDepartureAt).toISOString(), reason: body.reason }];
    if ((await repo.changeExpected(tx, { id, version: body.version, expectedDepartureAt: body.expectedDepartureAt, changes })) !== 1) throw stale();
    return { advice: await adviceView(tx, await repo.adviceRow(tx, id)) };
  });
}

/** POST /discharge-advice/:id/withdraw { version, reason } -> { advice }. 409 gate_pass_exists while a gate pass is issued. */
export async function withdrawDischargeAdvice({ prisma, ctx, caller, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const { admissionId, advice: a } = await lockedAdvice(tx, caller, id);
    if (a.status !== "LIVE") throw conflict(PROBLEM.DISCHARGE_NOT_ADVISED, "This advice was withdrawn already");
    if (a.version !== body.version) throw stale();
    if (await repo.gatePassIssued(tx, admissionId)) throw conflict(PROBLEM.GATE_PASS_EXISTS, "The gate pass is issued: the advice can no longer be withdrawn");
    if ((await repo.withdrawAdvice(tx, { id, version: body.version, staffId: caller.staffId, reason: body.reason })) !== 1) throw stale();
    return { advice: await adviceView(tx, await repo.adviceRow(tx, id)) };
  });
}

// ---- Summary (D3)
/** The typed part checked against what the server knows: the follow-up date, the ticked reports, the follow-up department and doctor. */
async function validateTyped(tx, row, typed, { now }) {
  const errors = [];
  if (typed.followUpDate !== null) {
    const p = followUpDateProblem(typed.followUpDate, hospitalDate(now));
    if (p) errors.push({ field: "followUpDate", message: FOLLOW_UP_PROBLEM_TEXT[p] });
  }
  if (typed.followUpDepartmentId !== null && (await repo.departmentName(tx, typed.followUpDepartmentId)) === null) errors.push({ field: "followUpDepartmentId", message: "Choose a department" });
  if (typed.followUpDoctorId !== null && !(await repo.staffRow(tx, typed.followUpDoctorId))) errors.push({ field: "followUpDoctorId", message: "Choose a doctor" });
  if (typed.includedResults.length > 0) {
    const have = new Set((await repo.releasedReports(tx, row.encounterId)).map((r) => `${r.kind}:${r.reportId}`));
    if (typed.includedResults.some((r) => !have.has(`${r.kind}:${r.reportId}`))) errors.push({ field: "includedResults", message: "Tick only the released results of this admission" });
  }
  if (errors.length > 0) throw problems.validation(errors);
}

const expectedOf = async (tx, admissionId) => (await repo.adviceOf(tx, admissionId)).find((a) => a.status === "LIVE")?.expectedDepartureAt ?? null;

async function versionView(tx, row, v, { now }) {
  const today = hospitalDate(now);
  const sections = v.status === "SIGNED" ? signedSections(v.sections, v.frozen) : await draftSections(tx, row, v.sections, { today, expectedAt: await expectedOf(tx, row.id) });
  return { summary: { head: headOf(v), sections } };
}

/** POST /admissions/:id/discharge-summary (IK) -> { replayed, status, summary }. 409 summary_draft_open when a summary exists. */
export async function startSummary({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { row, locked } = await lockedDischarge(tx, id, caller, DISCHARGE.WRITE);
      await requireDoctor(tx, caller, id, DISCHARGE.WRITE);
      if ((await repo.summaryVersionsOf(tx, id)).length > 0) throw conflict(PROBLEM.SUMMARY_DRAFT_OPEN, "This admission has a discharge summary already: open it, or amend the signed one");
      await validateTyped(tx, row, body.sections, { now });
      const versionId = await repo.insertSummary(tx, { admissionId: id, patientId: locked.patientId, staffId: caller.staffId, versionNo: 1, sections: body.sections, basedOnVersionNo: null, amendmentReason: null });
      return { status: 201, resourceId: versionId };
    });
    const row = await dischargeRowOr404(tx, id, caller, DISCHARGE.WRITE);
    if (out.replayed) await recordAccess(tx, "admission", id);
    return { replayed: out.replayed, status: out.status, ...(await versionView(tx, row, await repo.summaryRow(tx, out.resourceId), { now })) };
  });
}

/** The version's admission locked, the version read again under the lock: 404 outside the caller's scope. */
async function lockedVersion(tx, caller, versionId, code) {
  const admissionId = await repo.admissionOfSummary(tx, versionId);
  if (!admissionId) throw problems.notFound();
  const l = await lockedDischarge(tx, admissionId, caller, code);
  return { ...l, version: await repo.summaryRow(tx, versionId) };
}

/** PUT /discharge-summary-versions/:id { version, sections } -> { summary }. 409 record_signed, note_version_stale. */
export async function saveSummary({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const admissionId = await repo.admissionOfSummary(tx, id);
    if (!admissionId) throw problems.notFound();
    // A signed version is frozen whatever the admission's state: say so before the ward state.
    const probe = await dischargeRowOr404(tx, admissionId, caller, DISCHARGE.WRITE);
    const pre = await repo.summaryRow(tx, id);
    if (pre.status === "SIGNED") throw conflict(PROBLEM.RECORD_SIGNED, "This summary version is signed and frozen: amend it as a new version");
    const { row, version } = await lockedVersion(tx, caller, id, DISCHARGE.WRITE);
    await requireDoctor(tx, caller, row.id, DISCHARGE.WRITE);
    if (version.status === "SIGNED") throw conflict(PROBLEM.RECORD_SIGNED, "This summary version is signed and frozen: amend it as a new version");
    if (version.version !== body.version) throw stale();
    await validateTyped(tx, probe, body.sections, { now });
    if ((await repo.saveSummary(tx, { id, version: body.version, sections: body.sections })) !== 1) throw stale();
    return versionView(tx, row, await repo.summaryRow(tx, id), { now });
  });
}

/** POST /discharge-summary-versions/:id/sign { version } -> { summary }. 403 summary_signer_only, 409 summary_not_signable { reasons }, record_signed, note_version_stale. */
export async function signSummary({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const admissionId = await repo.admissionOfSummary(tx, id);
    if (!admissionId) throw problems.notFound();
    await dischargeRowOr404(tx, admissionId, caller, DISCHARGE.SIGN);
    const pre = await repo.summaryRow(tx, id);
    if (pre.status === "SIGNED") throw conflict(PROBLEM.RECORD_SIGNED, "This summary version is signed already");
    const { row, version } = await lockedVersion(tx, caller, id, DISCHARGE.SIGN);
    if (version.status === "SIGNED") throw conflict(PROBLEM.RECORD_SIGNED, "This summary version is signed already");
    // The consultant or the department's head signs (DC1): holding the permission is not enough.
    const isSigner = await repo.mayDraftOrSign(tx, { admissionId: row.id, userId: caller.userId, permission: "sign" });
    if (!mayProposeSign({ holdsSign: holds(caller, DISCHARGE.SIGN), isConsultant: isSigner, isHeadOfDepartment: isSigner })) {
      throw new HttpProblem(403, PROBLEM.SUMMARY_SIGNER_ONLY, "Only the admission's consultant or the head of its department signs the discharge summary");
    }
    if (version.version !== body.version) throw stale();
    const typed = typedOf(version.sections);
    const reasons = summarySignProblems({ finalDiagnoses: typed.finalDiagnoses, course: typed.course, condition: typed.condition, hasLiveAdvice: (await repo.liveAdviceId(tx, row.id)) !== null || (await recordedEndNeedsSummary(tx, row.id)), isDraft: true }); // slice 25: a LAMA, referral or death recorded stands in for the advice
    if (reasons.length > 0) throw conflict(PROBLEM.SUMMARY_NOT_SIGNABLE, "The summary is not ready to sign", { reasons: reasons.map((r) => ({ code: r.code, text: SUMMARY_BLOCK_TEXT[r.code] })) });
    await validateTyped(tx, row, typed, { now });
    const frozen = await frozenOf(tx, row, version.sections, { today: hospitalDate(now), expectedAt: await expectedOf(tx, row.id) });
    if ((await repo.signSummary(tx, { id, version: body.version, staffId: caller.staffId, frozen })) !== 1) throw stale();
    return versionView(tx, row, await repo.summaryRow(tx, id), { now });
  });
}

/** POST /admissions/:id/discharge-summary/amend (IK) { basedOnVersionNo, reason } -> { replayed, status, summary } (a new DRAFT copied from the latest signed version). */
export async function amendSummary({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { locked } = await lockedDischarge(tx, id, caller, DISCHARGE.WRITE);
      await requireDoctor(tx, caller, id, DISCHARGE.WRITE);
      const versions = await repo.summaryVersionsOf(tx, id);
      if (versions.length === 0) throw problems.notFound();
      if (versions[0].status === "DRAFT") throw conflict(PROBLEM.SUMMARY_DRAFT_OPEN, "A draft is open already: save or sign it");
      if (versions[0].versionNo !== body.basedOnVersionNo) throw stale();
      const versionId = await repo.insertSummary(tx, {
        admissionId: id,
        patientId: locked.patientId,
        staffId: caller.staffId,
        versionNo: versions[0].versionNo + 1,
        sections: versions[0].sections,
        basedOnVersionNo: versions[0].versionNo,
        amendmentReason: body.reason,
      });
      return { status: 201, resourceId: versionId };
    });
    const row = await dischargeRowOr404(tx, id, caller, DISCHARGE.WRITE);
    if (out.replayed) await recordAccess(tx, "admission", id);
    return { replayed: out.replayed, status: out.status, ...(await versionView(tx, row, await repo.summaryRow(tx, out.resourceId), { now })) };
  });
}

/** GET /admissions/:id/discharge-summary/suggestions -> the server-listed parts and "Fill from current orders". */
export async function summarySuggestions({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await dischargeRowOr404(tx, id, caller, DISCHARGE.WRITE);
    await recordAccess(tx, "admission", id);
    const s = await serverParts(tx, row, { today: hospitalDate(now), expectedAt: await expectedOf(tx, id) });
    return { admissionId: id, provisionalDiagnosis: s.provisional, otCases: s.otCases, availableResults: s.available, medicineLines: await medicineLinesFromOrders(tx, id), allergies: s.allergies };
  });
}

/** GET /discharge-summary-versions/:id (and /print for a signed one) -> { summary } (writes an ACCESS row). */
export async function getSummaryVersion({ prisma, ctx, caller, id, now, print = false }) {
  return withTx(prisma, ctx, async (tx) => {
    const admissionId = await repo.admissionOfSummary(tx, id);
    if (!admissionId) throw problems.notFound();
    const row = await dischargeRowOr404(tx, admissionId, caller, DISCHARGE.READ);
    const v = await repo.summaryRow(tx, id);
    if (print && v.status !== "SIGNED") throw conflict(PROBLEM.SUMMARY_NOT_SIGNED, "Only a signed summary version is printed");
    await recordAccess(tx, "admission", admissionId);
    const view = await versionView(tx, row, v, { now });
    if (!print) return view;
    const [me] = await tx.$queryRaw`SELECT full_name AS "fullName" FROM staff WHERE id = ${caller.staffId}::uuid`;
    return { ...view, printedAt: now.toISOString(), printedBy: person(caller.staffId, me?.fullName ?? "Unknown"), layout: "A4" };
  });
}

// ---- Clearances (D4)
const reasonList = (reasons) => reasons.map((r) => ({ code: r.code, text: r.text }));

async function recordClearance({ prisma, ctx, idem, caller, id, kind, ticks }) {
  const code = kind === "NURSING" ? DISCHARGE.NURSING : DISCHARGE.PHARMACY;
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { locked } = await lockedDischarge(tx, id, caller, code);
      const may = kind === "NURSING" ? await repo.nurseMay(tx, { admissionId: id, userId: caller.userId, permission: code }) : await repo.pharmacistMay(tx, { userId: caller.userId, permission: code });
      if (!may) throw problems.notFound();
      if ((await repo.liveAdviceId(tx, id)) === null) throw conflict(PROBLEM.DISCHARGE_NOT_ADVISED, clearanceBlockText("NO_LIVE_ADVICE"));
      if (await repo.gatePassIssued(tx, id)) throw conflict(PROBLEM.GATE_PASS_EXISTS, "The gate pass is issued: clearances no longer change");
      if (await repo.liveClearanceId(tx, id, kind)) throw conflict(PROBLEM.CLEARANCE_EXISTS, clearanceBlockText("ALREADY_RECORDED"));
      if (kind === "NURSING") {
        const devices = await repo.devicesInPlace(tx, id);
        if (devices.length > 0) {
          const reasons = devices.map((d) => ({ code: "DEVICE_ACTIVE", text: clearanceBlockText("DEVICE_ACTIVE", { device: deviceLabel(d) }) }));
          throw conflict(PROBLEM.CLEARANCE_BLOCKED, reasons[0].text, { reasons: reasonList(reasons) });
        }
      } else if ((await repo.pendingReturns(tx, id)) > 0) {
        const reasons = [{ code: "RETURN_PENDING", text: clearanceBlockText("RETURN_PENDING") }];
        throw conflict(PROBLEM.CLEARANCE_BLOCKED, reasons[0].text, { reasons });
      }
      const clearanceId = await repo.insertClearance(tx, { admissionId: id, patientId: locked.patientId, staffId: caller.staffId, kind, ticks });
      return { status: 201, resourceId: clearanceId };
    });
    return { replayed: out.replayed, status: out.status, clearance: toClearance(await repo.clearanceRow(tx, out.resourceId)) };
  });
}
export const recordNursingClearance = (a) => recordClearance({ ...a, kind: "NURSING", ticks: { linesAndDevicesRemoved: true, belongingsHandedOver: true, medicinesSentBack: true } });
export const recordPharmacyClearance = (a) => recordClearance({ ...a, kind: "PHARMACY", ticks: null });

/** POST /discharge-clearances/:id/undo { version, reason } -> { clearance }: the permission that recorded it; not after the gate pass. */
export async function undoClearance({ prisma, ctx, caller, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const found = await repo.admissionOfClearance(tx, id);
    if (!found || !CLEARANCE_KINDS.includes(found.kind)) throw problems.notFound();
    const code = found.kind === "NURSING" ? DISCHARGE.NURSING : DISCHARGE.PHARMACY;
    await lockedDischarge(tx, found.id, caller, code);
    const may = found.kind === "NURSING" ? await repo.nurseMay(tx, { admissionId: found.id, userId: caller.userId, permission: code }) : await repo.pharmacistMay(tx, { userId: caller.userId, permission: code });
    if (!may) throw problems.notFound();
    const c = await repo.clearanceRow(tx, id); // read again under the admission lock
    if (c.undoneAt !== null) throw conflict(PROBLEM.CONFLICT, "This clearance was undone already");
    if (c.version !== body.version) throw stale();
    if (await repo.gatePassIssued(tx, found.id)) throw conflict(PROBLEM.GATE_PASS_EXISTS, "The gate pass is issued: a clearance can no longer be undone");
    if ((await repo.undoClearance(tx, { id, version: body.version, staffId: caller.staffId, reason: body.reason })) !== 1) throw stale();
    return { clearance: toClearance(await repo.clearanceRow(tx, id)) };
  });
}
