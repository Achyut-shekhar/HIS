// Deposit waivers (table deposit_waiver): the subject of the approval kind inpatient.deposit_waiver. The guard deposit_waiver_guard (HIS23)
// checks every row: a new one is PENDING for a started cash admission that is not an emergency; one is decided once, as its approval
// request says; what it is (admission, bed class, minimum, amount, reason) never changes.
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

export const KIND = "inpatient.deposit_waiver";

/** Writes a PENDING waiver of `amountPaise` (the shortfall) against the class's `minimumPaise`; its id. */
export async function insertWaiver(tx, { admissionId, bedClassId, minimumPaise, amountPaise, reason }) {
  const row = await tx.depositWaiver.create({
    data: { admissionId, bedClassId, minimumPaise: toDbPaise(minimumPaise), amountPaise: toDbPaise(amountPaise), reason },
    select: { id: true },
  });
  return row.id;
}

/** The waiver as the approval payload and the Review screen read it, or null. */
export async function findWaiver(db, id) {
  const [r] = await db.$queryRaw`
    SELECT w.id::text AS id, w.status::text AS status, w.version, w.reason, w.amount_paise::text AS amount, w.minimum_paise::text AS minimum,
           a.id::text AS "admissionId", a.admission_no AS "admissionNo", a.status::text AS "admissionStatus", a.payer_kind::text AS "payerKind", a.is_emergency AS "isEmergency",
           p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", bc.code::text AS "classCode", bc.name AS "className"
      FROM deposit_waiver w
      JOIN admission a ON a.id = w.admission_id
      JOIN patient p ON p.id = a.patient_id
      JOIN bed_class bc ON bc.id = w.bed_class_id
     WHERE w.id = ${id}::uuid`;
  if (!r) return null;
  return { ...r, amountPaise: fromDbPaise(r.amount), minimumPaise: fromDbPaise(r.minimum) };
}

/** The waiver locked FOR UPDATE: { id, admissionId, status, version }, or null. */
export async function lockWaiver(tx, id) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, admission_id::text AS "admissionId", status::text AS status, version FROM deposit_waiver WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** Moves a PENDING waiver to its decided status; the rows changed (1). */
export async function setStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE deposit_waiver SET status = ${status}::deposit_waiver_status, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

/** The approval request of a waiver: its id, or null. */
export async function approvalRequestIdOf(db, waiverId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = ${KIND} AND subject_id = ${waiverId}::uuid`;
  return r?.id ?? null;
}

/** The live (PENDING or APPROVED) waiver of an admission: its id, or null. */
export async function liveWaiverOf(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM deposit_waiver WHERE admission_id = ${admissionId}::uuid AND status IN ('PENDING', 'APPROVED')`;
  return r?.id ?? null;
}

/** Which of these waivers can no longer be approved: Map waiver id -> "admission_changed" | "deposit_met". One query, for the approvals inbox. */
export async function staleOf(db, ids) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT w.id::text AS id,
           CASE WHEN a.status <> 'STARTED' THEN 'admission_changed'
                WHEN inpatient_deposit_paise(a.id) >= w.minimum_paise THEN 'deposit_met' END AS reason
      FROM deposit_waiver w JOIN admission a ON a.id = w.admission_id WHERE w.id = ANY(${ids}::uuid[])`;
  return new Map(rows.filter((r) => r.reason !== null).map((r) => [r.id, r.reason]));
}
