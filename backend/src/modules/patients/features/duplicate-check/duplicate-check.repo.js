// Candidate retrieval for the duplicate check (§4.2), inside the caller's
// transaction. Three paths, merged by id in the service:
//   1. name: trigram match on the stored name key (GIN index), within a birth window
//   2. mobile: the same number, any age (families share phones; the scorer sorts it out)
//   3. old hospital number: the same active LEGACY_MRN, any status
// An unknown emergency patient (is_unknown, slice 14) is never a candidate: a stranger is not matched to one by accident.
// Name keys come from SQL (his_name_key), never from code: one fold
// implementation for the stored key and the query key. Every value is bound
// as a parameter by the tagged templates; there is no unsafe raw SQL here.
import { Prisma } from "@prisma/client";

/** pg_trgm's similarity threshold for the name path (the % operator). */
export const NAME_SIMILARITY_THRESHOLD = "0.3";
export const NAME_PATH_LIMIT = 200;
export const MOBILE_PATH_LIMIT = 50;
export const IDENTIFIER_PATH_LIMIT = 10;

/** { key, relKey } for a name and an optional relative's name (relKey null without one). */
export async function nameKeys(tx, fullName, relativeName) {
  const [row] = await tx.$queryRaw`
    SELECT his_name_key(${fullName}::text) AS key, his_name_key(${relativeName ?? null}::text) AS rel_key`;
  return { key: row.key, relKey: row.rel_key };
}

/** Sets the name path's threshold for this transaction only. */
export async function useNameThreshold(tx) {
  await tx.$executeRaw`SELECT set_config('pg_trgm.similarity_threshold', ${NAME_SIMILARITY_THRESHOLD}, true)`;
}

// What the scorer needs of a stored patient, and its similarities to the query keys.
const columns = (key, relKey) => Prisma.sql`
  p.id::text AS id, p.uhid, p.status::text AS status, p.sex::text AS sex,
  p.birth_date::text AS birth_date, p.birth_date_estimated, p.mobile, p.pin_code,
  similarity(p.name_key, ${key}::text) AS name_similarity,
  CASE WHEN ${relKey}::text IS NULL OR p.relative_name IS NULL THEN NULL
       ELSE similarity(his_name_key(p.relative_name), ${relKey}::text) END AS relative_similarity`;

const notExcluded = (excludeId) => Prisma.sql`p.id IS DISTINCT FROM ${excludeId ?? null}::uuid`;

/** Path 1: ACTIVE patients whose name key is trigram-similar, born within [lo, hi]. */
export function byName(tx, { key, relKey, lo, hi, excludeId }) {
  return tx.$queryRaw`
    SELECT ${columns(key, relKey)}
      FROM patient p
     WHERE p.status = 'ACTIVE' AND NOT p.is_unknown AND p.name_key % ${key}::text
       AND p.birth_date BETWEEN ${lo}::date AND ${hi}::date
       AND ${notExcluded(excludeId)}
     ORDER BY name_similarity DESC, p.uhid
     LIMIT ${NAME_PATH_LIMIT}::int`;
}

/** Path 2: ACTIVE patients with this mobile, at any age. */
export function byMobile(tx, { mobile, key, relKey, excludeId }) {
  return tx.$queryRaw`
    SELECT ${columns(key, relKey)}
      FROM patient p
     WHERE p.status = 'ACTIVE' AND NOT p.is_unknown AND p.mobile = ${mobile}::bpchar
       AND ${notExcluded(excludeId)}
     ORDER BY p.uhid
     LIMIT ${MOBILE_PATH_LIMIT}::int`;
}

/** Path 3: ACTIVE patients holding this active old hospital number (a MERGED record is never offered: its numbers moved to its survivor). */
export function byLegacyMrn(tx, { legacyMrn, key, relKey, excludeId }) {
  return tx.$queryRaw`
    SELECT ${columns(key, relKey)}
      FROM patient_identifier i
      JOIN patient p ON p.id = i.patient_id
     WHERE i.kind = 'LEGACY_MRN' AND i.value = ${legacyMrn} AND i.revoked_at IS NULL AND p.status = 'ACTIVE' AND NOT p.is_unknown
       AND ${notExcluded(excludeId)}
     ORDER BY p.uhid
     LIMIT ${IDENTIFIER_PATH_LIMIT}::int`;
}
