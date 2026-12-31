// An admission's lab and imaging orders as the chart shows them: each item with where it is (collected, in the lab, released; booked,
// done, reported) read from the lab's and radiology's tables in one query. Read-only SQL; the writes are opd's (placeOrderItemsIn,
// cancelItemIn). No money.
import { Prisma } from "@prisma/client";

/** The encounter's items, oldest order first, with the lab's and radiology's progress. */
export function itemsOfEncounter(db, encounterId, { ids = null } = {}) {
  const only = ids ? Prisma.sql`AND i.id = ANY(${ids}::uuid[])` : Prisma.empty;
  return db.$queryRaw`
    SELECT i.id::text AS id, i.version, i.order_id::text AS "orderId", i.priority::text AS priority, i.note, i.status::text AS status,
           i.ordered_on::text AS "orderedOn", i.cancelled_at AS "cancelledAt", i.cancel_reason AS "cancelReason",
           o.ordered_at AS "orderedAt", o.ordered_by_staff_id::text AS "orderedByStaffId", st.full_name AS "orderedByName",
           s.id::text AS "serviceId", s.code AS "serviceCode", s.name AS "serviceName", s.category::text AS category,
           d.name AS "departmentName", d.code AS "departmentCode",
           lr.status::text AS "labStatus", lr.id::text AS "labResultId",
           (SELECT sa.status::text FROM lab_sample_item x JOIN lab_sample sa ON sa.id = x.sample_id
             WHERE x.order_item_id = i.id AND sa.status <> 'REJECTED' ORDER BY sa.created_at DESC LIMIT 1) AS "sampleStatus",
           rb.id::text AS "bookingId", rb.status::text AS "bookingStatus",
           EXISTS (SELECT 1 FROM rad_report_version rv WHERE rv.booking_id = rb.id) AS "radReported",
           (EXISTS (SELECT 1 FROM lab_critical_entry c WHERE c.result_id = lr.id AND c.closed_at IS NULL)
            OR EXISTS (SELECT 1 FROM rad_critical_entry c WHERE c.booking_id = rb.id AND c.closed_at IS NULL)) AS critical
      FROM clinical_order_item i
      JOIN clinical_order o ON o.id = i.order_id
      JOIN staff st ON st.id = o.ordered_by_staff_id
      JOIN billable_service s ON s.id = i.service_id
      LEFT JOIN department d ON d.id = s.department_id
      LEFT JOIN lab_result lr ON lr.order_item_id = i.id
      LEFT JOIN LATERAL (SELECT b.id, b.status FROM rad_booking b WHERE b.order_item_id = i.id AND b.status NOT IN ('CANCELLED', 'NO_SHOW')
                          ORDER BY b.created_at DESC LIMIT 1) rb ON TRUE
     WHERE i.encounter_id = ${encounterId}::uuid ${only}
     ORDER BY o.ordered_at, s.name, i.id`;
}

/** An item locked FOR UPDATE: { id, status, version, encounterId }, or null. */
export async function lockItem(tx, itemId) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, version, encounter_id::text AS "encounterId" FROM clinical_order_item WHERE id = ${itemId}::uuid FOR UPDATE`;
  return row ?? null;
}

/** Whether the lab has collected a sample of the item (not rejected) or radiology has checked the patient in: too late to cancel. */
export async function startedOnItem(db, itemId) {
  const [r] = await db.$queryRaw`
    SELECT (EXISTS (SELECT 1 FROM lab_sample_item x JOIN lab_sample sa ON sa.id = x.sample_id WHERE x.order_item_id = ${itemId}::uuid AND sa.status IN ('COLLECTED', 'RECEIVED'))
            OR EXISTS (SELECT 1 FROM rad_booking b WHERE b.order_item_id = ${itemId}::uuid AND b.status IN ('CHECKED_IN', 'STARTED', 'FINISHED'))) AS yes`;
  return r.yes === true;
}
