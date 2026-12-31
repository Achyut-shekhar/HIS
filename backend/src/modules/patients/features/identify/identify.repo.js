// Identifying an unknown patient, inside the caller's withTx transaction.
import { toDbDate } from "#platform/db/dates.js";

/** The patient locked for the identify step, or null: { id, status, isUnknown, version }. */
export async function lockForIdentify(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, is_unknown AS "isUnknown", version FROM patient WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/**
 * The known ACTIVE record with this UHID (other than `exceptId`) as { id, uhid }, or null. A UHID that was merged into another record since
 * it was found answers with the survivor (slice 15): the case notes the record that stays.
 */
export async function activePatientByUhid(tx, uhid, exceptId) {
  const [r] = await tx.$queryRaw`
    SELECT s.id::text AS id, s.uhid FROM patient p JOIN patient s ON s.id = coalesce(p.merged_into_id, p.id)
     WHERE p.uhid = ${uhid}::bpchar AND s.status = 'ACTIVE' AND NOT s.is_unknown AND s.id <> ${exceptId}::uuid`;
  return r ?? null;
}

/** Makes the patient known (is_unknown false) and writes the new details, at `version`. 0 rows = changed since read. */
export async function identify(tx, { id, version, data }) {
  const write = { ...data };
  if (write.birthDate !== undefined) write.birthDate = toDbDate(write.birthDate);
  const { count } = await tx.patient.updateMany({
    where: { id, version, status: "ACTIVE", isUnknown: true },
    data: { ...write, isUnknown: false, version: { increment: 1 } },
  });
  return count;
}
