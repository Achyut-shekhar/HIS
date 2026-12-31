// Stock counts, their lines and the batches found that a store has no record of (tables pharmacy_stock_count, pharmacy_count_line, pharmacy_count_unrecorded; slice 29, E8) and the reads
// of expired stock. Quantities are UNITS. The system quantity of a line is stamped by the database when the line is counted (pharmacy_count_line_guard).
import { Prisma } from "@prisma/client";
import { fromDbPaise } from "#platform/db/money.js";

const ITEM_NAME = Prisma.sql`trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength))`;

/** The active store with this code: { id, code, name, kind, unitId } or null. */
export async function storeByCode(db, code) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, code, name, kind::text AS kind, unit_id::text AS "unitId" FROM pharmacy_store WHERE code = ${code} AND active`;
  return r ?? null;
}
/** Locks the store row (a count of one store starts, and a write-off is proposed, one at a time). */
export async function lockStoreRow(tx, storeId) {
  await tx.$queryRaw`SELECT id FROM pharmacy_store WHERE id = ${storeId}::uuid FOR NO KEY UPDATE`;
}

const COUNT_COLUMNS = Prisma.sql`
  c.id::text AS id, c.number, c.status, c.version, c.item_kind AS "itemKind", c.store_id::text AS "storeId", st.code AS "storeCode", st.name AS "storeName", st.unit_id::text AS "storeUnitId",
  c.created_at AS "createdAt", to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdText",
  (SELECT count(*)::int FROM pharmacy_count_line l WHERE l.count_id = c.id) AS "lineCount",
  (SELECT count(*)::int FROM pharmacy_count_line l WHERE l.count_id = c.id AND l.counted_units IS NOT NULL) AS "countedCount",
  (SELECT a.id::text FROM pharmacy_stock_adjustment a WHERE a.count_id = c.id ORDER BY a.created_at DESC LIMIT 1) AS "adjustmentId",
  coalesce(his_user_staff_id(c.created_by_id)::text, c.created_by_id::text) AS "startedStaffId", coalesce(his_user_staff_name(c.created_by_id), cu.display_name) AS "startedName"`;
const COUNT_FROM = Prisma.sql`FROM pharmacy_stock_count c JOIN pharmacy_store st ON st.id = c.store_id JOIN app_user cu ON cu.id = c.created_by_id`;

const countRow = (r) => ({
  id: r.id,
  number: r.number,
  status: r.status,
  version: r.version,
  itemKind: r.itemKind,
  store: { id: r.storeId, code: r.storeCode, name: r.storeName },
  storeUnitId: r.storeUnitId,
  startedAt: r.createdAt.toISOString(),
  createdText: r.createdText,
  startedBy: { staffId: r.startedStaffId, fullName: r.startedName },
  lineCount: r.lineCount,
  countedCount: r.countedCount,
  adjustmentId: r.adjustmentId,
});

export async function countById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${COUNT_COLUMNS} ${COUNT_FROM} WHERE c.id = ${id}::uuid`;
  return r ? countRow(r) : null;
}

/** The count of a store that is not finished (OPEN, or SUBMITTED while its adjustment waits): { id, status } or null. One at a time: a second count would take its system quantity from a ledger that does not yet carry the first adjustment. */
export async function openCountOf(db, storeId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, status FROM pharmacy_stock_count WHERE store_id = ${storeId}::uuid AND status IN ('OPEN', 'SUBMITTED')`;
  return r ?? null;
}

/** A page of counts, newest first. visibleUnitIds: null = every store, else the stores of those units. after = { at, id }. */
export async function listCounts(db, { storeCode, status, visibleUnitIds, after, limit }) {
  const sc = storeCode ? Prisma.sql`AND st.code = ${storeCode}` : Prisma.empty;
  const stt = status ? Prisma.sql`AND c.status = ${status}` : Prisma.empty;
  const vis = visibleUnitIds === null ? Prisma.empty : Prisma.sql`AND st.unit_id = ANY(${visibleUnitIds}::uuid[])`;
  const pg = after ? Prisma.sql`AND (c.created_at, c.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : Prisma.empty;
  const rows = await db.$queryRaw`SELECT ${COUNT_COLUMNS} ${COUNT_FROM} WHERE true ${sc} ${stt} ${vis} ${pg} ORDER BY c.created_at DESC, c.id DESC LIMIT ${limit}`;
  return rows.map(countRow);
}

/** The count row locked FOR UPDATE: { id, status, version, storeId, itemKind } or null. */
export async function lockCount(tx, id) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, status, version, store_id::text AS "storeId", item_kind AS "itemKind" FROM pharmacy_stock_count WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

export async function insertCount(tx, { number, storeId, itemKind }) {
  const [r] = await tx.$queryRaw`INSERT INTO pharmacy_stock_count (number, store_id, item_kind) VALUES (${number}, ${storeId}::uuid, ${itemKind}) RETURNING id::text AS id`;
  return r.id;
}
/** Writes the sheet: a line for every batch the store has a balance row for (of the item kind, when limited). Returns the number of lines. */
export async function insertSheet(tx, { countId, storeId, itemKind }) {
  const kind = itemKind ? Prisma.sql`AND i.kind::text = ${itemKind}` : Prisma.empty;
  return tx.$executeRaw`
    INSERT INTO pharmacy_count_line (count_id, batch_id)
    SELECT ${countId}::uuid, s.batch_id FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id JOIN drug_item i ON i.id = b.item_id
     WHERE s.store_id = ${storeId}::uuid ${kind} ORDER BY s.batch_id`;
}
export async function setCountStatus(tx, { id, status, cancelReason = null }) {
  const n = await tx.$executeRaw`UPDATE pharmacy_stock_count SET status = ${status}, cancel_reason = ${cancelReason}, version = version + 1 WHERE id = ${id}::uuid`;
  if (n !== 1) throw new Error("pharmacy count: the locked count did not change");
}

/** The lines of a count in item-name, expiry, batch order, with the cost of the batch: system and difference are filled in once a line is counted. */
export async function linesOf(db, countId) {
  const rows = await db.$queryRaw`
    SELECT l.id::text AS id, i.id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", i.kind::text AS "itemKind", l.batch_id::text AS "batchId", b.batch_no AS "batchNo",
           b.expiry_date::text AS "expiryDate", l.counted_units AS "countedUnits", l.counted_at AS "countedAt", l.system_units AS "systemUnits", l.reason, l.note, l.revealed_at IS NOT NULL AS revealed
      FROM pharmacy_count_line l JOIN drug_batch b ON b.id = l.batch_id JOIN drug_item i ON i.id = b.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE l.count_id = ${countId}::uuid ORDER BY ${ITEM_NAME}, b.expiry_date, b.batch_no, l.id`;
  return rows.map((r) => ({
    id: r.id,
    item: { id: r.itemId, code: r.itemCode, name: r.itemName, kind: r.itemKind },
    batchId: r.batchId,
    batchNo: r.batchNo,
    expiryDate: r.expiryDate,
    countedUnits: r.countedUnits,
    countedAt: r.countedAt ? r.countedAt.toISOString() : null,
    systemUnits: r.systemUnits,
    reason: r.reason,
    note: r.note,
    revealed: r.revealed,
  }));
}

/** The lines of a count by id, locked? No: the caller locks the balance rows. Returns { id, batchId, countedUnits, systemUnits } of the lines that belong to this count. */
export async function linesByIds(db, { countId, lineIds }) {
  return db.$queryRaw`
    SELECT id::text AS id, batch_id::text AS "batchId", counted_units AS "countedUnits", system_units AS "systemUnits", revealed_at IS NOT NULL AS revealed
      FROM pharmacy_count_line WHERE count_id = ${countId}::uuid AND id = ANY(${lineIds}::uuid[]) ORDER BY batch_id`;
}
/** Records the counted units of a line (the database stamps the time and the system quantity). */
export async function setCounted(tx, { id, countedUnits }) {
  const n = await tx.$executeRaw`UPDATE pharmacy_count_line SET counted_units = ${countedUnits}, counted_at = clock_timestamp() WHERE id = ${id}::uuid`;
  if (n !== 1) throw new Error("pharmacy count: the line did not change");
}
export async function setReason(tx, { id, reason, note }) {
  const n = await tx.$executeRaw`UPDATE pharmacy_count_line SET reason = ${reason}, note = ${note} WHERE id = ${id}::uuid`;
  if (n !== 1) throw new Error("pharmacy count: the line did not change");
}

/** The lines with what the adjustment needs: { id, batchId, countedUnits, systemUnits, reason, note }, locked FOR UPDATE in batch id order. */
export async function lockLinesForSubmit(tx, countId) {
  return tx.$queryRaw`
    SELECT id::text AS id, batch_id::text AS "batchId", counted_units AS "countedUnits", system_units AS "systemUnits", reason, note
      FROM pharmacy_count_line WHERE count_id = ${countId}::uuid ORDER BY batch_id FOR UPDATE`;
}
/** Marks counted lines as revealed (a submit named them as different): their counted figure is final. Returns the number marked. */
export async function markRevealed(tx, lineIds) {
  return tx.$executeRaw`UPDATE pharmacy_count_line SET revealed_at = now() WHERE id = ANY(${lineIds}::uuid[]) AND revealed_at IS NULL AND counted_units IS NOT NULL`;
}

export async function unrecordedOf(db, countId) {
  const rows = await db.$queryRaw`
    SELECT u.id::text AS id, i.id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", u.batch_no AS "batchNo", u.expiry_date::text AS "expiryDate", u.units, u.note
      FROM pharmacy_count_unrecorded u JOIN drug_item i ON i.id = u.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE u.count_id = ${countId}::uuid ORDER BY ${ITEM_NAME}, u.batch_no, u.id`;
  return rows.map((r) => ({ id: r.id, item: { id: r.itemId, code: r.itemCode, name: r.itemName }, batchNo: r.batchNo, expiryDate: r.expiryDate, units: r.units, note: r.note }));
}
export async function insertUnrecorded(tx, { countId, itemId, batchNo, expiryDate, units, note }) {
  await tx.$executeRaw`
    INSERT INTO pharmacy_count_unrecorded (count_id, item_id, batch_no, expiry_date, units, note) VALUES (${countId}::uuid, ${itemId}::uuid, ${batchNo}, ${expiryDate}::date, ${units}, ${note})`;
}
/** Whether the store has a balance row for the item's batch number. */
export async function storeKnowsBatch(db, { storeId, itemId, batchNo }) {
  const [r] = await db.$queryRaw`
    SELECT 1 AS x FROM drug_batch b JOIN stock_balance s ON s.batch_id = b.id AND s.store_id = ${storeId}::uuid WHERE b.item_id = ${itemId}::uuid AND b.batch_no = ${batchNo}`;
  return Boolean(r);
}
export async function itemFacts(db, id) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, kind::text AS kind, active FROM drug_item WHERE id = ${id}::uuid`;
  return r ?? null;
}

// ---- Expired stock
/** Batches with stock whose expiry date has passed, by store (never TRANSIT); storeId null = every store. valuePaise = on hand x cost per unit, rounded up per batch. */
export async function expiredRows(db, { storeId, limit }) {
  const only = storeId ? Prisma.sql`AND s.store_id = ${storeId}::uuid` : Prisma.empty;
  const rows = await db.$queryRaw`
    SELECT st.id::text AS "storeId", st.code AS "storeCode", st.name AS "storeName", i.id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", coalesce(g.essential, false) AS essential,
           b.id::text AS "batchId", b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", s.on_hand AS "onHand",
           ((s.on_hand::bigint * b.cost_pack_paise + b.pack_size - 1) / b.pack_size)::text AS value
      FROM stock_balance s JOIN pharmacy_store st ON st.id = s.store_id AND st.kind <> 'TRANSIT' AND st.active JOIN drug_batch b ON b.id = s.batch_id
      JOIN drug_item i ON i.id = b.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE s.on_hand > 0 AND b.expiry_date < public.hospital_today() ${only}
     ORDER BY st.name, b.expiry_date, ${ITEM_NAME}, b.batch_no, b.id LIMIT ${limit}`;
  return rows.map((r) => ({
    store: { id: r.storeId, code: r.storeCode, name: r.storeName },
    item: { id: r.itemId, code: r.itemCode, name: r.itemName, essential: r.essential },
    batchId: r.batchId,
    batchNo: r.batchNo,
    expiryDate: r.expiryDate,
    onHand: r.onHand,
    valuePaise: fromDbPaise(r.value),
  }));
}
/** The pending expired write-offs: [{ storeCode, approvalRequestId }]. */
export async function pendingWriteOffs(db) {
  return db.$queryRaw`
    SELECT st.code AS "storeCode", ar.id::text AS "approvalRequestId"
      FROM pharmacy_stock_adjustment a JOIN pharmacy_store st ON st.id = a.store_id JOIN approval_request ar ON ar.kind = 'pharmacy.stock_adjustment' AND ar.subject_id = a.id
     WHERE a.source = 'EXPIRED_WRITE_OFF' AND a.status = 'PENDING' ORDER BY st.code`;
}
/** The pending write-off of a store: { adjustmentId, approvalRequestId } or null. */
export async function pendingWriteOffOf(db, storeId) {
  const [r] = await db.$queryRaw`
    SELECT a.id::text AS "adjustmentId", ar.id::text AS "approvalRequestId"
      FROM pharmacy_stock_adjustment a JOIN approval_request ar ON ar.kind = 'pharmacy.stock_adjustment' AND ar.subject_id = a.id
     WHERE a.store_id = ${storeId}::uuid AND a.source = 'EXPIRED_WRITE_OFF' AND a.status = 'PENDING' LIMIT 1`;
  return r ?? null;
}
/** The expired batches of a store with stock, locked FOR UPDATE in batch id order: [{ batchId, onHand }]. */
export async function lockExpiredBatches(tx, storeId) {
  return tx.$queryRaw`
    SELECT s.batch_id::text AS "batchId", s.on_hand AS "onHand" FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id
     WHERE s.store_id = ${storeId}::uuid AND s.on_hand > 0 AND b.expiry_date < public.hospital_today() ORDER BY s.batch_id FOR UPDATE OF s`;
}
