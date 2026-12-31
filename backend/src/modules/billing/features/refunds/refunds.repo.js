// Refunds (table billing_refund) and the refund reason lookup. The guard billing_refund_guard (HIS12) checks every
// row against its charge, its approval request and, when paid, the cashier's session and the number; his_app inserts,
// and updates only the decision (status, version) and the payment (number, session, mode, reference, time).
import { Prisma } from "@prisma/client";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

export const KIND = "billing.refund";

/** The reason `code` { code, name, active, noteRequired }, or null. */
export async function reasonByCode(db, code) {
  const [r] = await db.$queryRaw`
    SELECT code, name, active, note_required AS "noteRequired" FROM billing_refund_reason WHERE code = ${code}`;
  return r ?? null;
}

/** The active reasons in order: [{ code, name, noteRequired }]. */
export function activeReasons(db) {
  return db.$queryRaw`SELECT code, name, note_required AS "noteRequired" FROM billing_refund_reason WHERE active AND code <> 'DISCHARGE_EXCESS' ORDER BY sort_order, code`;
}

/**
 * Writes a PENDING refund; its id. `chargeId` is null for the refund of a whole deposit receipt (slice 16). The database checks the
 * charge or the deposit, its receipt, the amount and the reason (HIS12, HIS23).
 */
export async function insertRefund(tx, { chargeId = null, receiptId, amountPaise, reasonCode, note, finalBillId = null, payeeName = null, payeeRelation = null }) {
  const row = await tx.billingRefund.create({
    data: { chargeId, receiptId, amountPaise: toDbPaise(amountPaise), reasonCode, note, finalBillId, payeeName, payeeRelation },
    select: { id: true },
  });
  return row.id;
}

/** The refund locked FOR UPDATE: { id, chargeId, receiptId, version, status, amountPaise, reasonCode, note }, or null. */
export async function lockRefund(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, charge_id::text AS "chargeId", receipt_id::text AS "receiptId", version, status::text AS status,
           amount_paise::text AS amount, reason_code AS "reasonCode", note, final_bill_id::text AS "finalBillId", payee_name AS "payeeName"
      FROM billing_refund WHERE id = ${id}::uuid FOR UPDATE`;
  return r ? { id: r.id, chargeId: r.chargeId, receiptId: r.receiptId, version: r.version, status: r.status, amountPaise: fromDbPaise(r.amount), reasonCode: r.reasonCode, note: r.note, finalBillId: r.finalBillId, payeeName: r.payeeName } : null;
}

/** Moves a PENDING refund to its decided status (the request says so); the rows changed (1). */
export async function setStatus(tx, { id, status }) {
  return tx.$executeRaw`
    UPDATE billing_refund SET status = ${status}::billing_refund_status, version = version + 1
     WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

/** APPROVED -> PAID with the number, the session, the mode and the reference; the rows changed (1). */
export async function markPaid(tx, { id, refundNo, sessionId, mode, reference, payeeName = null, payeeRelation = null }) {
  return tx.$executeRaw`
    UPDATE billing_refund
       SET status = 'PAID', version = version + 1, refund_no = ${refundNo}, cashier_session_id = ${sessionId}::uuid,
           mode = ${mode}::billing_payment_mode, reference = ${reference}, paid_at = now(),
           payee_name = coalesce(payee_name, ${payeeName}), payee_relation = coalesce(payee_relation, ${payeeRelation})
     WHERE id = ${id}::uuid AND status = 'APPROVED'`;
}

/** Cancels the ORDERED test (a refund's approval does it, in place of the doctor); the rows changed (1). */
export async function cancelItem(tx, { itemId, reason }) {
  return tx.$executeRaw`
    UPDATE clinical_order_item SET status = 'CANCELLED', cancel_reason = ${reason}, version = version + 1
     WHERE id = ${itemId}::uuid AND status = 'ORDERED'`;
}

/** The approval request of a refund: its id, or null. */
export async function approvalRequestIdOf(db, refundId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = ${KIND} AND subject_id = ${refundId}::uuid`;
  return r?.id ?? null;
}

/** The visit (the inpatient encounter, for a deposit) of a refund's receipt, so apply can lock it before the refund row: its id, or null. */
export async function encounterOf(db, refundId) {
  const [r] = await db.$queryRaw`
    SELECT rc.encounter_id::text AS id FROM billing_refund f JOIN receipt rc ON rc.id = f.receipt_id WHERE f.id = ${refundId}::uuid`;
  return r?.id ?? null;
}

/**
 * Which of these refunds' charges changed after the proposal: Map refund id -> "reversed" | "refunded_elsewhere"
 * (absent when the charge is as it was). One query, for the approvals inbox.
 */
export async function staleOf(db, ids) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT f.id::text AS id,
           CASE WHEN EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL') THEN 'reversed'
                WHEN c.source_type = 'OPD_ORDER_ITEM' AND NOT EXISTS (SELECT 1 FROM clinical_order_item i WHERE i.id = c.source_id AND i.status = 'ORDERED') THEN 'cancelled'
           END AS reason
      FROM billing_refund f LEFT JOIN charge c ON c.id = f.charge_id WHERE f.id = ANY(${ids}::uuid[])`; // a deposit refund has no charge: never stale
  return new Map(rows.filter((r) => r.reason !== null).map((r) => [r.id, r.reason]));
}

const COLUMNS = Prisma.sql`
  f.id::text AS id, f.final_bill_id::text AS "finalBillId", f.payee_name AS "payeeName", f.payee_relation AS "payeeRelation", f.version, f.status::text AS status, f.amount_paise::text AS amount, f.reason_code AS "reasonCode", r.name AS "reasonName",
  f.note, f.created_at AS "createdAt", to_char(f.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdText",
  f.created_by_id::text AS "proposedById", u.display_name AS "proposedByName", ar.id::text AS "approvalRequestId",
  c.id::text AS "chargeId", c.source_type::text AS "sourceType", c.source_id::text AS "sourceId", coalesce(s.name, c.description) AS "chargeName",
  rc.id::text AS "receiptId", rc.receipt_no AS "receiptNo", rc.kind::text AS "receiptKind", ad.admission_no AS "admissionNo",
  pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", e.id::text AS "visitId", e.visit_no AS "visitNo", e.service_date::text AS "serviceDate",
  f.refund_no AS "refundNo", f.mode::text AS mode, f.reference, f.paid_at AS "paidAt", cs.counter_name AS "counterName", pu.display_name AS "paidByName"`;
const FROM = Prisma.sql`
  FROM billing_refund f
  JOIN billing_refund_reason r ON r.code = f.reason_code
  JOIN receipt rc ON rc.id = f.receipt_id
  LEFT JOIN charge c ON c.id = f.charge_id
  LEFT JOIN billable_service s ON s.id = c.service_id
  JOIN patient pt ON pt.id = rc.patient_id
  JOIN encounter e ON e.id = rc.encounter_id
  LEFT JOIN admission ad ON ad.encounter_id = rc.encounter_id AND rc.kind::text IN ('DEPOSIT', 'SETTLEMENT')
  JOIN app_user u ON u.id = f.created_by_id
  LEFT JOIN approval_request ar ON ar.kind = 'billing.refund' AND ar.subject_id = f.id
  LEFT JOIN cashier_session cs ON cs.id = f.cashier_session_id
  LEFT JOIN app_user pu ON pu.id = cs.cashier_user_id`;

/** One refund row as selected here, or null. */
export async function findRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE f.id = ${id}::uuid`;
  return r ?? null;
}

/** APPROVED refunds not yet paid, oldest first, `limit` of them after `after` ({ at, id }). */
export function toPayRows(db, { after, limit }) {
  const page = after === null ? Prisma.empty : Prisma.sql`AND (f.created_at, f.id) > (${after.at}::timestamptz, ${after.id}::uuid)`;
  return db.$queryRaw`
    SELECT ${COLUMNS} ${FROM}
     WHERE f.status = 'APPROVED' AND (f.final_bill_id IS NULL OR EXISTS (SELECT 1 FROM ip_bill b WHERE b.id = f.final_bill_id AND b.status = 'LIVE')) ${page}
     ORDER BY f.created_at, f.id
     LIMIT ${limit}`;
}

/** Refunds proposed on hospital dates from..to (any `status` when given), newest first. */
export function searchRows(db, { from, to, status, after, limit }) {
  const page = after === null ? Prisma.empty : Prisma.sql`AND (f.created_at, f.id) < (${after.at}::timestamptz, ${after.id}::uuid)`;
  const only = status === undefined ? Prisma.empty : Prisma.sql`AND f.status = ${status}::billing_refund_status`;
  return db.$queryRaw`
    SELECT ${COLUMNS} ${FROM}
     WHERE (f.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date ${only} ${page}
     ORDER BY f.created_at DESC, f.id DESC
     LIMIT ${limit}`;
}

/** PAID refunds of the range: { count, amountPaise }. */
export async function paidTotals(db, { from, to }) {
  const [r] = await db.$queryRaw`
    SELECT count(*)::int AS count, coalesce(sum(amount_paise), 0)::text AS amount FROM billing_refund
     WHERE status = 'PAID' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date`;
  return { count: r.count, amountPaise: fromDbPaise(r.amount) };
}

/**
 * The deposit receipt `id` with its admission, the admission locked FOR SHARE (a cancel waits, a refund is proposed only for one that is
 * done): { id, receiptNo, encounterId, amountPaise, admissionId, admissionNo, admissionStatus }, or null when it is not a deposit receipt.
 */
export async function depositReceiptFacts(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.receipt_no AS "receiptNo", r.encounter_id::text AS "encounterId", r.amount_paise::text AS amount,
           a.id::text AS "admissionId", a.admission_no AS "admissionNo", a.status::text AS "admissionStatus"
      FROM receipt r JOIN admission a ON a.encounter_id = r.encounter_id
     WHERE r.id = ${id}::uuid AND r.kind = 'DEPOSIT' FOR SHARE OF a`;
  return r ? { ...r, amountPaise: fromDbPaise(r.amount) } : null;
}

/**
 * The deposit or settlement receipt `id` that a refund of the credit draws on (slice 25), with its admission locked FOR SHARE: { id, receiptNo, encounterId, amountPaise,
 * admissionId, admissionNo, admissionStatus, kind }, or null.
 */
export async function refundableReceiptFacts(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.receipt_no AS "receiptNo", r.encounter_id::text AS "encounterId", r.amount_paise::text AS amount, r.kind::text AS kind,
           a.id::text AS "admissionId", a.admission_no AS "admissionNo", a.status::text AS "admissionStatus"
      FROM receipt r JOIN admission a ON a.encounter_id = r.encounter_id
     WHERE r.id = ${id}::uuid AND r.kind::text IN ('DEPOSIT', 'SETTLEMENT') FOR SHARE OF a`;
  return r ? { ...r, amountPaise: fromDbPaise(r.amount) } : null;
}

/** The live refund (PENDING, APPROVED or PAID) of a deposit receipt: { id, status }, or null. */
export async function liveDepositRefund(db, receiptId) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, status::text AS status FROM billing_refund
     WHERE receipt_id = ${receiptId}::uuid AND charge_id IS NULL AND status <> 'REJECTED' AND status <> 'WITHDRAWN'`;
  return r ?? null;
}

/** The id and number of a final bill, or null. */
export async function finalBillNumber(db, billId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, number FROM ip_bill WHERE id = ${billId}::uuid`;
  return r ?? null;
}

/** The final bill a refund of the deposit left over is bound to (slice 24): { status, current }, or null when there is none. */
export async function finalBillState(tx, billId) {
  const [r] = await tx.$queryRaw`SELECT status, ip_bill_is_current(id) AS current FROM ip_bill WHERE id = ${billId}::uuid`;
  return r ?? null;
}
