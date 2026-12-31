// Deposit receipts and the deposits list (slice 16). A deposit receipt is a receipt of kind DEPOSIT on the IPD encounter of an admission
// (billing reads the admission tables with raw SQL, as it reads encounters). The guards receipt_guard and receipt_balanced (HIS12, HIS23)
// check every row again in the database.
import { Prisma } from "@prisma/client";
import { fromDbPaise } from "#platform/db/money.js";

/** The admission locked FOR SHARE (a cancel, which takes it FOR UPDATE, waits for the deposit or finds it taken): its facts, or null. */
export async function shareAdmission(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, admission_no AS "admissionNo", status::text AS status, patient_id::text AS "patientId", encounter_id::text AS "encounterId",
           payer_kind::text AS "payerKind", is_emergency AS "isEmergency"
      FROM admission WHERE id = ${id}::uuid FOR SHARE`;
  return row ?? null;
}

/** The admission's facts without a lock, or null. */
export async function admissionFacts(db, id) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, admission_no AS "admissionNo", status::text AS status, patient_id::text AS "patientId", encounter_id::text AS "encounterId",
           payer_kind::text AS "payerKind", is_emergency AS "isEmergency",
           (SELECT jsonb_build_object('id', p.id::text, 'uhid', p.uhid, 'fullName', p.full_name) FROM patient p WHERE p.id = admission.patient_id) AS patient
      FROM admission WHERE id = ${id}::uuid`;
  return row ?? null;
}

const RECEIPT_COLUMNS = Prisma.sql`
  r.id::text AS id, r.receipt_no AS number, r.created_at AS "receivedAt", r.amount_paise::text AS amount, r.mode::text AS mode, r.reference,
  r.cashier_session_id::text AS "sessionId", a.id::text AS "admissionId", a.admission_no AS "admissionNo",
  p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", u.staff_id::text AS "staffId", u.display_name AS "cashierName",
  f.id::text AS "refundId", f.status::text AS "refundStatus", f.refund_no AS "refundNo"`;
const RECEIPT_FROM = Prisma.sql`
  FROM receipt r
  JOIN admission a ON a.encounter_id = r.encounter_id
  JOIN patient p ON p.id = r.patient_id
  JOIN app_user u ON u.id = r.created_by_id
  LEFT JOIN billing_refund f ON f.receipt_id = r.id AND f.charge_id IS NULL AND f.status <> 'REJECTED' AND f.status <> 'WITHDRAWN'`;

const toReceipt = (r) => ({
  id: r.id,
  number: r.number,
  kind: "DEPOSIT",
  admissionId: r.admissionId,
  admissionNo: r.admissionNo,
  patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
  amountPaise: fromDbPaise(r.amount),
  mode: r.mode,
  reference: r.reference ?? null,
  receivedAt: r.receivedAt.toISOString(),
  receivedBy: { staffId: r.staffId ?? null, fullName: r.cashierName },
  sessionId: r.sessionId,
  refund: r.refundId === null ? null : { id: r.refundId, status: r.refundStatus, number: r.refundNo ?? null },
});

/** One deposit receipt as DepositReceipt, or null. */
export async function receiptById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${RECEIPT_COLUMNS} ${RECEIPT_FROM} WHERE r.id = ${id}::uuid AND r.kind = 'DEPOSIT'`;
  return r ? toReceipt(r) : null;
}

/** The deposit receipts of an admission as DepositReceipt, oldest first. */
export async function receiptsOfAdmission(db, admissionId) {
  const rows = await db.$queryRaw`SELECT ${RECEIPT_COLUMNS} ${RECEIPT_FROM} WHERE a.id = ${admissionId}::uuid AND r.kind = 'DEPOSIT' ORDER BY r.created_at, r.id`;
  return rows.map(toReceipt);
}

/** Escapes the LIKE wildcards of typed text. */
const likeOf = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * The deposits list: live admissions (STARTED, ALLOTTED, IN_WARD). Without `text`, only those with a deposit or a charge; with it, those
 * matching an IP number, a UHID or part of a name (a cashier finds an admission to take its first deposit). `lowOnly` keeps the Low ones.
 * Low first, then the lowest balance. Rows as selected here: money as text. `offset` pages the list.
 */
export function depositRows(db, { text, lowOnly, limit, offset }) {
  const match =
    text === undefined
      ? Prisma.sql`AND (EXISTS (SELECT 1 FROM receipt x WHERE x.encounter_id = a.encounter_id AND x.kind = 'DEPOSIT')
                     OR EXISTS (SELECT 1 FROM charge c WHERE c.encounter_id = a.encounter_id))`
      : Prisma.sql`AND (a.admission_no = upper(${text}) OR p.uhid = upper(${text}) OR p.full_name ILIKE ${likeOf(text)})`;
  const only = lowOnly ? Prisma.sql`WHERE b."isLow"` : Prisma.empty;
  return db.$queryRaw`
    WITH base AS (
      SELECT a.id::text AS id, a.admission_no AS "admissionNo", a.status::text AS status, a.payer_kind::text AS "payerKind", a.is_emergency AS "isEmergency",
             p.id::text AS "patientId", p.uhid, p.full_name AS "patientName",
             bc.code::text AS "classCode", bc.name AS "className", dr.minimum_paise::text AS minimum, dr.low_balance_paise::text AS low,
             bd.code AS "bedCode", un.name AS "unitName",
             inpatient_deposit_paise(a.id)::text AS deposits, admission_net_charges_paise(a.id)::text AS charges, admission_balance_paise(a.id) AS balance,
             w.status::text AS "waiverStatus", w.amount_paise::text AS "waiverAmount"
        FROM admission a
        JOIN patient p ON p.id = a.patient_id
        JOIN bed_class bc ON bc.id = COALESCE(
               (SELECT b2.bed_class_id FROM bed_stay s JOIN bed b2 ON b2.id = s.bed_id WHERE s.admission_id = a.id AND s.ended_at IS NULL AND s.voided_at IS NULL),
               (SELECT c.id FROM admission_estimate e JOIN bed_class c ON c.code = e.bed_class WHERE e.admission_id = a.id ORDER BY e.version_no DESC LIMIT 1),
               (SELECT c.id FROM bed_class c WHERE c.code = a.requested_ward_type))
        LEFT JOIN deposit_rule dr ON dr.bed_class_id = bc.id
        LEFT JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
        LEFT JOIN bed bd ON bd.id = st.bed_id
        LEFT JOIN unit un ON un.id = bd.unit_id
        LEFT JOIN deposit_waiver w ON w.admission_id = a.id AND w.status IN ('PENDING', 'APPROVED')
       WHERE a.status IN ('STARTED', 'ALLOTTED', 'IN_WARD') ${match}
    )
    SELECT b.id, b."admissionNo", b.status, b."payerKind", b."isEmergency", b."patientId", b.uhid, b."patientName", b."classCode", b."className", b.minimum, b.low,
           b."bedCode", b."unitName", b.deposits, b.charges, b.balance::text AS "balanceText", b."waiverStatus", b."waiverAmount", b."isLow"
      FROM (SELECT base.*, (base."payerKind" = 'CASH' AND NOT base."isEmergency" AND base.low IS NOT NULL AND base.balance < base.low::bigint) AS "isLow" FROM base) b
      ${only}
     ORDER BY b."isLow" DESC, b.balance ASC, b.id
     LIMIT ${limit} OFFSET ${offset}`;
}
