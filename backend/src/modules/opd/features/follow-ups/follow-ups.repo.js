// Follow-ups: finished visits whose outcome is a follow-up on a date.
export async function listFollowUps(db, date, limit) {
  return db.$queryRaw`
    SELECT e.id::text AS "visitId", p.id::text AS "patientId", p.uhid, p.full_name AS "patientName",
           d.id::text AS "departmentId", d.name AS "departmentName", st.id::text AS "doctorStaffId", st.full_name AS "doctorName",
           EXISTS (SELECT 1 FROM encounter x WHERE x.patient_id = ANY(patient_family_ids(e.patient_id)) AND x.service_date = ${date}::date AND x.status <> 'CANCELLED' AND x.type = 'OPD') AS "hasVisitOnDate"
      FROM visit_outcome o
      JOIN encounter e ON e.id = o.encounter_id
      JOIN patient p ON p.id = e.patient_id
      JOIN department d ON d.id = e.department_id
      JOIN staff st ON st.id = e.doctor_staff_id
     WHERE o.kind = 'FOLLOW_UP' AND o.follow_up_date = ${date}::date AND e.status = 'COMPLETED'
     ORDER BY p.full_name, e.id
     LIMIT ${limit}`;
}
