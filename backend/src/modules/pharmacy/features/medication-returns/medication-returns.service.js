// Medicines returned from the ward (slice 20, M9; workflows Pharmacy 9). The ward nurse returns units of a label's line (createWardReturn, called by
// the inpatient module's route, which has already checked the nurse's ward and locked the admission); the pharmacist checks each return once:
// units back on the shelf (a stock ledger row IP_RETURN into the line's own batch, never an expired one) and units discarded with a reason,
// adding up to the units returned. EVERY returned unit, restocked or discarded, is credited to the admission's account at the line's batch price
// through billing (creditMedicineReturn: one charge_credit per return; the admission's net charges, and so its deposit balance, net it; the
// database refuses credits above the line's charge). The nurse's view never carries a price.
import { hospitalDate } from "@his/shared/dates";
import { maxReturnUnits, parseLabelCode, returnCheckAddsUp, WRONG_MEDICINE_TEXT, WRONG_PATIENT_TEXT } from "@his/shared/medication-rules";
import { PROBLEM } from "@his/shared/problems";
import { creditMedicineReturn } from "#modules/billing/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { postMovements } from "../../internal/stock-ledger.js";
import { wardLineByLabelCode, wardLineById } from "../ward-dispensing/ward-dispensing.service.js";
import * as repo from "./medication-returns.repo.js";

const LOCK_TIMEOUT = "8s";
const TX_OPTIONS = { timeoutMs: 15_000, maxWaitMs: 8000 };
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
/** A returns list is one page. */
export const RETURNS_LIST_LIMIT = 200;

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const person = (staffId, fullName) => (fullName === null || fullName === undefined ? null : { staffId: staffId ?? null, fullName });

/** A MedicationReturn (shared/contracts/medication.js header) from a repo row; `withMoney` adds the credit (the pharmacy's and billing's to see, never the ward's). */
export function returnView(r, { withMoney }) {
  return {
    id: r.id,
    version: r.version,
    status: r.status,
    admissionId: r.admissionId,
    ipNo: r.ipNo,
    patient: { id: r.patientId, uhid: r.uhid, fullName: r.fullName },
    lineId: r.lineId,
    labelCode: r.labelCode,
    itemName: r.itemName,
    batchNo: r.batchNo,
    expiry: r.expiry,
    units: r.units,
    reason: r.reason,
    note: r.note ?? null,
    returnedBy: person(r.returnedByStaffId, r.returnedByName),
    returnedAt: iso(r.returnedAt),
    check:
      r.status === "CHECKED"
        ? {
            restocked: r.restocked,
            discarded: r.discarded,
            discardReason: r.discardReason ?? null,
            checkedBy: person(r.checkedByStaffId, r.checkedByName),
            checkedAt: iso(r.checkedAt),
            ...(withMoney ? { creditPaise: r.creditPaise } : {}),
          }
        : null,
  };
}

/**
 * The nurse's return, inside the caller's transaction (the caller has checked the ward scope and locked the admission and its encounter): the label by
 * lineId or by its scanned code, whole units up to the units left on it. Returns the return's id. 404 no such line; 409 wrong_medicine (an unknown code),
 * wrong_patient (a label of another admission), line_cancelled, return_exceeds_units { unitsLeft }. The database repeats the rules (HIS28).
 */
export async function createWardReturn(tx, { admission, body }) {
  const found = body.lineId ? await wardLineById(tx, body.lineId) : await wardLineByLabelCode(tx, parseLabelCode(body.labelCode));
  if (!found) {
    if (body.lineId) throw problems.notFound();
    throw new HttpProblem(409, PROBLEM.WRONG_MEDICINE, WRONG_MEDICINE_TEXT);
  }
  if (found.line.admissionId !== admission.id) throw new HttpProblem(409, PROBLEM.WRONG_PATIENT, WRONG_PATIENT_TEXT);
  if (found.cancelled) throw new HttpProblem(409, PROBLEM.LINE_CANCELLED, "This line was cancelled: nothing can be returned from it");
  const counted = found.line.doseUnit === "TABLET" || found.line.doseUnit === "CAPSULE";
  const left = maxReturnUnits({ supplied: found.supplied, givenMilli: found.givenMilli, returned: found.returned, counted });
  if (body.units > left) {
    throw new HttpProblem(409, PROBLEM.RETURN_EXCEEDS_UNITS, `Only ${left} unit${left === 1 ? " is" : "s are"} left on this label`, { unitsLeft: left });
  }
  return repo.insertReturn(tx, { admissionId: admission.id, encounterId: admission.encounterId, patientId: admission.patientId, lineId: found.line.id, units: body.units, reason: body.reason, note: body.note });
}

/** The returns of these ids as the ward sees them (no prices). */
export async function wardReturnViews(db, ids) {
  return (await repo.returnsByIds(db, ids)).map((r) => returnView(r, { withMoney: false }));
}

/** The latest returns of an admission as the ward sees them (no prices), newest first. */
export async function wardReturnsOfAdmission(db, admissionId, limit = 50) {
  return (await repo.returnsOfAdmission(db, admissionId, limit)).map((r) => returnView(r, { withMoney: false }));
}

/** GET /pharmacy/medication-returns?status=: { status, rows }. PENDING_CHECK oldest first; CHECKED latest first. */
export async function listReturns({ prisma, ctx, status }) {
  return withTx(prisma, ctx, async (tx) => {
    const rows = await repo.returnsOfStatus(tx, status, RETURNS_LIST_LIMIT);
    for (const id of new Set(rows.map((r) => r.admissionId))) await recordAccess(tx, "admission", id);
    return { status, rows: rows.map((r) => returnView(r, { withMoney: true })) };
  });
}

/**
 * POST /pharmacy/medication-returns/:id/check { version, restocked, discarded, discardReason }: 200 { return }. Once. 404; 409 return_already_checked,
 * order_state_changed (stale version), invalid_state { status: "BATCH_EXPIRED" } (restocking from an expired batch: discard instead); 422 validation (the
 * units do not add up). In one transaction: the check, the IP_RETURN ledger row for the units back on the shelf, and the credit of every returned unit.
 */
export async function checkReturn({ prisma, ctx, id, body, now }) {
  return withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const ret = await repo.lockReturn(tx, id);
      if (!ret) throw problems.notFound();
      if (ret.status === "CHECKED") throw new HttpProblem(409, PROBLEM.RETURN_ALREADY_CHECKED, "This return was already checked");
      if (ret.version !== body.version) throw new HttpProblem(409, PROBLEM.ORDER_STATE_CHANGED, "This return was changed by someone else: reload and try again");
      if (!returnCheckAddsUp({ units: ret.units, restocked: body.restocked, discarded: body.discarded })) {
        throw problems.validation([{ field: "restocked", message: `Units back on the shelf and discarded must add up to the ${ret.units} returned` }]);
      }
      const line = await repo.lockLineOf(tx, ret.lineId);
      if (body.restocked > 0 && line.expiry < hospitalDate(now)) {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This batch has expired: units cannot go back on the shelf. Discard them", { status: "BATCH_EXPIRED" });
      }
      if ((await repo.checkReturn(tx, { id, version: ret.version, restocked: body.restocked, discarded: body.discarded, discardReason: body.discardReason })) !== 1) throw problems.conflict();
      if (body.restocked > 0) await postMovements(tx, line.storeId, [{ batchId: line.batchId, quantity: body.restocked, reason: "IP_RETURN", sourceId: id }]);
      await creditMedicineReturn(tx, { lineId: ret.lineId, returnId: id, units: ret.units, mrpPackPaise: line.mrpPackPaise, packSize: line.packSize });
      await recordAccess(tx, "admission", ret.admissionId);
      const [row] = await repo.returnsByIds(tx, [id]);
      return { return: returnView(row, { withMoney: true }) };
    },
    TX_OPTIONS,
  );
}
