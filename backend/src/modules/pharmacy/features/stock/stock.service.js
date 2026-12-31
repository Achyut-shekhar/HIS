// Goods receipts, stock and near expiry (spec slice 8, D1-D4). One store for
// now, the OPD Pharmacy (D1). A goods receipt writes its batches, its lines and
// one stock-ledger row per line in one transaction (the database refuses a
// line without its stock-in). A batch expiring within 90 days of today is
// refused (422 too_close_to_expiry); a batch already in stock must match its
// expiry, pack size and MRP (409 batch_mismatch). Lock order: the
// Idempotency-Key -> the batches (ledger rows in batch-id order).
import { OT_STORE_CODE } from "@his/shared/ot-rules";
import { MIN_SHELF_LIFE_DAYS, NEAR_EXPIRY_DAYS, RECEIPT_STORE_CODES, tooCloseToExpiry } from "@his/shared/contracts/pharmacy";
import { addDays } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { refuseWhileCounting } from "../../internal/blind-count.js";
import { postMovements } from "../../internal/stock-ledger.js";
import * as repo from "./stock.repo.js";

export const GOODS_RECEIPT_SCOPE = "pharmacy.goods_receipt";
/** The seeded store of this slice (D1). */
export const OPD_STORE_CODE = "OPD_PHARMACY";
export { OT_STORE_CODE };
export const RECEIPTS_LISTED = 50;
export const STOCK_ITEMS_LISTED = 100;
export const NEAR_EXPIRY_LISTED = 500;

const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', '5s', true)`;

/** The OPD pharmacy store: { id, name }. A missing store is a deployment fault (the seed makes it): a 500. */
export async function opdStore(db) {
  const store = await repo.storeByCode(db, OPD_STORE_CODE);
  if (!store) throw new Error("pharmacy: the OPD Pharmacy store is not seeded (run the seed)");
  return store;
}

/** The store of a code the receipt contract allows (the OPD pharmacy or the OT store, slice 22): { id, name }; a missing store is a deployment fault. */
export async function receiptStore(db, code) {
  const store = await repo.storeByCode(db, code);
  if (!store) throw new Error(`pharmacy: the ${code} store is not seeded (run the seed)`);
  return store;
}

export const RECEIPT_ITEMS_LISTED = 30;

/** GET /pharmacy/stores: the stores a receipt may go into, { stores: [{ code, name }] }. */
export async function listReceiptStores(db) {
  return { stores: await repo.receiptStores(db, [...RECEIPT_STORE_CODES]) };
}

/** GET /pharmacy/receipt-items: { items: [{ id, kind, code, name, unitWord, serialTracked }] }; the OT store also takes consumables and implants. */
export async function searchReceiptItems(db, { q, storeCode }) {
  return { items: await repo.searchReceiptItems(db, { q: q ?? null, stockToo: storeCode === OT_STORE_CODE, limit: RECEIPT_ITEMS_LISTED }) };
}

/** GET /pharmacy/vendors. */
export async function listVendors(db) {
  return { vendors: await repo.listVendors(db) };
}

/**
 * POST /pharmacy/goods-receipts: { replayed, status, receipt }. 422
 * too_close_to_expiry { lines: [index] }; 409 batch_mismatch { lines: [index] }
 * (a batch already in stock with another expiry, pack size or MRP), conflict
 * (this vendor's invoice number is already received); 422 validation for an
 * inactive vendor or drug, an invoice dated in the future.
 */
export async function createGoodsReceipt({ prisma, ctx, idem, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const store = await receiptStore(tx, body.storeCode ?? OPD_STORE_CODE);
      const vendor = await repo.vendorState(tx, body.vendorId);
      if (!vendor) throw problems.validation([{ field: "vendorId", message: "Choose a vendor from the list" }]);
      if (!vendor.active) throw new HttpProblem(422, PROBLEM.VENDOR_INACTIVE, "This vendor is inactive; choose another vendor");
      if (body.invoiceDate > today) throw problems.validation([{ field: "invoiceDate", message: "The invoice is not dated in the future" }]);
      const itemIds = [...new Set(body.lines.map((l) => l.itemId))];
      const states = await repo.itemActiveStates(tx, itemIds);
      const unknown = body.lines.flatMap((l, i) => (states.has(l.itemId) ? [] : [{ field: `lines.${i}.itemId`, message: "Choose a drug from the formulary" }]));
      if (unknown.length > 0) throw problems.validation(unknown);
      // Slice 22 (O2, OT9): consumables and implants are received into the OT store only (OT drugs may go to either store).
      if ((body.storeCode ?? OPD_STORE_CODE) !== OT_STORE_CODE) {
        const kinds = await repo.itemKinds(tx, itemIds);
        const wrong = body.lines.flatMap((l, i) => (kinds.get(l.itemId) === "DRUG" ? [] : [{ field: `lines.${i}.itemId`, message: "Consumables and implants are received into the OT store" }]));
        if (wrong.length > 0) throw problems.validation(wrong);
      }
      const inactive = itemIds.filter((id) => states.get(id) === false);
      if (inactive.length > 0) throw new HttpProblem(422, PROBLEM.ITEM_INACTIVE, "A drug on this receipt is inactive and cannot be received", { itemIds: inactive });
      const close = body.lines.flatMap((l, i) => (tooCloseToExpiry(l.expiryDate, today) ? [i] : []));
      if (close.length > 0) {
        throw new HttpProblem(422, PROBLEM.TOO_CLOSE_TO_EXPIRY, `A batch must expire more than ${MIN_SHELF_LIFE_DAYS} days from the receipt date`, { lines: close });
      }
      if (await repo.invoiceReceived(tx, body.vendorId, body.invoiceNo)) throw problems.conflict("This vendor's invoice number is already received");
      // Batches: reuse one that is in stock (it must match), else write it.
      const batchIds = [];
      const mismatched = [];
      for (const [i, l] of body.lines.entries()) {
        let batch = await repo.batchOf(tx, l.itemId, l.batchNo);
        if (!batch) {
          const id = await repo.insertBatch(tx, l);
          batch = id ? { id, expiryDate: l.expiryDate, packSize: l.packSize, mrpPackPaise: l.mrpPackPaise } : await repo.batchOf(tx, l.itemId, l.batchNo);
        }
        if (batch.expiryDate !== l.expiryDate || batch.packSize !== l.packSize || batch.mrpPackPaise !== l.mrpPackPaise) mismatched.push(i);
        batchIds.push(batch.id);
      }
      if (mismatched.length > 0) {
        throw new HttpProblem(409, PROBLEM.BATCH_MISMATCH, "A batch you entered is already in stock with another expiry date, pack size or MRP: check the batch number", { lines: mismatched });
      }
      const receiptId = await repo.insertReceipt(tx, { storeId: store.id, vendorId: body.vendorId, invoiceNo: body.invoiceNo, invoiceDate: body.invoiceDate });
      const movements = [];
      for (const [i, l] of body.lines.entries()) {
        const lineId = await repo.insertReceiptLine(tx, { receiptId, itemId: l.itemId, batchId: batchIds[i], quantity: l.quantity, packSize: l.packSize, mrpPackPaise: l.mrpPackPaise, costPackPaise: l.costPackPaise });
        movements.push({ batchId: batchIds[i], quantity: l.quantity, reason: "RECEIPT", sourceId: lineId });
      }
      await postMovements(tx, store.id, movements);
      return { status: 201, resourceId: receiptId };
    });
    if (out.replayed) await recordAccess(tx, "goods_receipt", out.resourceId);
    return { replayed: out.replayed, status: out.status, receipt: await receiptView(tx, out.resourceId) };
  });
}

/** One receipt as the screens show it, inside the caller's transaction. */
async function receiptView(db, id) {
  const r = await repo.receiptById(db, id);
  if (!r) throw new Error("goods receipts: the receipt is gone");
  const lines = await repo.receiptLines(db, id);
  return {
    id: r.id,
    vendor: { name: r.vendorName },
    invoiceNo: r.invoiceNo,
    invoiceDate: r.invoiceDate,
    receivedAt: r.receivedAt.toISOString(),
    receivedBy: { displayName: r.receivedBy ?? null },
    store: { code: r.storeCode, name: r.storeName },
    lineCount: lines.length,
    totalCostPaise: lines.reduce((sum, l) => sum + Math.floor((l.quantity * l.costPackPaise) / l.packSize), 0),
    lines,
  };
}

/** GET /pharmacy/goods-receipts: the newest receipts. */
export async function listGoodsReceipts(db) {
  const rows = await repo.listReceipts(db, RECEIPTS_LISTED);
  return {
    receipts: rows.map((r) => ({
      id: r.id,
      vendor: { name: r.vendorName },
      invoiceNo: r.invoiceNo,
      invoiceDate: r.invoiceDate,
      receivedAt: r.receivedAt,
      storeCode: r.storeCode,
      lineCount: r.lineCount,
      totalCostPaise: r.totalCostPaise,
    })),
  };
}

/** GET /pharmacy/goods-receipts/:id: the receipt with its lines (logged as opened); 404 when there is none. */
export async function getGoodsReceipt({ prisma, ctx, id }) {
  return withTx(prisma, ctx, async (tx) => {
    const r = await repo.receiptById(tx, id);
    if (!r) throw problems.notFound();
    await recordAccess(tx, "goods_receipt", r.id);
    return { receipt: await receiptView(tx, r.id) };
  });
}

/** GET /pharmacy/stock?q=: drugs with what is on hand and the batches that hold it, soonest expiry first. */
/** The store a stock list or the near-expiry list reads: absent = the OPD pharmacy; the in-transit store is never listed (409 store_not_countable); unknown 404. */
async function listedStore(db, storeCode) {
  if (storeCode === undefined) return { ...(await opdStore(db)), kind: "PHARMACY" };
  const store = await repo.storeByCode(db, storeCode);
  if (!store) throw problems.notFound();
  if (store.kind === "TRANSIT") throw new HttpProblem(409, PROBLEM.STORE_NOT_COUNTABLE, "The in-transit store has no stock list");
  return store;
}
export async function getStock(db, q, storeCode, caller) {
  const store = await listedStore(db, storeCode);
  await refuseWhileCounting(db, caller, store.id);
  const items = await repo.stockItems(db, { storeId: store.id, q: q ?? null, limit: STOCK_ITEMS_LISTED, anyItem: store.kind !== "PHARMACY" });
  const batches = await repo.stockBatches(db, { storeId: store.id, itemIds: items.map((i) => i.id) });
  return {
    items: items.map((i) => ({
      item: { id: i.id, code: i.code, name: i.name, strength: i.strength, form: i.form, schedule: i.schedule },
      onHand: i.onHand,
      batches: batches.filter((b) => b.itemId === i.id).map(({ itemId: _itemId, ...b }) => b),
    })),
  };
}

/** GET /pharmacy/near-expiry: batches on the shelf expiring within 180 days, expired ones included, soonest first. */
export async function getNearExpiry(db, today, storeCode, caller) {
  const store = await listedStore(db, storeCode);
  await refuseWhileCounting(db, caller, store.id);
  const rows = await repo.nearExpiry(db, { storeId: store.id, until: addDays(today, NEAR_EXPIRY_DAYS), limit: NEAR_EXPIRY_LISTED });
  return {
    days: NEAR_EXPIRY_DAYS,
    batches: rows.map((r) => ({
      item: { code: r.code, name: r.name, strength: r.strength },
      batchNo: r.batchNo,
      expiryDate: r.expiryDate,
      onHand: r.onHand,
      expired: r.expiryDate < today,
    })),
  };
}
