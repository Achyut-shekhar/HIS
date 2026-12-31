// The OPD queues: today's visits that have a token, per doctor.
import { VISIT_COLUMNS, VISIT_FROM } from "../../internal/visit-view.js";

/**
 * The doctor's visits of the day that have a token: WAITING in token order,
 * then IN_CONSULTATION (earlier days' carried-over visits first, then called first, first),
 * then COMPLETED (latest first). A visit still IN_CONSULTATION from an earlier day stays
 * in the queue so it is not lost after midnight (it can still be finished on a later day once its note is signed).
 */
export async function queueOf(db, { doctorStaffId, serviceDate, limit }) {
  return db.$queryRaw`
    SELECT ${VISIT_COLUMNS},
           coalesce(
             (SELECT EXISTS (SELECT 1 FROM jsonb_each_text(v.flags) kv WHERE kv.value IN ('LOW', 'HIGH'))
                FROM vitals v
               WHERE v.encounter_id = e.id AND v.status = 'ACTIVE'
               ORDER BY v.recorded_at DESC, v.id DESC LIMIT 1),
             false
           ) AS "vitalsFlagged",
           coalesce(
             (SELECT EXISTS (SELECT 1 FROM jsonb_each_text(v.flags) kv WHERE kv.value = 'NO_RANGE')
                FROM vitals v
               WHERE v.encounter_id = e.id AND v.status = 'ACTIVE'
               ORDER BY v.recorded_at DESC, v.id DESC LIMIT 1),
             false
           ) AS "vitalsNoRange"
      ${VISIT_FROM}
     WHERE e.doctor_staff_id = ${doctorStaffId}::uuid AND e.type = 'OPD'
       AND ((e.service_date = ${serviceDate}::date AND e.status IN ('WAITING', 'IN_CONSULTATION', 'COMPLETED'))
            OR (e.service_date < ${serviceDate}::date AND e.status = 'IN_CONSULTATION'))
     ORDER BY CASE e.status WHEN 'WAITING' THEN 0 WHEN 'IN_CONSULTATION' THEN 1 ELSE 2 END,
              CASE WHEN e.status = 'WAITING' THEN e.token_no END,
              CASE WHEN e.status = 'IN_CONSULTATION' THEN e.service_date END,
              CASE WHEN e.status = 'IN_CONSULTATION' THEN e.called_at END,
              e.completed_at DESC NULLS LAST, e.id
     LIMIT ${limit}`;
}

/**
 * Every doctor's queue of the day, by department and doctor: counts per state
 * and the earliest token time still waiting.
 */
export async function queuesOfDay(db, serviceDate) {
  return db.$queryRaw`
    SELECT e.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName",
           d.id::text AS "departmentId", d.name AS "departmentName",
           count(*) FILTER (WHERE e.status = 'WAITING')::int AS waiting,
           count(*) FILTER (WHERE e.status = 'IN_CONSULTATION')::int AS "inConsultation",
           count(*) FILTER (WHERE e.status = 'COMPLETED')::int AS completed,
           min(e.token_issued_at) FILTER (WHERE e.status = 'WAITING') AS "oldestWaitingSince"
      FROM encounter e
      JOIN staff st ON st.id = e.doctor_staff_id
      JOIN department d ON d.id = e.department_id
     WHERE e.service_date = ${serviceDate}::date AND e.status IN ('WAITING', 'IN_CONSULTATION', 'COMPLETED') AND e.type = 'OPD'
     GROUP BY e.doctor_staff_id, st.full_name, d.id, d.name
     ORDER BY d.name, st.full_name, e.doctor_staff_id`;
}

/**
 * Slice 18: per doctor and department, the day's live appointments: booked (not yet checked in) and checked in.
 * A doctor with appointments but no visit yet still appears in the summary.
 */
export async function appointmentsOfDay(db, serviceDate) {
  return db.$queryRaw`
    SELECT a.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName",
           d.id::text AS "departmentId", d.name AS "departmentName",
           count(*) FILTER (WHERE a.status = 'BOOKED')::int AS booked,
           count(*) FILTER (WHERE a.status = 'CHECKED_IN')::int AS "checkedIn"
      FROM opd_appointment a
      JOIN staff st ON st.id = a.doctor_staff_id
      JOIN department d ON d.id = a.department_id
     WHERE a.date = ${serviceDate}::date AND a.status <> 'CANCELLED'
     GROUP BY a.doctor_staff_id, st.full_name, d.id, d.name`;
}
