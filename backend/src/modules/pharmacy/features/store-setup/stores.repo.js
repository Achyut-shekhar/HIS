// Stores, the item master and the vendors as the stores screens look them up (slice 29, E1). Read-only.
import { Prisma } from "@prisma/client";

const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
const MAX_SEARCH_WORDS = 6;

/** Every store with its kind and the unit it sits on. */
export function allStores(db) {
  return db.$queryRaw`
    SELECT s.id::text AS id, s.code, s.name, s.kind::text AS kind, s.active,
           u.id::text AS "unitId", u.code AS "unitCode", u.name AS "unitName"
      FROM pharmacy_store s LEFT JOIN unit u ON u.id = s.unit_id
     ORDER BY CASE s.kind WHEN 'MAIN' THEN 1 WHEN 'PHARMACY' THEN 2 WHEN 'OT' THEN 3 ELSE 4 END, s.name, s.id`;
}

/** The active store with this code: { id, code, name, kind, unitId } or null. */
export async function storeByCode(db, code) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, code, name, kind::text AS kind, unit_id::text AS "unitId" FROM pharmacy_store WHERE code = ${code} AND active`;
  return row ?? null;
}

const wordMatches = (q) => {
  const words = q === null || q === undefined ? [] : q.split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS);
  const parts = words.map((word) => {
    const w = escapeLike(word);
    return Prisma.sql`(i.code LIKE upper(${w}) || '%' ESCAPE '\\' OR g.name ILIKE '%' || ${w} || '%' ESCAPE '\\' OR i.brand_name ILIKE '%' || ${w} || '%' ESCAPE '\\' OR i.strength ILIKE '%' || ${w} || '%' ESCAPE '\\')`;
  });
  return parts.length === 0 ? Prisma.empty : Prisma.sql`AND ${Prisma.join(parts, " AND ")}`;
};

const ITEM_COLUMNS = Prisma.sql`
  i.id::text AS id, i.code, trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength)) AS name, i.kind,
  coalesce(g.essential, false) AS essential, i.in_formulary AS "inFormulary", coalesce(i.unit_word, lower(i.form::text), 'unit') AS "unitWord"`;

/** Active items of the item master (any kind), by name, at most `limit`: [{ id, code, name, kind, essential, inFormulary, unitWord }]. */
export function searchItems(db, { q, kind, limit }) {
  const kindSql = kind ? Prisma.sql`AND i.kind = ${kind}` : Prisma.empty;
  return db.$queryRaw`
    SELECT ${ITEM_COLUMNS} FROM drug_item i LEFT JOIN drug_generic g ON g.id = i.generic_id
     WHERE i.active ${kindSql} ${wordMatches(q)}
     ORDER BY name, i.code LIMIT ${limit}`;
}

/** Active DRUG items that are not in the formulary (their generic active), by name, at most `limit`. */
export function searchNonFormulary(db, { q, limit }) {
  return db.$queryRaw`
    SELECT ${ITEM_COLUMNS} FROM drug_item i JOIN drug_generic g ON g.id = i.generic_id
     WHERE i.active AND i.kind = 'DRUG' AND NOT i.in_formulary AND g.active ${wordMatches(q)}
     ORDER BY name, i.code LIMIT ${limit}`;
}

/** Active vendors by name, at most `limit`. */
export function searchVendors(db, { q, limit }) {
  const text = q === null || q === undefined ? Prisma.empty : Prisma.sql`AND name ILIKE '%' || ${escapeLike(q.trim())} || '%' ESCAPE '\\'`;
  return db.$queryRaw`SELECT id::text AS id, name FROM vendor WHERE active ${text} ORDER BY name, id LIMIT ${limit}`;
}

/** One item: { id, code, name, kind, active, inFormulary, essential, packable } or null. */
export async function itemById(db, id) {
  const [row] = await db.$queryRaw`
    SELECT i.id::text AS id, i.code, trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength)) AS name, i.kind, i.active, i.in_formulary AS "inFormulary",
           coalesce(g.essential, false) AS essential
      FROM drug_item i LEFT JOIN drug_generic g ON g.id = i.generic_id WHERE i.id = ${id}::uuid`;
  return row ?? null;
}

/** One vendor: { id, name, active } or null. */
export async function vendorById(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, name, active FROM vendor WHERE id = ${id}::uuid`;
  return row ?? null;
}
