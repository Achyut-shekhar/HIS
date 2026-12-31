// Prisma/SQL queries for OPD vitals and versioned range sets.

export async function findActiveRangeSet(db, today) {
  const [setRow] = await db.$queryRaw`
    SELECT id::text AS id, version, status::text AS status, effective_from::text AS "effectiveFrom", note
      FROM vital_range_set
     WHERE effective_from <= ${today}::date
     ORDER BY effective_from DESC, CASE WHEN status = 'APPROVED' THEN 0 ELSE 1 END, version DESC
     LIMIT 1`;
  if (!setRow) return { rangeSet: null, ranges: [] };
  const ranges = await db.$queryRaw`
    SELECT measure::text AS measure, age_min_years AS "ageMinYears", age_max_years AS "ageMaxYears",
           low_scaled AS "lowScaled", high_scaled AS "highScaled"
      FROM vital_range
     WHERE range_set_id = ${setRow.id}::uuid
     ORDER BY measure, age_min_years`;
  return { rangeSet: setRow, ranges };
}

export async function worklistVisits(db, serviceDate) {
  return db.$queryRaw`
    SELECT e.id::text AS id, e.version, e.status::text AS status, e.visit_type::text AS "visitType",
           e.token_no AS "tokenNo", e.token_issued_at AS "tokenIssuedAt",
           e.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName",
           d.id::text AS "departmentId", d.name AS "departmentName",
           p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex,
           p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated",
           coalesce(vs.active_count, 0)::int AS "vitalsCount",
           vs.last_recorded_at AS "lastRecordedAt",
           vs.last_flags AS "lastFlags"
      FROM encounter e
      JOIN staff st ON st.id = e.doctor_staff_id
      JOIN department d ON d.id = e.department_id
      JOIN patient p ON p.id = e.patient_id
      LEFT JOIN LATERAL (
        SELECT count(*) FILTER (WHERE v.status = 'ACTIVE') AS active_count,
               max(v.recorded_at) FILTER (WHERE v.status = 'ACTIVE') AS last_recorded_at,
               (SELECT v2.flags FROM vitals v2
                 WHERE v2.encounter_id = e.id AND v2.status = 'ACTIVE'
                 ORDER BY v2.recorded_at DESC, v2.id DESC LIMIT 1) AS last_flags
          FROM vitals v
         WHERE v.encounter_id = e.id
      ) vs ON true
     WHERE e.service_date = ${serviceDate}::date AND e.type = 'OPD'
       AND e.status IN ('WAITING', 'IN_CONSULTATION')
     ORDER BY d.name, st.full_name, e.doctor_staff_id, e.token_no NULLS LAST, e.id`;
}

export async function findVisitForVitals(db, visitId) {
  const [row] = await db.$queryRaw`
    SELECT e.id::text AS id, e.status::text AS status, e.service_date::text AS "serviceDate",
           e.token_no AS "tokenNo", e.token_issued_at AS "tokenIssuedAt",
           e.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName",
           p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex,
           p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated"
      FROM encounter e
      LEFT JOIN staff st ON st.id = e.doctor_staff_id
      JOIN patient p ON p.id = e.patient_id
     WHERE e.id = ${visitId}::uuid`;
  return row ?? null;
}

export async function listVitalsSets(db, visitId) {
  return db.$queryRaw`
    SELECT v.id::text AS id, v.encounter_id::text AS "encounterId", v.recorded_at AS "recordedAt",
           u.display_name AS "recordedByName",
           v.height_mm AS "heightMm", v.weight_g AS "weightG", v.bmi_tenths AS "bmiTenths",
           v.systolic, v.diastolic, v.pulse, v.temperature_c_tenths AS "temperatureCTenths", v.spo2,
           v.age_years AS "ageYears",
           v.vital_range_set_id::text AS "rangeSetId", rs.version AS "rangeSetVersion", rs.status::text AS "rangeSetStatus",
           v.flags, v.status::text AS status, v.error_reason AS "errorReason", v.version
      FROM vitals v
      LEFT JOIN app_user u ON u.id = v.created_by_id
      LEFT JOIN vital_range_set rs ON rs.id = v.vital_range_set_id
     WHERE v.encounter_id = ${visitId}::uuid
     ORDER BY v.recorded_at DESC, v.id DESC`;
}

export async function findVitalsSetById(db, id) {
  const [row] = await db.$queryRaw`
    SELECT v.id::text AS id, v.encounter_id::text AS "encounterId", v.recorded_at AS "recordedAt",
           u.display_name AS "recordedByName",
           v.height_mm AS "heightMm", v.weight_g AS "weightG", v.bmi_tenths AS "bmiTenths",
           v.systolic, v.diastolic, v.pulse, v.temperature_c_tenths AS "temperatureCTenths", v.spo2,
           v.age_years AS "ageYears",
           v.vital_range_set_id::text AS "rangeSetId", rs.version AS "rangeSetVersion", rs.status::text AS "rangeSetStatus",
           v.flags, v.status::text AS status, v.error_reason AS "errorReason", v.version
      FROM vitals v
      LEFT JOIN app_user u ON u.id = v.created_by_id
      LEFT JOIN vital_range_set rs ON rs.id = v.vital_range_set_id
     WHERE v.id = ${id}::uuid`;
  return row ?? null;
}

export function findVitalsState(db, id) {
  return db.vitals.findUnique({
    where: { id },
    select: { id: true, encounterId: true, status: true, version: true, encounter: { select: { status: true } } },
  });
}

export function insertVitals(tx, data) {
  return tx.vitals.create({ data, select: { id: true } });
}

export async function markVitalsInError(tx, { id, reason, version }) {
  const { count } = await tx.vitals.updateMany({
    where: { id, status: "ACTIVE", version },
    data: { status: "ENTERED_IN_ERROR", errorReason: reason, version: version + 1 },
  });
  return count;
}
