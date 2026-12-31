// The formulary masters' reads and writes (drug_generic, drug_item, vendor, dose_rule_set, dose_rule). The writers are
// the approval's apply only. Decimals are read as text. The database is the backstop: his_app may update only the
// columns M3 lets change (grants), and a dose rule set is written whole (HIS15, HIS20).
import { Prisma } from "@prisma/client";
import { formatMilli } from "@his/shared/contracts/masters";
import { toMilli } from "@his/shared/prescription-rules";

const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
const MAX_SEARCH_WORDS = 6;

/** A numeric(10,3) read as text ("500.000") as the canonical dose string ("500"). */
export const canonDose = (text) => {
  const milli = toMilli(String(text));
  return milli === null ? String(text) : formatMilli(milli);
};

const ITEM_COLUMNS = Prisma.sql`
  i.id::text AS id, i.code, g.id::text AS "genericId", g.name AS "genericName", i.brand_name AS "brandName", i.form::text AS form, i.strength,
  i.dose_unit::text AS "doseUnit", i.default_route::text AS "defaultRoute", i.schedule::text AS schedule, i.in_formulary AS "inFormulary", i.active,
  i.kind, i.unit_word AS "unitWord", i.serial_tracked AS "serialTracked"`;

const wordSql = (q, columns) => {
  const words = q === null ? [] : q.split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS);
  if (words.length === 0) return Prisma.empty;
  const each = words.map((word) => {
    const w = escapeLike(word);
    return Prisma.sql`(${Prisma.join(
      columns.map((c) => Prisma.sql`${c} ILIKE '%' || ${w} || '%' ESCAPE '\\'`),
      " OR ",
    )})`;
  });
  return Prisma.sql`AND ${Prisma.join(each, " AND ")}`;
};

/** Items (also inactive ones when asked), a page of limit rows from offset. */
export function searchItems(db, { q, includeInactive, offset, limit }) {
  const text = wordSql(q, [Prisma.sql`i.code`, Prisma.sql`coalesce(g.name, '')`, Prisma.sql`coalesce(i.brand_name, '')`, Prisma.sql`coalesce(i.strength, '')`, Prisma.sql`coalesce(i.form::text, '')`]);
  // Every kind of stock item: a CONSUMABLE or IMPLANT has no generic (the left join), its name is its brand_name (slice 22, O2).
  return db.$queryRaw`
    SELECT ${ITEM_COLUMNS} FROM drug_item i LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE (${includeInactive} OR i.active) ${text}
     ORDER BY coalesce(g.name, i.brand_name), i.strength, i.code OFFSET ${offset} LIMIT ${limit}`;
}

export async function itemById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${ITEM_COLUMNS} FROM drug_item i LEFT JOIN drug_generic g ON g.id = i.generic_id WHERE i.id = ${id}::uuid`;
  return row ?? null;
}

export async function lockItem(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${ITEM_COLUMNS} FROM drug_item i LEFT JOIN drug_generic g ON g.id = i.generic_id WHERE i.id = ${id}::uuid FOR UPDATE OF i`;
  return row ?? null;
}

const GENERIC_COLUMNS = Prisma.sql`
  g.id::text AS id, g.name, g.allergy_terms AS "allergyTerms", g.active, g.high_alert AS "highAlert", g.essential,
  (SELECT count(*)::int FROM drug_item i WHERE i.generic_id = g.id) AS "itemCount",
  (SELECT count(*)::int FROM drug_item i WHERE i.generic_id = g.id AND i.active) AS "activeItemCount"`;

export function searchGenerics(db, { q, includeInactive, offset, limit }) {
  const text = wordSql(q, [Prisma.sql`g.name`, Prisma.sql`array_to_string(g.allergy_terms, ' ')`]);
  return db.$queryRaw`
    SELECT ${GENERIC_COLUMNS} FROM drug_generic g WHERE (${includeInactive} OR g.active) ${text} ORDER BY g.name OFFSET ${offset} LIMIT ${limit}`;
}

export async function genericById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${GENERIC_COLUMNS} FROM drug_generic g WHERE g.id = ${id}::uuid`;
  return row ?? null;
}

export async function lockGeneric(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${GENERIC_COLUMNS} FROM drug_generic g WHERE g.id = ${id}::uuid FOR UPDATE OF g`;
  return row ?? null;
}

export function itemsOfGeneric(db, genericId) {
  return db.$queryRaw`SELECT ${ITEM_COLUMNS} FROM drug_item i JOIN drug_generic g ON g.id = i.generic_id WHERE g.id = ${genericId}::uuid ORDER BY i.strength, i.code`;
}

export async function genericByName(db, name) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, name FROM drug_generic WHERE lower(name) = lower(${name})`;
  return row ?? null;
}

export async function itemByCode(db, code) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM drug_item WHERE code = ${code}`;
  return row ?? null;
}

export async function activeItemCount(db, genericId) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM drug_item WHERE generic_id = ${genericId}::uuid AND active`;
  return row.n;
}

const VENDOR_COLUMNS = Prisma.sql`v.id::text AS id, v.name, v.gstin, v.active`;

export function searchVendors(db, { q, includeInactive, offset, limit }) {
  const text = wordSql(q, [Prisma.sql`v.name`, Prisma.sql`coalesce(v.gstin, '')`]);
  return db.$queryRaw`SELECT ${VENDOR_COLUMNS} FROM vendor v WHERE (${includeInactive} OR v.active) ${text} ORDER BY v.name, v.id OFFSET ${offset} LIMIT ${limit}`;
}

export async function vendorById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${VENDOR_COLUMNS} FROM vendor v WHERE v.id = ${id}::uuid`;
  return row ?? null;
}

export async function lockVendor(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${VENDOR_COLUMNS} FROM vendor v WHERE v.id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

export async function vendorByName(db, name) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM vendor WHERE lower(name) = lower(${name})`;
  return row ?? null;
}

// ---- Dose rules
/** The newest dose rule set: { id, version, status, effectiveFrom, note } or null. */
export async function newestRuleSet(db) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, version, status::text AS status, effective_from::text AS "effectiveFrom", note FROM dose_rule_set ORDER BY version DESC LIMIT 1`;
  return row ?? null;
}

export async function ruleSetByVersion(db, version) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, version, status::text AS status, effective_from::text AS "effectiveFrom", note FROM dose_rule_set WHERE version = ${version}`;
  return row ?? null;
}

/** The set's rules as { genericId, genericName, route, doseUnit, minSingle, maxSingle, maxDaily } (canonical dose strings), by generic name, route, unit. */
export async function rulesOfSet(db, setId) {
  const rows = await db.$queryRaw`
    SELECT r.generic_id::text AS "genericId", g.name AS "genericName", r.route::text AS route, r.dose_unit::text AS "doseUnit",
           r.min_single::text AS "minSingle", r.max_single::text AS "maxSingle", r.max_daily::text AS "maxDaily"
      FROM dose_rule r JOIN drug_generic g ON g.id = r.generic_id
     WHERE r.rule_set_id = ${setId}::uuid ORDER BY g.name, r.route::text, r.dose_unit::text`;
  return rows.map((r) => ({ ...r, minSingle: canonDose(r.minSingle), maxSingle: canonDose(r.maxSingle), maxDaily: canonDose(r.maxDaily) }));
}

/** Which of these generic ids exist and are active (a Set). */
export async function activeGenericIds(db, ids) {
  if (ids.length === 0) return new Set();
  const rows = await db.$queryRaw`SELECT id::text AS id FROM drug_generic WHERE id = ANY(${ids}::uuid[]) AND active`;
  return new Set(rows.map((r) => r.id));
}

// ---- Writers (the approval's apply, in the approver's transaction)
export async function insertGeneric(tx, { name, allergyTerms, highAlert = false, essential = false }) {
  const [row] = await tx.$queryRaw`INSERT INTO drug_generic (name, allergy_terms, high_alert, essential) VALUES (${name}, ${allergyTerms}::text[], ${highAlert === true}, ${essential === true}) RETURNING id::text AS id`;
  return row.id;
}

/** highAlert and essential null or undefined leave the flag as it is. */
export async function updateGeneric(tx, { id, allergyTerms, active, highAlert = null, essential = null }) {
  await tx.$executeRaw`UPDATE drug_generic SET allergy_terms = ${allergyTerms}::text[], active = ${active}, high_alert = coalesce(${highAlert}::boolean, high_alert), essential = coalesce(${essential}::boolean, essential) WHERE id = ${id}::uuid`;
}

export async function insertItem(tx, c) {
  const [row] = await tx.$queryRaw`
    INSERT INTO drug_item (code, generic_id, brand_name, form, strength, dose_unit, default_route, schedule, in_formulary)
    VALUES (${c.code}, ${c.genericId}::uuid, ${c.brandName}, ${c.form}::pharmacy_drug_form, ${c.strength}, ${c.doseUnit}::pharmacy_dose_unit,
            ${c.defaultRoute}::pharmacy_route, ${c.schedule}::pharmacy_schedule, ${c.inFormulary}) RETURNING id::text AS id`;
  return row.id;
}

/** A consumable or an implant (slice 22, O2): the name is brand_name; an implant is serial tracked; in_formulary is true (the formulary search is drug-only). */
export async function insertStockItem(tx, c) {
  const [row] = await tx.$queryRaw`
    INSERT INTO drug_item (code, kind, brand_name, unit_word, serial_tracked, in_formulary)
    VALUES (${c.code}, ${c.kind}, ${c.name}, ${c.unitWord}, ${c.kind === "IMPLANT"}, true) RETURNING id::text AS id`;
  return row.id;
}

export async function updateStockItem(tx, c) {
  await tx.$executeRaw`UPDATE drug_item SET brand_name = ${c.name}, active = ${c.active} WHERE id = ${c.itemId}::uuid`;
}

export async function updateItem(tx, c) {
  await tx.$executeRaw`
    UPDATE drug_item SET brand_name = ${c.brandName}, default_route = ${c.defaultRoute}::pharmacy_route, schedule = ${c.schedule}::pharmacy_schedule,
           in_formulary = ${c.inFormulary}, active = ${c.active} WHERE id = ${c.itemId}::uuid`;
}

export async function insertVendor(tx, { name, gstin }) {
  const [row] = await tx.$queryRaw`INSERT INTO vendor (name, gstin) VALUES (${name}, ${gstin}) RETURNING id::text AS id`;
  return row.id;
}

export async function updateVendor(tx, { id, active }) {
  await tx.$executeRaw`UPDATE vendor SET active = ${active} WHERE id = ${id}::uuid`;
}

/** Writes the next dose rule set (APPROVED, naming its request) with `rules`; its id. */
export async function insertApprovedRuleSet(tx, { version, effectiveFrom, note, approvalRequestId, rules }) {
  const [{ id }] = await tx.$queryRaw`
    INSERT INTO dose_rule_set (version, status, effective_from, note, approval_request_id)
    VALUES (${version}, 'APPROVED', ${effectiveFrom}::date, ${note}, ${approvalRequestId}::uuid) RETURNING id::text AS id`;
  for (const r of rules) {
    await tx.$executeRaw`
      INSERT INTO dose_rule (rule_set_id, generic_id, route, dose_unit, min_single, max_single, max_daily)
      VALUES (${id}::uuid, ${r.genericId}::uuid, ${r.route}::pharmacy_route, ${r.doseUnit}::pharmacy_dose_unit,
              ${r.minSingle}::numeric, ${r.maxSingle}::numeric, ${r.maxDaily}::numeric)`;
  }
  return id;
}
