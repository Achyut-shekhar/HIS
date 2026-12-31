// The formulary and the dose rules (tables drug_generic, drug_item,
// dose_rule_set, dose_rule). Decimals are read as text, never as floats.
import { Prisma } from "@prisma/client";

const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

const ITEM_COLUMNS = Prisma.sql`
  i.id::text AS id, i.code, g.name, g.name AS "genericName", i.brand_name AS "brandName", i.form::text AS form, i.strength,
  i.dose_unit::text AS "doseUnit", i.default_route::text AS "defaultRoute", i.schedule::text AS schedule`;

/** At most this many words of a search count (the rest are ignored). */
const MAX_SEARCH_WORDS = 6;

/**
 * Active formulary items matching `q`, by name, at most `limit`. Each word of `q` must match the item's code (a
 * prefix), its generic name, its brand, its strength or its form, so "paracetamol 500" finds the 500 mg tablet
 * (the screens promise this: "type a drug name, strength or form").
 */
const textClause = (q) => {
  const words = q === null ? [] : q.split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS);
  const wordMatches = words.map((word) => {
    const w = escapeLike(word);
    return Prisma.sql`(i.code LIKE upper(${w}) || '%' ESCAPE '\\' OR g.name ILIKE '%' || ${w} || '%' ESCAPE '\\' OR i.brand_name ILIKE '%' || ${w} || '%' ESCAPE '\\' OR i.strength ILIKE '%' || ${w} || '%' ESCAPE '\\' OR i.form::text ILIKE '%' || ${w} || '%' ESCAPE '\\')`;
  });
  return wordMatches.length === 0 ? Prisma.empty : Prisma.sql`AND ${Prisma.join(wordMatches, " AND ")}`;
};

/**
 * The medicines outside the formulary that have an approved, unexpired non-formulary use for this patient and encounter (slice 29, E2) and match `q`, by name: what the prescriber's
 * search adds to the formulary, each marked nonFormularyApproved.
 */
export async function searchApprovedNonFormulary(db, { q, patientId, encounterId, limit }) {
  const rows = await db.$queryRaw`
    SELECT ${ITEM_COLUMNS}
      FROM drug_item i JOIN drug_generic g ON g.id = i.generic_id
     WHERE i.kind = 'DRUG' AND i.active AND g.active AND NOT i.in_formulary AND pharmacy_non_formulary_valid(${patientId}::uuid, i.id, ${encounterId}::uuid) ${textClause(q)}
     ORDER BY g.name, i.strength, i.code LIMIT ${limit}`;
  return rows.map((r) => ({ ...r, nonFormularyApproved: true }));
}

export function searchItems(db, { q, limit }) {
  const text = textClause(q);
  return db.$queryRaw`
    SELECT ${ITEM_COLUMNS}
      FROM drug_item i JOIN drug_generic g ON g.id = i.generic_id
     WHERE i.kind = 'DRUG' AND i.active AND i.in_formulary AND g.active ${text}
     ORDER BY g.name, i.strength, i.code
     LIMIT ${limit}`;
}

/**
 * The active formulary items among `ids`, with their generic's allergy terms. With `patientId` and `encounterId` (the encounter being prescribed for) an item that is not in the formulary
 * also counts when an approved, unexpired non-formulary use of it exists for that patient and encounter (slice 29, E2); the same test as the database's guards.
 */
export function itemsByIds(db, ids, { patientId = null, encounterId = null } = {}) {
  const approved = patientId !== null && encounterId !== null ? Prisma.sql`OR pharmacy_non_formulary_valid(${patientId}::uuid, i.id, ${encounterId}::uuid)` : Prisma.empty;
  return db.$queryRaw`
    SELECT ${ITEM_COLUMNS}, g.id::text AS "genericId", g.allergy_terms AS "allergyTerms", g.high_alert AS "highAlert"
      FROM drug_item i JOIN drug_generic g ON g.id = i.generic_id
     WHERE i.id = ANY(${ids}::uuid[]) AND i.kind = 'DRUG' AND i.active AND (i.in_formulary ${approved}) AND g.active`;
}

/** Which of these ids are active medicines (an active generic) that are in the item master but not in the formulary: slice 29, E2. */
export async function nonFormularyIds(db, ids) {
  if (ids.length === 0) return [];
  const rows = await db.$queryRaw`
    SELECT i.id::text AS id FROM drug_item i JOIN drug_generic g ON g.id = i.generic_id WHERE i.id = ANY(${ids}::uuid[]) AND i.kind = 'DRUG' AND i.active AND NOT i.in_formulary AND g.active`;
  return rows.map((r) => r.id);
}

/** Which of these ids are items that are not drugs (a consumable or an implant): slice 22, O2. */
export async function nonDrugIds(db, ids) {
  if (ids.length === 0) return [];
  const rows = await db.$queryRaw`SELECT id::text AS id FROM drug_item WHERE id = ANY(${ids}::uuid[]) AND kind <> 'DRUG'`;
  return rows.map((r) => r.id);
}

/** The newest dose rule set: { id, version, status }, or null. */
export async function newestRuleSet(db) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, version, status::text AS status FROM dose_rule_set ORDER BY version DESC LIMIT 1`;
  return row ?? null;
}

/** The set's rules for these { genericId, route, doseUnit } keys: rows with the limits as text. */
export function rulesFor(db, ruleSetId, keys) {
  if (keys.length === 0) return [];
  return db.$queryRaw`
    SELECT r.id::text AS id, r.generic_id::text AS "genericId", r.route::text AS route, r.dose_unit::text AS "doseUnit",
           r.min_single::text AS "minSingle", r.max_single::text AS "maxSingle", r.max_daily::text AS "maxDaily"
      FROM dose_rule r
     WHERE r.rule_set_id = ${ruleSetId}::uuid AND r.generic_id = ANY(${keys.map((k) => k.genericId)}::uuid[])`;
}
