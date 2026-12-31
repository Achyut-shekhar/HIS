// The items used in an OT case (slice 22, O7): the OT store, the item facts, the lines and the implant register. Raw reads of the stock tables are
// this module's own (the units themselves move only through pharmacy's ledger engine). Instants are timestamps; the view turns them to ISO strings.
import { Prisma } from "@prisma/client";
import { CURSOR_AT } from "../../internal/cursor.js";

/** The name of an item as a line and a charge say it: a drug by generic and strength, a consumable or an implant by its own name. */
const NAME = Prisma.sql`(CASE WHEN i.kind = 'DRUG' THEN g.name || ' ' || i.strength ELSE i.brand_name END)`;

/** The OT store ({ id }), or null when it does not exist or is inactive. */
export async function otStore(db) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM pharmacy_store WHERE code = 'OT' AND active`;
  return r ?? null;
}

/** An item's facts: { id, code, name, kind, active, serialTracked, unitWord, schedule }, or null. */
export async function itemFacts(db, itemId) {
  const [r] = await db.$queryRaw`
    SELECT i.id::text AS id, i.code, ${NAME} AS name, i.kind, i.active, i.serial_tracked AS "serialTracked", i.unit_word AS "unitWord", i.schedule::text AS schedule
      FROM drug_item i LEFT JOIN drug_generic g ON g.id = i.generic_id WHERE i.id = ${itemId}::uuid`;
  return r ?? null;
}

/** The admission's visit of a case: { encounterId }, or null. */
export async function chargeTarget(db, caseId) {
  const [r] = await db.$queryRaw`
    SELECT a.encounter_id::text AS "encounterId"
      FROM ot_case c JOIN ot_booking b ON b.id = c.booking_id JOIN admission a ON a.id = b.admission_id WHERE c.id = ${caseId}::uuid FOR SHARE OF a`;
  return r ?? null;
}

/** Whether a line that stands has this serial for this item. */
export async function serialStands(db, itemId, serialNo) {
  const [r] = await db.$queryRaw`SELECT 1 AS one FROM ot_item_use WHERE item_id = ${itemId}::uuid AND serial_no = ${serialNo} AND status = 'ACTIVE'`;
  return r !== undefined;
}

export async function insertUse(tx, { caseId, itemId, batchId, units, serialNo }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ot_item_use (case_id, item_id, batch_id, units, serial_no) VALUES (${caseId}::uuid, ${itemId}::uuid, ${batchId}::uuid, ${units}, ${serialNo})
    RETURNING id::text AS id`;
  return r.id;
}

/** A line of this case locked FOR UPDATE: { id, itemId, batchId, units, status, version }, or null. */
export async function lockUse(tx, caseId, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, item_id::text AS "itemId", batch_id::text AS "batchId", units, status, version
      FROM ot_item_use WHERE id = ${id}::uuid AND case_id = ${caseId}::uuid FOR UPDATE`;
  return r ?? null;
}

export async function cancelUse(tx, { id, version, reason }) {
  const n = await tx.$executeRaw`
    UPDATE ot_item_use SET status = 'CANCELLED', cancel_reason = ${reason}, cancelled_at = now(), cancelled_by_id = his_current_user_id(), version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}`;
  if (n !== 1) throw new Error("ot item use: the locked line did not cancel");
}

/** The lines of these cases, oldest first: rows with the item, the batch and who recorded and cancelled them. */
export async function usesOfCases(db, caseIds) {
  if (caseIds.length === 0) return [];
  return db.$queryRaw`
    SELECT u.id::text AS id, u.case_id::text AS "caseId", i.id::text AS "itemId", i.code, ${NAME} AS name, i.kind, u.batch_id::text AS "batchId", b.batch_no AS "batchNo",
           b.expiry_date::text AS expiry, u.units, u.serial_no AS "serialNo", u.status, u.cancel_reason AS "cancelReason", u.created_at AS "recordedAt",
           his_user_staff_id(u.created_by_id)::text AS "recordedByStaffId", his_user_staff_name(u.created_by_id) AS "recordedByName",
           u.cancelled_at AS "cancelledAt", his_user_staff_id(u.cancelled_by_id)::text AS "cancelledByStaffId", his_user_staff_name(u.cancelled_by_id) AS "cancelledByName"
      FROM ot_item_use u
      JOIN drug_item i ON i.id = u.item_id
      LEFT JOIN drug_generic g ON g.id = i.generic_id
      JOIN drug_batch b ON b.id = u.batch_id
     WHERE u.case_id = ANY(${caseIds}::uuid[])
     ORDER BY u.created_at, u.id`;
}

/** Items of the OT store by name or code (a literal match, never a pattern), with stock on unexpired batches: [{ itemId, code, name, kind, unitWord, serialTracked }], at most `limit`. */
export async function searchStoreItems(db, { storeId, q, kind, today, limit }) {
  const kindFilter = kind ? Prisma.sql`AND i.kind = ${kind}` : Prisma.empty;
  return db.$queryRaw`
    SELECT i.id::text AS "itemId", i.code, ${NAME} AS name, i.kind, i.unit_word AS "unitWord", i.serial_tracked AS "serialTracked"
      FROM drug_item i LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE i.active AND i.schedule = 'NONE' ${kindFilter}
       AND (strpos(lower(${NAME}), lower(${q})) > 0 OR strpos(lower(i.code), lower(${q})) > 0)
       AND EXISTS (SELECT 1 FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id
                    WHERE s.store_id = ${storeId}::uuid AND b.item_id = i.id AND s.on_hand > 0 AND b.expiry_date >= ${today}::date)
     ORDER BY ${NAME}, i.id LIMIT ${limit}`;
}

/** The OT store's unexpired batches with stock of these items, soonest expiry first: [{ itemId, batchId, batchNo, expiry, onHand }]. */
export async function stockOfItems(db, { storeId, itemIds, today }) {
  if (itemIds.length === 0) return [];
  return db.$queryRaw`
    SELECT b.item_id::text AS "itemId", b.id::text AS "batchId", b.batch_no AS "batchNo", b.expiry_date::text AS expiry, s.on_hand AS "onHand"
      FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id
     WHERE s.store_id = ${storeId}::uuid AND b.item_id = ANY(${itemIds}::uuid[]) AND s.on_hand > 0 AND b.expiry_date >= ${today}::date
     ORDER BY b.expiry_date, b.batch_no, b.id`;
}

/**
 * The implant register: every IMPLANT line, newest first, paged by (time, id) as cursor.js makes them. Filters are all optional: the item, the serial,
 * the instants from and to, and (for a reader narrowed to one department) the department of the admission.
 */
export async function implantRows(db, { itemId, serialNo, from, to, departmentId, after, limit }) {
  const f = [Prisma.sql`i.kind = 'IMPLANT'`];
  if (itemId) f.push(Prisma.sql`u.item_id = ${itemId}::uuid`);
  if (serialNo) f.push(Prisma.sql`u.serial_no = ${serialNo}`);
  if (from) f.push(Prisma.sql`u.created_at >= ${from}::timestamptz`);
  if (to) f.push(Prisma.sql`u.created_at < ${to}::timestamptz`);
  if (departmentId) f.push(Prisma.sql`a.department_id = ${departmentId}::uuid`);
  if (after) f.push(Prisma.sql`(u.created_at, u.id) < (${after.at}::timestamptz, ${after.id}::uuid)`);
  return db.$queryRaw`
    SELECT u.id::text AS "itemUseId", i.id::text AS "itemId", i.brand_name AS "itemName", b.batch_no AS "batchNo", u.serial_no AS "serialNo", u.status,
           u.created_at AS "usedAt", ${Prisma.raw(CURSOR_AT("u.created_at"))} AS "cursorAt",
           p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
           p.birth_date_estimated AS "birthDateEstimated", p.is_unknown AS "isUnknown", a.admission_no AS "ipNo", c.id::text AS "caseId",
           k.procedure_text AS "procedureText", k.surgeon_staff_id::text AS "surgeonId", sg.full_name AS "surgeonName"
      FROM ot_item_use u
      JOIN drug_item i ON i.id = u.item_id
      JOIN drug_batch b ON b.id = u.batch_id
      JOIN ot_case c ON c.id = u.case_id
      JOIN ot_booking k ON k.id = c.booking_id
      JOIN admission a ON a.id = k.admission_id
      JOIN patient p ON p.id = c.patient_id
      JOIN staff sg ON sg.id = k.surgeon_staff_id
     WHERE ${Prisma.join(f, " AND ")}
     ORDER BY u.created_at DESC, u.id DESC
     LIMIT ${limit}`;
}
