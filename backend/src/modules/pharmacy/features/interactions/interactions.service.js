// The interaction master (slice 20, M3.2), read for the inpatient order checks. Versioned like the dose rules: the newest set is the
// one an order is checked against. his_app only reads it; the set is written by the owner (the migration) and drug_interaction_seed_v1().
import { Prisma } from "@prisma/client";

/** The interaction set an order is checked against (the newest): { id, version, status }, or null when none exists. */
export async function currentInteractionSet(db) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, version, status::text AS status FROM drug_interaction_set ORDER BY version DESC LIMIT 1`;
  return row ?? null;
}

/** The pairs of a set as the shared rule takes them: [{ id, genericAId, genericBId, severity, advice }]. */
export function interactionPairs(db, setId) {
  return db.$queryRaw`
    SELECT id::text AS id, generic_a_id::text AS "genericAId", generic_b_id::text AS "genericBId", severity::text AS severity, advice
      FROM drug_interaction WHERE set_id = ${setId}::uuid ORDER BY id`;
}

/** The pairs of a set that involve any of these generics (for a pharmacist's screen), the same shape. */
export function interactionPairsOf(db, setId, genericIds) {
  if (genericIds.length === 0) return [];
  return db.$queryRaw(Prisma.sql`
    SELECT id::text AS id, generic_a_id::text AS "genericAId", generic_b_id::text AS "genericBId", severity::text AS severity, advice
      FROM drug_interaction WHERE set_id = ${setId}::uuid AND (generic_a_id = ANY(${genericIds}::uuid[]) OR generic_b_id = ANY(${genericIds}::uuid[])) ORDER BY id`);
}
