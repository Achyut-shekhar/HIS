// The payer change's reads and writes (slice 27, E2). Raw SQL: billing reads the admission and encounter tables, it never imports inpatient.
import { problems } from "#platform/http/problem.js";
export { accountFacts, admissionHead, lockAdmission } from "../../internal/admission-account.js";

/** The active price lists to choose as payer, Cash first. */
export async function activePayers(db) {
  const rows = await db.$queryRaw`
    SELECT id::text AS id, code, name, payer_type::text AS "payerType" FROM price_list WHERE active ORDER BY (payer_type::text = 'CASH') DESC, name, id`;
  return rows;
}

/** A price list as { id, code, name, payerType, active }, or null. */
export async function priceList(db, id) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, code, name, payer_type::text AS "payerType", active FROM price_list WHERE id = ${id}::uuid`;
  return r ?? null;
}

/** The pending payer change of the admission: { id, approvalRequestId }, or null. */
export async function pendingChange(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, ar.id::text AS "approvalRequestId", c.to_price_list_id::text AS "toPriceListId", pl.name AS "toPriceListName", pl.payer_type::text AS "toPayerType",
           coalesce(his_user_staff_id(c.created_by_id)::text, c.created_by_id::text) AS "proposedByStaffId", coalesce(his_user_staff_name(c.created_by_id), u.display_name) AS "proposedByName",
           c.created_at AS "proposedAt"
      FROM ip_payer_change c JOIN price_list pl ON pl.id = c.to_price_list_id JOIN app_user u ON u.id = c.created_by_id
      LEFT JOIN approval_request ar ON ar.kind = 'billing.payer_change' AND ar.subject_id = c.id
     WHERE c.admission_id = ${admissionId}::uuid AND c.status = 'PENDING'`;
  return r ? { ...r, proposedAt: r.proposedAt.toISOString() } : null;
}

export async function insertChange(tx, c) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_payer_change (admission_id, patient_id, from_price_list_id, to_price_list_id, reason)
    VALUES (${c.admissionId}::uuid, ${c.patientId}::uuid, ${c.fromPriceListId}::uuid, ${c.toPriceListId}::uuid, ${c.reason})
    RETURNING id::text AS id`;
  return r.id;
}

/** One change with the names the Review shows, or null. */
export async function changeById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, c.admission_id::text AS "admissionId", c.patient_id::text AS "patientId", c.from_price_list_id::text AS "fromPriceListId", c.to_price_list_id::text AS "toPriceListId",
           c.reason, c.status, c.version, f.name AS "fromName", f.payer_type::text AS "fromType", t.name AS "toName", t.payer_type::text AS "toType"
      FROM ip_payer_change c JOIN price_list f ON f.id = c.from_price_list_id JOIN price_list t ON t.id = c.to_price_list_id WHERE c.id = ${id}::uuid`;
  return r ?? null;
}

/** The change row locked FOR UPDATE, or null. */
export async function lockChange(tx, id) {
  const [r] = await tx.$queryRaw`SELECT c.id::text AS id, c.admission_id::text AS "admissionId", c.status, c.to_price_list_id::text AS "toPriceListId", c.from_price_list_id::text AS "fromPriceListId" FROM ip_payer_change c WHERE c.id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** PENDING -> a decided status, as the request says (the guard checks); the rows changed. */
export function setChangeStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE ip_payer_change SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

/** Writes the new payer on the admission and on its encounter (their guards demand the approved change decided in this transaction). */
export async function writePayer(tx, { admissionId, encounterId, priceListId, payerKind, panelReference }) {
  const a = await tx.$executeRaw`
    UPDATE admission SET price_list_id = ${priceListId}::uuid, payer_kind = ${payerKind}::opd_payer_kind, panel_reference = ${panelReference}, version = version + 1 WHERE id = ${admissionId}::uuid`;
  const e = await tx.$executeRaw`
    UPDATE encounter SET price_list_id = ${priceListId}::uuid, payer_kind = ${payerKind}::opd_payer_kind, panel_reference = ${panelReference}, version = version + 1 WHERE id = ${encounterId}::uuid`;
  if (a !== 1 || e !== 1) throw problems.conflict();
}
