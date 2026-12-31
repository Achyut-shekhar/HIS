// The consumables, implants and OT drugs used in a case (slice 22, O7): recorded by the OT nurse of the case's unit while the case is in progress,
// each line from ONE batch of the OT store (first expiry first, or the batch she picks), with exactly one stock movement (OT_USE) and exactly one charge
// (OT_ITEM_USE, floor(units x batch MRP per pack / pack size), on the admission's visit, never held for payment). A line is cancelled before the case
// closes (OT_USE_CANCEL, the charge reversed) and frozen after it. The database repeats it (HIS30, HIS17, HIS12), and checks at commit that each line
// has its one movement and its one charge. No price is ever in an answer or a request.
//
// Lock order: Idempotency-Key, the case (ot-case's lockedFor), then the stock batches of the item in batch-id order (pharmacy's lockStock).
// Scope: the OT nurse of the theatre's unit (ot.case.run); anything else is a 404. The implant register is for hospital-wide readers of the schedule
// and the pharmacist (a doctor only for the department of the admission).
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { itemUseProblem, scheduleDayBounds } from "@his/shared/ot-rules";
import { OT_ITEM_SOURCE, postOtItemCharge, reverseCharge } from "#modules/billing/index.js";
import { lockStock, postMovements, storesBeingCounted } from "#modules/pharmacy/index.js";
import { pgCode, withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { holds, iso, lockTimeout, person, scopeOf } from "../../internal/common.js";
import { decodeCursor, encodeCursor } from "../../internal/cursor.js";
import { narrowsToDepartment, OT, otCaller, patientLine } from "../../internal/ot-view.js";
import { lockedFor, notInProgress, respond } from "../ot-case/ot-case.service.js";
import * as repo from "./ot-items.repo.js";

export const ITEM_USE_SCOPE = "inpatient.ot_item_use";
export const SEARCH_LISTED = 20;
export const REGISTER_PAGE = 50;
export const REGISTER_PHARMACY_PERMISSION = "pharmacy.register.read";

const requireStaff = (caller) => {
  if (!caller.staffId) throw problems.forbidden();
};
const serialTaken = () => new HttpProblem(409, PROBLEM.SERIAL_ALREADY_USED, "That serial number is already recorded for this implant");
const insufficient = (onHand) => new HttpProblem(409, PROBLEM.INSUFFICIENT_STOCK, "There is not enough unexpired stock of this item in one batch: lower the units or record two lines", { onHand });
const noStore = () => new Error("The OT store is not set up");

// ---- Views
/** ItemLine of the contract header from a repo.usesOfCases row. */
export const itemLineView = (r) => ({
  id: r.id,
  caseId: r.caseId,
  item: { id: r.itemId, code: r.code, name: r.name, kind: r.kind },
  batchId: r.batchId,
  batchNo: r.batchNo,
  expiry: r.expiry,
  units: r.units,
  serialNo: r.serialNo ?? null,
  status: r.status,
  cancelReason: r.cancelReason ?? null,
  recordedBy: person(r.recordedByStaffId, r.recordedByName),
  recordedAt: iso(r.recordedAt),
  cancelledBy: r.cancelledAt ? person(r.cancelledByStaffId, r.cancelledByName) : null,
  cancelledAt: r.cancelledAt ? iso(r.cancelledAt) : null,
});

/** ImplantLine of the contract header: the implants that stand, for the operation note and the chart. */
const implantLineView = (r) => ({ itemUseId: r.id, itemId: r.itemId, itemName: r.name, batchNo: r.batchNo, serialNo: r.serialNo, usedAt: iso(r.recordedAt) });

/** What the case routes plug in (ot-case.service.js NO_ITEMS): Map case id -> { items: [ItemLine], implants: [ImplantLine] }. */
export const otItems = Object.freeze({
  async forCases(db, caseIds) {
    const rows = await repo.usesOfCases(db, caseIds);
    const out = new Map(caseIds.map((id) => [id, { items: [], implants: [] }]));
    for (const r of rows) {
      const e = out.get(r.caseId);
      e.items.push(itemLineView(r));
      if (r.kind === "IMPLANT" && r.status === "ACTIVE") e.implants.push(implantLineView(r));
    }
    return out;
  },
});

// ---- Search
/** POST /store-items/search: { rows: [StoreItem] }: items with unexpired stock in the OT store, with their batches (first expiry first). Needs ot.case.run. */
export async function searchStoreItems({ prisma, caller, body, now }) {
  if (!scopeOf(caller, OT.CASE)) throw problems.forbidden();
  const store = await repo.otStore(prisma);
  if (!store) return { rows: [] };
  const today = hospitalDate(now);
  const found = await repo.searchStoreItems(prisma, { storeId: store.id, q: body.q, kind: body.kind ?? null, today, limit: SEARCH_LISTED });
  const batches = await repo.stockOfItems(prisma, { storeId: store.id, itemIds: found.map((r) => r.itemId), today });
  const counting = (await storesBeingCounted(prisma, { permissions: caller.perms })).some((s) => s.storeId === store.id); // blind count: no quantities while she counts this store
  return {
    rows: found.map((r) => {
      const all = batches.filter((b) => b.itemId === r.itemId);
      if (counting) return { ...r, batches: all.map(({ batchId, batchNo, expiry }) => ({ batchId, batchNo, expiry })) };
      const mine = all.map(({ batchId, batchNo, expiry, onHand }) => ({ batchId, batchNo, expiry, onHand }));
      return { ...r, onHand: mine.reduce((n, b) => n + b.onHand, 0), batches: mine };
    }),
  };
}

// ---- Record
/**
 * POST /cases/:id/items (IK): { replayed, status, item, case }. 404 (not the nurse of the unit); 409 case_not_in_progress, item_inactive,
 * item_not_in_ot_store (the store never held it), insufficient_stock { onHand } (no one batch has the units), serial_required, serial_already_used;
 * 422 (an implant is one unit; a serial only on an implant; a batch that is not an unexpired batch of the item).
 */
export async function recordItem({ prisma, ctx, idem, caller, id, body, now }) {
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const me = await otCaller(tx, caller);
      const { c } = await lockedFor(tx, me, id, "run");
      if (c.status !== "IN_PROGRESS") throw notInProgress();
      const item = await repo.itemFacts(tx, body.itemId);
      if (!item) throw problems.validation([{ field: "itemId", message: "Choose the item from the list" }]);
      if (!item.active) throw new HttpProblem(409, PROBLEM.ITEM_INACTIVE, "This item is no longer in use");
      if (item.schedule !== "NONE") throw problems.validation([{ field: "itemId", message: "A controlled drug is given through its own register, not here" }]);
      const kindProblem = itemUseProblem({ kind: item.kind, units: body.units, serialNo: body.serialNo });
      if (kindProblem === "serial_required") throw new HttpProblem(409, PROBLEM.SERIAL_REQUIRED, "An implant needs its serial number");
      if (kindProblem === "implant_one_unit") throw problems.validation([{ field: "units", message: "An implant is recorded one unit at a time, each with its serial number" }]);
      if (kindProblem === "serial_not_allowed") throw problems.validation([{ field: "serialNo", message: "Only an implant has a serial number" }]);
      if (kindProblem) throw problems.validation([{ field: "itemId", message: "Check the item and the units" }]);
      if (body.serialNo && (await repo.serialStands(tx, item.id, body.serialNo))) throw serialTaken();
      const store = await repo.otStore(tx);
      if (!store) throw noStore();
      const target = await repo.chargeTarget(tx, id);
      const stock = await lockStock(tx, store.id, [item.id]); // locks the item's batches of the OT store (batch-id order); read what is left after it
      if (stock.length === 0) throw new HttpProblem(409, PROBLEM.ITEM_NOT_IN_OT_STORE, "That item has no stock in the OT store");
      const usable = stock.filter((b) => b.expiryDate >= today && b.onHand > 0).sort((a, b) => (a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : a.batchNo < b.batchNo ? -1 : a.batchNo > b.batchNo ? 1 : 0));
      let batch;
      if (body.batchId) {
        batch = stock.find((b) => b.batchId === body.batchId);
        if (!batch || batch.expiryDate < today) throw problems.validation([{ field: "batchId", message: "Choose an unexpired batch of this item from the OT store" }]);
        if (batch.onHand < body.units) throw insufficient(batch.onHand);
      } else {
        batch = usable.find((b) => b.onHand >= body.units);
        if (!batch) throw insufficient(usable.reduce((m, b) => Math.max(m, b.onHand), 0));
      }
      let useId;
      try {
        useId = await repo.insertUse(tx, { caseId: id, itemId: item.id, batchId: batch.batchId, units: body.units, serialNo: body.serialNo });
      } catch (e) {
        throw pgCode(e) === "23505" ? serialTaken() : e; // the live-serial index: another case took the serial from another batch meanwhile
      }
      await postMovements(tx, store.id, [{ batchId: batch.batchId, quantity: -body.units, reason: "OT_USE", sourceId: useId }]);
      await postOtItemCharge(tx, {
        encounterId: target.encounterId,
        sourceId: useId,
        description: item.name,
        quantity: body.units,
        pick: { quantity: body.units, mrpPackPaise: batch.mrpPackPaise, packSize: batch.packSize },
        today,
      });
      return { status: 201, resourceId: useId };
    });
    const me = await otCaller(tx, caller);
    return { replayed: out.replayed, status: out.status, ...(await withLine(tx, me, id, out.resourceId, now)) };
  });
}

/** { item, case } for a line of the case. */
async function withLine(tx, me, caseId, useId, now) {
  const [row] = (await repo.usesOfCases(tx, [caseId])).filter((r) => r.id === useId);
  return { item: itemLineView(row), ...(await respond(tx, me, caseId, now, otItems)) };
}

// ---- Cancel
/**
 * POST /cases/:id/items/:itemUseId/cancel { reason }: 200 { item, case }. The units go back (OT_USE_CANCEL) and the charge is reversed, in this
 * transaction. 404; 409 case_not_in_progress (frozen once the case is closed), line_cancelled.
 */
export async function cancelItem({ prisma, ctx, caller, id, itemUseId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const me = await otCaller(tx, caller);
    const { c } = await lockedFor(tx, me, id, "run");
    if (c.status !== "IN_PROGRESS") throw notInProgress();
    const line = await repo.lockUse(tx, id, itemUseId);
    if (!line) throw problems.notFound();
    if (line.status === "CANCELLED") throw new HttpProblem(409, PROBLEM.LINE_CANCELLED, "This line was already cancelled");
    const store = await repo.otStore(tx);
    if (!store) throw noStore();
    await lockStock(tx, store.id, [line.itemId]);
    await repo.cancelUse(tx, { id: line.id, version: line.version, reason: body.reason });
    await postMovements(tx, store.id, [{ batchId: line.batchId, quantity: line.units, reason: "OT_USE_CANCEL", sourceId: line.id }]);
    if (!(await reverseCharge(tx, { sourceType: OT_ITEM_SOURCE, sourceId: line.id }))) throw new Error("cancelItem: a recorded line has no charge to reverse");
    return withLine(tx, me, id, line.id, now);
  });
}

// ---- The implant register
/**
 * POST /implants/search: { rows: [ImplantRegisterRow], nextCursor }. Readers: a hospital-wide holder of ot.schedule.read (a doctor or head of
 * department only for the admissions of the department) and the pharmacist (pharmacy.stock.read). Everyone else: 403 (a unit nurse has no register).
 */
export async function implantRegister({ prisma, caller, body, now }) {
  const schedule = scopeOf(caller, OT.SCHEDULE);
  const hospitalWide = schedule?.all === true;
  const pharmacist = holds(caller, REGISTER_PHARMACY_PERMISSION);
  if (!hospitalWide && !pharmacist) throw problems.forbidden();
  const me = await otCaller(prisma, caller);
  const narrowed = !pharmacist && narrowsToDepartment(me);
  if (narrowed && me.departmentId === null) return { rows: [], nextCursor: null };
  const after = body.cursor ? decodeCursor(body.cursor) : null;
  if (body.cursor && after === null) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  const rows = await repo.implantRows(prisma, {
    itemId: body.itemId ?? null,
    serialNo: body.serialNo ?? null,
    from: body.from ? scheduleDayBounds(body.from).from : null,
    to: body.to ? scheduleDayBounds(body.to).to : null,
    departmentId: narrowed ? me.departmentId : null,
    after,
    limit: REGISTER_PAGE + 1,
  });
  const today = hospitalDate(now);
  const page = rows.slice(0, REGISTER_PAGE);
  return {
    rows: page.map((r) => ({
      itemUseId: r.itemUseId,
      itemId: r.itemId,
      itemName: r.itemName,
      batchNo: r.batchNo,
      serialNo: r.serialNo,
      patient: patientLine(r, today),
      ipNo: r.ipNo,
      caseId: r.caseId,
      procedureText: r.procedureText,
      surgeon: person(r.surgeonId, r.surgeonName),
      usedAt: iso(r.usedAt),
      status: r.status,
    })),
    nextCursor: rows.length > REGISTER_PAGE ? encodeCursor(page.at(-1).cursorAt, page.at(-1).itemUseId) : null,
  };
}
