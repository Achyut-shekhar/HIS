// Catalogue reads: services and departments. Every value is bound as a
// parameter by the tagged templates; there is no unsafe raw SQL here. Money
// comes back as text (amount_paise::text) for fromDbPaise.
import { Prisma } from "@prisma/client";

const SERVICE = Prisma.sql`
  s.id::text AS id, s.code, s.name, s.category::text AS category, s.doctor_pricing AS "doctorPricing", s.active,
  d.id::text AS "departmentId", d.code AS "departmentCode", d.name AS "departmentName"`;

/** LIKE's special characters (%, _ and the escape character \) escaped, so typed text matches only itself. */
export function escapeLike(text) {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * One page of services by code (byte order, the same for the cursor), after `afterCode` when given, at most `limit`
 * rows: matching `q` (a code prefix, or the name containing it, case
 * ignored; the trigram index serves the ILIKE) and `category` when given,
 * each with the generic CASH price in force on `today` (text, or null).
 */
export function searchServices(db, { q = null, category = null, afterCode = null, today, limit }) {
  const text = q === null ? Prisma.empty : Prisma.sql`AND (s.code LIKE upper(${escapeLike(q)}) || '%' ESCAPE '\\' OR s.name ILIKE '%' || ${escapeLike(q)} || '%' ESCAPE '\\')`;
  const cat = category === null ? Prisma.empty : Prisma.sql`AND s.category = ${category}::billing_service_category`;
  const after = afterCode === null ? Prisma.empty : Prisma.sql`AND s.code COLLATE "C" > ${afterCode}`;
  return db.$queryRaw`
    SELECT ${SERVICE}, cash.amount_paise::text AS "cashTodayPaise"
      FROM billable_service s
      LEFT JOIN department d ON d.id = s.department_id
      LEFT JOIN LATERAL (
        SELECT t.amount_paise FROM tariff t
         WHERE t.price_list_id = (SELECT p.id FROM price_list p WHERE p.payer_type = 'CASH')
           AND t.service_id = s.id AND t.doctor_id IS NULL
           AND t.valid_from <= ${today}::date AND (t.valid_to IS NULL OR t.valid_to > ${today}::date)
         LIMIT 1) cash ON true
     WHERE true ${text} ${cat} ${after}
     ORDER BY s.code COLLATE "C"
     LIMIT ${limit}::int`;
}

/** One service row (as searchServices, without the price), or null. */
export async function findService(db, id) {
  const [row] = await db.$queryRaw`
    SELECT ${SERVICE} FROM billable_service s LEFT JOIN department d ON d.id = s.department_id WHERE s.id = ${id}::uuid`;
  return row ?? null;
}

/** Active departments by name: [{ id, code, name }]. */
export function activeDepartments(db) {
  return db.$queryRaw`SELECT id::text AS id, code, name FROM department WHERE active ORDER BY name, code`;
}
