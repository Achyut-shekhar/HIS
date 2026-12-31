// Planned discharge (slice 24, D2 to D4): raw SQL for the advice, the summary versions, the clearances and the facts the Discharge tab and the
// readiness checks read. The guards (HIS32) and the partial unique indexes are the backstop for every rule the service checks first.
import { Prisma } from "@prisma/client";

// ---- Advice
const ADVICE_SELECT = Prisma.sql`
  d.id::text AS id, d.version, d.admission_id::text AS "admissionId", d.status, d.advice_at AS "adviceAt", d.expected_departure_at AS "expectedDepartureAt", d.note,
  d.advised_by_staff_id::text AS "advisedById", ab.full_name AS "advisedByName", d.changes, d.withdrawn_at AS "withdrawnAt",
  d.withdrawn_by_staff_id::text AS "withdrawnById", wb.full_name AS "withdrawnByName", d.withdraw_reason AS "withdrawReason"`;
const ADVICE_FROM = Prisma.sql`FROM ip_discharge_advice d JOIN staff ab ON ab.id = d.advised_by_staff_id LEFT JOIN staff wb ON wb.id = d.withdrawn_by_staff_id`;

export async function adviceRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${ADVICE_SELECT} ${ADVICE_FROM} WHERE d.id = ${id}::uuid`;
  return r ?? null;
}
/** The admission's advice rows, newest first (the live one, if any, is the newest). */
export function adviceOf(db, admissionId) {
  return db.$queryRaw`SELECT ${ADVICE_SELECT} ${ADVICE_FROM} WHERE d.admission_id = ${admissionId}::uuid ORDER BY d.advice_at DESC, d.id`;
}
export async function liveAdviceId(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM ip_discharge_advice WHERE admission_id = ${admissionId}::uuid AND status = 'LIVE'`;
  return r?.id ?? null;
}
export async function admissionOfAdvice(db, id) {
  const [r] = await db.$queryRaw`SELECT admission_id::text AS id FROM ip_discharge_advice WHERE id = ${id}::uuid`;
  return r?.id ?? null;
}
export async function insertAdvice(tx, { admissionId, patientId, staffId, expectedDepartureAt, note }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_discharge_advice (admission_id, patient_id, advised_by_staff_id, expected_departure_at, note)
    VALUES (${admissionId}::uuid, ${patientId}::uuid, ${staffId}::uuid, ${new Date(expectedDepartureAt)}::timestamptz, ${note}) RETURNING id::text AS id`;
  return r.id;
}
export function changeExpected(tx, { id, version, expectedDepartureAt, changes }) {
  return tx.$executeRaw`
    UPDATE ip_discharge_advice SET expected_departure_at = ${new Date(expectedDepartureAt)}::timestamptz, changes = ${JSON.stringify(changes)}::jsonb, version = version + 1
     WHERE id = ${id}::uuid AND status = 'LIVE' AND version = ${version}`;
}
export function withdrawAdvice(tx, { id, version, staffId, reason }) {
  return tx.$executeRaw`
    UPDATE ip_discharge_advice SET status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by_staff_id = ${staffId}::uuid, withdraw_reason = ${reason}, version = version + 1
     WHERE id = ${id}::uuid AND status = 'LIVE' AND version = ${version}`;
}

/** Names of staff by id (for the people inside an advice's `changes`). */
export async function staffNames(db, ids) {
  if (ids.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT id::text AS id, full_name AS "fullName" FROM staff WHERE id = ANY(${ids}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r.fullName]));
}

/** Whether a gate pass is issued for the admission (ip_gate_pass_issued: false until the gate pass table exists). */
export async function gatePassIssued(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT ip_gate_pass_issued(${admissionId}::uuid) AS yes`;
  return r.yes === true;
}

// ---- Summary versions
const SUMMARY_SELECT = Prisma.sql`
  v.id::text AS id, v.version, v.version_no AS "versionNo", v.status, v.sections, v.frozen, v.admission_id::text AS "admissionId", v.based_on_version_no AS "basedOnVersionNo",
  v.amendment_reason AS "amendmentReason", v.drafted_by_staff_id::text AS "draftedById", dr.full_name AS "draftedByName", v.drafted_at AS "draftedAt",
  v.signed_by_staff_id::text AS "signedById", sg.full_name AS "signedByName", v.signed_at AS "signedAt"`;
const SUMMARY_FROM = Prisma.sql`FROM ip_discharge_summary_version v JOIN staff dr ON dr.id = v.drafted_by_staff_id LEFT JOIN staff sg ON sg.id = v.signed_by_staff_id`;

export async function summaryRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${SUMMARY_SELECT} ${SUMMARY_FROM} WHERE v.id = ${id}::uuid`;
  return r ?? null;
}
/** Every version of the admission, newest first. */
export function summaryVersionsOf(db, admissionId) {
  return db.$queryRaw`SELECT ${SUMMARY_SELECT} ${SUMMARY_FROM} WHERE v.admission_id = ${admissionId}::uuid ORDER BY v.version_no DESC`;
}
export async function admissionOfSummary(db, id) {
  const [r] = await db.$queryRaw`SELECT admission_id::text AS id FROM ip_discharge_summary_version WHERE id = ${id}::uuid`;
  return r?.id ?? null;
}
export async function insertSummary(tx, { admissionId, patientId, staffId, versionNo, sections, basedOnVersionNo, amendmentReason }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_discharge_summary_version (admission_id, patient_id, version_no, sections, based_on_version_no, amendment_reason, drafted_by_staff_id)
    VALUES (${admissionId}::uuid, ${patientId}::uuid, ${versionNo}, ${JSON.stringify(sections)}::jsonb, ${basedOnVersionNo}, ${amendmentReason}, ${staffId}::uuid) RETURNING id::text AS id`;
  return r.id;
}
export function saveSummary(tx, { id, version, sections }) {
  return tx.$executeRaw`
    UPDATE ip_discharge_summary_version SET sections = ${JSON.stringify(sections)}::jsonb, version = version + 1 WHERE id = ${id}::uuid AND status = 'DRAFT' AND version = ${version}`;
}
export function signSummary(tx, { id, version, staffId, frozen }) {
  return tx.$executeRaw`
    UPDATE ip_discharge_summary_version SET status = 'SIGNED', frozen = ${JSON.stringify(frozen)}::jsonb, signed_by_staff_id = ${staffId}::uuid, signed_at = now(), version = version + 1
     WHERE id = ${id}::uuid AND status = 'DRAFT' AND version = ${version}`;
}

// ---- Clearances
const CLEARANCE_SELECT = Prisma.sql`
  c.id::text AS id, c.version, c.admission_id::text AS "admissionId", c.kind, c.ticks, c.recorded_by_staff_id::text AS "recordedById", rb.full_name AS "recordedByName",
  c.recorded_at AS "recordedAt", c.undone_at AS "undoneAt", c.undone_by_staff_id::text AS "undoneById", ub.full_name AS "undoneByName", c.undo_reason AS "undoReason"`;
const CLEARANCE_FROM = Prisma.sql`FROM ip_discharge_clearance c JOIN staff rb ON rb.id = c.recorded_by_staff_id LEFT JOIN staff ub ON ub.id = c.undone_by_staff_id`;

export async function clearanceRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${CLEARANCE_SELECT} ${CLEARANCE_FROM} WHERE c.id = ${id}::uuid`;
  return r ?? null;
}
export function clearancesOf(db, admissionId) {
  return db.$queryRaw`SELECT ${CLEARANCE_SELECT} ${CLEARANCE_FROM} WHERE c.admission_id = ${admissionId}::uuid ORDER BY c.recorded_at DESC, c.id`;
}
export async function liveClearanceId(db, admissionId, kind) {
  const [r] = await db.$queryRaw`SELECT id::text AS id FROM ip_discharge_clearance WHERE admission_id = ${admissionId}::uuid AND kind = ${kind} AND undone_at IS NULL`;
  return r?.id ?? null;
}
export async function insertClearance(tx, { admissionId, patientId, staffId, kind, ticks }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_discharge_clearance (admission_id, patient_id, kind, ticks, recorded_by_staff_id)
    VALUES (${admissionId}::uuid, ${patientId}::uuid, ${kind}, ${ticks === null ? null : JSON.stringify(ticks)}::jsonb, ${staffId}::uuid) RETURNING id::text AS id`;
  return r.id;
}
export function undoClearance(tx, { id, version, staffId, reason }) {
  return tx.$executeRaw`
    UPDATE ip_discharge_clearance SET undone_at = now(), undone_by_staff_id = ${staffId}::uuid, undo_reason = ${reason}, version = version + 1
     WHERE id = ${id}::uuid AND undone_at IS NULL AND version = ${version}`;
}
export async function admissionOfClearance(db, id) {
  const [r] = await db.$queryRaw`SELECT admission_id::text AS id, kind FROM ip_discharge_clearance WHERE id = ${id}::uuid`;
  return r ?? null;
}

// ---- Facts read by the tab, the clearances and the final-bill readiness
/** Devices in place (not in error, not removed): [{ id, kind, detail, side }]. */
export function devicesInPlace(db, admissionId) {
  return db.$queryRaw`
    SELECT id::text AS id, kind, detail, side FROM ip_device_episode WHERE admission_id = ${admissionId}::uuid AND status = 'IN_PLACE' ORDER BY inserted_at, id`;
}
export async function pendingReturns(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM ip_med_return WHERE admission_id = ${admissionId}::uuid AND status = 'PENDING_CHECK'`;
  return r.n;
}
/** Ward-dispensed labels with units not returned yet (an upper bound of the medicine still with the patient; shown as a count, DC6). */
export async function openLabels(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT count(*)::int AS n
      FROM ip_dispense_line l JOIN ip_dispense d ON d.id = l.dispense_id
     WHERE d.admission_id = ${admissionId}::uuid AND l.cancelled_at IS NULL
       AND l.quantity > coalesce((SELECT sum(r.units) FROM ip_med_return r WHERE r.line_id = l.id), 0)`;
  return r.n;
}
export async function pendingLabOrders(db, encounterId) {
  const [r] = await db.$queryRaw`
    SELECT count(*)::int AS n
      FROM clinical_order_item i JOIN billable_service s ON s.id = i.service_id JOIN department d ON d.id = s.department_id
     WHERE i.encounter_id = ${encounterId}::uuid AND i.status = 'ORDERED' AND d.code = 'LABORATORY'
       AND NOT EXISTS (SELECT 1 FROM lab_result lr WHERE lr.order_item_id = i.id AND lr.status = 'RELEASED')`;
  return r.n;
}
export async function pendingRadiologyOrders(db, encounterId) {
  const [r] = await db.$queryRaw`
    SELECT count(*)::int AS n
      FROM clinical_order_item i JOIN billable_service s ON s.id = i.service_id JOIN department d ON d.id = s.department_id
     WHERE i.encounter_id = ${encounterId}::uuid AND i.status = 'ORDERED' AND d.code = 'RADIOLOGY'
       AND NOT EXISTS (SELECT 1 FROM rad_booking b WHERE b.order_item_id = i.id AND b.status = 'FINISHED')`;
  return r.n;
}
export async function pendingOtBookings(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM ot_booking WHERE admission_id = ${admissionId}::uuid AND status IN ('BOOKED', 'CONFIRMED', 'IN_PROGRESS')`;
  return r.n;
}
/** Unresolved charge exceptions of the admission's encounter (a bed-day exception a later census made stale is not a real due). */
export async function openChargeExceptions(db, encounterId) {
  const [r] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM charge_exception x
     WHERE x.encounter_id = ${encounterId}::uuid AND x.resolved_at IS NULL AND NOT (x.source_type = 'IPD_BED_DAY' AND NOT census_line_is_current(x.source_id))`;
  return r.n;
}
export async function firstStayStartedAt(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT min(started_at) AS at FROM bed_stay WHERE admission_id = ${admissionId}::uuid AND voided_at IS NULL`;
  return r?.at ?? null;
}
/** When the admission's stay ended (admission_end), or null while it has not. */
export async function stayEndedAt(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT ended_at AS at FROM admission_end WHERE admission_id = ${admissionId}::uuid`;
  return r?.at ?? null;
}
/** The dates of current census runs that counted the admission at or after a live time of death (those nights must be run again). */
export async function censusDatesCountedAfterDeath(db, admissionId) {
  const rows = await db.$queryRaw`
    SELECT DISTINCT r.census_date::text AS date FROM census_line l JOIN census_run r ON r.id = l.run_id
     WHERE l.admission_id = ${admissionId}::uuid AND r.status = 'SUCCEEDED' AND r.superseded_by IS NULL
       AND EXISTS (SELECT 1 FROM ip_end_record e WHERE e.admission_id = l.admission_id AND e.kind = 'DEATH' AND e.status IN ('RECORDED', 'ENDED') AND e.event_at <= r.as_of)`;
  return rows.map((x) => x.date);
}
/** The census dates that have a current successful run (the latest version of the date, SUCCEEDED), as YYYY-MM-DD, from `from` through `to`. */
export async function censusDatesRun(db, from, to) {
  const rows = await db.$queryRaw`
    SELECT census_date::text AS date FROM census_run WHERE status = 'SUCCEEDED' AND superseded_by IS NULL AND census_date BETWEEN ${from}::date AND ${to}::date`;
  return rows.map((r) => r.date);
}

// ---- Server-filled parts of the summary
/** Closed OT cases of the admission: [{ caseId, procedure, at, surgeonId, surgeonName }] oldest first. */
export function closedOtCases(db, admissionId) {
  return db.$queryRaw`
    SELECT c.id::text AS "caseId", b.procedure_text AS procedure, b.start_at AS at, b.surgeon_staff_id::text AS "surgeonId", s.full_name AS "surgeonName"
      FROM ot_case c JOIN ot_booking b ON b.id = c.booking_id JOIN staff s ON s.id = b.surgeon_staff_id
     WHERE b.admission_id = ${admissionId}::uuid AND c.status = 'CLOSED' ORDER BY b.start_at, c.id`;
}
/**
 * The admission's released reports: the latest released version of each lab result and of each finished imaging booking.
 * [{ kind, reportId, test, at, flags }], oldest first. Lab flags are the values outside the range; imaging has CRITICAL.
 */
export async function releasedReports(db, encounterId) {
  const lab = await db.$queryRaw`
    SELECT 'LAB' AS kind, rv.id::text AS "reportId", s.name AS test, rv.released_at AS at,
           coalesce((SELECT array_agg(DISTINCT v.flag::text ORDER BY v.flag::text) FROM lab_report_value v WHERE v.report_id = rv.id AND v.flag IS NOT NULL AND v.flag NOT IN ('NORMAL', 'NO_RANGE')), '{}') AS flags
      FROM lab_result lr
      JOIN clinical_order_item i ON i.id = lr.order_item_id
      JOIN billable_service s ON s.id = i.service_id
      JOIN LATERAL (SELECT x.* FROM lab_report_version x WHERE x.result_id = lr.id ORDER BY x.version_no DESC LIMIT 1) rv ON TRUE
     WHERE i.encounter_id = ${encounterId}::uuid AND lr.status = 'RELEASED'`;
  const rad = await db.$queryRaw`
    SELECT 'RADIOLOGY' AS kind, rv.id::text AS "reportId", s.name AS test, rv.released_at AS at, CASE WHEN rv.critical THEN ARRAY['CRITICAL'] ELSE ARRAY[]::text[] END AS flags
      FROM rad_booking b
      JOIN clinical_order_item i ON i.id = b.order_item_id
      JOIN billable_service s ON s.id = i.service_id
      JOIN LATERAL (SELECT x.* FROM rad_report_version x WHERE x.booking_id = b.id ORDER BY x.version_no DESC LIMIT 1) rv ON TRUE
     WHERE i.encounter_id = ${encounterId}::uuid AND b.status = 'FINISHED'`;
  return [...lab, ...rad].sort((a, b) => a.at - b.at || a.reportId.localeCompare(b.reportId));
}
/** The patient's allergy state and active allergies. */
export async function allergiesOf(db, patientId) {
  const [st] = await db.$queryRaw`SELECT state::text AS state FROM patient_allergy_state WHERE patient_id = ${patientId}::uuid`;
  const items = await db.$queryRaw`
    SELECT substance, reaction, severity::text AS severity FROM patient_allergy WHERE patient_id = ${patientId}::uuid AND status = 'ACTIVE' ORDER BY substance, id`;
  return { state: st?.state ?? "UNKNOWN", items };
}
/** The admission request's reason (the provisional diagnosis). */
export async function provisionalDiagnosis(db, admissionRequestId) {
  const [r] = await db.$queryRaw`SELECT diagnosis_code AS code, diagnosis_text AS text FROM admission_request WHERE id = ${admissionRequestId}::uuid`;
  if (!r) return null;
  return [r.code, r.text].filter((x) => x !== null && x !== undefined && x !== "").join(" ") || null;
}
/** VERIFIED medicine orders not stopped, for "Fill from current orders". */
export function verifiedMedicineOrders(db, admissionId) {
  return db.$queryRaw`
    SELECT g.name AS generic, i.strength, o.dose::text AS dose, o.dose_unit::text AS "doseUnit", o.route::text AS route, o.frequency::text AS frequency,
           o.indication, o.min_interval_hours AS "minIntervalHours", o.days, o.instructions
      FROM ip_med_order o JOIN drug_item i ON i.id = o.item_id JOIN drug_generic g ON g.id = o.generic_id
     WHERE o.admission_id = ${admissionId}::uuid AND o.status = 'VERIFIED' AND o.stopped_at IS NULL ORDER BY o.ordered_at, o.id`;
}
export async function departmentName(db, id) {
  const [r] = await db.$queryRaw`SELECT name FROM department WHERE id = ${id}::uuid`;
  return r?.name ?? null;
}
export async function staffRow(db, id) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, full_name AS "fullName", department_id::text AS "departmentId" FROM staff WHERE id = ${id}::uuid AND status IN ('ACTIVE', 'NOTICE')`;
  return r ?? null;
}
export async function hospitalToday(db) {
  const [r] = await db.$queryRaw`SELECT hospital_today()::text AS today`;
  return r.today;
}
/** Whether the user holds the sign permission in the consultant-or-head way (the SQL rule the sign guard uses). */
export async function mayDraftOrSign(db, { admissionId, userId, permission }) {
  const [r] =
    permission === "sign"
      ? await db.$queryRaw`SELECT ipd_may_sign_discharge(${admissionId}::uuid, ${userId}::uuid) AS ok`
      : await db.$queryRaw`
          SELECT ipd_doctor_may(a.encounter_id, ${userId}::uuid, ${permission}) AS ok FROM admission a WHERE a.id = ${admissionId}::uuid`;
  return r?.ok === true;
}
export async function nurseMay(db, { admissionId, userId, permission }) {
  const [r] = await db.$queryRaw`SELECT ipd_unit_nurse_may(${admissionId}::uuid, ${userId}::uuid, ${permission}) AS ok`;
  return r?.ok === true;
}
export async function pharmacistMay(db, { userId, permission }) {
  const [r] = await db.$queryRaw`SELECT ipd_pharmacist_may(${userId}::uuid, ${permission}) AS ok`;
  return r?.ok === true;
}
