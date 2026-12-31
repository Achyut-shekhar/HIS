// Writing a stock adjustment and asking for its approval (slice 29, E8): shared by the stock count (a count, an expired write-off) and the transfer receipt (a transit loss), which are
// different features. One adjustment = one approval request of kind pharmacy.stock_adjustment, its amount the adjustment's value (the sum of |difference| x cost per unit of each line, each rounded
// up to a whole paisa: the database checks the same sums). Call it inside the caller's transaction AFTER every other lock: it takes the numbering counter, which is locked to the commit.
import { Prisma } from "@prisma/client";
import { formatPaise } from "@his/shared/money";
import { differenceValuePaise } from "@his/shared/stores-rules";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";
import { recordLimitedAmount } from "./limits.js";
import { nextDocNumber } from "./doc-scope.js";

export const ADJUSTMENT_KIND = "pharmacy.stock_adjustment";
export const ADJUSTMENT_LOCK = "pharmacy.stock_adjustment";

/** The cost and pack size of batches: Map<batchId, { costPackPaise, packSize }>. */
async function batchCosts(db, batchIds) {
  const rows = await db.$queryRaw`SELECT id::text AS id, cost_pack_paise::text AS cost, pack_size AS "packSize" FROM drug_batch WHERE id = ANY(${batchIds}::uuid[])`;
  return new Map(rows.map((r) => [r.id, { costPackPaise: fromDbPaise(r.cost), packSize: r.packSize }]));
}

/** The value of lines [{ batchId, differenceUnits }] in paise (each line rounded up), and each line's own value: { total, values }. */
export async function valueOf(db, lines) {
  const costs = await batchCosts(db, [...new Set(lines.map((l) => l.batchId))]);
  const values = lines.map((l) => {
    const c = costs.get(l.batchId);
    if (!c) throw new Error("pharmacy adjustment: a line names a batch that does not exist");
    return differenceValuePaise(l.differenceUnits, c.costPackPaise, c.packSize);
  });
  return { total: values.reduce((a, b) => a + b, 0), values };
}

/**
 * Inserts the adjustment with its lines and raises its approval request. `lines`: [{ batchId, differenceUnits (signed, not 0), reason, note, countLineId?, issueRowId? }].
 * Returns { adjustmentId, approvalRequestId, number, valuePaise }.
 */
export async function createAdjustment(tx, approvals, { source, storeId, storeName, countId = null, issueId = null, lines, today }) {
  const { total, values } = await valueOf(tx, lines);
  const number = await nextDocNumber(tx, { series: "pharmacy.adjustment", prefix: "ADJ", today }); // the counter last
  const [a] = await tx.$queryRaw`
    INSERT INTO pharmacy_stock_adjustment (number, source, store_id, count_id, issue_id, value_paise)
    VALUES (${number}, ${source}, ${storeId}::uuid, ${countId}::uuid, ${issueId}::uuid, ${toDbPaise(total)}) RETURNING id::text AS id`;
  for (const [i, l] of lines.entries()) {
    await tx.$executeRaw`
      INSERT INTO pharmacy_adjustment_line (adjustment_id, batch_id, difference_units, reason, note, value_paise, count_line_id, issue_row_id)
      VALUES (${a.id}::uuid, ${l.batchId}::uuid, ${l.differenceUnits}, ${l.reason}, ${l.note ?? null}, ${toDbPaise(values[i])}, ${l.countLineId ?? null}::uuid, ${l.issueRowId ?? null}::uuid)`;
  }
  const what = source === "COUNT" ? "Stock count" : source === "EXPIRED_WRITE_OFF" ? "Expired stock write-off" : "Transit loss";
  const { id: approvalRequestId } = await approvals.requestApproval(tx, {
    kind: ADJUSTMENT_KIND,
    subjectId: a.id,
    summary: `${what} ${number}: ${storeName}, ${lines.length} line${lines.length === 1 ? "" : "s"}, \u20B9${formatPaise(total)}`.slice(0, 200),
  });
  await recordLimitedAmount(tx, ADJUSTMENT_KIND, a.id, total);
  return { adjustmentId: a.id, approvalRequestId, number, valuePaise: total };
}

// ---- Reads and the state changes of the kind (the stock count feature and the transfer receipt share them).
const ITEM_NAME = Prisma.sql`trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength))`;
const COLUMNS = Prisma.sql`
  a.id::text AS id, a.number, a.source, a.status, a.version, a.store_id::text AS "storeId", st.code AS "storeCode", st.name AS "storeName", st.unit_id::text AS "storeUnitId", (SELECT ist.unit_id::text FROM pharmacy_issue i JOIN pharmacy_store ist ON ist.id = i.to_store_id WHERE i.id = a.issue_id) AS "issueStoreUnitId", a.value_paise::text AS value,
  (SELECT count(*)::int FROM pharmacy_adjustment_line l WHERE l.adjustment_id = a.id) AS "lineCount", a.created_at AS "createdAt",
  to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdText", a.decided_at AS "decidedAt", a.count_id::text AS "countId", a.issue_id::text AS "issueId",
  ar.id::text AS "approvalRequestId", ar.decided_by_id::text AS "approverId", a.created_by_id::text AS "createdById",
  coalesce(his_user_staff_id(a.created_by_id)::text, a.created_by_id::text) AS "proposedStaffId", coalesce(his_user_staff_name(a.created_by_id), pu.display_name) AS "proposedName",
  coalesce(his_user_staff_id(ar.decided_by_id)::text, ar.decided_by_id::text) AS "deciderStaffId", coalesce(his_user_staff_name(ar.decided_by_id), du.display_name) AS "deciderName"`;
const FROM = Prisma.sql`
  FROM pharmacy_stock_adjustment a JOIN pharmacy_store st ON st.id = a.store_id JOIN app_user pu ON pu.id = a.created_by_id
  LEFT JOIN approval_request ar ON ar.kind = ${ADJUSTMENT_KIND} AND ar.subject_id = a.id LEFT JOIN app_user du ON du.id = ar.decided_by_id`;

const adjustmentRow = (r) => ({
  id: r.id,
  number: r.number,
  source: r.source,
  status: r.status,
  version: r.version,
  store: { id: r.storeId, code: r.storeCode, name: r.storeName },
  storeUnitId: r.storeUnitId,
  issueStoreUnitId: r.issueStoreUnitId,
  valuePaise: fromDbPaise(r.value),
  lineCount: r.lineCount,
  proposedBy: { staffId: r.proposedStaffId, fullName: r.proposedName },
  proposedAt: r.createdAt.toISOString(),
  createdText: r.createdText,
  decidedBy: r.approverId ? { staffId: r.deciderStaffId ?? r.approverId, fullName: r.deciderName ?? "" } : null,
  decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
  approvalRequestId: r.approvalRequestId,
  countId: r.countId,
  issueId: r.issueId,
  createdById: r.createdById,
});

export async function adjustmentById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE a.id = ${id}::uuid`;
  return r ? adjustmentRow(r) : null;
}

/** The transit-loss adjustment of a received transfer, or null. */
export async function adjustmentOfIssue(db, issueId) {
  const [r] = await db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE a.issue_id = ${issueId}::uuid AND a.source = 'TRANSIT_LOSS' ORDER BY a.created_at DESC LIMIT 1`;
  return r ? adjustmentRow(r) : null;
}

/** A page of adjustments, newest first. visibleUnitIds: null = all, else the adjustments of those units' stores (a transit loss: of the receiving store's unit). after = { at, id }. */
export async function listAdjustments(db, { source, status, storeCode, visibleUnitIds, after, limit }) {
  const so = source ? Prisma.sql`AND a.source = ${source}` : Prisma.empty;
  const stt = status ? Prisma.sql`AND a.status = ${status}` : Prisma.empty;
  const sc = storeCode ? Prisma.sql`AND st.code = ${storeCode}` : Prisma.empty;
  const vis =
    visibleUnitIds === null
      ? Prisma.empty
      : Prisma.sql`AND (st.unit_id = ANY(${visibleUnitIds}::uuid[]) OR EXISTS (SELECT 1 FROM pharmacy_issue i JOIN pharmacy_store ist ON ist.id = i.to_store_id WHERE i.id = a.issue_id AND ist.unit_id = ANY(${visibleUnitIds}::uuid[])))`;
  const pg = after ? Prisma.sql`AND (a.created_at, a.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : Prisma.empty;
  const rows = await db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE true ${so} ${stt} ${sc} ${vis} ${pg} ORDER BY a.created_at DESC, a.id DESC LIMIT ${limit}`;
  return rows.map(adjustmentRow);
}

/** The lines of the adjustments: Map<adjustmentId, [line]> (item name, batch, id order). onHandNow = the store's balance of the batch now. */
export async function linesOf(db, adjustmentIds) {
  const out = new Map(adjustmentIds.map((id) => [id, []]));
  if (adjustmentIds.length === 0) return out;
  const rows = await db.$queryRaw`
    SELECT l.id::text AS id, l.adjustment_id::text AS "adjustmentId", i.id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", l.batch_id::text AS "batchId",
           b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", l.difference_units AS "differenceUnits", l.reason, l.note, l.value_paise::text AS value,
           coalesce((SELECT s.on_hand FROM stock_balance s WHERE s.store_id = a.store_id AND s.batch_id = l.batch_id), 0) AS "onHandNow"
      FROM pharmacy_adjustment_line l JOIN pharmacy_stock_adjustment a ON a.id = l.adjustment_id JOIN drug_batch b ON b.id = l.batch_id
      JOIN drug_item i ON i.id = b.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE l.adjustment_id = ANY(${adjustmentIds}::uuid[]) ORDER BY ${ITEM_NAME}, b.batch_no, l.id`;
  for (const r of rows) {
    out.get(r.adjustmentId).push({
      id: r.id,
      item: { id: r.itemId, code: r.itemCode, name: r.itemName },
      batchId: r.batchId,
      batchNo: r.batchNo,
      expiryDate: r.expiryDate,
      differenceUnits: r.differenceUnits,
      reason: r.reason,
      note: r.note,
      valuePaise: fromDbPaise(r.value),
      onHandNow: r.onHandNow,
    });
  }
  return out;
}

/** The adjustment row locked FOR UPDATE: { id, status, source, storeId, countId, issueId } or null. */
export async function lockAdjustment(tx, id) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, status, source, store_id::text AS "storeId", count_id::text AS "countId", issue_id::text AS "issueId" FROM pharmacy_stock_adjustment WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}
export async function setAdjustmentStatus(tx, { id, status }) {
  const n = await tx.$executeRaw`UPDATE pharmacy_stock_adjustment SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid`;
  if (n !== 1) throw new Error("pharmacy adjustment: the locked adjustment did not change");
}
/** Pending adjustments among the ids that would take a batch below zero now: Set<adjustmentId>. */
export async function adjustmentsGoingNegative(db, ids) {
  if (ids.length === 0) return new Set();
  const rows = await db.$queryRaw`
    SELECT DISTINCT l.adjustment_id::text AS id FROM pharmacy_adjustment_line l JOIN pharmacy_stock_adjustment a ON a.id = l.adjustment_id
      JOIN stock_balance s ON s.store_id = a.store_id AND s.batch_id = l.batch_id
     WHERE a.id = ANY(${ids}::uuid[]) AND a.status = 'PENDING' AND s.on_hand + l.difference_units < 0`;
  return new Set(rows.map((r) => r.id));
}
