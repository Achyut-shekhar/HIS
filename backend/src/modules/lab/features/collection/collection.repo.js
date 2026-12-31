// Collection reads and writes: today's visits with lab tests to collect, the samples and their tests. The guards
// (lab_sample_guard, lab_sample_item_guard, HIS18) are the backstop for every rule the service checks first.
import { Prisma } from "@prisma/client";

/** The visit's row locked FOR UPDATE (payments, cancellations and collections of one visit serialise on it): { id, patientId, status } or null. */
export async function lockVisit(tx, encounterId) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, patient_id::text AS "patientId", status::text AS status FROM encounter WHERE id = ${encounterId}::uuid FOR UPDATE`;
  return row ?? null;
}

/** The patient's sex and birth date: { sex, birthDate } or null. */
export async function patientFacts(db, patientId) {
  const [row] = await db.$queryRaw`SELECT sex::text AS sex, birth_date::text AS "birthDate" FROM patient WHERE id = ${patientId}::uuid`;
  return row ?? null;
}

/**
 * The visit's items among `itemIds` as the desk sees them:
 * { id, status, priority, name, container|null, isLab, ready, liveSampleId|null, liveStatus|null } (liveStatus: the newest sample not REJECTED).
 */
export function itemsForCollect(db, encounterId, itemIds) {
  return db.$queryRaw`
    SELECT i.id::text AS id, i.status::text AS status, i.priority::text AS priority, bs.name, d.container::text AS container,
           (d.id IS NOT NULL) AS "isLab", lab_item_collectable(i.id) AS ready, ls.id::text AS "liveSampleId", ls.status::text AS "liveStatus"
      FROM clinical_order_item i
      JOIN billable_service bs ON bs.id = i.service_id
      LEFT JOIN lab_test_definition d ON d.service_id = i.service_id
      LEFT JOIN LATERAL (
        SELECT s.id, s.status FROM lab_sample_item x JOIN lab_sample s ON s.id = x.sample_id
         WHERE x.order_item_id = i.id AND s.status <> 'REJECTED' ORDER BY s.created_at DESC LIMIT 1) ls ON true
     WHERE i.encounter_id = ${encounterId}::uuid AND i.id = ANY(${itemIds}::uuid[])`;
}

/** Locks these AWAITING_COLLECTION samples FOR UPDATE: Map sampleId -> { version, itemIds: Set } (the tests still ORDERED: one the doctor cancelled is left behind). */
export async function lockAwaiting(tx, sampleIds) {
  if (sampleIds.length === 0) return new Map();
  const rows = await tx.$queryRaw`
    SELECT s.id::text AS id, s.version, (SELECT coalesce(array_agg(x.order_item_id::text), '{}') FROM lab_sample_item x JOIN clinical_order_item i ON i.id = x.order_item_id WHERE x.sample_id = s.id AND i.status = 'ORDERED') AS "itemIds"
      FROM lab_sample s WHERE s.id = ANY(${sampleIds}::uuid[]) AND s.status = 'AWAITING_COLLECTION' ORDER BY s.id FOR UPDATE`;
  return new Map(rows.map((r) => [r.id, { version: r.version, itemIds: new Set(r.itemIds) }]));
}

/** Writes a COLLECTED sample (the database stamps the collector, the identity check and the times); its id. */
export async function insertSample(tx, { encounterId, patientId, container, sampleNo, ageDays, sex }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO lab_sample (encounter_id, patient_id, container, status, sample_no, patient_age_days, patient_sex)
    VALUES (${encounterId}::uuid, ${patientId}::uuid, ${container}::lab_container, 'COLLECTED', ${sampleNo}, ${ageDays}::int, ${sex})
    RETURNING id::text AS id`;
  return row.id;
}

export function insertSampleItem(tx, { sampleId, orderItemId }) {
  return tx.$executeRaw`INSERT INTO lab_sample_item (sample_id, order_item_id) VALUES (${sampleId}::uuid, ${orderItemId}::uuid)`;
}

/** AWAITING_COLLECTION -> COLLECTED with its number; the rows changed. */
export function collectAwaiting(tx, { id, version, sampleNo, ageDays, sex }) {
  return tx.$executeRaw`
    UPDATE lab_sample SET status = 'COLLECTED', sample_no = ${sampleNo}, patient_age_days = ${ageDays}::int, patient_sex = ${sex}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'AWAITING_COLLECTION'`;
}

/**
 * The samples written in one collection (the transaction's now() is their collected_at) of the sample `firstId`'s visit and collector:
 * [{ id, sampleNo, container, status, collectedAt, collectedById, collectedByStaffId, collectedByName, idCheckedAt }].
 */
export function samplesOfCollection(db, firstId) {
  return db.$queryRaw`
    SELECT s.id::text AS id, s.sample_no AS "sampleNo", s.container::text AS container, s.status::text AS status, s.collected_at AS "collectedAt",
           s.collected_by_id::text AS "collectedById", his_user_staff_id(s.collected_by_id)::text AS "collectedByStaffId",
           his_user_staff_name(s.collected_by_id) AS "collectedByName", s.id_checked_at AS "idCheckedAt"
      FROM lab_sample s JOIN lab_sample f ON f.id = ${firstId}::uuid
     WHERE s.encounter_id = f.encounter_id AND s.collected_at = f.collected_at AND s.collected_by_id = f.collected_by_id
     ORDER BY s.sample_no`;
}

/** The tests on these samples: [{ sampleId, orderItemId, name, priority }]. */
export function testsOfSamples(db, sampleIds) {
  return db.$queryRaw`
    SELECT x.sample_id::text AS "sampleId", x.order_item_id::text AS "orderItemId", bs.name, i.priority::text AS priority
      FROM lab_sample_item x JOIN clinical_order_item i ON i.id = x.order_item_id JOIN billable_service bs ON bs.id = i.service_id
     WHERE x.sample_id = ANY(${sampleIds}::uuid[]) ORDER BY bs.name, x.order_item_id`;
}

/** The label's facts for a collected or received sample, or null: the sample and its patient. */
export async function labelRow(db, id) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.sample_no AS "sampleNo", s.container::text AS container, s.status::text AS status, s.collected_at AS "collectedAt",
           pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated"
      FROM lab_sample s JOIN patient pt ON pt.id = s.patient_id WHERE s.id = ${id}::uuid`;
  return row ?? null;
}

/**
 * Today's visits (hospital date) with tests still to collect, recollect or labelled, as one page after `offset`: urgent first, then by
 * arrival. [{ id, visitNo, serviceDate, patientId, uhid, patientName, sex, birthDate, birthDateEstimated, doctorName }] (at most `limit`).
 */
export async function visitPage(db, { today, offset, limit }) {
  return db.$queryRaw`
    WITH t AS (${testRows(Prisma.sql`(e.service_date = ${today}::date OR e.type IN ('EMERGENCY', 'IPD'))`)}), -- an emergency case and an inpatient are not day-bound (slices 14, 19)
    v AS (
      SELECT eid, min(CASE WHEN priority = 'URGENT' AND state IN ('READY', 'RECOLLECT') THEN 0 ELSE 1 END) AS rank, min(created_at) AS at
        FROM t WHERE state <> 'RECEIVED' GROUP BY eid)
    SELECT e.id::text AS id, e.visit_no AS "visitNo", e.service_date::text AS "serviceDate", pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName",
           pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated", st.full_name AS "doctorName",
           (e.type = 'EMERGENCY') AS emergency, (e.type = 'IPD') AS inpatient, ib.code AS "bedCode", iu.name AS "wardName"
      FROM v JOIN encounter e ON e.id = v.eid JOIN patient pt ON pt.id = e.patient_id LEFT JOIN staff st ON st.id = e.doctor_staff_id
      -- an inpatient's tests are collected on the ward: where the patient is now (slice 19)
      LEFT JOIN admission ia ON ia.encounter_id = e.id AND e.type = 'IPD'
      LEFT JOIN bed_stay isy ON isy.admission_id = ia.id AND isy.ended_at IS NULL AND isy.voided_at IS NULL
      LEFT JOIN bed ib ON ib.id = isy.bed_id LEFT JOIN unit iu ON iu.id = ib.unit_id
     ORDER BY v.rank, v.at, e.id OFFSET ${offset} LIMIT ${limit}`;
}

/** The tests of these visits (not those already received): [{ encounterId, orderItemId, name, container, priority, state, recollectReason }]. */
export function testsOfVisits(db, encounterIds) {
  return db.$queryRaw`
    WITH t AS (${testRows(Prisma.sql`e.id = ANY(${encounterIds}::uuid[])`)})
    SELECT eid::text AS "encounterId", iid::text AS "orderItemId", name, container::text AS container, priority::text AS priority, state, reason AS "recollectReason",
           pay_later AS "payLater"
      FROM t WHERE state <> 'RECEIVED' ORDER BY (priority = 'URGENT') DESC, name, iid`;
}

// One row per ordered lab test of the visits `where` picks, with its state at the desk.
const testRows = (where) => Prisma.sql`
  SELECT e.id AS eid, e.created_at, i.id AS iid, i.priority, bs.name, d.container,
         CASE WHEN ls.status IS NULL THEN CASE WHEN lab_item_collectable(i.id) THEN 'READY' ELSE 'WAITING_FOR_PAYMENT' END
              WHEN ls.status = 'AWAITING_COLLECTION' THEN 'RECOLLECT'
              WHEN ls.status = 'COLLECTED' THEN 'COLLECTED'
              ELSE 'RECEIVED' END AS state,
         (SELECT p.reject_reason::text FROM lab_sample p WHERE p.id = ls.recollect_of_id) AS reason,
         ed_item_pay_later(i.id) AS pay_later
    FROM encounter e
    JOIN clinical_order_item i ON i.encounter_id = e.id AND i.status = 'ORDERED'
    JOIN lab_test_definition d ON d.service_id = i.service_id
    JOIN billable_service bs ON bs.id = i.service_id
    LEFT JOIN LATERAL (
      SELECT s.status, s.recollect_of_id FROM lab_sample_item x JOIN lab_sample s ON s.id = x.sample_id
       WHERE x.order_item_id = i.id AND s.status <> 'REJECTED' ORDER BY s.created_at DESC LIMIT 1) ls ON true
   WHERE ${where} AND e.status NOT IN ('CANCELLED', 'NOT_SEEN')`;
