// Planned discharge, the gate pass, the end of the stay and the Discharges board (slice 24, D8, D9, D11).
// Lock order, as everywhere: Idempotency-Key, admission FOR UPDATE, its encounter, then the rows the write changes (orders, diet, the bed); a counter last.
// The guards (HIS32) are the backstop for each rule checked here.
import {
  adviceClock,
  DEPARTURE_STOP_REASON,
  DISCHARGE_NUMBER_SERIES,
  dischargeNumber,
  gatePassReasons,
  GATE_PASS_REFUSAL_TEXT,
  GATE_PASS_VOID_TEXT,
} from "@his/shared/discharge-rules";
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { billFactsOf } from "#modules/billing/index.js";
import { holds, iso, lockTimeout, patientView as patientViewOf, person, scopeOf } from "../../internal/common.js";
import { CARE, notInWard } from "../../internal/ward-care.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM, departmentOfStaff } from "../../internal/views.js";
import { lockAdmission, lockBed, moveAdmission, moveBed, moveEncounter } from "../../internal/write.js";
import * as writes from "../../internal/departure-writes.js";
import { requireStaff } from "../nursing/observations.service.js";
import { dischargeFactsForBilling } from "./discharge.billing-facts.js";
import { DISCHARGE, dischargeRowOr404, dischargeVisible, withLastBed } from "./discharge.scope.js";
import * as repo from "./gate-pass.repo.js";
import { gatePassIssued } from "./discharge.repo.js";

export const GATE_PASS_SCOPE = "inpatient.gate_pass";
export const DEPARTURE_SCOPE = "inpatient.departure";

const conflict = (code, title, extra = {}) => new HttpProblem(409, code, title, extra);
const patientOf = (row, today) => (({ id, uhid, fullName, sex, ageText, ageYears }) => ({ id, uhid, fullName, sex, ageText, ageYears }))(patientViewOf(row, today));

// ---- Views
async function passView(db, p, row, { today }) {
  const bed = row.bedId ? { id: row.bedId, code: row.bedCode } : null;
  return {
    id: p.id,
    number: p.number,
    admissionId: p.admissionId,
    status: p.status,
    issuedBy: person(p.issuedById, p.issuedByName),
    issuedAt: iso(p.issuedAt),
    finalBill: { id: p.finalBillId, number: p.billNumber, billedThrough: p.billedThrough },
    patient: patientOf(row, today),
    ipNo: row.admissionNo,
    ward: row.bedUnitId ? { id: row.bedUnitId, name: row.bedUnitName } : null,
    bed,
    usedAt: iso(p.usedAt),
  };
}
const endView = (e) => (e ? { kind: e.kind, endedAt: iso(e.endedAt), recordedBy: person(e.recordedById, e.recordedByName) } : null);

/**
 * The gate pass, final bill and departure part of the Discharge tab (the `extras` hook of getDischarge): { bill (billing's facts), gatePass, end, youCan }.
 * `gatePass` is the newest pass (a VOID one shows as void); `youCan.issueGatePass` follows the cashier's permission and check 2; `recordDeparture` the nurse's unit.
 */
export async function dischargeExtras(tx, row, { caller, now }) {
  const [bill, pass, end] = await Promise.all([billFactsOf(tx, row.id), repo.latestPassOf(tx, row.id), repo.endRow(tx, row.id)]);
  const today = hospitalDate(now);
  const issued = pass !== null && (pass.status === "USED" || pass.status === "VALID");
  const inWard = row.status === "IN_WARD";
  let mayIssue = false;
  if (inWard && !issued && holds(caller, DISCHARGE.GATE_PASS)) {
    const clinical = await dischargeFactsForBilling.clinicalFacts(tx, row);
    mayIssue = gatePassReasons({ ...clinical, ...bill }).length === 0;
  }
  const mayLeave = inWard && pass?.status === "VALID" && caller.userId ? await repo.departureMay(tx, { admissionId: row.id, userId: caller.userId }) : false;
  return {
    bill,
    gatePass: pass ? await passView(tx, pass, row, { today }) : null,
    end: endView(end),
    youCan: { issueGatePass: mayIssue, recordDeparture: mayLeave },
  };
}

/** The newest gate pass of an admission as the bill account shows it (billing's `gatePassOf` fact), or null. */
export async function gatePassOfAdmission(db, admissionId) {
  const pass = await repo.latestPassOf(db, admissionId);
  if (!pass) return null;
  const [row] = await db.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.id = ${admissionId}::uuid`;
  await withLastBed(db, row);
  return passView(db, pass, row, { today: hospitalDate(new Date()) });
}

// ---- Issue the gate pass (D8)
/**
 * POST /admissions/:id/gate-pass { finalBillId } (IK) -> { status: 201, replayed, gatePass }. 404 outside the caller's scope; 409 admission_not_in_ward, gate_pass_exists,
 * conflict (not the live final bill), bill_not_current, gate_pass_blocked { reasons } (readiness check 2, every reason at once).
 */
export async function issueGatePass({ prisma, ctx, idem, caller, id, body, now }) {
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const row = await dischargeRowOr404(tx, id, caller, DISCHARGE.GATE_PASS);
      const locked = await lockAdmission(tx, id);
      if (!locked) throw problems.notFound();
      if (locked.status !== "IN_WARD") throw notInWard(locked.status);
      await tx.$queryRaw`SELECT 1 FROM encounter WHERE id = ${locked.encounterId}::uuid FOR UPDATE`;
      await repo.voidStalePasses(tx, id); // a pass whose bill stopped being current is void; the next one may be issued
      if (await gatePassIssued(tx, id)) throw conflict(PROBLEM.GATE_PASS_EXISTS, "A gate pass is issued for this admission already");
      const bill = await repo.liveFinalBill(tx, id);
      if (!bill || bill.id !== body.finalBillId) throw conflict(PROBLEM.CONFLICT, "This is not the final bill of the admission any more: reload and try again");
      if (bill.current !== true) throw conflict(PROBLEM.BILL_NOT_CURRENT, "Charges were posted after this final bill: make it again");
      const [facts, clinical] = await Promise.all([billFactsOf(tx, id), dischargeFactsForBilling.clinicalFacts(tx, row)]);
      const reasons = gatePassReasons({ ...clinical, ...facts });
      if (reasons.length > 0) throw conflict(PROBLEM.GATE_PASS_BLOCKED, reasons[0].text, { reasons: reasons.map((r) => ({ code: r.code, text: r.text })) });
      const n = await nextInSeries(tx, { series: DISCHARGE_NUMBER_SERIES.GATE_PASS, period: periodOf(today) }); // the counter last
      const passId = await repo.insertPass(tx, { admissionId: id, patientId: locked.patientId, finalBillId: bill.id, staffId: caller.staffId, number: dischargeNumber("GATE_PASS", today, n) });
      return { status: 201, resourceId: passId, admissionId: id };
    });
    const admissionId = out.admissionId ?? id;
    const row = await dischargeRowOr404(tx, admissionId, caller, DISCHARGE.GATE_PASS);
    return { replayed: out.replayed, status: out.status, gatePass: await passView(tx, await repo.passRow(tx, out.resourceId), row, { today }) };
  });
}
const periodOf = (today) => {
  const [y, m] = today.split("-").map(Number);
  const start = m < 4 ? y - 1 : y;
  return `${String(start % 100).padStart(2, "0")}${String((start + 1) % 100).padStart(2, "0")}`;
};

/** GET /gate-passes/:id/print -> { gatePass, printedAt, printedBy, layout: "A4_HALF" } (writes an ACCESS row; a VOID pass prints nothing: 409 bill_not_current). */
export async function printGatePass({ prisma, ctx, caller, id, now }) {
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    const p = await repo.passRow(tx, id);
    if (!p) throw problems.notFound();
    const code = holds(caller, DISCHARGE.GATE_PASS) ? DISCHARGE.GATE_PASS : DISCHARGE.READ;
    const row = await dischargeRowOr404(tx, p.admissionId, caller, code);
    if (p.status === "VOID") throw conflict(PROBLEM.BILL_NOT_CURRENT, GATE_PASS_VOID_TEXT);
    await recordAccess(tx, "admission", p.admissionId);
    const [me] = await tx.$queryRaw`SELECT full_name AS "fullName" FROM staff WHERE id = ${caller.staffId}::uuid`;
    return { gatePass: await passView(tx, p, row, { today }), printedAt: now.toISOString(), printedBy: person(caller.staffId, me?.fullName ?? "Unknown"), layout: "A4_HALF" };
  });
}

// ---- Departure (D9)
/**
 * POST /admissions/:id/departure { gatePassNumber } -> { end, admission, bed, gatePass }: "Patient left". One transaction: the active medicine orders stop (reason
 * Discharged), the diet order ends, the open stay ends and the bed goes to vacant-to-clean, the end record is written, the admission becomes ENDED, the inpatient
 * encounter is completed and the gate pass is used. 409 gate_pass_mismatch { reason }, admission_not_in_ward, conflict (a transfer is open).
 */
export async function recordDeparture({ prisma, ctx, caller, id, body, now }) {
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const row = await dischargeRowOr404(tx, id, caller, DISCHARGE.DEPARTURE);
    const locked = await lockAdmission(tx, id);
    if (!locked) throw problems.notFound();
    if (locked.status !== "IN_WARD") throw notInWard(locked.status);
    await tx.$queryRaw`SELECT 1 FROM encounter WHERE id = ${locked.encounterId}::uuid FOR UPDATE`;
    const pass = await repo.passByNumberLocked(tx, body.gatePassNumber);
    const refuse = (reason) => conflict(PROBLEM.GATE_PASS_MISMATCH, GATE_PASS_REFUSAL_TEXT[reason], { reason });
    if (!pass) throw refuse("NOT_FOUND");
    if (pass.admissionId !== id) throw refuse("NOT_THIS_ADMISSION");
    if (pass.status === "USED") throw refuse("USED");
    if (pass.status !== "VALID") throw refuse("VOID");
    if (!(await repo.departureMay(tx, { admissionId: id, userId: caller.userId }))) throw problems.notFound();
    if (await repo.openTransfer(tx, id)) throw conflict(PROBLEM.CONFLICT, "A transfer is open for this patient: cancel it before the patient leaves");
    const stay = await writes.openStay(tx, id);
    if (!stay) throw notInWard(locked.status);
    // The orders that follow the patient end first (their guards read the open stay's unit and the valid pass), then the stay, the bed and the admission.
    for (const o of await repo.activeMedOrdersLocked(tx, id)) {
      if ((await writes.stopOrder(tx, { id: o.id, reason: DEPARTURE_STOP_REASON, version: o.version })) !== 1) throw conflict(PROBLEM.CONFLICT, "A medicine order changed: try again");
    }
    const activeDiet = await writes.lockedActive(tx, id);
    if (activeDiet) await writes.supersede(tx, activeDiet);
    const bed = await lockBed(tx, stay.bedId);
    await writes.endStay(tx, stay.id);
    await moveBed(tx, bed, "VACANT_DIRTY", "STAY_ENDED", { admissionId: id });
    await repo.insertEnd(tx, { admissionId: id, patientId: locked.patientId, gatePassId: pass.id, staffId: caller.staffId });
    await moveAdmission(tx, locked, "ENDED");
    await moveEncounter(tx, locked.encounterId, "COMPLETED");
    await repo.markPassUsed(tx, { id: pass.id, version: pass.version, staffId: caller.staffId });
    const end = await repo.endRow(tx, id);
    const ended = await dischargeRowOr404(tx, id, caller, DISCHARGE.DEPARTURE);
    return {
      end: endView(end),
      admission: { id, status: "ENDED" },
      bed: { id: bed.id, code: bed.code, state: "VACANT_DIRTY" },
      gatePass: await passView(tx, await repo.passRow(tx, pass.id), ended ?? row, { today }),
    };
  });
}

// ---- The Discharges board (D11)
const STEP = (f) => ({
  SUMMARY_SIGNED: f.summarySigned,
  NURSING_CLEARANCE: f.nursing,
  PHARMACY_CLEARANCE: f.pharmacy,
  FINAL_BILL: !f.hasFinalBill ? "NONE" : f.billCurrent ? "CURRENT" : "NOT_CURRENT",
  SETTLED: f.gateStatus === "USED" || (f.billCurrent && (BigInt(f.balance) >= 0n || f.creditApproved)),
  GATE_PASS: f.gateStatus === null || f.gateStatus === undefined ? "NONE" : f.gateStatus === "VALID" && !f.gateBillCurrent ? "VOID" : f.gateStatus,
  LEFT: f.gateStatus === "USED",
});

/**
 * GET /discharges?view=&unitId=&departmentId= -> the board: admissions with a live advice (and those that left today), scoped as the other lists are. Writes ACCESS rows
 * for the patients shown. A nurse reads the admissions of her units; an ended one by the unit of its last stay.
 */
export async function dischargeBoard({ prisma, ctx, caller, query, now, refreshSeconds }) {
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    const scope = scopeOf(caller, DISCHARGE.READ);
    const departmentId = scope?.all ? await departmentOfStaff(tx, caller.staffId) : null;
    const candidates = await repo.boardCandidates(tx, { view: query.view, today, columns: ADMISSION_COLUMNS, from: ADMISSION_FROM });
    const rows = [];
    for (const r of candidates) {
      await withLastBed(tx, r);
      if (!dischargeVisible(caller, r, departmentId, DISCHARGE.READ)) continue;
      if (query.unitId && r.bedUnitId !== query.unitId) continue;
      if (query.departmentId && r.departmentId !== query.departmentId) continue;
      rows.push(r);
    }
    const facts = new Map((rows.length ? await repo.boardFacts(tx, rows.map((r) => r.id)) : []).map((f) => [f.id, f]));
    const departureScope = scopeOf(caller, DISCHARGE.DEPARTURE);
    const out = [];
    for (const r of rows) {
      await recordAccess(tx, "admission", r.id);
      const f = facts.get(r.id);
      const steps = STEP(f);
      const left = r.endedAt ? { at: iso(r.endedAt), adviceToDepartureMinutes: adviceClock(r.adviceAt, r.endedAt).minutes } : null;
      out.push({
        admissionId: r.id,
        ipNo: r.admissionNo,
        patient: patientOf(r, today),
        ward: r.bedUnitId ? { id: r.bedUnitId, name: r.bedUnitName } : null,
        bed: r.bedId ? { id: r.bedId, code: r.bedCode } : null,
        consultant: person(r.consultantStaffId, r.consultantName),
        department: { id: r.departmentId, name: r.departmentName },
        endKind: r.endKind,
        endRecordId: r.endRecordId,
        adviceAt: iso(r.adviceAt),
        expectedDepartureAt: iso(r.expectedDepartureAt),
        clock: adviceClock(r.adviceAt, r.endedAt ?? now),
        left,
        steps,
        // slice 27: an insured stay shows its claim's place: waiting for the payer's final approval once the final bill is current and was sent
        insurance: f.insuranceCaseId ? { caseId: f.insuranceCaseId, waitingFinalApproval: f.hasFinalBill && f.billCurrent && f.insuranceCaseStatus === "FINAL_SENT" } : null,
        youCan: {
          openChart: holds(caller, CARE.CHART),
          openDischarge: true,
          openBill: holds(caller, "billing.ip_bill.read"),
          recordLeft: r.status === "IN_WARD" && r.endRecordStatus === "RECORDED" && departureScope !== null && r.bedUnitId !== null && (departureScope.units?.has(r.bedUnitId) ?? false),
          recordDeparture: r.status === "IN_WARD" && r.endKind === "DISCHARGED" && steps.GATE_PASS === "VALID" && departureScope !== null && r.bedUnitId !== null && (departureScope.units?.has(r.bedUnitId) ?? false),
        },
      });
    }
    const unitIds = scope && !scope.all ? [...scope.units] : [];
    const units = unitIds.length ? await tx.$queryRaw`SELECT id::text AS id, name FROM unit WHERE id = ANY(${unitIds}::uuid[]) ORDER BY name` : [];
    const departments = [...new Map(out.map((o) => [o.department.id, o.department])).values()].sort((a, b) => a.name.localeCompare(b.name));
    return { now: now.toISOString(), refreshSeconds, view: query.view, units, departments, rows: out };
  });
}
