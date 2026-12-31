// Receiving and rejecting samples. Guards: lab_sample_guard (HIS18).

/** The sample with this number locked FOR UPDATE (two receivers of one sample queue here): { id, status, version, encounterId, patientId, container } or null. */
export async function lockByNumber(tx, sampleNo) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, version, encounter_id::text AS "encounterId", patient_id::text AS "patientId", container::text AS container
      FROM lab_sample WHERE sample_no = ${sampleNo} FOR UPDATE`;
  return row ?? null;
}

/** The sample locked FOR UPDATE by id: as lockByNumber. */
export async function lockById(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, version, encounter_id::text AS "encounterId", patient_id::text AS "patientId", container::text AS container
      FROM lab_sample WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** COLLECTED -> RECEIVED from `version`; the rows changed. */
export function markReceived(tx, { id, version }) {
  return tx.$executeRaw`UPDATE lab_sample SET status = 'RECEIVED', version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'COLLECTED'`;
}

/** COLLECTED or RECEIVED -> REJECTED from `version`; the rows changed. */
export function markRejected(tx, { id, version, reason, note }) {
  return tx.$executeRaw`
    UPDATE lab_sample SET status = 'REJECTED', reject_reason = ${reason}::lab_reject_reason, reject_note = ${note}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int AND status IN ('COLLECTED', 'RECEIVED')`;
}

/** Whether a result was entered on the sample (a sample with a result is not rejected). */
export async function hasResult(tx, sampleId) {
  const [row] = await tx.$queryRaw`SELECT EXISTS (SELECT 1 FROM lab_result WHERE sample_id = ${sampleId}::uuid) AS "has"`;
  return row.has === true;
}

/** The sample's tests that are still ORDERED: [{ orderItemId, name }]. */
export function orderedTestsOf(tx, sampleId) {
  return tx.$queryRaw`
    SELECT x.order_item_id::text AS "orderItemId", bs.name
      FROM lab_sample_item x JOIN clinical_order_item i ON i.id = x.order_item_id JOIN billable_service bs ON bs.id = i.service_id
     WHERE x.sample_id = ${sampleId}::uuid AND i.status = 'ORDERED' ORDER BY bs.name, x.order_item_id`;
}

/** Writes the AWAITING_COLLECTION replacement of a rejected sample; its id. */
export async function insertRecollection(tx, { encounterId, patientId, container, rejectedId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO lab_sample (encounter_id, patient_id, container, status, recollect_of_id)
    VALUES (${encounterId}::uuid, ${patientId}::uuid, ${container}::lab_container, 'AWAITING_COLLECTION', ${rejectedId}::uuid) RETURNING id::text AS id`;
  return row.id;
}

export function insertSampleItem(tx, { sampleId, orderItemId }) {
  return tx.$executeRaw`INSERT INTO lab_sample_item (sample_id, order_item_id) VALUES (${sampleId}::uuid, ${orderItemId}::uuid)`;
}

/** A sample for the receive and reject answers: the sample, who received it, and its patient. */
export async function sampleView(db, id) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.version, s.sample_no AS "sampleNo", s.status::text AS status, s.received_at AS "receivedAt",
           his_user_staff_id(s.received_by_id)::text AS "receivedByStaffId", his_user_staff_name(s.received_by_id) AS "receivedByName",
           s.reject_reason::text AS "rejectReason", s.reject_note AS "rejectNote", s.rejected_at AS "rejectedAt",
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex, pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated"
      FROM lab_sample s JOIN patient pt ON pt.id = s.patient_id WHERE s.id = ${id}::uuid`;
  return row ?? null;
}

/** The recollection of a rejected sample, or null: { id }. */
export async function recollectionOf(db, rejectedId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM lab_sample WHERE recollect_of_id = ${rejectedId}::uuid ORDER BY created_at DESC LIMIT 1`;
  return row ?? null;
}

/** The test names on a sample (all of them). */
export async function testNames(db, sampleId) {
  const rows = await db.$queryRaw`
    SELECT bs.name FROM lab_sample_item x JOIN clinical_order_item i ON i.id = x.order_item_id JOIN billable_service bs ON bs.id = i.service_id
     WHERE x.sample_id = ${sampleId}::uuid ORDER BY bs.name, x.order_item_id`;
  return rows.map((r) => r.name);
}
