// Purchase orders and receipts against an order (tables pharmacy_purchase_order, pharmacy_purchase_order_line, pharmacy_receipt_batch and goods_receipt.order_id;
// slice 29, E4 and E5). Packs count packs; money is selected as text and read with fromDbPaise. The database's own rules (HIS38) back every check the services make.
import { Prisma } from "@prisma/client";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

export const ORDER_KIND = "pharmacy.purchase_order";

const ITEM_NAME = Prisma.sql`trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength))`;

const ORDER_COLUMNS = Prisma.sql`
  o.id::text AS id, o.number, o.status, o.version, o.vendor_id::text AS "vendorId", v.name AS "vendorName", o.store_id::text AS "storeId",
  o.order_date::text AS "orderDate", o.expected_date::text AS "expectedDate", o.note, o.total_paise::text AS total, o.closed_reason AS "closedReason",
  o.decided_at AS "decidedAt", o.created_at AS "createdAt", to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdText",
  o.created_by_id::text AS "createdById", (SELECT count(*)::int FROM pharmacy_purchase_order_line l WHERE l.order_id = o.id) AS "lineCount",
  ar.id::text AS "approvalRequestId", ar.decided_by_id::text AS "approverId",
  coalesce(his_user_staff_id(o.created_by_id)::text, o.created_by_id::text) AS "raisedStaffId", coalesce(his_user_staff_name(o.created_by_id), raisedu.display_name) AS "raisedName",
  coalesce(his_user_staff_id(ar.decided_by_id)::text, ar.decided_by_id::text) AS "deciderStaffId", coalesce(his_user_staff_name(ar.decided_by_id), deciderru.display_name) AS "deciderName"`;
const ORDER_FROM = Prisma.sql`
  FROM pharmacy_purchase_order o
  JOIN vendor v ON v.id = o.vendor_id
  JOIN app_user raisedu ON raisedu.id = o.created_by_id
  LEFT JOIN approval_request ar ON ar.kind = ${ORDER_KIND} AND ar.subject_id = o.id
  LEFT JOIN app_user deciderru ON deciderru.id = ar.decided_by_id`;

const orderRow = (r) => ({
  id: r.id,
  number: r.number,
  status: r.status,
  version: r.version,
  vendorId: r.vendorId,
  vendorName: r.vendorName,
  storeId: r.storeId,
  orderDate: r.orderDate,
  expectedDate: r.expectedDate,
  note: r.note,
  totalPaise: fromDbPaise(r.total),
  closedReason: r.closedReason,
  decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
  createdAt: r.createdAt,
  createdText: r.createdText,
  createdById: r.createdById,
  lineCount: r.lineCount,
  approvalRequestId: r.approvalRequestId,
  raisedBy: { staffId: r.raisedStaffId, fullName: r.raisedName },
  decidedBy: r.approverId ? { staffId: r.deciderStaffId ?? r.approverId, fullName: r.deciderName ?? "" } : null,
});

export async function orderById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${ORDER_COLUMNS} ${ORDER_FROM} WHERE o.id = ${id}::uuid`;
  return r ? orderRow(r) : null;
}

/** A page of orders, newest first. status: a status or "OVERDUE"; after = { at, id }. */
export async function listOrders(db, { status, vendorId, after, limit, today }) {
  const st =
    status === undefined || status === null
      ? Prisma.empty
      : status === "OVERDUE"
        ? Prisma.sql`AND o.status IN ('APPROVED', 'PARTLY_RECEIVED') AND o.expected_date < ${today}::date`
        : Prisma.sql`AND o.status = ${status}`;
  const vd = vendorId ? Prisma.sql`AND o.vendor_id = ${vendorId}::uuid` : Prisma.empty;
  const pg = after ? Prisma.sql`AND (o.created_at, o.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : Prisma.empty;
  const rows = await db.$queryRaw`SELECT ${ORDER_COLUMNS} ${ORDER_FROM} WHERE true ${st} ${vd} ${pg} ORDER BY o.created_at DESC, o.id DESC LIMIT ${limit}`;
  return rows.map(orderRow);
}

/** The order row locked FOR UPDATE: { id, status, version, vendorId, storeId, number, orderDate, expectedDate, createdById } or null. */
export async function lockOrder(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, status, version, vendor_id::text AS "vendorId", store_id::text AS "storeId", number, order_date::text AS "orderDate", expected_date::text AS "expectedDate",
           created_by_id::text AS "createdById"
      FROM pharmacy_purchase_order WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

const lineRow = (r) => ({
  id: r.id,
  orderId: r.orderId,
  item: { id: r.itemId, code: r.itemCode, name: r.itemName, essential: r.essential },
  itemKind: r.itemKind,
  contractId: r.contractId,
  packs: r.packs,
  packSize: r.packSize,
  ratePackPaise: fromDbPaise(r.rate),
  acceptedPacks: r.acceptedPacks,
  nonFormulary: r.itemKind === "DRUG" && r.inFormulary === false,
});
const LINE_COLUMNS = Prisma.sql`
  l.id::text AS id, l.order_id::text AS "orderId", l.item_id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", coalesce(g.essential, false) AS essential,
  i.kind::text AS "itemKind", i.in_formulary AS "inFormulary", l.contract_id::text AS "contractId", l.packs, l.pack_size AS "packSize", l.rate_pack_paise::text AS rate,
  l.accepted_packs AS "acceptedPacks"`;
const LINE_FROM = Prisma.sql`FROM pharmacy_purchase_order_line l JOIN drug_item i ON i.id = l.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id`;

/** The lines of the orders, by order id: Map<orderId, [line]> (name order). */
export async function linesOf(db, orderIds) {
  const out = new Map(orderIds.map((id) => [id, []]));
  if (orderIds.length === 0) return out;
  const rows = await db.$queryRaw`SELECT ${LINE_COLUMNS} ${LINE_FROM} WHERE l.order_id = ANY(${orderIds}::uuid[]) ORDER BY ${ITEM_NAME}, l.id`;
  for (const r of rows) out.get(r.orderId).push(lineRow(r));
  return out;
}

/** The order's lines locked FOR UPDATE in id order (the lock order of every writer). */
export async function lockLines(tx, orderId) {
  const ids = await tx.$queryRaw`SELECT id::text AS id FROM pharmacy_purchase_order_line WHERE order_id = ${orderId}::uuid ORDER BY id FOR UPDATE`;
  const map = await linesOf(tx, [orderId]);
  const byId = new Map(map.get(orderId).map((l) => [l.id, l]));
  return ids.map((r) => byId.get(r.id));
}

/** The vendor's contracts valid on `date` for these items, held FOR SHARE (an ending waits for this order): Map<itemId, { id, packSize, ratePackPaise }>. */
export async function contractsOn(tx, { vendorId, itemIds, date }) {
  const rows = await tx.$queryRaw`
    SELECT id::text AS id, item_id::text AS "itemId", pack_size AS "packSize", rate_pack_paise::text AS rate FROM pharmacy_rate_contract
     WHERE vendor_id = ${vendorId}::uuid AND item_id = ANY(${itemIds}::uuid[]) AND valid_from <= ${date}::date AND (valid_to IS NULL OR valid_to >= ${date}::date)
     ORDER BY id FOR SHARE`;
  return new Map(rows.map((r) => [r.itemId, { id: r.id, packSize: r.packSize, ratePackPaise: fromDbPaise(r.rate) }]));
}

/** Items (by id) with an approved non-formulary use in the last 30 hospital days, any patient: Set<itemId>. */
export async function itemsWithRecentApprovedUse(db, itemIds) {
  if (itemIds.length === 0) return new Set();
  const rows = await db.$queryRaw`
    SELECT DISTINCT item_id::text AS id FROM pharmacy_non_formulary_use
     WHERE item_id = ANY(${itemIds}::uuid[]) AND status = 'APPROVED' AND (decided_at AT TIME ZONE 'Asia/Kolkata')::date + 30 >= public.hospital_today()`;
  return new Set(rows.map((r) => r.id));
}

/** The items among `ids` with kind, active, in_formulary: Map<id, { kind, active, inFormulary }>. */
export async function itemFacts(db, ids) {
  const rows = await db.$queryRaw`SELECT id::text AS id, kind::text AS kind, active, in_formulary AS "inFormulary" FROM drug_item WHERE id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** The main store: { id } or null (the order's delivery store, ST6). */
export async function mainStore(db) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM pharmacy_store WHERE kind = 'MAIN' AND active ORDER BY code LIMIT 1`;
  return r ?? null;
}

export async function insertOrder(tx, o) {
  const [r] = await tx.$queryRaw`
    INSERT INTO pharmacy_purchase_order (number, vendor_id, store_id, order_date, expected_date, note, total_paise)
    VALUES (${o.number}, ${o.vendorId}::uuid, ${o.storeId}::uuid, ${o.orderDate}::date, ${o.expectedDate}::date, ${o.note ?? null}, ${toDbPaise(o.totalPaise)})
    RETURNING id::text AS id`;
  return r.id;
}

export async function insertLine(tx, l) {
  const [r] = await tx.$queryRaw`
    INSERT INTO pharmacy_purchase_order_line (order_id, item_id, contract_id, packs, pack_size, rate_pack_paise)
    VALUES (${l.orderId}::uuid, ${l.itemId}::uuid, ${l.contractId}::uuid, ${l.packs}, ${l.packSize}, ${toDbPaise(l.ratePackPaise)}) RETURNING id::text AS id`;
  return r.id;
}

/** Moves the status (the guard checks the move): 1 row. */
export function setOrderStatus(tx, { id, status, closedReason = null }) {
  return tx.$executeRaw`UPDATE pharmacy_purchase_order SET status = ${status}, closed_reason = ${closedReason}, version = version + 1 WHERE id = ${id}::uuid`;
}

/** Raises the accepted packs of a line by `packs` (the CHECK keeps it within the packs ordered). */
export function addAccepted(tx, { lineId, packs }) {
  return tx.$executeRaw`UPDATE pharmacy_purchase_order_line SET accepted_packs = accepted_packs + ${packs} WHERE id = ${lineId}::uuid`;
}

/** Writes the receipt header against an order: its id. */
export async function insertReceipt(tx, r) {
  const [row] = await tx.$queryRaw`
    INSERT INTO goods_receipt (store_id, vendor_id, invoice_no, invoice_date, order_id)
    VALUES (${r.storeId}::uuid, ${r.vendorId}::uuid, ${r.invoiceNo}, ${r.invoiceDate}::date, ${r.orderId}::uuid) RETURNING id::text AS id`;
  return row.id;
}

export async function insertReceiptBatch(tx, b) {
  const [row] = await tx.$queryRaw`
    INSERT INTO pharmacy_receipt_batch (receipt_id, order_line_id, batch_no, expiry_date, mrp_pack_paise, accepted_packs, damaged_packs, excess_packs, rejected_packs, receipt_line_id)
    VALUES (${b.receiptId}::uuid, ${b.orderLineId}::uuid, ${b.batchNo}, ${b.expiryDate}::date, ${toDbPaise(b.mrpPackPaise)}, ${b.acceptedPacks}, ${b.damagedPacks}, ${b.excessPacks},
            ${b.rejectedPacks}, ${b.receiptLineId ?? null}::uuid) RETURNING id::text AS id`;
  return row.id;
}

/** Receipts against the orders, oldest first within the list the caller reverses: each with its batch rows. */
export async function receiptsOfOrder(db, orderId) {
  const heads = await db.$queryRaw`
    SELECT r.id::text AS id, r.invoice_no AS "invoiceNo", r.invoice_date::text AS "invoiceDate", r.received_at AS "receivedAt", r.order_id::text AS "orderId", o.number AS "orderNumber",
           coalesce(his_user_staff_id(r.created_by_id)::text, r.created_by_id::text) AS "staffId", coalesce(his_user_staff_name(r.created_by_id), u.display_name) AS "fullName"
      FROM goods_receipt r JOIN pharmacy_purchase_order o ON o.id = r.order_id JOIN app_user u ON u.id = r.created_by_id
     WHERE r.order_id = ${orderId}::uuid ORDER BY r.received_at DESC, r.id DESC`;
  const rows = await db.$queryRaw`
    SELECT b.receipt_id::text AS "receiptId", b.order_line_id::text AS "lineId", b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", b.mrp_pack_paise::text AS mrp,
           l.rate_pack_paise::text AS cost, l.pack_size AS "packSize", l.packs AS "orderedPacks", l.item_id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName",
           b.accepted_packs AS "acceptedPacks", b.damaged_packs AS "damagedPacks", b.excess_packs AS "excessPacks", b.rejected_packs AS "rejectedPacks", r.received_at AS "receivedAt", r.id AS "rid",
           coalesce((SELECT sum(b2.accepted_packs)::int FROM pharmacy_receipt_batch b2 JOIN goods_receipt r2 ON r2.id = b2.receipt_id
                      WHERE b2.order_line_id = b.order_line_id AND (r2.received_at, r2.id) < (r.received_at, r.id)), 0) AS "receivedBeforePacks",
           coalesce((SELECT sum(b3.accepted_packs)::int FROM pharmacy_receipt_batch b3 WHERE b3.order_line_id = b.order_line_id AND b3.receipt_id = b.receipt_id), 0) AS "acceptedOnReceipt"
      FROM pharmacy_receipt_batch b JOIN goods_receipt r ON r.id = b.receipt_id JOIN pharmacy_purchase_order_line l ON l.id = b.order_line_id
      JOIN drug_item i ON i.id = l.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE r.order_id = ${orderId}::uuid ORDER BY ${ITEM_NAME}, b.batch_no`;
  return heads.map((h) => ({
    id: h.id,
    orderId: h.orderId,
    orderNumber: h.orderNumber,
    invoiceNo: h.invoiceNo,
    invoiceDate: h.invoiceDate,
    receivedAt: h.receivedAt.toISOString(),
    receivedBy: { staffId: h.staffId, fullName: h.fullName },
    lines: rows
      .filter((r) => r.receiptId === h.id)
      .map((r) => ({
        lineId: r.lineId,
        item: { id: r.itemId, code: r.itemCode, name: r.itemName },
        batchNo: r.batchNo,
        expiryDate: r.expiryDate,
        mrpPackPaise: fromDbPaise(r.mrp),
        costPackPaise: fromDbPaise(r.cost),
        packSize: r.packSize,
        orderedPacks: r.orderedPacks,
        receivedBeforePacks: r.receivedBeforePacks,
        acceptedPacks: r.acceptedPacks,
        damagedPacks: r.damagedPacks,
        excessPacks: r.excessPacks,
        rejectedPacks: r.rejectedPacks,
        stillDuePacks: Math.max(0, r.orderedPacks - r.receivedBeforePacks - r.acceptedOnReceipt),
      })),
  }));
}

/** Receipts without an order (the OPD pharmacy and the OT store, ST7) by invoice date range, newest first, at most `limit`. */
export async function directReceipts(db, { from, to, limit }) {
  const f = from ? Prisma.sql`AND r.invoice_date >= ${from}::date` : Prisma.empty;
  const t = to ? Prisma.sql`AND r.invoice_date <= ${to}::date` : Prisma.empty;
  const rows = await db.$queryRaw`
    SELECT r.id::text AS id, s.code AS "storeCode", v.name AS "vendorName", r.invoice_no AS "invoiceNo", r.invoice_date::text AS "invoiceDate", r.received_at AS "receivedAt",
           (SELECT count(*)::int FROM goods_receipt_line l WHERE l.receipt_id = r.id) AS "lineCount",
           coalesce(his_user_staff_id(r.created_by_id)::text, r.created_by_id::text) AS "staffId", coalesce(his_user_staff_name(r.created_by_id), u.display_name) AS "fullName"
      FROM goods_receipt r JOIN pharmacy_store s ON s.id = r.store_id JOIN vendor v ON v.id = r.vendor_id JOIN app_user u ON u.id = r.created_by_id
     WHERE r.order_id IS NULL ${f} ${t} ORDER BY r.received_at DESC, r.id DESC LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    storeCode: r.storeCode,
    vendorName: r.vendorName,
    invoiceNo: r.invoiceNo,
    invoiceDate: r.invoiceDate,
    receivedAt: r.receivedAt.toISOString(),
    lineCount: r.lineCount,
    receivedBy: { staffId: r.staffId, fullName: r.fullName },
  }));
}

/** Per item, the units still due on APPROVED and PARTLY_RECEIVED orders into this store (Below reorder level's "on order"): Map<itemId, units>. */
export async function onOrderUnits(db, storeId) {
  const rows = await db.$queryRaw`
    SELECT l.item_id::text AS "itemId", sum((l.packs - l.accepted_packs)::bigint * l.pack_size)::int AS units
      FROM pharmacy_purchase_order_line l JOIN pharmacy_purchase_order o ON o.id = l.order_id
     WHERE o.store_id = ${storeId}::uuid AND o.status IN ('APPROVED', 'PARTLY_RECEIVED') GROUP BY l.item_id HAVING sum((l.packs - l.accepted_packs)::bigint * l.pack_size) > 0`;
  return new Map(rows.map((r) => [r.itemId, r.units]));
}

/** For waiting orders: the ids whose lines no longer match a current contract of the vendor (pack size and rate equal): Set<orderId>. */
export async function ordersWithChangedContracts(db, orderIds) {
  if (orderIds.length === 0) return new Set();
  const rows = await db.$queryRaw`
    SELECT DISTINCT o.id::text AS id
      FROM pharmacy_purchase_order o JOIN pharmacy_purchase_order_line l ON l.order_id = o.id
     WHERE o.id = ANY(${orderIds}::uuid[]) AND o.status = 'WAITING' AND NOT EXISTS (
       SELECT 1 FROM pharmacy_rate_contract c WHERE c.vendor_id = o.vendor_id AND c.item_id = l.item_id AND c.pack_size = l.pack_size AND c.rate_pack_paise = l.rate_pack_paise
          AND c.valid_from <= public.hospital_today() AND (c.valid_to IS NULL OR c.valid_to >= public.hospital_today()))`;
  return new Set(rows.map((r) => r.id));
}

/** Item indexes' ids of the order's lines that no longer match a current contract (at approval): [itemId]. */
export async function changedLineItems(db, orderId) {
  const rows = await db.$queryRaw`
    SELECT l.item_id::text AS "itemId"
      FROM pharmacy_purchase_order o JOIN pharmacy_purchase_order_line l ON l.order_id = o.id
     WHERE o.id = ${orderId}::uuid AND NOT EXISTS (
       SELECT 1 FROM pharmacy_rate_contract c WHERE c.vendor_id = o.vendor_id AND c.item_id = l.item_id AND c.pack_size = l.pack_size AND c.rate_pack_paise = l.rate_pack_paise
          AND c.valid_from <= public.hospital_today() AND (c.valid_to IS NULL OR c.valid_to >= public.hospital_today()))
     ORDER BY l.id`;
  return rows.map((r) => r.itemId);
}

/** The vendor's and the items' active flags at approval: { vendorActive, inactiveItemIds }. */
export async function activeNow(db, { vendorId, itemIds }) {
  const [v] = await db.$queryRaw`SELECT coalesce((SELECT active FROM vendor WHERE id = ${vendorId}::uuid), false) AS "vendorActive"`;
  const items = await db.$queryRaw`SELECT id::text AS id FROM drug_item WHERE id = ANY(${itemIds}::uuid[]) AND NOT active`;
  return { vendorActive: v.vendorActive, inactiveItemIds: items.map((r) => r.id) };
}

/** The recorded total of an order in paise (what its approval limit is checked against), by id: number or null. */
export async function orderTotal(db, id) {
  const [r] = await db.$queryRaw`SELECT total_paise::text AS total FROM pharmacy_purchase_order WHERE id = ${id}::uuid`;
  return r ? fromDbPaise(r.total) : null;
}

/** The approval request id of an order (null when none). */
export async function approvalIdOf(db, orderId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = ${ORDER_KIND} AND subject_id = ${orderId}::uuid`;
  return r?.id ?? null;
}

// ---- Reads and writes of the receipt that the direct receipt (the stock feature) also makes, written here so this feature calls no other feature's repository.
/** Whether the vendor exists at all: null, or { active, name }. */
export async function vendorState(db, id) {
  const [row] = await db.$queryRaw`SELECT active, name FROM vendor WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** Whether this vendor's invoice number was already received. */
export async function invoiceReceived(db, vendorId, invoiceNo) {
  const [row] = await db.$queryRaw`SELECT 1 AS ok FROM goods_receipt WHERE vendor_id = ${vendorId}::uuid AND invoice_no = ${invoiceNo}`;
  return row !== undefined;
}

/** A batch by item and batch number: { id, expiryDate, packSize, mrpPackPaise } or null. */
export async function batchOf(db, itemId, batchNo) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, expiry_date::text AS "expiryDate", pack_size AS "packSize", mrp_pack_paise::text AS mrp FROM drug_batch WHERE item_id = ${itemId}::uuid AND batch_no = ${batchNo}`;
  return row ? { id: row.id, expiryDate: row.expiryDate, packSize: row.packSize, mrpPackPaise: fromDbPaise(row.mrp) } : null;
}

/** Writes a new batch unless a twin got there first (ON CONFLICT DO NOTHING: an error would abort the transaction): the new id, or null when it existed. */
export async function insertBatch(tx, b) {
  const [row] = await tx.$queryRaw`
    INSERT INTO drug_batch (item_id, batch_no, expiry_date, pack_size, mrp_pack_paise, cost_pack_paise)
    VALUES (${b.itemId}::uuid, ${b.batchNo}, ${b.expiryDate}::date, ${b.packSize}, ${toDbPaise(b.mrpPackPaise)}, ${toDbPaise(b.costPackPaise)})
    ON CONFLICT (item_id, batch_no) DO NOTHING RETURNING id::text AS id`;
  return row?.id ?? null;
}

/** Writes one goods receipt line (units); its id. */
export async function insertReceiptLine(tx, l) {
  const [row] = await tx.$queryRaw`
    INSERT INTO goods_receipt_line (receipt_id, item_id, batch_id, quantity, pack_size, mrp_pack_paise, cost_pack_paise)
    VALUES (${l.receiptId}::uuid, ${l.itemId}::uuid, ${l.batchId}::uuid, ${l.quantity}, ${l.packSize}, ${toDbPaise(l.mrpPackPaise)}, ${toDbPaise(l.costPackPaise)}) RETURNING id::text AS id`;
  return row.id;
}
