// The doctor's card: a visit's ordered lab tests with their newest sample, result and critical entry.
import { Prisma } from "@prisma/client";

/**
 * The visit's lab tests (services with a definition), cancelled ones included:
 * [{ orderItemId, name, status, ready, sampleStatus|null, rejectReason|null, resultId|null, resultStatus|null, reportVersion|null,
 *    criticalId|null, criticalOpenedAt|null, criticalClosedAt|null, orderingDoctorStaffId|null }].
 * rejectReason is the rejected sample's (also for its recollection).
 */
export function cardRows(db, encounterId, staffId = null) {
  return db.$queryRaw`
    SELECT i.id::text AS "orderItemId", bs.name, i.status::text AS status, lab_item_collectable(i.id) AS ready, ed_item_pay_later(i.id) AS "payLater",
           ls.status::text AS "sampleStatus", coalesce(ls.reject_reason, (SELECT p.reject_reason FROM lab_sample p WHERE p.id = ls.recollect_of_id))::text AS "rejectReason",
           r.id::text AS "resultId", r.status::text AS "resultStatus", r.report_version AS "reportVersion",
           ce.id::text AS "criticalId", ce.opened_at AS "criticalOpenedAt", ce.closed_at AS "criticalClosedAt", ce.ordering_doctor_staff_id::text AS "orderingDoctorStaffId",
           (SELECT e.doctor_staff_id::text FROM encounter e WHERE e.id = i.encounter_id AND e.type = 'EMERGENCY') AS "emergencyDoctorStaffId",
           ipd_may_acknowledge(i.id, ${staffId}::uuid) AS "ipdMay"
      FROM clinical_order_item i
      JOIN lab_test_definition d ON d.service_id = i.service_id
      JOIN billable_service bs ON bs.id = i.service_id
      LEFT JOIN LATERAL (
        SELECT s.status, s.reject_reason, s.recollect_of_id FROM lab_sample_item x JOIN lab_sample s ON s.id = x.sample_id
         WHERE x.order_item_id = i.id ORDER BY s.created_at DESC, s.id DESC LIMIT 1) ls ON true
      LEFT JOIN lab_result r ON r.order_item_id = i.id
      LEFT JOIN LATERAL (
        SELECT c.id, c.opened_at, c.closed_at, c.ordering_doctor_staff_id FROM lab_critical_entry c WHERE c.result_id = r.id ORDER BY c.opened_at DESC, c.id DESC LIMIT 1) ce ON true
     WHERE i.encounter_id = ${encounterId}::uuid ORDER BY bs.name, i.id`;
}

/** The first critical working value of each of these VERIFIED results: Map resultId -> { value, parameter (name), flag }. */
export async function pendingCriticals(db, resultIds) {
  if (resultIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT DISTINCT ON (v.result_id) v.result_id::text AS "resultId", v.value_text AS value, p.name AS parameter, v.flag::text AS flag
      FROM lab_result_value v JOIN lab_test_parameter p ON p.id = v.parameter_id
     WHERE v.result_id = ANY(${resultIds}::uuid[]) AND v.flag IN ('CRITICAL_LOW', 'CRITICAL_HIGH')
     ORDER BY v.result_id, p."position"`;
  return new Map(rows.map((r) => [r.resultId, { value: r.value, parameter: r.parameter, flag: r.flag }]));
}

/** Whether the visit exists. */
export async function visitExists(db, encounterId) {
  const rows = await db.$queryRaw`SELECT 1 AS ok FROM encounter WHERE id = ${encounterId}::uuid`;
  return rows.length === 1;
}

export { Prisma };
