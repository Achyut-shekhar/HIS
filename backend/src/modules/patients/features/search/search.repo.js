// Search queries (§5.1), inside the caller's transaction. Each returns the ids
// of the matching patients, in display order, at most SEARCH_FETCH of them
// (one more than is shown, so the caller can tell the list was cut short).
// Display rows are loaded afterwards (internal/patient-view.js).
//
// Every value is bound as a parameter by the tagged templates; there is no
// unsafe raw SQL here. Fixed-width columns are compared as bpchar, so their
// indexes are used. Name keys come from SQL (his_name_key), never from code.
import { Prisma } from "@prisma/client";

/** Rows shown per search. */
export const SEARCH_LIMIT = 20;
/** Rows fetched: one more than shown, to know whether the list was truncated. */
export const SEARCH_FETCH = SEARCH_LIMIT + 1;
/** pg_trgm's word-similarity threshold for the name search (the <% operator). */
export const WORD_SIMILARITY_THRESHOLD = "0.5";

// A hit is { id, foundByMergedUhid }: the record shown, and the merged record's UHID when that is what was typed (PM5).
const hits = (rows) => rows.map((r) => ({ id: r.id, foundByMergedUhid: r.foundByMergedUhid ?? null }));
const ids = (rows) => rows.map((r) => ({ id: r.id, foundByMergedUhid: null }));

/** The patient with this UHID; a merged record's number finds its survivor, marked with the number typed. */
export async function byUhid(tx, uhid) {
  return hits(await tx.$queryRaw`
    SELECT coalesce(p.merged_into_id, p.id)::text AS id, CASE WHEN p.status = 'MERGED' THEN p.uhid END AS "foundByMergedUhid"
      FROM patient p
     WHERE p.uhid = ${uhid}::bpchar
     LIMIT ${SEARCH_FETCH}::int`);
}

/** Patients holding this active old hospital number (a merged record's holder is shown as its survivor). */
export async function byLegacyMrn(tx, legacyMrn) {
  return hits(await tx.$queryRaw`
    SELECT DISTINCT ON (coalesce(p.merged_into_id, p.id)) coalesce(p.merged_into_id, p.id)::text AS id, CASE WHEN p.status = 'MERGED' THEN p.uhid END AS "foundByMergedUhid"
      FROM patient_identifier i
      JOIN patient p ON p.id = i.patient_id
     WHERE i.kind = 'LEGACY_MRN' AND i.value = ${legacyMrn} AND i.revoked_at IS NULL
     ORDER BY coalesce(p.merged_into_id, p.id), p.uhid
     LIMIT ${SEARCH_FETCH}::int`);
}

/** ACTIVE patients with this mobile (a family shares one), by name. */
export async function byMobile(tx, mobile) {
  return ids(await tx.$queryRaw`
    SELECT p.id::text AS id
      FROM patient p
     WHERE p.status = 'ACTIVE' AND p.mobile = ${mobile}::bpchar
     ORDER BY p.full_name, p.uhid
     LIMIT ${SEARCH_FETCH}::int`);
}

/** The name key of a typed name: '' when nothing is left to match on (only titles, say). */
export async function nameKey(tx, name) {
  const [row] = await tx.$queryRaw`SELECT his_name_key(${name}::text) AS key`;
  return row.key;
}

/**
 * ACTIVE patients whose name key contains words like those of `key` (the GIN
 * index serves <%), born within [lo, hi], of `sex` when given; best match first.
 */
export async function byName(tx, { key, lo, hi, sex = null }) {
  await tx.$executeRaw`SELECT set_config('pg_trgm.word_similarity_threshold', ${WORD_SIMILARITY_THRESHOLD}, true)`;
  const sexFilter = sex === null ? Prisma.empty : Prisma.sql`AND p.sex = ${sex}::patient_sex`;
  return ids(await tx.$queryRaw`
    SELECT p.id::text AS id
      FROM patient p
     WHERE p.status = 'ACTIVE' AND ${key}::text <% p.name_key
       AND p.birth_date BETWEEN ${lo}::date AND ${hi}::date
       ${sexFilter}
     ORDER BY word_similarity(${key}::text, p.name_key) DESC, similarity(p.name_key, ${key}::text) DESC, p.uhid
     LIMIT ${SEARCH_FETCH}::int`);
}
