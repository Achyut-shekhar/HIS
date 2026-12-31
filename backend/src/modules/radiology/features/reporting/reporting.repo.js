// Reports: the radiologist's lists, the draft, report versions and the doctor's imaging card. The guards (rad_report_draft_guard,
// rad_report_version_guard, rad_critical_entry_guard, HIS19) are the backstop for every rule the service checks first.

/**
 * One page of the radiologist's list after `offset`. to_report: FINISHED studies with no draft and no report, oldest first; drafts: FINISHED with a
 * draft and no report; released: with a report, newest release first. Rows: [{ bookingId, version, accession, studyName, modality, doctorName,
 * finishedAt, hasDraft, critical, releasedAt, latestVersionNo, priority, patientId, uhid, patientName, sex, birthDate, birthDateEstimated }].
 */
export function reportingPage(db, { tab, offset, limit }) {
  if (tab === "released") {
    return db.$queryRaw`
      SELECT b.id::text AS "bookingId", b.version, b.accession, bs.name AS "studyName", m.modality::text AS modality, dr.full_name AS "doctorName", b.finished_at AS "finishedAt",
             (d.id IS NOT NULL) AS "hasDraft", lv.critical AS critical, lv.released_at AS "releasedAt", lv.version_no AS "latestVersionNo",
             i.priority::text AS priority, pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex,
             pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated"
        FROM rad_booking b
        JOIN clinical_order_item i ON i.id = b.order_item_id
        JOIN billable_service bs ON bs.id = i.service_id
        JOIN rad_machine m ON m.id = b.machine_id
        JOIN patient pt ON pt.id = b.patient_id
        JOIN encounter e ON e.id = b.encounter_id
        JOIN staff dr ON dr.id = e.doctor_staff_id
        LEFT JOIN rad_report_draft d ON d.booking_id = b.id
        JOIN LATERAL (SELECT x.version_no, x.released_at, x.critical FROM rad_report_version x WHERE x.booking_id = b.id ORDER BY x.version_no DESC LIMIT 1) lv ON true
       WHERE b.status = 'FINISHED'
       ORDER BY lv.released_at DESC, b.id
       OFFSET ${offset} LIMIT ${limit}`;
  }
  const wantDraft = tab === "drafts";
  return db.$queryRaw`
    SELECT b.id::text AS "bookingId", b.version, b.accession, bs.name AS "studyName", m.modality::text AS modality, dr.full_name AS "doctorName", b.finished_at AS "finishedAt",
           (d.id IS NOT NULL) AS "hasDraft", coalesce(d.critical, false) AS critical, NULL::timestamptz AS "releasedAt", NULL::int AS "latestVersionNo",
           i.priority::text AS priority, pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex,
           pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated"
      FROM rad_booking b
      JOIN clinical_order_item i ON i.id = b.order_item_id
      JOIN billable_service bs ON bs.id = i.service_id
      JOIN rad_machine m ON m.id = b.machine_id
      JOIN patient pt ON pt.id = b.patient_id
      JOIN encounter e ON e.id = b.encounter_id
      JOIN staff dr ON dr.id = e.doctor_staff_id
      LEFT JOIN rad_report_draft d ON d.booking_id = b.id
     WHERE b.status = 'FINISHED' AND (d.id IS NOT NULL) = ${wantDraft}
       AND NOT EXISTS (SELECT 1 FROM rad_report_version x WHERE x.booking_id = b.id)
     ORDER BY (i.priority = 'URGENT') DESC, b.finished_at, b.id
     OFFSET ${offset} LIMIT ${limit}`;
}

/** The draft row: { id, version, technique, findings, impression, critical, savedAt, savedByStaffId, savedByName } or null. */
export async function draftOf(db, bookingId) {
  const [row] = await db.$queryRaw`
    SELECT d.id::text AS id, d.version, d.technique, d.findings, d.impression, d.critical, d.updated_at AS "savedAt",
           his_user_staff_id(coalesce(d.updated_by_id, d.created_by_id))::text AS "savedByStaffId", his_user_staff_name(coalesce(d.updated_by_id, d.created_by_id)) AS "savedByName"
      FROM rad_report_draft d WHERE d.booking_id = ${bookingId}::uuid`;
  return row ?? null;
}

/** The draft locked FOR UPDATE: { id, version } or null. */
export async function lockDraft(tx, bookingId) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, version FROM rad_report_draft WHERE booking_id = ${bookingId}::uuid FOR UPDATE`;
  return row ?? null;
}

/** The study's definition version template: { technique, findings, impression }. */
export async function templateOf(db, bookingId) {
  const [row] = await db.$queryRaw`
    SELECT v.template_technique AS technique, v.template_findings AS findings, v.template_impression AS impression
      FROM rad_booking b JOIN rad_definition_version v ON v.id = b.definition_version_id WHERE b.id = ${bookingId}::uuid`;
  return row;
}

export function insertDraft(tx, { bookingId, technique, findings, impression, critical }) {
  return tx.$executeRaw`INSERT INTO rad_report_draft (booking_id, technique, findings, impression, critical) VALUES (${bookingId}::uuid, ${technique}, ${findings}, ${impression}, ${critical})`;
}

/** Saves the draft's text; the rows changed. */
export function updateDraft(tx, { bookingId, version, technique, findings, impression, critical }) {
  return tx.$executeRaw`
    UPDATE rad_report_draft SET technique = ${technique}, findings = ${findings}, impression = ${impression}, critical = ${critical}, version = version + 1
     WHERE booking_id = ${bookingId}::uuid AND version = ${version}::int`;
}

/** The report versions of a study, oldest first: [{ id, versionNo, reason, technique, findings, impression, critical, releasedAt, releasedByStaffId, releasedByName }]. */
export function versionsOf(db, bookingId) {
  return db.$queryRaw`
    SELECT v.id::text AS id, v.version_no AS "versionNo", v.reason, v.technique, v.findings, v.impression, v.critical, v.released_at AS "releasedAt",
           his_user_staff_id(v.released_by_id)::text AS "releasedByStaffId", his_user_staff_name(v.released_by_id) AS "releasedByName"
      FROM rad_report_version v WHERE v.booking_id = ${bookingId}::uuid ORDER BY v.version_no`;
}

/** Writes a report version by the acting user; its id. */
export async function insertVersion(tx, { bookingId, versionNo, reason, technique, findings, impression, critical }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO rad_report_version (booking_id, version_no, reason, technique, findings, impression, critical, released_by_id)
    VALUES (${bookingId}::uuid, ${versionNo}::int, ${reason}, ${technique}, ${findings}, ${impression}, ${critical}, his_current_user_id())
    RETURNING id::text AS id`;
  return row.id;
}

/** Opens a critical entry for a released version; its id. */
export async function insertCritical(tx, { bookingId, reportVersionId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO rad_critical_entry (booking_id, report_version_id, encounter_id, patient_id, ordering_doctor_staff_id, released_by_id)
    SELECT b.id, ${reportVersionId}::uuid, b.encounter_id, b.patient_id, e.doctor_staff_id, his_current_user_id()
      FROM rad_booking b JOIN encounter e ON e.id = b.encounter_id WHERE b.id = ${bookingId}::uuid
    RETURNING id::text AS id`;
  return row.id;
}

/** Whether the study has an open critical entry. */
export async function hasOpenCritical(db, bookingId) {
  const rows = await db.$queryRaw`SELECT 1 AS ok FROM rad_critical_entry WHERE booking_id = ${bookingId}::uuid AND closed_at IS NULL`;
  return rows.length > 0;
}

/**
 * The study's facts for a report: the booking with its machine, order item, patient and doctor, or null:
 * { id, version, accession, status, studyName, modality, clinicalQuestion, startedAt, finishedAt, encounterId, patientId, uhid, patientName, sex, birthDate, birthDateEstimated, doctorName }.
 */
export async function studyFacts(db, bookingId) {
  const [row] = await db.$queryRaw`
    SELECT b.id::text AS id, b.version, b.accession, b.status::text AS status, bs.name AS "studyName", m.modality::text AS modality, i.note AS "clinicalQuestion",
           b.started_at AS "startedAt", b.finished_at AS "finishedAt", b.encounter_id::text AS "encounterId",
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated",
           dr.full_name AS "doctorName"
      FROM rad_booking b
      JOIN clinical_order_item i ON i.id = b.order_item_id
      JOIN billable_service bs ON bs.id = i.service_id
      JOIN rad_machine m ON m.id = b.machine_id
      JOIN patient pt ON pt.id = b.patient_id
      JOIN encounter e ON e.id = b.encounter_id
      JOIN staff dr ON dr.id = e.doctor_staff_id
     WHERE b.id = ${bookingId}::uuid`;
  return row ?? null;
}

/** Whether the visit exists. */
export async function visitExists(db, encounterId) {
  const rows = await db.$queryRaw`SELECT 1 AS ok FROM encounter WHERE id = ${encounterId}::uuid`;
  return rows.length === 1;
}

/**
 * The doctor's card rows: the visit's imaging items (cancelled ones included) with their live booking (not cancelled or missed),
 * report count, the draft's critical mark and the newest critical entry. Rows: [{ orderItemId, name, modality, usesContrast, itemStatus, bookable,
 * patientId, bookingId, bookingStatus, accession, startsAt, machineName, storedCreatinine, storedCreatinineAt, reportCount, draftCritical,
 * criticalId, criticalOpenedAt, criticalClosedAt, orderingDoctorStaffId }].
 */
export function cardRows(db, encounterId, staffId = null) {
  return db.$queryRaw`
    SELECT i.id::text AS "orderItemId", bs.name, d.modality::text AS modality, coalesce(bv.uses_contrast, nv.uses_contrast) AS "usesContrast", i.status::text AS "itemStatus",
           rad_item_bookable(i.id) AS bookable, ed_item_pay_later(i.id) AS "payLater", i.patient_id::text AS "patientId",
           b.id::text AS "bookingId", b.status::text AS "bookingStatus", b.accession, b.starts_at AS "startsAt", m.name AS "machineName",
           b.contrast_creatinine::text AS "storedCreatinine", b.contrast_creatinine_at AS "storedCreatinineAt",
           (SELECT count(*)::int FROM rad_report_version x WHERE x.booking_id = b.id) AS "reportCount",
           (SELECT x.critical FROM rad_report_draft x WHERE x.booking_id = b.id) AS "draftCritical",
           ce.id::text AS "criticalId", ce.opened_at AS "criticalOpenedAt", ce.closed_at AS "criticalClosedAt", ce.ordering_doctor_staff_id::text AS "orderingDoctorStaffId",
           (SELECT e.doctor_staff_id::text FROM encounter e WHERE e.id = i.encounter_id AND e.type = 'EMERGENCY') AS "emergencyDoctorStaffId",
           ipd_may_acknowledge(i.id, ${staffId}::uuid) AS "ipdMay"
      FROM clinical_order_item i
      JOIN rad_study_definition d ON d.service_id = i.service_id
      JOIN rad_definition_version nv ON nv.definition_id = d.id AND nv.version = (SELECT max(x.version) FROM rad_definition_version x WHERE x.definition_id = d.id)
      JOIN billable_service bs ON bs.id = i.service_id
      LEFT JOIN LATERAL (
        SELECT x.* FROM rad_booking x WHERE x.order_item_id = i.id AND x.status IN ('BOOKED', 'CHECKED_IN', 'STARTED', 'FINISHED') ORDER BY x.created_at DESC LIMIT 1) b ON true
      LEFT JOIN rad_definition_version bv ON bv.id = b.definition_version_id
      LEFT JOIN rad_machine m ON m.id = b.machine_id
      LEFT JOIN LATERAL (
        SELECT c.id, c.opened_at, c.closed_at, c.ordering_doctor_staff_id FROM rad_critical_entry c WHERE c.booking_id = b.id ORDER BY c.opened_at DESC, c.id DESC LIMIT 1) ce ON true
     WHERE i.encounter_id = ${encounterId}::uuid ORDER BY bs.name, i.id`;
}
