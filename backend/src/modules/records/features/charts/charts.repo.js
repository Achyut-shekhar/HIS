// The medical record of an ended stay (slice 26): raw SQL. A record is created when the officer first acts on an ENDED stay; the rows of the other modules (the
// consent, the notes, the end record, the OT case, the orders) are read here by SQL and never written. Nothing here reads the restricted medico-legal record:
// the medico-legal facts are yes or no only (ip_admission_is_mlc, ip_admission_mlc_entry_complete and two flags). The guards (HIS34) are the backstop for every
// rule the service checks first.
import { Prisma } from "@prisma/client";


// ---- The stay
const STAY_SELECT = Prisma.sql`
  a.id::text AS "admissionId", a.admission_no AS "ipNo", a.encounter_id::text AS "encounterId", a.admission_request_id::text AS "admissionRequestId", a.started_at AS "admittedAt",
  a.patient_id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated",
  a.department_id::text AS "departmentId", d.name AS "departmentName", a.consultant_staff_id::text AS "consultantId", cs.full_name AS "consultantName",
  e.kind::text AS "endKind", e.ended_at AS "endedAt", to_char(e.ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "endedKey",
  (e.ended_at AT TIME ZONE 'Asia/Kolkata')::date::text AS "endedOn", e.end_record_id::text AS "endRecordId",
  lb.bed_id::text AS "bedId", lb.bed_code AS "bedCode", lb.unit_id::text AS "unitId", lb.unit_name AS "unitName"`;
const STAY_FROM = Prisma.sql`
  FROM admission a JOIN admission_end e ON e.admission_id = a.id JOIN patient p ON p.id = a.patient_id JOIN department d ON d.id = a.department_id
  JOIN staff cs ON cs.id = a.consultant_staff_id
  LEFT JOIN LATERAL (SELECT b.id AS bed_id, b.code AS bed_code, u.id AS unit_id, u.name AS unit_name FROM bed_stay s JOIN bed b ON b.id = s.bed_id JOIN unit u ON u.id = b.unit_id
                      WHERE s.admission_id = a.id AND s.voided_at IS NULL ORDER BY s.started_at DESC LIMIT 1) lb ON true`;

/** The ENDED stay (a stay that has not ended is null: a 404 for everyone here). */
export async function stayRow(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT ${STAY_SELECT} ${STAY_FROM} WHERE a.id = ${admissionId}::uuid AND a.status = 'ENDED'`;
  return r ?? null;
}

/** The admission locked FOR UPDATE: { id, status, patientId } (lock order: the admission, then the chart). */
export async function lockAdmission(tx, admissionId) {
  const [r] = await tx.$queryRaw`SELECT a.id::text AS id, a.status::text AS status, a.patient_id::text AS "patientId" FROM admission a WHERE a.id = ${admissionId}::uuid FOR UPDATE`;
  return r ?? null;
}

// ---- The chart row
const CHART_SELECT = Prisma.sql`
  c.id::text AS id, c.admission_id::text AS "admissionId", c.status, c.version, c.file_received_on::text AS "fileReceivedOn", c.file_received_by_staff_id::text AS "fileReceivedById",
  fr.full_name AS "fileReceivedByName", c.paper_pages_filed AS "paperPagesFiled", c.closure_no AS "closureNo", c.closed_at AS "closedAt", c.closed_by_staff_id::text AS "closedById",
  cb.full_name AS "closedByName", c.retention_class AS "retentionClass", c.retain_until::text AS "retainUntil", c.retention_rule_id::text AS "retentionRuleId"`;
const CHART_FROM = Prisma.sql`FROM mrd_chart c LEFT JOIN staff fr ON fr.id = c.file_received_by_staff_id LEFT JOIN staff cb ON cb.id = c.closed_by_staff_id`;

export async function chartOf(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT ${CHART_SELECT} ${CHART_FROM} WHERE c.admission_id = ${admissionId}::uuid`;
  return r ?? null;
}

/** The chart row locked FOR UPDATE (after the admission), or null. */
export async function lockChart(tx, admissionId) {
  const [r] = await tx.$queryRaw`
    SELECT c.id::text AS id, c.status, c.version, c.closure_no AS "closureNo", c.paper_pages_filed AS "paperPagesFiled", c.file_received_on::text AS "fileReceivedOn"
      FROM mrd_chart c WHERE c.admission_id = ${admissionId}::uuid FOR UPDATE`;
  return r ?? null;
}

/** Starts the record of the stay (OPEN, version 0). The stay is ENDED (the guard refuses otherwise). Returns the id. */
export async function insertChart(tx, { admissionId, patientId, fileReceivedOn = null, fileReceivedById = null }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO mrd_chart (admission_id, patient_id, file_received_on, file_received_by_staff_id)
    VALUES (${admissionId}::uuid, ${patientId}::uuid, ${fileReceivedOn}::date, ${fileReceivedById}::uuid) RETURNING id::text AS id`;
  return r.id;
}

/** The file received (date and officer) and the paper tick; `version` is the one the caller saw. Rows changed (0: the version moved). */
export function saveFileReceived(tx, { id, version, receivedOn, staffId }) {
  return tx.$executeRaw`
    UPDATE mrd_chart SET file_received_on = ${receivedOn}::date, file_received_by_staff_id = ${staffId}::uuid, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}`;
}
export function savePaperTick(tx, { id, version, filed }) {
  return tx.$executeRaw`UPDATE mrd_chart SET paper_pages_filed = ${filed}, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}`;
}
/** A coding save only moves the version (so a stale form is refused). */
export function bumpVersion(tx, { id, version }) {
  return tx.$executeRaw`UPDATE mrd_chart SET version = version + 1 WHERE id = ${id}::uuid AND version = ${version}`;
}

/** Closes the chart (the guard stamps closed_at and checks the officer and the closure number). Rows changed. */
export function closeChart(tx, { id, version, closureNo, staffId, retentionClass, retainUntil, retentionRuleId }) {
  return tx.$executeRaw`
    UPDATE mrd_chart SET status = 'CLOSED', closure_no = ${closureNo}, closed_at = now(), closed_by_staff_id = ${staffId}::uuid, retention_class = ${retentionClass},
           retain_until = ${retainUntil}::date, retention_rule_id = ${retentionRuleId}::uuid, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status <> 'CLOSED'`;
}

export function insertEvent(tx, { chartId, kind, closureNo, staffId, reason = null, approvalRequestId = null }) {
  return tx.$executeRaw`
    INSERT INTO mrd_chart_event (chart_id, kind, closure_no, by_staff_id, reason, approval_request_id)
    VALUES (${chartId}::uuid, ${kind}, ${closureNo}, ${staffId}::uuid, ${reason}, ${approvalRequestId}::uuid)`;
}

export function eventsOf(db, chartId) {
  return db.$queryRaw`
    SELECT ev.kind, ev.closure_no AS "closureNo", ev.at, ev.by_staff_id::text AS "byId", s.full_name AS "byName", ev.reason, ev.approval_request_id::text AS "approvalRequestId"
      FROM mrd_chart_event ev JOIN staff s ON s.id = ev.by_staff_id WHERE ev.chart_id = ${chartId}::uuid ORDER BY ev.closure_no, ev.at, ev.id`;
}

// ---- Exceptions (items accepted as missing)
export function exceptionsOf(db, chartIds) {
  if (chartIds.length === 0) return [];
  return db.$queryRaw`
    SELECT x.chart_id::text AS "chartId", x.item_id AS "itemId", x.reason, x.at, x.by_staff_id::text AS "byId", s.full_name AS "byName"
      FROM mrd_chart_exception x JOIN staff s ON s.id = x.by_staff_id WHERE x.chart_id = ANY(${chartIds}::uuid[])`;
}
export function insertException(tx, { chartId, itemId, reason, staffId }) {
  return tx.$executeRaw`INSERT INTO mrd_chart_exception (chart_id, item_id, reason, by_staff_id) VALUES (${chartId}::uuid, ${itemId}, ${reason}, ${staffId}::uuid)`;
}

// ---- Coding
export function diagnosesOf(db, chartIds) {
  if (chartIds.length === 0) return [];
  return db.$queryRaw`
    SELECT d.chart_id::text AS "chartId", d.role, d.icd10_code AS code, i.title, d.position
      FROM mrd_chart_diagnosis d JOIN icd10_code i ON i.code = d.icd10_code WHERE d.chart_id = ANY(${chartIds}::uuid[]) AND d.superseded_at IS NULL ORDER BY d.role, d.position`;
}
export function proceduresOf(db, chartId) {
  return db.$queryRaw`
    SELECT p.procedure_code AS code, c.title, c.system, p.done_on::text AS "doneOn", p.ot_case_id::text AS "otCaseId", p.position
      FROM mrd_chart_procedure p JOIN procedure_code c ON c.code = p.procedure_code WHERE p.chart_id = ${chartId}::uuid AND p.superseded_at IS NULL ORDER BY p.position`;
}
/** Which of `codes` are active codes of the ICD-10 master. */
export async function activeIcd10(db, codes) {
  if (codes.length === 0) return new Set();
  const rows = await db.$queryRaw`SELECT code FROM icd10_code WHERE code = ANY(${codes}::text[]) AND active`;
  return new Set(rows.map((r) => r.code));
}
export async function activeProcedures(db, codes) {
  if (codes.length === 0) return new Set();
  const rows = await db.$queryRaw`SELECT code FROM procedure_code WHERE code = ANY(${codes}::text[]) AND active`;
  return new Set(rows.map((r) => r.code));
}
/** The OT cases of the admission (ids), for checking a procedure's case. */
export async function otCaseIdsOf(db, admissionId) {
  const rows = await db.$queryRaw`SELECT c.id::text AS id FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id WHERE b.admission_id = ${admissionId}::uuid`;
  return new Set(rows.map((r) => r.id));
}
export function supersedeDiagnoses(tx, chartId) {
  return tx.$executeRaw`UPDATE mrd_chart_diagnosis SET superseded_at = now() WHERE chart_id = ${chartId}::uuid AND superseded_at IS NULL`;
}
export function supersedeProcedures(tx, chartId) {
  return tx.$executeRaw`UPDATE mrd_chart_procedure SET superseded_at = now() WHERE chart_id = ${chartId}::uuid AND superseded_at IS NULL`;
}
export function insertDiagnosis(tx, { chartId, role, code, position }) {
  return tx.$executeRaw`INSERT INTO mrd_chart_diagnosis (chart_id, role, icd10_code, position) VALUES (${chartId}::uuid, ${role}, ${code}, ${position})`;
}
export function insertProcedure(tx, { chartId, code, doneOn, otCaseId, position }) {
  return tx.$executeRaw`
    INSERT INTO mrd_chart_procedure (chart_id, procedure_code, done_on, ot_case_id, position) VALUES (${chartId}::uuid, ${code}, ${doneOn}::date, ${otCaseId}::uuid, ${position})`;
}

// ---- The masters' searches (active codes only; at most `limit`)
const likePattern = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
export function searchIcd10(db, q, limit) {
  const prefix = `${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return db.$queryRaw`
    SELECT code, title FROM icd10_code WHERE active AND (code ILIKE ${prefix} OR title ILIKE ${likePattern(q)})
     ORDER BY (code ILIKE ${prefix}) DESC, code LIMIT ${limit}`;
}
export function searchProcedures(db, q, limit) {
  const prefix = `${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return db.$queryRaw`
    SELECT code, title, system FROM procedure_code WHERE active AND (code ILIKE ${prefix} OR title ILIKE ${likePattern(q)})
     ORDER BY (code ILIKE ${prefix}) DESC, code LIMIT ${limit}`;
}

// ---- Facts for the completeness check, for many stays at once (the work list and the one record use the same query)
/**
 * One row per admission of `ids` with the facts each completeness item reads (booleans and counts; no clinical text). The medico-legal flags are yes or no:
 * `edMlc` (an emergency case marked MLC), `mlcEntry` (its register entry complete), `deathMlc` (the death's own flag), `reviewMlc` (the review's flag).
 */
export async function factsOf(db, ids) {
  if (ids.length === 0) return [];
  return db.$queryRaw`
    SELECT a.id::text AS id, e.kind::text AS "endKind", er.status AS "endStatus",
      EXISTS (SELECT 1 FROM admission_consent c WHERE c.admission_id = a.id AND c.kind = 'GENERAL' AND c.voided_at IS NULL) AS consent,
      EXISTS (SELECT 1 FROM nursing_assessment n WHERE n.admission_id = a.id) AS assessment,
      EXISTS (SELECT 1 FROM ip_round_note rn JOIN ip_round_note_version rv ON rv.note_id = rn.id WHERE rn.admission_id = a.id) AS "roundNote",
      EXISTS (SELECT 1 FROM ip_discharge_summary_version v WHERE v.admission_id = a.id AND v.status = 'DRAFT') AS "summaryDraft",
      coalesce((SELECT v.status = 'SIGNED' FROM ip_discharge_summary_version v WHERE v.admission_id = a.id ORDER BY v.version_no DESC LIMIT 1), false) AS "summarySigned",
      (SELECT count(*)::int FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id JOIN ot_operation_note n ON n.case_id = c.id WHERE b.admission_id = a.id AND n.status = 'DRAFT') AS "otNoteDrafts",
      (SELECT count(*)::int FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id JOIN ot_anaesthesia_record n ON n.case_id = c.id WHERE b.admission_id = a.id AND n.status = 'DRAFT') AS "otAnaesthesiaDrafts",
      (SELECT count(*)::int FROM clinical_order_item i JOIN billable_service s ON s.id = i.service_id JOIN department dp ON dp.id = s.department_id
        WHERE i.encounter_id = a.encounter_id AND i.status = 'ORDERED'
          AND ((dp.code = 'LABORATORY' AND NOT EXISTS (SELECT 1 FROM lab_result lr WHERE lr.order_item_id = i.id AND lr.status = 'RELEASED'))
            OR (dp.code = 'RADIOLOGY' AND NOT EXISTS (SELECT 1 FROM rad_booking rb JOIN rad_report_version rv ON rv.booking_id = rb.id WHERE rb.order_item_id = i.id)))) AS "ordersOpen",
      (SELECT count(*)::int FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id WHERE b.admission_id = a.id) AS "otCases",
      (SELECT count(*)::int FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id
        WHERE b.admission_id = a.id AND (SELECT count(DISTINCT ph.phase) FROM ot_checklist_phase ph WHERE ph.case_id = c.id) = 3) AS "otChecklistOk",
      (SELECT count(*)::int FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id
        WHERE b.admission_id = a.id AND EXISTS (SELECT 1 FROM ot_operation_note n WHERE n.case_id = c.id AND n.status = 'SIGNED')) AS "otNoteSigned",
      (SELECT count(*)::int FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id
        WHERE b.admission_id = a.id AND EXISTS (SELECT 1 FROM ot_procedure_consent pc WHERE pc.booking_id = b.id AND pc.voided_at IS NULL)) AS "otConsentOk",
      EXISTS (SELECT 1 FROM ip_lama_detail x WHERE x.end_record_id = er.id) AS "lamaRecord",
      EXISTS (SELECT 1 FROM ip_referral_detail x WHERE x.end_record_id = er.id) AS "referralRecord",
      EXISTS (SELECT 1 FROM ip_death_certificate x WHERE x.end_record_id = er.id) AS "certificate",
      EXISTS (SELECT 1 FROM ip_death_detail x WHERE x.end_record_id = er.id AND x.relatives_recorded_at IS NOT NULL) AS relatives,
      EXISTS (SELECT 1 FROM ip_body_handover x WHERE x.end_record_id = er.id) AS "bodyHandover",
      EXISTS (SELECT 1 FROM ip_death_registration x WHERE x.end_record_id = er.id) AS registration,
      EXISTS (SELECT 1 FROM ip_abscond_detail x WHERE x.end_record_id = er.id AND x.acknowledged_at IS NOT NULL) AS acknowledged,
      ip_admission_is_mlc(a.id) AS "edMlc",
      ip_admission_mlc_entry_complete(a.id) AS "mlcEntry",
      EXISTS (SELECT 1 FROM ip_death_detail x WHERE x.end_record_id = er.id AND x.medico_legal) AS "deathMlc",
      EXISTS (SELECT 1 FROM case_review x WHERE x.end_record_id = er.id AND x.medico_legal) AS "reviewMlc"
      FROM admission a JOIN admission_end e ON e.admission_id = a.id
      LEFT JOIN ip_end_record er ON er.admission_id = a.id AND er.status IN ('RECORDED', 'ENDED')
     WHERE a.id = ANY(${ids}::uuid[])`;
}

/** The ids (of `ids`) that have a live principal diagnosis saved: the "coded" flag. */
export async function codedIds(db, ids) {
  if (ids.length === 0) return new Set();
  const rows = await db.$queryRaw`
    SELECT c.admission_id::text AS id FROM mrd_chart c JOIN mrd_chart_diagnosis d ON d.chart_id = c.id AND d.role = 'PRINCIPAL' AND d.superseded_at IS NULL WHERE c.admission_id = ANY(${ids}::uuid[])`;
  return new Set(rows.map((r) => r.id));
}

/**
 * The live coding of each stay of `ids`, for the Ready to close tab: { diagnoses: [{ admissionId, role, code, position, active }], inactiveProcedures: Set<admissionId> }.
 * `active` is whether the code is still active in the master.
 */
export async function liveCodingOf(db, ids) {
  if (ids.length === 0) return { diagnoses: [], inactiveProcedures: new Set() };
  const diagnoses = await db.$queryRaw`
    SELECT c.admission_id::text AS "admissionId", d.role, d.icd10_code AS code, d.position, coalesce(i.active, false) AS active
      FROM mrd_chart c JOIN mrd_chart_diagnosis d ON d.chart_id = c.id AND d.superseded_at IS NULL LEFT JOIN icd10_code i ON i.code = d.icd10_code
     WHERE c.admission_id = ANY(${ids}::uuid[])`;
  const procs = await db.$queryRaw`
    SELECT DISTINCT c.admission_id::text AS id FROM mrd_chart c JOIN mrd_chart_procedure p ON p.chart_id = c.id AND p.superseded_at IS NULL
      LEFT JOIN procedure_code pc ON pc.code = p.procedure_code WHERE c.admission_id = ANY(${ids}::uuid[]) AND coalesce(pc.active, false) = false`;
  return { diagnoses, inactiveProcedures: new Set(procs.map((r) => r.id)) };
}

// ---- Suggestions (never saved by themselves)
export async function provisionalCode(db, admissionRequestId) {
  const [r] = await db.$queryRaw`
    SELECT i.code, i.title FROM admission_request r JOIN icd10_code i ON i.code = r.diagnosis_code WHERE r.id = ${admissionRequestId}::uuid`;
  return r ?? null;
}
export async function latestFinalDiagnoses(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT v.sections -> 'finalDiagnoses' AS diagnoses FROM ip_discharge_summary_version v WHERE v.admission_id = ${admissionId}::uuid ORDER BY v.version_no DESC LIMIT 1`;
  return Array.isArray(r?.diagnoses) ? r.diagnoses.filter((d) => typeof d === "string" && d.trim() !== "") : [];
}
export async function latestCertificate(db, endRecordId) {
  if (!endRecordId) return null;
  const [r] = await db.$queryRaw`
    SELECT cause_immediate AS immediate, cause_b AS "antecedentB", cause_c AS "antecedentC", other_conditions AS "otherConditions"
      FROM ip_death_certificate WHERE end_record_id = ${endRecordId}::uuid ORDER BY version_no DESC LIMIT 1`;
  return r ?? null;
}
export function otProcedures(db, admissionId) {
  return db.$queryRaw`
    SELECT c.id::text AS "otCaseId", coalesce(n.procedure_text, b.procedure_text) AS procedure, (b.start_at AT TIME ZONE 'Asia/Kolkata')::date::text AS date,
           coalesce(ns.name, bs.name) AS service
      FROM ot_booking b JOIN ot_case c ON c.booking_id = b.id LEFT JOIN ot_operation_note n ON n.case_id = c.id
      LEFT JOIN billable_service ns ON ns.id = n.procedure_service_id LEFT JOIN billable_service bs ON bs.id = b.procedure_service_id
     WHERE b.admission_id = ${admissionId}::uuid ORDER BY b.start_at, c.id`;
}

// ---- Changed after closure: report versions released after the chart's last closing (reports are not locked, MR9)
/** Rows { kind, reportId, test, versionNo, changedAt, byId, byName } for the stay's encounter, oldest first. */
export function changedAfter(db, { encounterId, closedAt }) {
  return db.$queryRaw`
    SELECT * FROM (
      SELECT 'LAB_REPORT' AS kind, lv.id::text AS "reportId", s.name AS test, lv.version_no AS "versionNo", lv.released_at AS "changedAt",
             his_user_staff_id(lv.released_by_id)::text AS "byId", his_user_staff_name(lv.released_by_id) AS "byName"
        FROM lab_report_version lv JOIN lab_result lr ON lr.id = lv.result_id JOIN clinical_order_item i ON i.id = lr.order_item_id JOIN billable_service s ON s.id = i.service_id
       WHERE lr.encounter_id = ${encounterId}::uuid AND lv.released_at > ${closedAt}::timestamptz
      UNION ALL
      SELECT 'RADIOLOGY_REPORT', rv.id::text, s.name, rv.version_no, rv.released_at, his_user_staff_id(rv.released_by_id)::text, his_user_staff_name(rv.released_by_id)
        FROM rad_report_version rv JOIN rad_booking rb ON rb.id = rv.booking_id JOIN clinical_order_item i ON i.id = rb.order_item_id JOIN billable_service s ON s.id = i.service_id
       WHERE rb.encounter_id = ${encounterId}::uuid AND rv.released_at > ${closedAt}::timestamptz) x
     ORDER BY "changedAt", "reportId"`;
}

// ---- The work list
const OPEN_STATUS = Prisma.sql`coalesce(c.status, 'OPEN') <> 'CLOSED'`;

function tabWhere(tab, today) {
  if (tab === "TO_DO" || tab === "READY") return OPEN_STATUS;
  const closed = Prisma.sql`c.status = 'CLOSED'`;
  if (tab === "CLOSED") return closed;
  if (tab === "DUE_REVIEW") return Prisma.sql`${closed} AND c.retain_until IS NOT NULL AND c.retain_until < ${today}::date`;
  return Prisma.sql`${closed} AND ${CHANGED_EXISTS}`;
}
const CHANGED_EXISTS = Prisma.sql`(
  EXISTS (SELECT 1 FROM lab_report_version lv JOIN lab_result lr ON lr.id = lv.result_id WHERE lr.encounter_id = a.encounter_id AND lv.released_at > c.closed_at)
  OR EXISTS (SELECT 1 FROM rad_report_version rv JOIN rad_booking rb ON rb.id = rv.booking_id WHERE rb.encounter_id = a.encounter_id AND rv.released_at > c.closed_at))`;

function filterWhere({ departmentId, endKind, endedFrom, endedTo, overdue, today, overdueDays }) {
  const parts = [];
  if (departmentId) parts.push(Prisma.sql`a.department_id = ${departmentId}::uuid`);
  if (endKind) parts.push(Prisma.sql`e.kind::text = ${endKind}`);
  if (endedFrom) parts.push(Prisma.sql`(e.ended_at AT TIME ZONE 'Asia/Kolkata')::date >= ${endedFrom}::date`);
  if (endedTo) parts.push(Prisma.sql`(e.ended_at AT TIME ZONE 'Asia/Kolkata')::date <= ${endedTo}::date`);
  if (overdue === "true") parts.push(Prisma.sql`${OPEN_STATUS} AND (${today}::date - (e.ended_at AT TIME ZONE 'Asia/Kolkata')::date) > ${overdueDays}`);
  if (overdue === "false") parts.push(Prisma.sql`NOT (${OPEN_STATUS} AND (${today}::date - (e.ended_at AT TIME ZONE 'Asia/Kolkata')::date) > ${overdueDays})`);
  return parts.length === 0 ? Prisma.sql`TRUE` : Prisma.join(parts, " AND ");
}

const LIST_SELECT = Prisma.sql`
  ${STAY_SELECT}, c.id::text AS "chartId", c.status AS "chartStatus", c.closed_at AS "closedAt", c.retain_until::text AS "retainUntil", c.retention_class AS "retentionClass",
  c.file_received_on::text AS "fileReceivedOn", c.paper_pages_filed AS "paperPagesFiled",
  (c.status = 'CLOSED' AND ${CHANGED_EXISTS}) AS "changedAfterClosure"`;
const LIST_FROM = Prisma.sql`${STAY_FROM} LEFT JOIN mrd_chart c ON c.admission_id = a.id`;

/**
 * Candidate stays of a tab: ENDED stays matching the tab and the filters, longest since the end first (ended_at, id). `after` is { key, id } from the page before (the
 * microsecond UTC text of ended_at); `limit` null for every row (the open tabs are completed in memory, because "Ready to close" needs the completeness of each).
 */
export function listCandidates(db, { tab, filters, today, overdueDays, after = null, limit = null }) {
  const page = after ? Prisma.sql`AND (e.ended_at, a.id) > (${after.key}::timestamptz, ${after.id}::uuid)` : Prisma.empty;
  const lim = limit === null ? Prisma.empty : Prisma.sql`LIMIT ${limit}`;
  return db.$queryRaw`
    SELECT ${LIST_SELECT} ${LIST_FROM}
     WHERE a.status = 'ENDED' AND ${tabWhere(tab, today)} AND ${filterWhere({ ...filters, today, overdueDays })} ${page}
     ORDER BY e.ended_at, a.id ${lim}`;
}

/** The number of stays of each closed-side tab (the filters apply). */
export async function closedCounts(db, { filters, today, overdueDays }) {
  const where = filterWhere({ ...filters, today, overdueDays });
  const [r] = await db.$queryRaw`
    SELECT count(*) FILTER (WHERE c.status = 'CLOSED')::int AS closed,
           count(*) FILTER (WHERE c.status = 'CLOSED' AND ${CHANGED_EXISTS})::int AS changed,
           count(*) FILTER (WHERE c.status = 'CLOSED' AND c.retain_until IS NOT NULL AND c.retain_until < ${today}::date)::int AS due
      FROM admission a JOIN admission_end e ON e.admission_id = a.id LEFT JOIN mrd_chart c ON c.admission_id = a.id WHERE a.status = 'ENDED' AND ${where}`;
  return r;
}

export function departmentsWithEndedStays(db) {
  return db.$queryRaw`SELECT d.id::text AS id, d.name FROM department d WHERE EXISTS (SELECT 1 FROM admission a WHERE a.department_id = d.id AND a.status = 'ENDED') ORDER BY d.name, d.id`;
}

/** The stays of the Records to complete list: ENDED, not CLOSED, scanned in (ended_at, id) order after `after`, at most `limit`. */
export function openStays(db, { after = null, limit }) {
  const page = after ? Prisma.sql`AND (e.ended_at, a.id) > (${after.key}::timestamptz, ${after.id}::uuid)` : Prisma.empty;
  return db.$queryRaw`
    SELECT ${LIST_SELECT} ${LIST_FROM} WHERE a.status = 'ENDED' AND ${OPEN_STATUS} ${page} ORDER BY e.ended_at, a.id LIMIT ${limit}`;
}

/** The department of a staff record (a doctor's own department), or null. */
export async function departmentOfStaff(db, staffId) {
  if (!staffId) return null;
  const [r] = await db.$queryRaw`SELECT department_id::text AS id FROM staff WHERE id = ${staffId}::uuid`;
  return r?.id ?? null;
}

/** The retention rules, oldest effective date first. */
export function retentionRules(db) {
  return db.$queryRaw`
    SELECT r.id::text AS id, r.class, r.years, r.minor_until_age AS "minorUntilAge", r.hold, r.effective_from::text AS "effectiveFrom"
      FROM mrd_retention_rule r ORDER BY r.effective_from, r.class`;
}

// ---- Reopening (E7). The approval's subject is the proposal row.
/** The reopening that waits for this chart, or null: { approvalRequestId, requestedBy, requestedAt, reason }. */
export async function reopenPendingOf(db, chartId) {
  const [r] = await db.$queryRaw`
    SELECT a.id::text AS "approvalRequestId", p.reason, p.created_at AS "requestedAt", s.id::text AS "staffId", s.full_name AS "fullName"
      FROM mrd_chart_reopen_proposal p JOIN approval_request a ON a.kind = 'records.chart_reopen' AND a.subject_id = p.id AND a.status = 'PENDING'
      JOIN staff s ON s.id = p.proposed_by_staff_id WHERE p.chart_id = ${chartId}::uuid LIMIT 1`;
  return r ? { approvalRequestId: r.approvalRequestId, requestedBy: { staffId: r.staffId, fullName: r.fullName }, requestedAt: new Date(r.requestedAt).toISOString(), reason: r.reason } : null;
}

export async function insertReopenProposal(tx, { chartId, closureNo, reason, staffId }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO mrd_chart_reopen_proposal (chart_id, closure_no, reason, proposed_by_staff_id) VALUES (${chartId}::uuid, ${closureNo}, ${reason}, ${staffId}::uuid) RETURNING id::text AS id`;
  return r.id;
}

/** A reopening proposal with its chart's present facts (for the approval's payload, detail and staleness). */
export async function reopenProposalById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT p.id::text AS id, p.chart_id::text AS "chartId", p.closure_no AS "closureNo", p.reason, p.created_at AS "proposedAt", p.proposed_by_staff_id::text AS "proposedById", ps.full_name AS "proposedByName",
           c.admission_id::text AS "admissionId", c.patient_id::text AS "patientId", c.status AS "chartStatus", c.closure_no AS "chartClosureNo", c.closed_at AS "closedAt",
           cs.full_name AS "closedByName", a.admission_no AS "ipNo", pt.uhid, pt.full_name AS "patientName", e.kind::text AS "endKind"
      FROM mrd_chart_reopen_proposal p JOIN mrd_chart c ON c.id = p.chart_id JOIN staff ps ON ps.id = p.proposed_by_staff_id JOIN admission a ON a.id = c.admission_id
      JOIN patient pt ON pt.id = c.patient_id JOIN admission_end e ON e.admission_id = a.id LEFT JOIN staff cs ON cs.id = c.closed_by_staff_id
     WHERE p.id = ${id}::uuid`;
  return r ?? null;
}

/** The reopening takes effect: CLOSED -> REOPENED (the guard needs the approved decision). Rows changed. */
export function reopenChart(tx, { id, version }) {
  return tx.$executeRaw`UPDATE mrd_chart SET status = 'REOPENED', version = version + 1 WHERE id = ${id}::uuid AND version = ${version} AND status = 'CLOSED'`;
}

export async function staffOfUser(db, userId) {
  const [r] = await db.$queryRaw`SELECT staff_id::text AS id FROM app_user WHERE id = ${userId}::uuid`;
  return r?.id ?? null;
}
