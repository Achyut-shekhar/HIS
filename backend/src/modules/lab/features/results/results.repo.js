// Results: a test's order item, sample, result, values and report versions, and the worklists. Numerics are read as text.
// The guards (lab_result_guard, lab_result_value_guard, lab_report_version_guard, lab_critical_entry_guard, HIS18) are
// the backstop for every rule the service checks first.
import { Prisma } from "@prisma/client";

const PERSON = (col, prefix) => Prisma.raw(`his_user_staff_id(${col})::text AS "${prefix}StaffId", his_user_staff_name(${col}) AS "${prefix}Name"`);

/**
 * The ordered item with its service, visit's doctor and patient, or null:
 * { id, status, priority, encounterId, patientId, serviceId, serviceName, doctorStaffId, doctorName, uhid, patientName, sex, birthDate, birthDateEstimated }.
 */
export async function itemFacts(db, orderItemId) {
  const [row] = await db.$queryRaw`
    SELECT i.id::text AS id, i.status::text AS status, i.priority::text AS priority, i.encounter_id::text AS "encounterId", i.patient_id::text AS "patientId",
           i.service_id::text AS "serviceId", bs.name AS "serviceName", e.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName",
           pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated"
      FROM clinical_order_item i
      JOIN billable_service bs ON bs.id = i.service_id
      JOIN encounter e ON e.id = i.encounter_id
      JOIN staff st ON st.id = e.doctor_staff_id
      JOIN patient pt ON pt.id = i.patient_id
     WHERE i.id = ${orderItemId}::uuid`;
  return row ?? null;
}

/** Holds the order item FOR SHARE (a cancellation waits for the save, or is seen first): its status, or null. */
export async function lockItem(tx, orderItemId) {
  const [row] = await tx.$queryRaw`SELECT status::text AS status FROM clinical_order_item WHERE id = ${orderItemId}::uuid FOR SHARE`;
  return row?.status ?? null;
}

/** The newest sample of the item that is not REJECTED: { id, sampleNo, container, status, version, collectedAt, receivedAt, ageDays, sex } or null. */
export async function sampleOfItem(db, orderItemId) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.sample_no AS "sampleNo", s.container::text AS container, s.status::text AS status, s.version,
           s.collected_at AS "collectedAt", s.received_at AS "receivedAt", s.patient_age_days AS "ageDays", s.patient_sex AS sex
      FROM lab_sample_item x JOIN lab_sample s ON s.id = x.sample_id
     WHERE x.order_item_id = ${orderItemId}::uuid AND s.status <> 'REJECTED' ORDER BY s.created_at DESC LIMIT 1`;
  return row ?? null;
}

const RESULT_COLUMNS = Prisma.sql`
  r.id::text AS id, r.status::text AS status, r.version, r.report_version AS "reportVersion", r.range_set_id::text AS "rangeSetId", r.sample_id::text AS "sampleId",
  r.entered_by_id::text AS "enteredById", r.entered_at AS "enteredAt", r.verified_by_id::text AS "verifiedById", r.verified_at AS "verifiedAt",
  r.released_by_id::text AS "releasedById", r.released_at AS "releasedAt", r.created_at AS "createdAt", r.encounter_id::text AS "encounterId", r.patient_id::text AS "patientId",
  ${PERSON("r.entered_by_id", "enteredBy")}, ${PERSON("r.verified_by_id", "verifiedBy")}, ${PERSON("r.released_by_id", "releasedBy")}`;

/** The item's result, or null (with the people's names). */
export async function resultOf(db, orderItemId) {
  const [row] = await db.$queryRaw`SELECT ${RESULT_COLUMNS} FROM lab_result r WHERE r.order_item_id = ${orderItemId}::uuid`;
  return row ?? null;
}

/** The item's result locked FOR UPDATE, or null. */
export async function lockResult(tx, orderItemId) {
  const [row] = await tx.$queryRaw`SELECT ${RESULT_COLUMNS} FROM lab_result r WHERE r.order_item_id = ${orderItemId}::uuid FOR UPDATE OF r`;
  return row ?? null;
}

/** The result's own value rows: [{ parameterId, valueText, valueNum, flag, delta, previousValue, previousAt, rangeLow, rangeHigh }] (numerics as text). */
export function valuesOfResult(db, resultId) {
  return db.$queryRaw`
    SELECT parameter_id::text AS "parameterId", value_text AS "valueText", value_num::text AS "valueNum", flag::text AS flag, delta,
           previous_value AS "previousValue", previous_at::text AS "previousAt", range_low::text AS "rangeLow", range_high::text AS "rangeHigh"
      FROM lab_result_value WHERE result_id = ${resultId}::uuid`;
}

/** Whether `userId` typed or changed any value of the result. */
export async function valuesTouchedBy(db, resultId, userId) {
  const [row] = await db.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM lab_result_value WHERE result_id = ${resultId}::uuid AND (created_by_id = ${userId}::uuid OR updated_by_id = ${userId}::uuid)) AS touched`;
  return row.touched === true;
}

/** The result's report versions, oldest first, with their people: [{ id, versionNo, reason, releasedAt, rangeSetId, enteredBy.., verifiedBy.., releasedBy.. }]. */
export function reportsOf(db, resultId) {
  return db.$queryRaw`
    SELECT v.id::text AS id, v.version_no AS "versionNo", v.reason, v.released_at AS "releasedAt", v.range_set_id::text AS "rangeSetId",
           ${PERSON("v.entered_by_id", "enteredBy")}, ${PERSON("v.verified_by_id", "verifiedBy")}, ${PERSON("v.released_by_id", "releasedBy")}
      FROM lab_report_version v WHERE v.result_id = ${resultId}::uuid ORDER BY v.version_no`;
}

/** The value rows of a report version, as valuesOfResult's. */
export function reportValues(db, reportId) {
  return db.$queryRaw`
    SELECT parameter_id::text AS "parameterId", value_text AS "valueText", value_num::text AS "valueNum", flag::text AS flag, delta,
           previous_value AS "previousValue", previous_at::text AS "previousAt", range_low::text AS "rangeLow", range_high::text AS "rangeHigh"
      FROM lab_report_value WHERE report_id = ${reportId}::uuid`;
}

/** A sample by id with the facts a result needs: { id, sampleNo, container, status, collectedAt, receivedAt, ageDays, sex }. */
export async function sampleById(db, id) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, sample_no AS "sampleNo", container::text AS container, status::text AS status, collected_at AS "collectedAt", received_at AS "receivedAt",
           patient_age_days AS "ageDays", patient_sex AS sex FROM lab_sample WHERE id = ${id}::uuid`;
  return row ?? null;
}

/**
 * The patient's (and every record merged with it, slice 15) last released value of each parameter among tests whose sample was collected before (or at the same instant as) the sample `sampleId` (an amendment of an
 * old report never compares with a later sample): the newest such sample's released value, whatever the report version's own date.
 * Map parameterId -> { value, on: hospital date of that sample's collection (YYYY-MM-DD) }.
 */
export async function previousReleased(db, { patientId, parameterIds, excludeOrderItemId, sampleId }) {
  if (parameterIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT DISTINCT ON (rv.parameter_id) rv.parameter_id::text AS "parameterId", rv.value_text AS value, hospital_date(s.collected_at)::text AS "on"
      FROM lab_report_value rv
      JOIN lab_report_version v ON v.id = rv.report_id
      JOIN lab_result r ON r.id = v.result_id
      JOIN lab_sample s ON s.id = r.sample_id
     WHERE r.patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND rv.parameter_id = ANY(${parameterIds}::uuid[]) AND r.order_item_id <> ${excludeOrderItemId}::uuid
       AND v.version_no = r.report_version AND rv.value_num IS NOT NULL AND s.collected_at <= (SELECT c.collected_at FROM lab_sample c WHERE c.id = ${sampleId}::uuid)
     ORDER BY rv.parameter_id, s.collected_at DESC`;
  return new Map(rows.map((r) => [r.parameterId, { value: r.value, on: r.on }]));
}

// ---- Writes

/** Writes the result (RESULTED, version 0) of an item on its received sample; its id. */
export async function insertResult(tx, { orderItemId, encounterId, patientId, sampleId, rangeSetId, userId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO lab_result (order_item_id, encounter_id, patient_id, sample_id, range_set_id, entered_by_id)
    VALUES (${orderItemId}::uuid, ${encounterId}::uuid, ${patientId}::uuid, ${sampleId}::uuid, ${rangeSetId}::uuid, ${userId}::uuid) RETURNING id::text AS id`;
  return row.id;
}

/** A save: RESULTED -> RESULTED from `version`; the rows changed. */
export function bumpResult(tx, { id, version }) {
  return tx.$executeRaw`UPDATE lab_result SET version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'RESULTED'`;
}

/** Writes or replaces one value of a RESULTED result. */
export function upsertValue(tx, { resultId, row }) {
  return tx.$executeRaw`
    INSERT INTO lab_result_value (result_id, parameter_id, value_text, value_num, flag, delta, previous_value, previous_at, range_low, range_high)
    VALUES (${resultId}::uuid, ${row.parameterId}::uuid, ${row.valueText}, ${row.valueNum}::numeric, ${row.flag}::lab_result_flag, ${row.delta},
            ${row.previousValue}, ${row.previousAt}::date, ${row.rangeLow}::numeric, ${row.rangeHigh}::numeric)
    ON CONFLICT (result_id, parameter_id) DO UPDATE SET value_text = EXCLUDED.value_text, value_num = EXCLUDED.value_num, flag = EXCLUDED.flag,
      delta = EXCLUDED.delta, previous_value = EXCLUDED.previous_value, previous_at = EXCLUDED.previous_at, range_low = EXCLUDED.range_low, range_high = EXCLUDED.range_high`;
}

/** RESULTED -> VERIFIED from `version`; the rows changed. */
export function markVerified(tx, { id, version }) {
  return tx.$executeRaw`UPDATE lab_result SET status = 'VERIFIED', version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'RESULTED'`;
}

/** VERIFIED -> RELEASED (report version 1) from `version`; the rows changed. */
export function markReleased(tx, { id, version }) {
  return tx.$executeRaw`UPDATE lab_result SET status = 'RELEASED', report_version = 1, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'VERIFIED'`;
}

/** An amendment: RELEASED -> RELEASED with the next report version, from `version`; the rows changed. */
export function markAmended(tx, { id, version, reportVersion }) {
  return tx.$executeRaw`
    UPDATE lab_result SET report_version = ${reportVersion}::int, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'RELEASED' AND report_version = ${reportVersion}::int - 1`;
}

/** Writes a report version (the acting user is its releaser); its id. */
export async function insertReport(tx, { resultId, versionNo, reason, rangeSetId, enteredById, verifiedById, userId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO lab_report_version (result_id, version_no, reason, range_set_id, entered_by_id, verified_by_id, released_by_id)
    VALUES (${resultId}::uuid, ${versionNo}::int, ${reason}, ${rangeSetId}::uuid, ${enteredById}::uuid, ${verifiedById}::uuid, ${userId}::uuid) RETURNING id::text AS id`;
  return row.id;
}

/** Copies the result's own values into report version `reportId` (the release). */
export function copyValuesToReport(tx, { reportId, resultId }) {
  return tx.$executeRaw`
    INSERT INTO lab_report_value (report_id, parameter_id, value_text, value_num, flag, delta, previous_value, previous_at, range_low, range_high)
    SELECT ${reportId}::uuid, parameter_id, value_text, value_num, flag, delta, previous_value, previous_at, range_low, range_high
      FROM lab_result_value WHERE result_id = ${resultId}::uuid`;
}

/** Writes one value of report version `reportId` (an amendment). */
export function insertReportValue(tx, { reportId, row }) {
  return tx.$executeRaw`
    INSERT INTO lab_report_value (report_id, parameter_id, value_text, value_num, flag, delta, previous_value, previous_at, range_low, range_high)
    VALUES (${reportId}::uuid, ${row.parameterId}::uuid, ${row.valueText}, ${row.valueNum}::numeric, ${row.flag}::lab_result_flag, ${row.delta},
            ${row.previousValue}, ${row.previousAt}::date, ${row.rangeLow}::numeric, ${row.rangeHigh}::numeric)`;
}

/** Whether the result has an open critical entry. */
export async function hasOpenCritical(db, resultId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM lab_critical_entry WHERE result_id = ${resultId}::uuid AND closed_at IS NULL) AS open`;
  return row.open === true;
}

/** Opens a critical value entry (the database stamps its time); its id. */
export async function insertCritical(tx, { resultId, encounterId, patientId, orderingDoctorStaffId, verifiedById, parameterCode, flag, valueText }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO lab_critical_entry (result_id, encounter_id, patient_id, ordering_doctor_staff_id, verified_by_id, parameter_code, flag, value_text)
    VALUES (${resultId}::uuid, ${encounterId}::uuid, ${patientId}::uuid, ${orderingDoctorStaffId}::uuid, ${verifiedById}::uuid, ${parameterCode}, ${flag}::lab_result_flag, ${valueText})
    RETURNING id::text AS id`;
  return row.id;
}

/** The newest critical entry of a result: { id } or null. */
export async function newestCritical(db, resultId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM lab_critical_entry WHERE result_id = ${resultId}::uuid ORDER BY opened_at DESC, id DESC LIMIT 1`;
  return row ?? null;
}

// ---- Worklists

const COMPLETE = Prisma.sql`(SELECT count(*) FROM lab_result_value v WHERE v.result_id = r.id) = (SELECT count(*) FROM lab_test_parameter p JOIN lab_range_set rs ON rs.definition_id = p.definition_id WHERE rs.id = r.range_set_id)`;

const TAB = {
  to_enter: () => Prisma.sql`s.status = 'RECEIVED' AND i.status = 'ORDERED' AND (r.id IS NULL OR (r.status = 'RESULTED' AND NOT ${COMPLETE}))`,
  to_verify: () => Prisma.sql`s.status = 'RECEIVED' AND i.status = 'ORDERED' AND r.status = 'RESULTED' AND ${COMPLETE}`,
  to_release: () => Prisma.sql`s.status = 'RECEIVED' AND i.status = 'ORDERED' AND r.status = 'VERIFIED'`,
  released: (today) => Prisma.sql`r.status = 'RELEASED' AND hospital_date(r.released_at) = ${today}::date`,
};

/** One page of a worklist tab (urgent first, then oldest; released today newest first): rows for the worklist answer. */
export function worklistRows(db, { tab, today, offset, limit }) {
  const order = tab === "released" ? Prisma.sql`r.released_at DESC, i.id` : Prisma.sql`(i.priority = 'URGENT') DESC, s.received_at, i.id`;
  return db.$queryRaw`
    SELECT i.id::text AS "orderItemId", coalesce(r.version, 0) AS version, bs.name, i.priority::text AS priority, s.sample_no AS "sampleNo", s.container::text AS container,
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated",
           st.full_name AS "doctorName", coalesce(r.status::text, 'RECEIVED') AS status,
           EXISTS (SELECT 1 FROM lab_result_value v WHERE v.result_id = r.id AND v.flag IN ('CRITICAL_LOW', 'CRITICAL_HIGH')) AS "hasCritical",
           s.received_at AS "receivedAt", r.created_at AS "resultedAt", r.verified_at AS "verifiedAt", r.released_at AS "releasedAt"
      FROM lab_sample s
      JOIN lab_sample_item x ON x.sample_id = s.id
      JOIN clinical_order_item i ON i.id = x.order_item_id
      JOIN billable_service bs ON bs.id = i.service_id
      JOIN encounter e ON e.id = i.encounter_id
      JOIN staff st ON st.id = e.doctor_staff_id
      JOIN patient pt ON pt.id = i.patient_id
      LEFT JOIN lab_result r ON r.order_item_id = i.id
     WHERE ${TAB[tab](today)}
     ORDER BY ${order} OFFSET ${offset} LIMIT ${limit}`;
}
