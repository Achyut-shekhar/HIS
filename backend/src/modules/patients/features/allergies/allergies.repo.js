// Prisma/SQL queries for patient allergies and state. Only the allergies
// feature uses these.

export function findPatientStatus(db, patientId) {
  return db.patient.findUnique({ where: { id: patientId }, select: { id: true, status: true } });
}

export function findVisitForPatient(db, { visitId, patientId }) {
  return db.encounter.findFirst({ where: { id: visitId, patientId }, select: { id: true } });
}

export function findAllergyState(db, patientId) {
  return db.patientAllergyState.findUnique({ where: { patientId }, select: { state: true, version: true } });
}

export async function findAllergies(db, patientId) {
  return db.$queryRaw`
    SELECT a.id::text AS id, a.substance, a.reaction, a.severity::text AS severity,
           a.status::text AS status, a.error_reason AS "errorReason", a.version,
           a.created_at AS "createdAt", u.display_name AS "recordedByName"
      FROM patient_allergy a
      LEFT JOIN app_user u ON u.id = a.created_by_id
     WHERE a.patient_id = ANY(patient_family_ids(${patientId}::uuid))
     ORDER BY a.created_at DESC, a.id`;
}

export async function latestAllergyReviewForVisit(db, visitId) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS id, r.reviewed_at AS "reviewedAt", r.list_digest AS "listDigest",
           u.display_name AS "reviewedByName"
      FROM allergy_review r
      LEFT JOIN app_user u ON u.id = r.created_by_id
     WHERE r.encounter_id = ${visitId}::uuid
     ORDER BY r.reviewed_at DESC, r.id DESC
     LIMIT 1`;
  return row ?? null;
}

export function insertAllergy(tx, { patientId, substance, reaction, severity }) {
  return tx.patientAllergy.create({
    data: { patientId, substance, reaction: reaction ?? null, severity },
    select: { id: true },
  });
}

export async function upsertAllergyState(tx, { patientId, state, expectedVersion }) {
  if (expectedVersion === null) {
    await tx.patientAllergyState.create({ data: { patientId, state } });
    return 1;
  }
  const { count } = await tx.patientAllergyState.updateMany({
    where: { patientId, version: expectedVersion },
    data: { state, version: expectedVersion + 1 },
  });
  return count;
}

/** One allergy of the patient's family (a record merged into another keeps no allergy of its own, but a row may not have moved yet). */
export async function findAllergy(db, { patientId, allergyId }) {
  const [row] = await db.$queryRaw`
    SELECT a.id::text AS id, a.status::text AS status, a.version FROM patient_allergy a
     WHERE a.id = ${allergyId}::uuid AND a.patient_id = ANY(patient_family_ids(${patientId}::uuid))`;
  return row ?? null;
}

export async function markAllergyInError(tx, { allergyId, reason, version }) {
  const { count } = await tx.patientAllergy.updateMany({
    where: { id: allergyId, status: "ACTIVE", version },
    data: { status: "ENTERED_IN_ERROR", errorReason: reason, version: version + 1 },
  });
  return count;
}

export async function countActiveAllergies(db, patientId) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM patient_allergy a WHERE a.patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND a.status = 'ACTIVE'`;
  return row.n;
}

/** Whether the record has an encounter still open (registered, waiting or with the doctor): work on it goes on after a merge. */
export async function hasOpenEncounter(db, patientId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = ${patientId}::uuid AND e.status IN ('REGISTERED', 'WAITING', 'IN_CONSULTATION')) AS yes`;
  return row.yes;
}

/** Whether the patient (or a record merged with them) is admitted IN_WARD in a bed of one of these units: a unit-scoped reader's only way in. */
export async function inpatientInUnits(db, patientId, unitIds) {
  if (unitIds.length === 0) return false;
  const [row] = await db.$queryRaw`
    SELECT 1 AS yes
      FROM admission a
      JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      JOIN bed b ON b.id = st.bed_id
     WHERE a.status = 'IN_WARD' AND a.patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND b.unit_id = ANY(${unitIds}::uuid[])
     LIMIT 1`;
  return Boolean(row);
}
