// Stock-side tables: pharmacy_store, vendor, drug_batch, goods_receipt,
// goods_receipt_line and the reads of stock_balance (stock, near expiry).
// Triggers (HIS17) are the backstop for every rule the service checks first.
// Money is selected as text and read with fromDbPaise.
import { Prisma } from "@prisma/client";
import { toDbDate } from "#platform/db/dates.js";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The store with this code: { id, name, kind } or null. */
export async function storeByCode(db, code) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, name, kind::text AS kind, unit_id::text AS "unitId" FROM pharmacy_store WHERE code = ${code} AND active`;
  return row ?? null;
}

/** The active stores a receipt may go into, by code: [{ code, name }]. */
export function receiptStores(db, codes) {
  return db.$queryRaw`SELECT code, name FROM pharmacy_store WHERE code = ANY(${codes}::text[]) AND active ORDER BY name`;
}

/**
 * Active items a receipt may hold, by name, at most `limit`: drugs of the formulary and, when `stockToo`, consumables and
 * implants (slice 22, O2). Every word of `q` matches the code (prefix), the generic, the brand or the strength.
 */
export function searchReceiptItems(db, { q, stockToo, limit }) {
  const words = q === null ? [] : q.split(/\s+/).filter(Boolean).slice(0, 6);
  const matches = words.map((word) => {
    const w = escapeLike(word);
    return Prisma.sql`(i.code LIKE upper(${w}) || '%' ESCAPE '\\' OR g.name ILIKE '%' || ${w} || '%' ESCAPE '\\' OR i.brand_name ILIKE '%' || ${w} || '%' ESCAPE '\\' OR i.strength ILIKE '%' || ${w} || '%' ESCAPE '\\')`;
  });
  const text = matches.length === 0 ? Prisma.empty : Prisma.sql`AND ${Prisma.join(matches, " AND ")}`;
  const kinds = stockToo ? Prisma.sql`(i.kind = 'DRUG' AND i.in_formulary) OR i.kind IN ('CONSUMABLE', 'IMPLANT')` : Prisma.sql`i.kind = 'DRUG' AND i.in_formulary`;
  return db.$queryRaw`
    SELECT i.id::text AS id, i.kind, i.code, trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength)) AS name,
           i.unit_word AS "unitWord", i.serial_tracked AS "serialTracked"
      FROM drug_item i LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE i.active AND (${kinds}) ${text}
     ORDER BY name, i.code
     LIMIT ${limit}`;
}

/** Active vendors by name. */
export function listVendors(db) {
  return db.$queryRaw`SELECT id::text AS id, name, gstin FROM vendor WHERE active ORDER BY name, id`;
}

/** Whether the vendor exists and is active. */
export async function vendorIsActive(db, id) {
  const [row] = await db.$queryRaw`SELECT 1 AS ok FROM vendor WHERE id = ${id}::uuid AND active`;
  return row !== undefined;
}

/** Whether the vendor exists at all: null, or { active }. */
export async function vendorState(db, id) {
  const [row] = await db.$queryRaw`SELECT active FROM vendor WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** Of the drug items among `ids` (those that exist): a Map from id to whether it is active. */
export async function itemActiveStates(db, ids) {
  const rows = await db.$queryRaw`SELECT id::text AS id, active FROM drug_item WHERE id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r.active]));
}

/** Of the items among `ids` (those that exist): a Map from id to its kind (DRUG, CONSUMABLE or IMPLANT). */
export async function itemKinds(db, ids) {
  const rows = await db.$queryRaw`SELECT id::text AS id, kind FROM drug_item WHERE id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r.kind]));
}

/** The ids among `ids` that are active drug items. */
export async function activeItemIds(db, ids) {
  const rows = await db.$queryRaw`SELECT id::text AS id FROM drug_item WHERE id = ANY(${ids}::uuid[]) AND active`;
  return new Set(rows.map((r) => r.id));
}

/** Whether this vendor's invoice number was already received. */
export async function invoiceReceived(db, vendorId, invoiceNo) {
  const [row] = await db.$queryRaw`SELECT 1 AS ok FROM goods_receipt WHERE vendor_id = ${vendorId}::uuid AND invoice_no = ${invoiceNo}`;
  return row !== undefined;
}

/** A batch by item and batch number: { id, expiryDate, packSize, mrpPackPaise } or null. */
export async function batchOf(db, itemId, batchNo) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, expiry_date::text AS "expiryDate", pack_size AS "packSize", mrp_pack_paise::text AS mrp
      FROM drug_batch WHERE item_id = ${itemId}::uuid AND batch_no = ${batchNo}`;
  return row ? { id: row.id, expiryDate: row.expiryDate, packSize: row.packSize, mrpPackPaise: fromDbPaise(row.mrp) } : null;
}

/**
 * Writes a new batch unless a twin got there first (ON CONFLICT DO NOTHING:
 * an error would abort the transaction). The new id, or null when the batch
 * already existed.
 */
export async function insertBatch(tx, b) {
  const [row] = await tx.$queryRaw`
    INSERT INTO drug_batch (item_id, batch_no, expiry_date, pack_size, mrp_pack_paise, cost_pack_paise)
    VALUES (${b.itemId}::uuid, ${b.batchNo}, ${b.expiryDate}::date, ${b.packSize}, ${toDbPaise(b.mrpPackPaise)}, ${toDbPaise(b.costPackPaise)})
    ON CONFLICT (item_id, batch_no) DO NOTHING
    RETURNING id::text AS id`;
  return row?.id ?? null;
}

/** Writes the receipt header; its id. */
export async function insertReceipt(tx, r) {
  const row = await tx.goodsReceipt.create({
    data: { storeId: r.storeId, vendorId: r.vendorId, invoiceNo: r.invoiceNo, invoiceDate: toDbDate(r.invoiceDate) },
    select: { id: true },
  });
  return row.id;
}

/** Writes one receipt line; its id. */
export async function insertReceiptLine(tx, l) {
  const row = await tx.goodsReceiptLine.create({
    data: {
      receiptId: l.receiptId,
      itemId: l.itemId,
      batchId: l.batchId,
      quantity: l.quantity,
      packSize: l.packSize,
      mrpPackPaise: toDbPaise(l.mrpPackPaise),
      costPackPaise: toDbPaise(l.costPackPaise),
    },
    select: { id: true },
  });
  return row.id;
}

/** The newest `limit` receipts: [{ id, vendorName, invoiceNo, invoiceDate, receivedAt, lineCount, totalCostPaise }]. */
export async function listReceipts(db, limit) {
  const rows = await db.$queryRaw`
    SELECT r.id::text AS id, v.name AS "vendorName", r.invoice_no AS "invoiceNo", r.invoice_date::text AS "invoiceDate",
           r.received_at AS "receivedAt", count(l.id)::int AS "lineCount", st.code AS "storeCode",
           coalesce(sum(l.quantity::bigint * l.cost_pack_paise / l.pack_size), 0)::text AS total
      FROM goods_receipt r
      JOIN vendor v ON v.id = r.vendor_id
      JOIN pharmacy_store st ON st.id = r.store_id
      LEFT JOIN goods_receipt_line l ON l.receipt_id = r.id
     GROUP BY r.id, v.name, st.code
     ORDER BY r.received_at DESC, r.id DESC
     LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    vendorName: r.vendorName,
    invoiceNo: r.invoiceNo,
    invoiceDate: r.invoiceDate,
    receivedAt: r.receivedAt.toISOString(),
    lineCount: r.lineCount,
    storeCode: r.storeCode,
    totalCostPaise: fromDbPaise(r.total),
  }));
}

/** One receipt header, or null. */
export async function receiptById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT r.id::text AS id, v.name AS "vendorName", r.invoice_no AS "invoiceNo", r.invoice_date::text AS "invoiceDate",
           r.received_at AS "receivedAt", u.display_name AS "receivedBy", st.code AS "storeCode", st.name AS "storeName"
      FROM goods_receipt r
      JOIN vendor v ON v.id = r.vendor_id
      JOIN pharmacy_store st ON st.id = r.store_id
      LEFT JOIN app_user u ON u.id = r.created_by_id
     WHERE r.id = ${id}::uuid`;
  return r ?? null;
}

/** A receipt's lines in the order they were written. */
export async function receiptLines(db, receiptId) {
  const rows = await db.$queryRaw`
    SELECT l.id::text AS id, i.code, coalesce(g.name, i.brand_name) AS name, coalesce(i.strength, i.unit_word) AS strength, coalesce(i.form::text, lower(i.kind)) AS form,
           b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate",
           l.pack_size AS "packSize", l.quantity, l.mrp_pack_paise::text AS mrp, l.cost_pack_paise::text AS cost
      FROM goods_receipt_line l
      JOIN drug_item i ON i.id = l.item_id
      LEFT JOIN drug_generic g ON g.id = i.generic_id
      JOIN drug_batch b ON b.id = l.batch_id
     WHERE l.receipt_id = ${receiptId}::uuid
     ORDER BY l.created_at, l.id`;
  return rows.map((r) => ({
    item: { code: r.code, name: r.name, strength: r.strength, form: r.form },
    batchNo: r.batchNo,
    expiryDate: r.expiryDate,
    packSize: r.packSize,
    quantity: r.quantity,
    mrpPackPaise: fromDbPaise(r.mrp),
    costPackPaise: fromDbPaise(r.cost),
  }));
}

/** The active formulary items matching `q` (a code prefix or part of a brand or generic name) with what is on hand, by name. */
export async function stockItems(db, { storeId, q, limit, anyItem = false }) {
  const text =
    q === null
      ? Prisma.empty
      : Prisma.sql`AND (i.code LIKE upper(${escapeLike(q)}) || '%' ESCAPE '\\' OR g.name ILIKE '%' || ${escapeLike(q)} || '%' ESCAPE '\\' OR i.brand_name ILIKE '%' || ${escapeLike(q)} || '%' ESCAPE '\\')`;
  return db.$queryRaw`
    SELECT i.id::text AS id, i.code, coalesce(g.name, i.brand_name) AS name, i.form::text AS form, i.strength, i.schedule::text AS schedule,
           coalesce((SELECT sum(s.on_hand) FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id
                      WHERE s.store_id = ${storeId}::uuid AND b.item_id = i.id), 0)::int AS "onHand"
      FROM drug_item i LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE i.active AND (${anyItem} OR (i.in_formulary AND g.active AND i.generic_id IS NOT NULL)) ${text}
     ORDER BY coalesce(g.name, i.brand_name), i.strength, i.code
     LIMIT ${limit}`;
}

/** The batches with stock (on hand above zero) of these items, soonest expiry first: [{ itemId, batchNo, expiryDate, onHand, packSize, mrpPackPaise }]. */
export async function stockBatches(db, { storeId, itemIds }) {
  if (itemIds.length === 0) return [];
  const rows = await db.$queryRaw`
    SELECT b.item_id::text AS "itemId", b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", s.on_hand AS "onHand",
           b.pack_size AS "packSize", b.mrp_pack_paise::text AS mrp
      FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id
     WHERE s.store_id = ${storeId}::uuid AND b.item_id = ANY(${itemIds}::uuid[]) AND s.on_hand > 0
     ORDER BY b.expiry_date, b.batch_no, b.id`;
  return rows.map((r) => ({ itemId: r.itemId, batchNo: r.batchNo, expiryDate: r.expiryDate, onHand: r.onHand, packSize: r.packSize, mrpPackPaise: fromDbPaise(r.mrp) }));
}

/** Batches on the shelf (on hand above zero) expiring on or before `until` (expired ones too), soonest first. */
export async function nearExpiry(db, { storeId, until, limit }) {
  // LEFT JOIN: the main and OT stores hold consumables and implants, which have no generic.
  return db.$queryRaw`
    SELECT i.code, coalesce(g.name, i.brand_name) AS name, i.strength, b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", s.on_hand AS "onHand"
      FROM stock_balance s
      JOIN drug_batch b ON b.id = s.batch_id
      JOIN drug_item i ON i.id = b.item_id
      LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE s.store_id = ${storeId}::uuid AND s.on_hand > 0 AND b.expiry_date <= ${until}::date
     ORDER BY b.expiry_date, coalesce(g.name, i.brand_name), b.batch_no, b.id
     LIMIT ${limit}`;
}
