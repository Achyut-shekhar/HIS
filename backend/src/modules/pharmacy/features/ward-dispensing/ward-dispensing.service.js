// Dispensing to the ward (slice 20, M6; workflows Pharmacy 7, Inpatient care 4). The pharmacist dispenses VERIFIED, not stopped orders of an
// admission IN_WARD, one batch per line, each line with a random label code the nurse scans at the bedside. In ONE transaction a dispense
// writes: the header and its lines, a stock ledger row per line (IP_DISPENSE), one charge per line on the admission's encounter (billing prices
// it from the batch's MRP; never held for payment, never in the cashier's Medicines due; the deposit balance nets it), and the H1 or narcotic
// register row of a Schedule H1, X or NDPS line. A line is cancelled only while no dose was charted from it and nothing was returned: its stock
// goes back (IP_DISPENSE_CANCEL) and its charge is reversed. The database repeats every rule (HIS28, HIS17, HIS12).
//
// Lock order: the Idempotency-Key, the admission FOR UPDATE, its encounter FOR UPDATE, the orders FOR UPDATE (id order), the batches' balances
// in ascending batch id (lockStock), the line. The doctor's stop and the pharmacist's verify take the admission first too, so a stop and a
// dispense of one order queue: exactly one wins.
import { randomInt } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { prefillQuantity } from "@his/shared/medication-rules";
import { PROBLEM } from "@his/shared/problems";
import { IP_MEDICINE_SOURCE, postIpMedicineCharge, reverseCharge } from "#modules/billing/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockStock, postMovements } from "../../internal/stock-ledger.js";
import { opdStore } from "../stock/stock.service.js";
import { findingsOf, ordersByIds, shownStatus, toOrderView } from "../medication-orders/order-view.js";
import { matchedSubstances } from "../medication-orders/order-rows.js";
import { chartedLineIds, givenMilliByLine } from "./doses-charted.js";
import { chooseBatch, newLabelCodes, patientOf, registerOf, toDispenseLine, toLabel, toSupply } from "./ward-dispensing.policy.js";
import * as repo from "./ward-dispensing.repo.js";

export const WARD_DISPENSE_SCOPE = "pharmacy.ward_dispense";
const LOCK_TIMEOUT = "8s";
const TX_OPTIONS = { timeoutMs: 15_000, maxWaitMs: 8000 };
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
/** A work list is one page. */
export const WARD_LIST_LIMIT = 200;

const notInWard = (status) => new HttpProblem(409, PROBLEM.ADMISSION_NOT_IN_WARD, "The patient is not in the ward: nothing can be dispensed or cancelled", { status });
const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const person = (staffId, fullName) => (fullName === null || fullName === undefined ? null : { staffId: staffId ?? null, fullName });

// ---- Supply: what the doctor's and the nurse's screens show about the units of an order (replaces the empty answer of the inpatient module's enrich hook)

/**
 * The supply of each order: Map order id -> { supplied, given, returned, unitsLeft, coversNext24h, lines: [{ lineId, labelCode, quantity, batchNo,
 * expiry, dispensedAt, cancelled, unitsLeft }] }. Units supplied are the lines not cancelled; given is the thousandths charted GIVEN (charting part)
 * in units; returned counts pending and checked returns. An order with no line has supplied 0 and coversNext24h null.
 */
export async function supplyOfOrders(db, orderIds, { now }) {
  const map = new Map(orderIds.map((id) => [id, null]));
  if (orderIds.length === 0) return map;
  const [orders, lines, times] = await Promise.all([ordersByIds(db, orderIds), repo.linesOfOrders(db, orderIds), repo.frequencyTimes(db)]);
  const lineIds = lines.map((l) => l.id);
  const [givenByLine, returnedByLine] = await Promise.all([givenMilliByLine(db, lineIds), repo.returnedByLine(db, lineIds)]);
  for (const o of orders) {
    map.set(o.id, toSupply(o, lines.filter((l) => l.orderId === o.id), { givenByLine, returnedByLine, now, times, verified: shownStatus(o, now) === "VERIFIED" }));
  }
  return map;
}

/**
 * For the charting part: the line a scanned label code names, with its supply, or null when no line has the code:
 * { line (the repo row), cancelled, supplied, givenMilli, returned, unitsLeft (counted-aware) }.
 */
export async function wardLineByLabelCode(db, code) {
  const line = await repo.lineByLabelCode(db, code);
  return line ? wardLineSupply(db, line) : null;
}

/** The same for a line id. */
export async function wardLineById(db, id) {
  const [line] = await repo.linesByIds(db, [id]);
  return line ? wardLineSupply(db, line) : null;
}

async function wardLineSupply(db, line) {
  const [given, returned] = await Promise.all([givenMilliByLine(db, [line.id]), repo.returnedByLine(db, [line.id])]);
  const l = toDispenseLine(line, { givenMilli: given.get(line.id) ?? 0, returned: returned.get(line.id) ?? 0 });
  return { line, cancelled: l.cancelled !== null, supplied: line.quantity, givenMilli: given.get(line.id) ?? 0, returned: returned.get(line.id) ?? 0, unitsLeft: l.unitsLeft };
}

/** The lines (DispenseLine shape) of these order ids, per order: Map order id -> [DispenseLine]. */
export async function dispenseLinesOfOrders(db, orderIds) {
  const lines = await repo.linesOfOrders(db, orderIds);
  return linesView(db, lines).then((views) => {
    const out = new Map(orderIds.map((id) => [id, []]));
    for (const [i, l] of lines.entries()) out.get(l.orderId).push(views[i]);
    return out;
  });
}

async function linesView(db, lines) {
  const ids = lines.map((l) => l.id);
  const [givenByLine, returnedByLine, prints] = await Promise.all([givenMilliByLine(db, ids), repo.returnedByLine(db, ids), repo.printCounts(db, ids)]);
  return lines.map((l) => toDispenseLine(l, { givenMilli: givenByLine.get(l.id) ?? 0, returned: returnedByLine.get(l.id) ?? 0, prints: prints.get(l.id) ?? 0 }));
}

// ---- The lists
/** GET /pharmacy/ward-dispensing: the admissions with VERIFIED orders to dispense (STAT first, then oldest verification). */
export async function listWardDispensing({ prisma, ctx, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const today = hospitalDate(now);
    const admissions = await repo.admissionsToDispense(tx, WARD_LIST_LIMIT);
    const admissionIds = admissions.map((a) => a.admissionId);
    const verified = await repo.verifiedOrderIds(tx, admissionIds);
    const [facts, orders, supply] = await Promise.all([repo.admissionFacts(tx, admissionIds), ordersByIds(tx, verified.map((o) => o.id)), supplyOfOrders(tx, verified.map((o) => o.id), { now })]);
    for (const id of admissionIds) await recordAccess(tx, "admission", id);
    return {
      rows: admissions.map((a) => {
        const f = facts.get(a.admissionId);
        return {
          admissionId: a.admissionId,
          ipNo: f.ipNo,
          patient: patientOf(f, today),
          ward: f.unitId ? { id: f.unitId, name: f.unitName } : null,
          bed: f.bedId ? { id: f.bedId, code: f.bedCode } : null,
          orders: orders
            .filter((o) => o.admissionId === a.admissionId)
            .map((o) => {
              const s = supply.get(o.id);
              return { orderId: o.id, itemName: o.brandName ?? o.genericName, highAlert: o.highAlert, frequency: o.frequency, supplied: s.supplied, given: s.given, returned: s.returned, unitsLeft: s.unitsLeft, coversNext24h: s.coversNext24h };
            }),
        };
      }),
    };
  });
}

/**
 * GET /pharmacy/ward-dispensing/:admissionId: one patient to dispense. 404 when there is no such admission.
 * { admission: { id, ipNo, status, patient, ward, bed, allergies }, orders: [{ order, prefillQuantity, batches, lines }] }.
 */
export async function getWardDispensing({ prisma, ctx, admissionId, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const today = hospitalDate(now);
    const f = (await repo.admissionFacts(tx, [admissionId])).get(admissionId);
    if (!f) throw problems.notFound();
    const toShow = await repo.ordersToShow(tx, [admissionId]);
    const shown = toShow.map((r) => r.id);
    const statDone = new Set(toShow.filter((r) => r.statDone).map((r) => r.id));
    const [orders, findings, supply, times, allergies, store, lines] = await Promise.all([
      ordersByIds(tx, shown),
      findingsOf(tx, shown),
      supplyOfOrders(tx, shown, { now }),
      repo.frequencyTimes(tx),
      repo.allergiesOf(tx, f.patientId),
      opdStore(tx),
      dispenseLinesOfOrders(tx, shown),
    ]);
    const batches = await repo.batchesOf(tx, store.id, [...new Set(orders.map((o) => o.itemId))], today);
    await recordAccess(tx, "admission", admissionId);
    return {
      admission: {
        id: admissionId,
        ipNo: f.ipNo,
        status: f.status,
        patient: patientOf(f, today),
        ward: f.unitId ? { id: f.unitId, name: f.unitName } : null,
        bed: f.bedId ? { id: f.bedId, code: f.bedCode } : null,
        allergies: { reviewed: f.allergiesReviewed, ...allergies },
      },
      orders: orders.map((o) => ({
        order: toOrderView(o, { findings: findings.get(o.id), substances: matchedSubstances(o, allergies), now, supply: supply.get(o.id) }),
        prefillQuantity: shownStatus(o, now) === "VERIFIED" && !statDone.has(o.id)
          ? prefillQuantity({ dose: Number(o.dose), doseUnit: o.doseUnit, frequency: o.frequency, startAt: iso(o.startAt), stopAt: o.frequency === "STAT" ? null : iso(o.stopAt), firstDoseNow: o.firstDoseNow, now, times })
          : null,
        batches: batches.filter((b) => b.itemId === o.itemId).map((b) => ({ batchId: b.batchId, batchNo: b.batchNo, expiry: b.expiryDate, onHand: b.onHand })),
        lines: lines.get(o.id),
      })),
    };
  });
}

// ---- Dispensing
async function dispenseView(db, id) {
  const h = await repo.dispenseHeader(db, id);
  if (!h) throw new Error("ward dispensing: the dispense is gone");
  const lines = await repo.linesOfDispense(db, id);
  return { id: h.id, dispenseNo: h.dispenseNo, admissionId: h.admissionId, dispensedAt: iso(h.dispensedAt), dispensedBy: person(h.staffId, h.fullName), lines: await linesView(db, lines) };
}

/** Distinct label codes for `n` new lines, none already used. */
async function freshLabelCodes(db, n, rnd) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const codes = newLabelCodes(n, rnd);
    if ((await repo.labelCodesTaken(db, codes)).size === 0) return codes;
  }
  throw new Error("ward dispensing: could not find unused label codes");
}

/**
 * POST /pharmacy/ward-dispenses (IK) { admissionId, lines: [{ orderId, quantity, batchId }] }: { replayed, status, dispense }. 404 no admission;
 * 409 admission_not_in_ward, order_not_verified { orderId } (not verified, stopped, rejected, or past its stop time), insufficient_stock
 * { orderId, onHand }; 422 validation (an order not of this admission; a batch not of the drug or expired). One batch per line (a second line
 * of the same order takes the rest from another batch).
 */
export async function createWardDispense({ prisma, ctx, idem, body, now, rnd = randomInt }) {
  const today = hospitalDate(now);
  return withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const out = await idempotent(tx, idem, async () => {
        const adm = await repo.lockAdmission(tx, body.admissionId);
        if (!adm) throw problems.notFound();
        if (adm.status !== "IN_WARD") throw notInWard(adm.status);
        await repo.lockEncounter(tx, adm.encounterId);
        const orderIds = [...new Set(body.lines.map((l) => l.orderId))].sort();
        const orders = new Map((await repo.lockOrders(tx, orderIds)).map((o) => [o.id, o]));
        for (const id of orderIds) {
          const o = orders.get(id);
          if (!o || o.admissionId !== adm.id) throw problems.validation([{ field: "lines", message: "An order is not one of this patient's" }]);
          if (o.status !== "VERIFIED" || (o.stopAt && new Date(o.stopAt).getTime() <= now.getTime()) || o.statDone) {
            throw new HttpProblem(409, PROBLEM.ORDER_NOT_VERIFIED, "Only verified orders can be dispensed", { orderId: id });
          }
        }
        const itemIds = [...new Set([...orders.values()].map((o) => o.itemId))];
        const items = await repo.itemFacts(tx, itemIds);
        const store = await opdStore(tx);
        // Lock the batches first (ascending batch id), then plan the lines from what they hold: earliest expiry first.
        const stock = (await lockStock(tx, store.id, itemIds)).filter((b) => b.expiryDate >= today && b.onHand > 0).sort((a, b) => (a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : a.batchNo < b.batchNo ? -1 : a.batchNo > b.batchNo ? 1 : 0));
        const remaining = new Map(stock.map((b) => [b.batchId, b.onHand]));
        const plan = [];
        for (const l of body.lines) {
          const o = orders.get(l.orderId);
          const mine = stock.filter((b) => b.itemId === o.itemId);
          const picked = chooseBatch(mine, remaining, { quantity: l.quantity, batchId: l.batchId });
          if (picked.problem === "no_batch") throw problems.validation([{ field: "lines", message: "A batch is not an unexpired batch of this drug" }]);
          if (picked.problem) throw new HttpProblem(409, PROBLEM.INSUFFICIENT_STOCK, "There is not enough unexpired stock of this drug in one batch: lower the quantity or split it into two lines", { orderId: l.orderId, onHand: picked.onHand });
          remaining.set(picked.batch.batchId, remaining.get(picked.batch.batchId) - l.quantity);
          plan.push({ order: o, item: items.get(o.itemId), quantity: l.quantity, batch: picked.batch });
        }
        const dispenseNo = await repo.nextDispenseNo(tx);
        const dispenseId = await repo.insertDispense(tx, { dispenseNo, admissionId: adm.id, encounterId: adm.encounterId, patientId: adm.patientId, storeId: store.id });
        const codes = await freshLabelCodes(tx, plan.length, rnd);
        const lineIds = [];
        for (const [i, p] of plan.entries()) {
          lineIds.push(await repo.insertLine(tx, { dispenseId, orderId: p.order.id, itemId: p.order.itemId, batchId: p.batch.batchId, quantity: p.quantity, labelCode: codes[i] }));
        }
        await postMovements(tx, store.id, plan.map((p, i) => ({ batchId: p.batch.batchId, quantity: -p.quantity, reason: "IP_DISPENSE", sourceId: lineIds[i] })));
        for (const [i, p] of plan.entries()) {
          await postIpMedicineCharge(tx, {
            encounterId: adm.encounterId,
            sourceId: lineIds[i],
            description: `${p.item.name} ${p.item.strength}`,
            quantity: p.quantity,
            pick: { quantity: p.quantity, mrpPackPaise: p.batch.mrpPackPaise, packSize: p.batch.packSize },
            today,
          });
          const register = registerOf(p.item.schedule);
          if (register) await repo.insertRegisterRow(tx, register, lineIds[i]);
        }
        return { status: 201, resourceId: dispenseId, admissionId: adm.id };
      });
      if (out.replayed) await recordAccess(tx, "admission", body.admissionId);
      return { replayed: out.replayed, status: out.status, dispense: await dispenseView(tx, out.resourceId) };
    },
    TX_OPTIONS,
  );
}

/** GET /pharmacy/ward-dispenses/:id (logged as an access to the admission); 404 when there is none. */
export async function getWardDispense({ prisma, ctx, id }) {
  return withTx(prisma, ctx, async (tx) => {
    const h = await repo.dispenseHeader(tx, id);
    if (!h) throw problems.notFound();
    const dispense = await dispenseView(tx, id);
    await recordAccess(tx, "admission", h.admissionId);
    return { dispense };
  });
}

// ---- Labels and cancelling
/**
 * POST /pharmacy/ward-dispense-lines/:id/label-prints: 201 { label } (the facts a label shows, with a Code 128 barcode of the label code). The
 * second and later prints are marked REPRINT. 404; 409 line_cancelled.
 */
export async function printLabel({ prisma, ctx, id }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const admissionId = await repo.admissionOfLine(tx, id);
    if (!admissionId) throw problems.notFound();
    const line = await repo.lockLine(tx, id); // serialises the prints of one line, so exactly one is the first
    if (!line) throw problems.notFound();
    if (line.cancelled) throw new HttpProblem(409, PROBLEM.LINE_CANCELLED, "This line was cancelled: its label is not printed");
    const reprint = ((await repo.printCounts(tx, [id])).get(id) ?? 0) > 0;
    const printedAt = await repo.insertPrint(tx, { lineId: id, reprint });
    const [row] = await repo.linesByIds(tx, [id]);
    const facts = await repo.labelFacts(tx, id);
    await recordAccess(tx, "admission", admissionId);
    return { label: toLabel(row, facts, { reprint, printedAt, dispensedOn: hospitalDate(row.dispensedAt) }) };
  });
}

/**
 * POST /pharmacy/ward-dispense-lines/:id/cancel { reason }: 200 { line }. Only while no dose was charted from the line and nothing was returned
 * from it: the units go back through the ledger (IP_DISPENSE_CANCEL) and the charge is reversed, in this transaction. 404; 409 line_cancelled,
 * line_already_charted, invalid_state (a return was made), admission_not_in_ward.
 */
export async function cancelWardLine({ prisma, ctx, id, body }) {
  return withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const admissionId = await repo.admissionOfLine(tx, id);
      if (!admissionId) throw problems.notFound();
      const adm = await repo.lockAdmission(tx, admissionId);
      if (adm.status !== "IN_WARD") throw notInWard(adm.status);
      await repo.lockEncounter(tx, adm.encounterId);
      const line = await repo.lockLine(tx, id);
      if (line.cancelled) throw new HttpProblem(409, PROBLEM.LINE_CANCELLED, "This line was already cancelled");
      if ((await chartedLineIds(tx, [id])).has(id)) {
        throw new HttpProblem(409, PROBLEM.LINE_ALREADY_CHARTED, "A dose was charted from this label: the line cannot be cancelled");
      }
      if (((await repo.returnedByLine(tx, [id])).get(id) ?? 0) > 0) {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Medicines were returned from this line: it cannot be cancelled", { status: "RETURNED" });
      }
      if ((await repo.cancelLine(tx, { id, version: line.version, reason: body.reason })) !== 1) throw problems.conflict();
      await postMovements(tx, line.storeId, [{ batchId: line.batchId, quantity: line.quantity, reason: "IP_DISPENSE_CANCEL", sourceId: id }]);
      if (!(await reverseCharge(tx, { sourceType: IP_MEDICINE_SOURCE, sourceId: id }))) throw new Error("cancelWardLine: a dispensed line has no charge to reverse");
      const [row] = await repo.linesByIds(tx, [id]);
      return { line: (await linesView(tx, [row]))[0] };
    },
    TX_OPTIONS,
  );
}
