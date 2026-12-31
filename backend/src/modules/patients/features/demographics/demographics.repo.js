// Demographic edits, inside the caller's withTx transaction. The database
// stamps who and when, re-derives name_key (trigger patient_before_write) and
// audits the UPDATE (field names only); his_app may UPDATE only the editable
// columns and version, never uhid, status, merged_into_id or name_key.
import { toDbDate } from "#platform/db/dates.js";

/**
 * The stored patient as an edit needs it, or null when there is none:
 * { id, status, version, registeredOn (the hospital date it was registered),
 *   and the editable columns (birthDate as YYYY-MM-DD) }. Dates are read as
 * text, so no time zone touches them.
 */
export async function loadForEdit(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT p.id::text AS id, p.status::text AS status, p.version,
           hospital_date(p.created_at)::text AS registered_on,
           p.full_name, p.sex::text AS sex, p.birth_date::text AS birth_date, p.birth_date_estimated,
           p.mobile, p.relative_relation::text AS relative_relation, p.relative_name,
           p.relative_phone, p.email, p.address_line, p.city_or_village, p.pin_code
      FROM patient p
     WHERE p.id = ${id}::uuid`;
  if (!r) return null;
  return Object.freeze({
    id: r.id,
    status: r.status,
    version: r.version,
    registeredOn: r.registered_on,
    fullName: r.full_name,
    sex: r.sex,
    birthDate: r.birth_date,
    birthDateEstimated: r.birth_date_estimated,
    mobile: r.mobile,
    relativeRelation: r.relative_relation,
    relativeName: r.relative_name,
    relativePhone: r.relative_phone,
    email: r.email,
    addressLine: r.address_line,
    cityOrVillage: r.city_or_village,
    pinCode: r.pin_code,
  });
}

/**
 * Writes `data` (editable keys -> new values) and bumps the version, only if
 * the patient is still ACTIVE at `version`. Returns the number of rows
 * changed: 0 means someone else changed or merged it first.
 */
export async function updatePatient(tx, { id, version, data }) {
  const write = { ...data };
  if (write.birthDate !== undefined) write.birthDate = toDbDate(write.birthDate);
  const { count } = await tx.patient.updateMany({
    where: { id, version, status: "ACTIVE" },
    data: { ...write, version: { increment: 1 } },
  });
  return count;
}

/** Records the previous values of one edit: { patientId, fromVersion, changedFields, previous, reason, note }. */
export function insertRevision(tx, { patientId, fromVersion, changedFields, previous, reason, note }) {
  return tx.patientRevision.create({
    data: { patientId, fromVersion, changedFields, previous, reason, note },
    select: { id: true },
  });
}
