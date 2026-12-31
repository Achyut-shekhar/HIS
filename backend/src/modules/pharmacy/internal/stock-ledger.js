// The stock ledger engine (spec slice 8, D2). Stock moves only by a document,
// one append-only stock_ledger row each, and stock_balance (what is on the
// shelf by store and batch) is moved only by the ledger's own trigger
// (stock_ledger_guard, HIS17); its CHECK keeps it from going below zero.
//
// Lock order, always: batches in ascending batch id. A request that reads the
// stock to decide (a dispense) first takes lockStock (FOR UPDATE, ordered by
// batch id) on the batches it may take from, then writes its ledger rows through
// postMovements, which sorts by batch id too. So two requests never wait on
// each other in a cycle, and parallel dispenses of the last units serialise
// on the batch row: each sees what the earlier one left.
import { toDbDate } from "#platform/db/dates.js";
import { fromDbDate } from "#platform/db/dates.js";

/**
 * Locks the store's balance rows of every batch of these items (FOR UPDATE,
 * in batch-id order) and returns them with the batch facts:
 * [{ batchId, itemId, batchNo, expiryDate, packSize, mrpPackPaise, onHand }]
 * (a batch with no balance row has never been received here and is absent).
 * Call it first, inside the caller's transaction, before reading stock to
 * decide how much to take.
 */
export async function lockStock(tx, storeId, itemIds) {
  if (itemIds.length === 0) return [];
  const rows = await tx.$queryRaw`
    SELECT b.id::text AS "batchId", b.item_id::text AS "itemId", b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate",
           b.pack_size AS "packSize", b.mrp_pack_paise::text AS mrp, s.on_hand AS "onHand"
      FROM stock_balance s
      JOIN drug_batch b ON b.id = s.batch_id
     WHERE s.store_id = ${storeId}::uuid AND b.item_id = ANY(${itemIds}::uuid[])
     ORDER BY b.id
       FOR UPDATE OF s`;
  return rows.map((r) => ({
    batchId: r.batchId,
    itemId: r.itemId,
    batchNo: r.batchNo,
    expiryDate: r.expiryDate,
    packSize: r.packSize,
    mrpPackPaise: Number(r.mrp),
    onHand: r.onHand,
  }));
}

/**
 * Writes the movements, in batch-id order. Each is { batchId, quantity (signed,
 * not 0), reason: "RECEIPT" | "DISPENSE" | "DISPENSE_CANCEL", sourceId }: the
 * database checks it against the document it names (the goods receipt line or
 * the dispense line's batch) and moves the balance.
 */
export async function postMovements(tx, storeId, movements) {
  const ordered = [...movements].sort((a, b) => (a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0));
  for (const m of ordered) {
    await tx.stockLedger.create({ data: { storeId, batchId: m.batchId, quantity: m.quantity, reason: m.reason, sourceId: m.sourceId }, select: { id: true } });
  }
}

export { fromDbDate, toDbDate };

/**
 * Locks the balance rows of exactly these batches in the store (FOR UPDATE, batch-id order) and returns { batchId, onHand }: a batch with no balance row is absent.
 * For a document that names batches (an adjustment, a count line) rather than items.
 */
export async function lockBatches(tx, storeId, batchIds) {
  if (batchIds.length === 0) return [];
  return tx.$queryRaw`
    SELECT s.batch_id::text AS "batchId", s.on_hand AS "onHand" FROM stock_balance s
     WHERE s.store_id = ${storeId}::uuid AND s.batch_id = ANY(${batchIds}::uuid[]) ORDER BY s.batch_id FOR UPDATE`;
}
