// The radiographer's reads and writes. The guard rad_booking_guard (HIS19) is the backstop for every rule the service checks first.

/**
 * Today's studies (live bookings that start in [from, to)) of the machine (or every machine), by time, one page after `offset`:
 * [{ bookingId, version, accession, status, startsAt, endsAt, studyName, modality, usesContrast, machineId, machineCode, machineName, clinicalQuestion,
 *    priority, idConfirmed, consentRecorded, orderCancelled, storedCreatinine, storedCreatinineAt, patientId, uhid, patientName, sex, birthDate, birthDateEstimated }].
 */
export function todayPage(db, { from, to, machineId, offset, limit }) {
  return db.$queryRaw`
    SELECT b.id::text AS "bookingId", b.version, b.accession, b.status::text AS status, b.starts_at AS "startsAt", b.ends_at AS "endsAt",
           bs.name AS "studyName", m.modality::text AS modality, v.uses_contrast AS "usesContrast", m.id::text AS "machineId", m.code AS "machineCode", m.name AS "machineName",
           i.note AS "clinicalQuestion", i.priority::text AS priority, (b.id_checked_at IS NOT NULL) AS "idConfirmed", (b.consent_at IS NOT NULL) AS "consentRecorded",
           (i.status = 'CANCELLED') AS "orderCancelled", ipd_location(b.encounter_id) AS inpatient, b.contrast_creatinine::text AS "storedCreatinine", b.contrast_creatinine_at AS "storedCreatinineAt",
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated"
      FROM rad_booking b
      JOIN rad_machine m ON m.id = b.machine_id
      JOIN clinical_order_item i ON i.id = b.order_item_id
      JOIN billable_service bs ON bs.id = i.service_id
      JOIN rad_definition_version v ON v.id = b.definition_version_id
      JOIN patient pt ON pt.id = b.patient_id
     WHERE b.status IN ('BOOKED', 'CHECKED_IN', 'STARTED', 'FINISHED') AND b.starts_at >= ${from}::timestamptz AND b.starts_at < ${to}::timestamptz
       AND (${machineId}::uuid IS NULL OR b.machine_id = ${machineId}::uuid)
     ORDER BY b.starts_at, b.accession
     OFFSET ${offset} LIMIT ${limit}`;
}

/** The facts the steps check beyond the locked booking: { usesContrast, consentAt, orderStatus }. */
export async function stepFacts(tx, bookingId) {
  const [row] = await tx.$queryRaw`
    SELECT v.uses_contrast AS "usesContrast", b.consent_at AS "consentAt", i.status::text AS "orderStatus"
      FROM rad_booking b JOIN rad_definition_version v ON v.id = b.definition_version_id JOIN clinical_order_item i ON i.id = b.order_item_id
     WHERE b.id = ${bookingId}::uuid`;
  return row ?? null;
}

/** BOOKED -> CHECKED_IN (the database stamps the identity check: who and when); the rows changed. */
export function checkIn(tx, { id, version }) {
  return tx.$executeRaw`UPDATE rad_booking SET status = 'CHECKED_IN', version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'BOOKED'`;
}

/** Records the contrast consent (the database stamps who and when); the rows changed. */
export function recordConsent(tx, { id, version }) {
  return tx.$executeRaw`UPDATE rad_booking SET consent_at = now(), consent_by_id = his_current_user_id(), version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'CHECKED_IN' AND consent_at IS NULL`;
}

/** CHECKED_IN -> STARTED, with the contrast check's facts for a contrast study (all null otherwise); the rows changed. */
export function startStudy(tx, { id, version, creatinine, creatinineAt, labResultId, reportVersion }) {
  return tx.$executeRaw`
    UPDATE rad_booking SET status = 'STARTED', version = version + 1, contrast_creatinine = ${creatinine}::numeric, contrast_creatinine_at = ${creatinineAt}::timestamptz,
           contrast_lab_result_id = ${labResultId}::uuid, contrast_report_version = ${reportVersion}::int
     WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'CHECKED_IN'`;
}

/** STARTED -> FINISHED; the rows changed. */
export function finishStudy(tx, { id, version }) {
  return tx.$executeRaw`UPDATE rad_booking SET status = 'FINISHED', version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'STARTED'`;
}
