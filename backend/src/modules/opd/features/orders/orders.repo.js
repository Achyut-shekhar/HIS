// Orders (tables clinical_order, clinical_order_item) and what the orders
// screens read around them. The trigger functions clinical_order_guard and
// clinical_order_item_guard (HIS11) are the backstop for every rule the service
// checks first. Money is read as text with fromDbPaise.
import { Prisma } from "@prisma/client";
import { fromDbPaise } from "#platform/db/money.js";

/** LIKE-escapes user text (\, % and _). */
const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * 'LAB' or 'RADIOLOGY' for a service of the Laboratory or Radiology department that has no definition with a set there yet (slice 13, M7:
 * the department cannot process it), else null. For a query that selects from billable_service s LEFT JOIN department d.
 */
const NOT_SET_UP = Prisma.sql`(CASE
    WHEN d.code = 'LABORATORY' AND NOT EXISTS (SELECT 1 FROM lab_test_definition x JOIN lab_range_set rs ON rs.definition_id = x.id WHERE x.service_id = s.id) THEN 'LAB'
    WHEN d.code = 'RADIOLOGY' AND NOT EXISTS (SELECT 1 FROM rad_study_definition x JOIN rad_definition_version v ON v.definition_id = x.id WHERE x.service_id = s.id) THEN 'RADIOLOGY'
  END)`;

// Operation theatre services (OT-PROC-*, OT-ANAES-*, OT-TIME-30; slice 22) are booked and charged through the OT module, never ordered from a visit or the chart.
/** Active INVESTIGATION and PROCEDURE services matching `q` (a code prefix or part of a name), by name, at most `limit`. `imaging`: of the Radiology department (needs a clinical question); `usesContrast`: its newest study definition says so. */
export function searchOrderables(db, { q, limit }) {
  const text = q === null ? Prisma.empty : Prisma.sql`AND (s.code LIKE upper(${escapeLike(q)}) || '%' ESCAPE '\\' OR s.name ILIKE '%' || ${escapeLike(q)} || '%' ESCAPE '\\')`;
  return db.$queryRaw`
    SELECT s.id::text AS id, s.code, s.name, s.category::text AS category, d.name AS "departmentName",
           (d.code = 'RADIOLOGY') AS imaging,
           COALESCE((SELECT v.uses_contrast FROM rad_study_definition sd JOIN rad_definition_version v ON v.definition_id = sd.id
                      WHERE sd.service_id = s.id ORDER BY v.version DESC LIMIT 1), false) AS "usesContrast",
           ${NOT_SET_UP} AS "notSetUp"
      FROM billable_service s
      LEFT JOIN department d ON d.id = s.department_id
     WHERE s.active AND s.category IN ('INVESTIGATION', 'PROCEDURE') AND s.code NOT LIKE 'OT-%' ${text}
     ORDER BY s.name, s.code
     LIMIT ${limit}`;
}

/** Which of these service ids are active INVESTIGATION or PROCEDURE services (a Set of ids). */
export async function orderableIds(db, serviceIds) {
  const rows = await db.$queryRaw`
    SELECT s.id::text AS id FROM billable_service s
     WHERE s.id = ANY(${serviceIds}::uuid[]) AND s.active AND s.category IN ('INVESTIGATION', 'PROCEDURE') AND s.code NOT LIKE 'OT-%'`;
  return new Set(rows.map((r) => r.id));
}

/** Which of these service ids are imaging services (of the Radiology department): they need a clinical question (slice 12, R3). */
export async function imagingServiceIds(db, serviceIds) {
  const rows = await db.$queryRaw`
    SELECT s.id::text AS id FROM billable_service s JOIN department d ON d.id = s.department_id
     WHERE s.id = ANY(${serviceIds}::uuid[]) AND d.code = 'RADIOLOGY'`;
  return new Set(rows.map((r) => r.id));
}

/** Which of these service ids are Laboratory or Radiology investigations with no definition yet (slice 13, M7), in the order given. */
export async function notSetUpServiceIds(db, serviceIds) {
  const rows = await db.$queryRaw`
    SELECT s.id::text AS id FROM billable_service s LEFT JOIN department d ON d.id = s.department_id
     WHERE s.id = ANY(${serviceIds}::uuid[]) AND ${NOT_SET_UP} IS NOT NULL`;
  const bad = new Set(rows.map((r) => r.id));
  return serviceIds.filter((id) => bad.has(id));
}

/** The service ids among `serviceIds` the encounter already has ORDERED today (the database's hospital date: the unique index's own key). */
export async function activeServiceIds(db, encounterId, serviceIds) {
  const rows = await db.$queryRaw`
    SELECT i.service_id::text AS id FROM clinical_order_item i JOIN encounter e ON e.id = i.encounter_id
     WHERE i.encounter_id = ${encounterId}::uuid AND i.status = 'ORDERED' AND (i.ordered_on = hospital_today() OR e.type <> 'IPD')
       AND i.service_id = ANY(${serviceIds}::uuid[])`;
  return rows.map((r) => r.id);
}

/** Writes an order of the visit; its id. */
export async function insertOrder(tx, { encounterId, patientId, staffId }) {
  const row = await tx.clinicalOrder.create({ data: { encounterId, patientId, orderedByStaffId: staffId }, select: { id: true } });
  return row.id;
}

/** Writes one item of an order; its id. */
export async function insertItem(tx, { orderId, encounterId, patientId, serviceId, priority, note }) {
  const row = await tx.clinicalOrderItem.create({
    data: { orderId, encounterId, patientId, serviceId, priority, note },
    select: { id: true },
  });
  return row.id;
}

/** The visit's items as rows for toItemView, oldest order first (then by name). */
export function itemsOfVisit(db, encounterId) {
  return db.$queryRaw`
    SELECT i.id::text AS id, i.version, i.order_id::text AS "orderId", i.priority::text AS priority, i.note,
           i.status::text AS status, i.cancelled_at AS "cancelledAt", i.cancel_reason AS "cancelReason",
           o.ordered_at AS "orderedAt", o.ordered_by_staff_id::text AS "orderedByStaffId", st.full_name AS "orderedByName",
           s.id::text AS "serviceId", s.code AS "serviceCode", s.name AS "serviceName", s.category::text AS category,
           d.name AS "departmentName"
      FROM clinical_order_item i
      JOIN clinical_order o ON o.id = i.order_id
      JOIN staff st ON st.id = o.ordered_by_staff_id
      JOIN billable_service s ON s.id = i.service_id
      LEFT JOIN department d ON d.id = s.department_id
     WHERE i.encounter_id = ${encounterId}::uuid
     ORDER BY o.ordered_at, s.name, i.id`;
}

/** The newest order id of a visit, or null (the key of the access log). */
export async function latestOrderId(db, encounterId) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id FROM clinical_order WHERE encounter_id = ${encounterId}::uuid ORDER BY ordered_at DESC, id DESC LIMIT 1`;
  return row?.id ?? null;
}

/** An item and its visit's doctor, unlocked: { id, encounterId } for the doctor's own item, or null. */
export async function ownItem(tx, itemId, doctorStaffId) {
  const [row] = await tx.$queryRaw`
    SELECT i.id::text AS id, i.encounter_id::text AS "encounterId"
      FROM clinical_order_item i JOIN encounter e ON e.id = i.encounter_id
     WHERE i.id = ${itemId}::uuid AND e.doctor_staff_id = ${doctorStaffId}::uuid`;
  return row ?? null;
}

/** The item locked FOR UPDATE: { id, status, version, serviceId }, or null. */
export async function lockItem(tx, itemId) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, version, service_id::text AS "serviceId"
      FROM clinical_order_item WHERE id = ${itemId}::uuid FOR UPDATE`;
  return row ?? null;
}

/** Cancels the locked item from `version`; the rows changed. */
export async function cancelItem(tx, { id, version, reason }) {
  const { count } = await tx.clinicalOrderItem.updateMany({
    where: { id, version },
    data: { status: "CANCELLED", cancelReason: reason, version: { increment: 1 } },
  });
  return count;
}

/** These items among the visit's: [{ id, status }] (an id of another visit is absent). */
export function itemsOfVisitByIds(tx, encounterId, itemIds) {
  return tx.$queryRaw`
    SELECT id::text AS id, status::text AS status FROM clinical_order_item
     WHERE encounter_id = ${encounterId}::uuid AND id = ANY(${itemIds}::uuid[])`;
}

/**
 * One page of the cash visits with an ORDERED item whose cash charge has something payable (its amount less its
 * approved discount is above zero) and is unpaid, oldest visit first, as flat rows (one per item), at most
 * `limit` visits: after `after` ({ at, id }) when given. Each row carries the charge id, its gross and payable
 * amounts and its live discount (PENDING or APPROVED), if any.
 */
export async function orderDueRows(db, { after, limit }) {
  const page = after === null ? Prisma.empty : Prisma.sql`AND (e.created_at, e.id) > (${after.at}::timestamptz, ${after.id}::uuid)`;
  const rows = await db.$queryRaw`
    WITH due AS (
      SELECT e.id AS visit_id, e.visit_no, e.service_date, e.created_at,
             to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_text,
             p.id AS patient_id, p.uhid, p.full_name AS patient_name, st.full_name AS doctor_name,
             (e.type = 'EMERGENCY') AS emergency,
             i.id AS item_id, s.name AS item_name, c.amount_paise, charge_payable_paise(c.id) AS payable_paise, c.id AS charge_id,
             dd.id AS discount_id, dd.status AS discount_status, dd.amount_paise AS discount_amount, dd.reason_code AS discount_reason
        FROM encounter e
        JOIN patient p ON p.id = e.patient_id
        JOIN staff st ON st.id = e.doctor_staff_id
        JOIN clinical_order_item i ON i.encounter_id = e.id AND i.status = 'ORDERED'
        JOIN billable_service s ON s.id = i.service_id
        JOIN charge c ON c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = i.id AND c.entry_type = 'CHARGE'
        JOIN price_list pl ON pl.id = c.price_list_id AND pl.payer_type = 'CASH'
        LEFT JOIN billing_discount dd ON dd.charge_id = c.id AND dd.status <> 'REJECTED' AND dd.status <> 'WITHDRAWN'
       WHERE e.type <> 'IPD' AND e.payer_kind = 'CASH' AND c.amount_paise > 0 AND charge_payable_paise(c.id) > 0
         AND NOT EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = c.id) ${page}
      UNION ALL
      -- A consultation fee priced late (slice 10b): the charge that priced a charge exception, on a visit with the doctor or finished.
      -- An emergency case's consultation fee (slice 14) is due from arrival, whatever its state (care is never held for it).
      SELECT e.id, e.visit_no, e.service_date, e.created_at,
             to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
             p.id, p.uhid, p.full_name, st.full_name,
             (e.type = 'EMERGENCY'),
             NULL::uuid, s.name, c.amount_paise, charge_payable_paise(c.id), c.id,
             dd.id, dd.status, dd.amount_paise, dd.reason_code
        FROM encounter e
        JOIN patient p ON p.id = e.patient_id
        LEFT JOIN staff st ON st.id = e.doctor_staff_id
        JOIN charge c ON c.source_type = 'OPD_CONSULTATION' AND c.source_id = e.id AND c.entry_type = 'CHARGE'
        LEFT JOIN charge_exception x ON x.charge_id = c.id
        JOIN billable_service s ON s.id = c.service_id
        JOIN price_list pl ON pl.id = c.price_list_id AND pl.payer_type = 'CASH'
        LEFT JOIN billing_discount dd ON dd.charge_id = c.id AND dd.status <> 'REJECTED' AND dd.status <> 'WITHDRAWN'
       WHERE e.type <> 'IPD' AND e.payer_kind = 'CASH' AND c.amount_paise > 0 AND charge_payable_paise(c.id) > 0
         AND ((e.status IN ('IN_CONSULTATION', 'COMPLETED') AND x.id IS NOT NULL) OR e.type = 'EMERGENCY')
         AND NOT EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = c.id)
         AND NOT EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL') ${page}
    ), firsts AS (
      SELECT DISTINCT visit_id, created_at FROM due ORDER BY created_at, visit_id LIMIT ${limit}
    )
    SELECT d.visit_id::text AS "visitId", d.visit_no AS "visitNo", d.service_date::text AS "serviceDate", d.created_text AS "createdText",
           d.patient_id::text AS "patientId", d.uhid, d.patient_name AS "patientName", d.doctor_name AS "doctorName", d.emergency,
           d.item_id::text AS "itemId", (d.item_id IS NULL) AS "isFee", d.item_name AS "itemName", d.amount_paise::text AS amount, d.payable_paise::text AS payable,
           d.charge_id::text AS "chargeId", d.discount_id::text AS "discountId", d.discount_status::text AS "discountStatus",
           d.discount_amount::text AS "discountAmount", d.discount_reason AS "discountReason"
      FROM due d JOIN firsts f ON f.visit_id = d.visit_id
     ORDER BY d.created_at, d.visit_id, d.item_name, d.item_id`;
  return rows.map((r) => ({
    ...r,
    amountPaise: fromDbPaise(r.amount),
    payablePaise: fromDbPaise(r.payable),
    discount:
      r.discountId === null ? null : { id: r.discountId, status: r.discountStatus, amountPaise: fromDbPaise(r.discountAmount), reasonCode: r.discountReason },
  }));
}

/** The visit's patient when the visit is `doctorStaffId`'s own, else null: { id, patientId }. */
export async function ownVisitPatient(db, encounterId, doctorStaffId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, patient_id::text AS "patientId" FROM encounter WHERE id = ${encounterId}::uuid AND doctor_staff_id = ${doctorStaffId}::uuid`;
  return row ?? null;
}

/**
 * The newest uncancelled order of each of these LABORATORY services for the patient on another visit, within `days` days
 * of `today`: [{ serviceId, orderedOn, daysAgo }] (L9: a warning when the doctor orders the same test again soon).
 */
export function recentLabOrders(db, { patientId, encounterId, serviceIds, today, days }) {
  return db.$queryRaw`
    SELECT DISTINCT ON (i.service_id) i.service_id::text AS "serviceId", hospital_date(o.ordered_at)::text AS "orderedOn",
           (${today}::date - hospital_date(o.ordered_at))::int AS "daysAgo",
           CASE WHEN i.patient_id <> ${patientId}::uuid THEN mp.uhid END AS "fromUhid"
      FROM clinical_order_item i
      JOIN patient mp ON mp.id = i.patient_id
      JOIN clinical_order o ON o.id = i.order_id
      JOIN billable_service s ON s.id = i.service_id
      JOIN department d ON d.id = s.department_id
     WHERE i.patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND i.encounter_id <> ${encounterId}::uuid AND i.status <> 'CANCELLED'
       AND i.service_id = ANY(${serviceIds}::uuid[]) AND d.code = 'LABORATORY'
       AND hospital_date(o.ordered_at) >= ${today}::date - ${days}::int
     ORDER BY i.service_id, o.ordered_at DESC`;
}
