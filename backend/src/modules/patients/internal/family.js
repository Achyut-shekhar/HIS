// The family of a patient record (slice 15, PM5): the survivor and every record merged into it. History is read through the family:
// a merged record keeps what was written for it (visits, results, charges) and the survivor's page shows all of it. `merged_into_id` never
// forms a chain (the database refuses one), so the family is one level deep. The SQL twin is patient_family_ids(uuid).
//
//   `WHERE x.patient_id = ANY(patient_family_ids(${id}::uuid))`   in a query (either record's id gives the same family)
//   familyIds(db, id)   the same list in JS, for an id that is not in a query
//   rootOf(db, id)      the record that stays: the survivor of a merged record, or the record itself ({ id, status, mergedIntoId } or null)
//
// Only reads; `db` is a transaction or the client.

/** The ids of the family of `id` (the survivor first when it is known), or [] for an unknown id. */
export async function familyIds(db, id) {
  const [row] = await db.$queryRaw`SELECT patient_family_ids(${id}::uuid)::text[] AS ids`;
  return row?.ids ?? [];
}

/** { id: the record's survivor (itself when it is not merged), status, mergedIntoId } for patient `id`, or null. */
export async function rootOf(db, id) {
  const [row] = await db.$queryRaw`
    SELECT coalesce(p.merged_into_id, p.id)::text AS id, p.status::text AS status, p.merged_into_id::text AS "mergedIntoId"
      FROM patient p WHERE p.id = ${id}::uuid`;
  return row ?? null;
}
