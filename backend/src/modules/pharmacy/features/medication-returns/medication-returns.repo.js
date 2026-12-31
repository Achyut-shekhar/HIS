// What medication returns read and write (slice 20, M9). The nurse inserts a return (PENDING_CHECK); the pharmacist checks it once. Money is
// selected as text and read with fromDbPaise. Lock order for a check: the return row, then its line (FOR NO KEY UPDATE), then the batch balance
// (through the ledger). The nurse's insert locks the line first (the database does it, ip_med_return_guard), so returns of one line queue.
import { fromDbPaise } from "#platform/db/money.js";

/** Writes a return (PENDING_CHECK); its id. The database checks the nurse, the ward and the units left (HIS28). */
export async function insertReturn(tx, r) {
  const row = await tx.ipMedReturn.create({
    data: { admissionId: r.admissionId, encounterId: r.encounterId, patientId: r.patientId, lineId: r.lineId, units: r.units, reason: r.reason, note: r.note },
    select: { id: true },
  });
  return row.id;
}

/** The return locked FOR UPDATE: { id, version, status, lineId, units, admissionId }, or null. */
export async function lockReturn(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, version, status::text AS status, line_id::text AS "lineId", units, admission_id::text AS "admissionId"
      FROM ip_med_return WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** The line of a return locked FOR NO KEY UPDATE, with what the credit and the ledger need: { lineId, batchId, storeId, quantity, mrpPackPaise, packSize, expiry }. */
export async function lockLineOf(tx, lineId) {
  const [r] = await tx.$queryRaw`
    SELECT l.id::text AS "lineId", l.batch_id::text AS "batchId", d.store_id::text AS "storeId", l.quantity, b.mrp_pack_paise::text AS mrp, b.pack_size AS "packSize", b.expiry_date::text AS expiry
      FROM ip_dispense_line l JOIN ip_dispense d ON d.id = l.dispense_id JOIN drug_batch b ON b.id = l.batch_id
     WHERE l.id = ${lineId}::uuid FOR NO KEY UPDATE OF l`;
  return r ? { ...r, mrpPackPaise: fromDbPaise(r.mrp) } : null;
}

/** Records the check at `version` (the database sets who and when and checks the sums and the batch's expiry): rows changed (1 or 0). */
export function checkReturn(tx, { id, version, restocked, discarded, discardReason }) {
  return tx.$executeRaw`
    UPDATE ip_med_return SET status = 'CHECKED', restocked = ${restocked}, discarded = ${discarded}, discard_reason = ${discardReason}::ip_discard_reason,
           checked_at = now(), checked_by_id = public.his_current_user_id(), version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = 'PENDING_CHECK'`;
}

const SELECT = `
  r.id::text AS id, r.version, r.status::text AS status, r.admission_id::text AS "admissionId", a.admission_no AS "ipNo",
  p.id::text AS "patientId", p.uhid, p.full_name AS "fullName",
  r.line_id::text AS "lineId", l.label_code AS "labelCode", coalesce(i.brand_name, g.name) AS "itemName", b.batch_no AS "batchNo", b.expiry_date::text AS expiry,
  r.units, r.reason::text AS reason, r.note, r.created_at AS "returnedAt", us.id::text AS "returnedByStaffId", us.full_name AS "returnedByName",
  r.restocked, r.discarded, r.discard_reason::text AS "discardReason", r.checked_at AS "checkedAt", cs.id::text AS "checkedByStaffId", cs.full_name AS "checkedByName",
  k.amount_paise::text AS credit`;
const FROM = `
  FROM ip_med_return r
  JOIN admission a ON a.id = r.admission_id
  JOIN patient p ON p.id = r.patient_id
  JOIN ip_dispense_line l ON l.id = r.line_id
  JOIN drug_item i ON i.id = l.item_id
  JOIN drug_generic g ON g.id = i.generic_id
  JOIN drug_batch b ON b.id = l.batch_id
  LEFT JOIN app_user uu ON uu.id = r.created_by_id LEFT JOIN staff us ON us.id = uu.staff_id
  LEFT JOIN app_user cu ON cu.id = r.checked_by_id LEFT JOIN staff cs ON cs.id = cu.staff_id
  LEFT JOIN charge_credit k ON k.return_id = r.id`;
const toRow = (r) => ({ ...r, creditPaise: r.credit === null ? null : fromDbPaise(r.credit) });

/** The returns of these ids. */
export async function returnsByIds(db, ids) {
  if (ids.length === 0) return [];
  return (await db.$queryRawUnsafe(`SELECT ${SELECT} ${FROM} WHERE r.id = ANY($1::uuid[]) ORDER BY r.created_at, r.id`, ids)).map(toRow);
}

/** The returns of one status: PENDING_CHECK oldest first, CHECKED latest first, at most `limit`. */
export async function returnsOfStatus(db, status, limit) {
  const order = status === "PENDING_CHECK" ? "r.created_at, r.id" : "r.checked_at DESC, r.id";
  return (await db.$queryRawUnsafe(`SELECT ${SELECT} ${FROM} WHERE r.status = $1::ip_return_status ORDER BY ${order} LIMIT $2`, status, limit)).map(toRow);
}

/** The returns of one admission (nurse's view: newest first). */
export async function returnsOfAdmission(db, admissionId, limit) {
  return (await db.$queryRawUnsafe(`SELECT ${SELECT} ${FROM} WHERE r.admission_id = $1::uuid ORDER BY r.created_at DESC, r.id LIMIT $2`, admissionId, limit)).map(toRow);
}
