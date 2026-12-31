// Inpatient concessions (table ip_concession, slice 28). The guard ip_concession_guard (HIS36) checks every row; his_app inserts and updates only status and version (a decision).
// Money is selected as text and read with fromDbPaise. The admission is locked by the caller (internal/admission-account.js lockAdmission) before any of these write.
import { fromDbPaise } from "#platform/db/money.js";
import { fromDbSignedPaise } from "../../internal/signed-paise.js";

export const KIND = "billing.ip_concession";

/** Writes a PENDING concession; its id. The database checks the admission, the reason and the patient's part (HIS36). */
export async function insertConcession(tx, { admissionId, encounterId, patientId, amountPaise, reasonCode, note }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_concession (admission_id, encounter_id, patient_id, amount_paise, reason_code, note)
    VALUES (${admissionId}::uuid, ${encounterId}::uuid, ${patientId}::uuid, ${BigInt(amountPaise)}, ${reasonCode}, ${note})
    RETURNING id::text AS id`;
  return r.id;
}

/** The concession locked FOR UPDATE: { id, admissionId, status, version, amountPaise }, or null. */
export async function lockConcession(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, admission_id::text AS "admissionId", status, version, amount_paise::text AS amount, created_by_id::text AS "createdById"
      FROM ip_concession WHERE id = ${id}::uuid FOR UPDATE`;
  return r ? { id: r.id, admissionId: r.admissionId, status: r.status, version: r.version, amountPaise: fromDbPaise(r.amount), createdById: r.createdById } : null;
}

/** PENDING -> a decided status (the request says so); the rows changed (1). */
export function setStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE ip_concession SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

/** The admission's pending concession, if any: { id, approvalRequestId }. */
export async function pendingOf(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT q.id::text AS id, ar.id::text AS "approvalRequestId" FROM ip_concession q
      LEFT JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = q.id WHERE q.admission_id = ${admissionId}::uuid AND q.status = 'PENDING'`;
  return r ?? null;
}

const COLUMNS = `
  q.id::text AS id, q.admission_id::text AS "admissionId", q.amount_paise::text AS amount, q.reason_code AS "reasonCode", r.name AS "reasonName", q.note, q.status, q.version,
  q.created_by_id::text AS "proposedById", coalesce(his_user_staff_id(q.created_by_id)::text, q.created_by_id::text) AS "proposedByStaffId",
  coalesce(his_user_staff_name(q.created_by_id), u.display_name) AS "proposedByName", q.created_at AS "proposedAt",
  q.decided_at AS "decidedAt", ar.decided_by_id::text AS "decidedById", coalesce(his_user_staff_id(ar.decided_by_id)::text, ar.decided_by_id::text) AS "decidedByStaffId",
  coalesce(his_user_staff_name(ar.decided_by_id), du.display_name) AS "decidedByName", ar.id::text AS "approvalRequestId"`;

function toRow(r) {
  return {
    id: r.id,
    admissionId: r.admissionId,
    amountPaise: fromDbPaise(r.amount),
    reasonCode: r.reasonCode,
    reasonName: r.reasonName,
    note: r.note,
    status: r.status,
    version: r.version,
    proposedById: r.proposedById,
    proposedBy: { staffId: r.proposedByStaffId, fullName: r.proposedByName },
    proposedAt: r.proposedAt.toISOString(),
    decidedBy: r.decidedById ? { staffId: r.decidedByStaffId, fullName: r.decidedByName } : null,
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    approvalRequestId: r.approvalRequestId,
  };
}

/** The admission's concessions, newest first, every status. */
export async function listOf(db, admissionId) {
  const rows = await db.$queryRawUnsafe(
    `SELECT ${COLUMNS} FROM ip_concession q JOIN billing_discount_reason r ON r.code = q.reason_code JOIN app_user u ON u.id = q.created_by_id
       LEFT JOIN approval_request ar ON ar.kind = '${KIND}' AND ar.subject_id = q.id LEFT JOIN app_user du ON du.id = ar.decided_by_id
      WHERE q.admission_id = $1::uuid ORDER BY q.created_at DESC, q.id DESC`,
    admissionId,
  );
  return rows.map(toRow);
}

/** One concession as listed, or null. */
export async function findRow(db, id) {
  const rows = await db.$queryRawUnsafe(
    `SELECT ${COLUMNS} FROM ip_concession q JOIN billing_discount_reason r ON r.code = q.reason_code JOIN app_user u ON u.id = q.created_by_id
       LEFT JOIN approval_request ar ON ar.kind = '${KIND}' AND ar.subject_id = q.id LEFT JOIN app_user du ON du.id = ar.decided_by_id
      WHERE q.id = $1::uuid`,
    id,
  );
  return rows[0] ? toRow(rows[0]) : null;
}

/** The facts the refusal rule reads (shared concessionRefusal), from the database now. */
export async function factsOf(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT a.status::text AS status, ip_gate_pass_issued(a.id) AS "gatePassIssued", admission_balance_paise(a.id)::text AS balance,
           admission_net_before_concessions_paise(a.id)::text AS net, ip_concessions_approved_paise(a.id)::text AS approved,
           ip_concession_credit_or_settlement_waiting(a.id) AS "creditLive", ip_end_billable(a.id) AS "endBillable",
           (SELECT coalesce(sum(k.amount_paise), 0)::text FROM ip_discharge_credit k JOIN ip_bill b ON b.id = k.final_bill_id
             WHERE k.admission_id = a.id AND b.status = 'LIVE' AND k.status = 'APPROVED' AND k.reason = 'PAYER_WILL_PAY') AS "payerCredit",
           (SELECT true FROM ins_case c WHERE c.admission_id = a.id AND c.status <> 'CANCELLED') AS insured,
           (SELECT c.final_approved_paise::text FROM ins_case c WHERE c.admission_id = a.id AND c.status <> 'CANCELLED') AS final
      FROM admission a WHERE a.id = ${admissionId}::uuid`;
  if (!r) return null;
  return {
    status: r.status,
    gatePassIssued: r.gatePassIssued === true,
    nothingDue: fromDbSignedPaise(r.balance) >= 0,
    creditLive: r.creditLive === true,
    netChargesPaise: Math.max(0, fromDbSignedPaise(r.net)),
    approvedConcessionsPaise: fromDbPaise(r.approved),
    balanceDuePaise: Math.max(0, -fromDbSignedPaise(r.balance)),
    departed: r.endBillable === true ? null : { payerCreditPaise: fromDbPaise(r.payerCredit) },
    insurance: r.insured === true ? { finalApprovalPaise: r.final === null ? null : fromDbPaise(r.final) } : null,
  };
}

/** The admission's concessions approved before the one being decided (what the BL4 limit adds up). */
export async function approvedSum(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT ip_concessions_approved_paise(${admissionId}::uuid)::text AS s`;
  return fromDbPaise(r.s);
}

/** The admission, patient and IP number of a concession, for a Review: { admissionId, ipNo, patient: { fullName, uhid } }. */
export async function admissionOf(db, concessionId) {
  const [r] = await db.$queryRaw`
    SELECT a.id::text AS "admissionId", a.admission_no AS "ipNo", p.full_name AS "fullName", p.uhid, pl.name AS "payerName", pl.payer_type::text AS "payerKind"
      FROM ip_concession q JOIN admission a ON a.id = q.admission_id JOIN patient p ON p.id = q.patient_id JOIN encounter e ON e.id = a.encounter_id JOIN price_list pl ON pl.id = e.price_list_id
     WHERE q.id = ${concessionId}::uuid`;
  return r ? { admissionId: r.admissionId, ipNo: r.ipNo, payerName: r.payerName, payerKind: r.payerKind, patient: { fullName: r.fullName, uhid: r.uhid } } : null;
}

export async function reasonByCode(db, code) {
  const [r] = await db.$queryRaw`SELECT code, name, active, note_required AS "noteRequired" FROM billing_discount_reason WHERE code = ${code}`;
  return r ?? null;
}
