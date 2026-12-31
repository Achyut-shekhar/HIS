// Discounts (table billing_discount) and the reason lookup. The guard billing_discount_guard (HIS12) checks every
// row against its charge; his_app inserts, and updates only status and version (a decision). Money is selected as
// text and read with fromDbPaise.
import { Prisma } from "@prisma/client";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

export const KIND = "billing.discount";

/** The reason `code` { code, name, active, noteRequired }, or null. */
export async function reasonByCode(db, code) {
  const [r] = await db.$queryRaw`
    SELECT code, name, active, note_required AS "noteRequired" FROM billing_discount_reason WHERE code = ${code}`;
  return r ?? null;
}

/** The active reasons in order: [{ code, name, noteRequired }]. */
export function activeReasons(db) {
  return db.$queryRaw`SELECT code, name, note_required AS "noteRequired" FROM billing_discount_reason WHERE active ORDER BY sort_order, code`;
}

/** Writes a PENDING discount; its id. The database checks the charge, the amount and the reason (HIS12). */
export async function insertDiscount(tx, { chargeId, amountPaise, reasonCode, note }) {
  const row = await tx.billingDiscount.create({
    data: { chargeId, amountPaise: toDbPaise(amountPaise), reasonCode, note },
    select: { id: true },
  });
  return row.id;
}

/** The discount locked FOR UPDATE with its proposer and request: { id, chargeId, version, status, amountPaise, createdById }, or null. */
export async function lockDiscount(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, charge_id::text AS "chargeId", version, status::text AS status, amount_paise::text AS amount, created_by_id::text AS "createdById"
      FROM billing_discount WHERE id = ${id}::uuid FOR UPDATE`;
  return r ? { id: r.id, chargeId: r.chargeId, version: r.version, status: r.status, amountPaise: fromDbPaise(r.amount), createdById: r.createdById } : null;
}

/** Moves a PENDING discount to its decided status (the request says so); the rows changed (1). */
export async function setStatus(tx, { id, status }) {
  return tx.$executeRaw`
    UPDATE billing_discount SET status = ${status}::billing_discount_status, version = version + 1
     WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

/** The approval request of a discount: its id, or null. */
export async function approvalRequestIdOf(db, discountId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = ${KIND} AND subject_id = ${discountId}::uuid`;
  return r?.id ?? null;
}

const COLUMNS = Prisma.sql`
  d.id::text AS id, d.version, d.status::text AS status, d.amount_paise::text AS amount, d.reason_code AS "reasonCode", r.name AS "reasonName",
  d.note, d.created_at AS "createdAt", to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdText",
  d.created_by_id::text AS "proposedById", u.display_name AS "proposedByName", ar.id::text AS "approvalRequestId", ar.decided_at AS "decidedAt", du.display_name AS "decidedByName",
  c.id::text AS "chargeId", c.amount_paise::text AS "chargeAmount", c.source_type::text AS "sourceType", coalesce(s.name, c.description) AS "chargeName",
  pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", e.id::text AS "visitId", e.visit_no AS "visitNo", e.service_date::text AS "serviceDate"`;
const FROM = Prisma.sql`
  FROM billing_discount d
  JOIN billing_discount_reason r ON r.code = d.reason_code
  JOIN charge c ON c.id = d.charge_id
  LEFT JOIN billable_service s ON s.id = c.service_id
  JOIN patient pt ON pt.id = c.patient_id
  JOIN encounter e ON e.id = c.encounter_id
  JOIN app_user u ON u.id = d.created_by_id
  LEFT JOIN approval_request ar ON ar.kind = 'billing.discount' AND ar.subject_id = d.id
  LEFT JOIN app_user du ON du.id = ar.decided_by_id`;

/** One discount row as selected here, or null. */
export async function findRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE d.id = ${id}::uuid`;
  return r ?? null;
}

/** The newest discounts proposed on hospital dates from..to, `limit` of them after `after` ({ at, id }) when given. */
export function searchRows(db, { from, to, after, limit }) {
  const page = after === null ? Prisma.empty : Prisma.sql`AND (d.created_at, d.id) < (${after.at}::timestamptz, ${after.id}::uuid)`;
  return db.$queryRaw`
    SELECT ${COLUMNS} ${FROM}
     WHERE (d.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date ${page}
     ORDER BY d.created_at DESC, d.id DESC
     LIMIT ${limit}`;
}

/** Approved discounts of the range, by reason: [{ reasonCode, reasonName, count, amountPaise }] (count > 0 only). */
export async function totalsByReason(db, { from, to }) {
  const rows = await db.$queryRaw`
    SELECT d.reason_code AS "reasonCode", r.name AS "reasonName", count(*)::int AS count, sum(d.amount_paise)::text AS amount
      FROM billing_discount d JOIN billing_discount_reason r ON r.code = d.reason_code
     WHERE d.status = 'APPROVED'
       AND NOT EXISTS (SELECT 1 FROM charge c JOIN charge v ON v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL' WHERE c.id = d.charge_id)
       AND (d.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date
     GROUP BY d.reason_code, r.name, r.sort_order ORDER BY r.sort_order, d.reason_code`;
  return rows.map((r) => ({ reasonCode: r.reasonCode, reasonName: r.reasonName, count: r.count, amountPaise: fromDbPaise(r.amount) }));
}

/** The visit of a discount's charge, so apply can lock it before the discount row: its id, or null. */
export async function encounterOf(db, discountId) {
  const [r] = await db.$queryRaw`
    SELECT c.encounter_id::text AS id FROM billing_discount d JOIN charge c ON c.id = d.charge_id WHERE d.id = ${discountId}::uuid`;
  return r?.id ?? null;
}

/**
 * Which of these discounts' charges changed after the proposal: Map discount id -> "paid" | "reversed" | "cancelled"
 * (absent when the charge is as it was). One query, for the approvals inbox.
 */
export async function staleOf(db, ids) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT d.id::text AS id,
           CASE WHEN EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL') THEN 'reversed'
                WHEN EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = c.id) THEN 'paid'
                WHEN c.source_type = 'OPD_ORDER_ITEM' AND NOT EXISTS (SELECT 1 FROM clinical_order_item i WHERE i.id = c.source_id AND i.status = 'ORDERED') THEN 'cancelled'
           END AS reason
      FROM billing_discount d JOIN charge c ON c.id = d.charge_id WHERE d.id = ANY(${ids}::uuid[])`;
  return new Map(rows.filter((r) => r.reason !== null).map((r) => [r.id, r.reason]));
}
