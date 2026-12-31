// The visit outcome (table visit_outcome). The trigger visit_outcome_guard
// (HIS16) is the backstop for every rule the service checks first.
import { toDbDate } from "#platform/db/dates.js";

/** The visit's facts the outcome rules need, or null: { id, patientId, departmentId, doctorStaffId, status, serviceDate }. */
export async function visitFacts(db, id) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, patient_id::text AS "patientId", department_id::text AS "departmentId",
           doctor_staff_id::text AS "doctorStaffId", status::text AS status, service_date::text AS "serviceDate"
      FROM encounter WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** An active department's id, or null. */
export async function activeDepartment(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM department WHERE id = ${id}::uuid AND active`;
  return row ?? null;
}

/** Whether an ICD-10 code is in the master and active. */
export async function activeIcdCode(db, code) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM icd10_code WHERE code = ${code} AND active) AS ok`;
  return row.ok === true;
}

/** The visit's outcome row, or null: { id, kind, version, followUpDate, referralId, admissionRequestId, note, decidedAt, decidedByName }. */
export async function findByEncounter(db, encounterId) {
  const [row] = await db.$queryRaw`
    SELECT o.id::text AS id, o.kind::text AS kind, o.version, o.follow_up_date::text AS "followUpDate",
           o.referral_id::text AS "referralId", o.admission_request_id::text AS "admissionRequestId",
           o.note, o.decided_at AS "decidedAt", st.full_name AS "decidedByName"
      FROM visit_outcome o JOIN staff st ON st.id = o.decided_by_staff_id
     WHERE o.encounter_id = ${encounterId}::uuid`;
  return row ?? null;
}

/** Writes the visit's first outcome; its id. */
export async function insert(tx, o) {
  const row = await tx.visitOutcome.create({
    data: {
      encounterId: o.encounterId,
      patientId: o.patientId,
      kind: o.kind,
      followUpDate: o.followUpDate ? toDbDate(o.followUpDate) : null,
      referralId: o.referralId,
      admissionRequestId: o.admissionRequestId,
      note: o.note,
      decidedByStaffId: o.staffId, // the database sets it to the acting user's staff record
    },
    select: { id: true },
  });
  return row.id;
}

/** Replaces the outcome of `id` from `version`; the rows changed. */
export async function replace(tx, { id, version, kind, followUpDate, referralId, admissionRequestId, note }) {
  const { count } = await tx.visitOutcome.updateMany({
    where: { id, version },
    data: {
      kind,
      followUpDate: followUpDate ? toDbDate(followUpDate) : null,
      referralId,
      admissionRequestId,
      note,
      version: version + 1,
    },
  });
  return count;
}
