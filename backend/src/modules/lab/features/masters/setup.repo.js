// The lab test setup as the masters screens read and write it (tables lab_test_definition, lab_test_parameter, lab_range_set,
// lab_range, lab_parameter_rule). Decimals are read as text and shown without trailing zeros. The writers are the approval's
// apply only; the guards HIS18 (frozen sets) and HIS20 (an approved set names its approval) are the backstop.
import { Prisma } from "@prisma/client";
import { decimal } from "../../internal/lab-common.js";

const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** One page of the Laboratory investigations with their setup state. */
export function searchSetups(db, { q, state, offset, limit }) {
  const words = q === null ? [] : q.split(/\s+/).filter(Boolean).slice(0, 6);
  const text = words.length === 0
    ? Prisma.empty
    : Prisma.sql`AND ${Prisma.join(words.map((w) => Prisma.sql`(s.code ILIKE '%' || ${escapeLike(w)} || '%' ESCAPE '\\' OR s.name ILIKE '%' || ${escapeLike(w)} || '%' ESCAPE '\\')`), " AND ")}`;
  const stateSql = state === null ? Prisma.empty : Prisma.sql`WHERE x.state = ${state}`;
  return db.$queryRaw`
    SELECT * FROM (
      SELECT s.id::text AS "serviceId", s.code, s.name, d.container::text AS container, d.needs_pathologist AS "needsPathologist",
             cur.version, cur.status::text AS status,
             CASE WHEN d.id IS NULL THEN NULL ELSE (SELECT count(*)::int FROM lab_test_parameter p WHERE p.definition_id = d.id) END AS "parameterCount",
             CASE WHEN d.id IS NOT NULL THEN cur.status::text
                  WHEN EXISTS (SELECT 1 FROM master_change c JOIN approval_request r ON r.subject_id = c.id
                                WHERE c.kind = 'lab.test_setup_change' AND r.kind = c.kind AND r.status = 'PENDING'
                                  AND c.op = 'DEFINITION_CREATE' AND c.target_id = s.id) THEN 'WAITING'
                  ELSE 'NOT_SET_UP' END AS state
        FROM billable_service s
        JOIN department dept ON dept.id = s.department_id AND dept.code = 'LABORATORY'
        LEFT JOIN lab_test_definition d ON d.service_id = s.id
        LEFT JOIN LATERAL (SELECT rs.version, rs.status FROM lab_range_set rs WHERE rs.definition_id = d.id ORDER BY rs.version DESC LIMIT 1) cur ON true
       WHERE s.active AND s.category = 'INVESTIGATION' ${text}
    ) x ${stateSql}
    ORDER BY x.name, x.code OFFSET ${offset} LIMIT ${limit}`;
}

/** One Laboratory investigation (active or not) as the list shows it: the same shape as searchSetups, or null. */
export async function setupOfService(db, serviceId) {
  const [row] = await db.$queryRaw`
    SELECT x.* FROM (
      SELECT s.id::text AS "serviceId", s.code, s.name, d.container::text AS container, d.needs_pathologist AS "needsPathologist",
             cur.version, cur.status::text AS status,
             CASE WHEN d.id IS NULL THEN NULL ELSE (SELECT count(*)::int FROM lab_test_parameter p WHERE p.definition_id = d.id) END AS "parameterCount",
             CASE WHEN d.id IS NOT NULL THEN cur.status::text
                  WHEN EXISTS (SELECT 1 FROM master_change c JOIN approval_request r ON r.subject_id = c.id
                                WHERE c.kind = 'lab.test_setup_change' AND r.kind = c.kind AND r.status = 'PENDING'
                                  AND c.op = 'DEFINITION_CREATE' AND c.target_id = s.id) THEN 'WAITING'
                  ELSE 'NOT_SET_UP' END AS state
        FROM billable_service s
        JOIN department dept ON dept.id = s.department_id AND dept.code = 'LABORATORY'
        LEFT JOIN lab_test_definition d ON d.service_id = s.id
        LEFT JOIN LATERAL (SELECT rs.version, rs.status FROM lab_range_set rs WHERE rs.definition_id = d.id ORDER BY rs.version DESC LIMIT 1) cur ON true
       WHERE s.category = 'INVESTIGATION' AND s.id = ${serviceId}::uuid) x`;
  return row ?? null;
}

/** The service as a lab test can be defined for it: { id, code, name, active, eligible } or null. */
export async function serviceForSetup(db, serviceId) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.code, s.name, s.active, (s.category = 'INVESTIGATION' AND d.code = 'LABORATORY') AS eligible
      FROM billable_service s LEFT JOIN department d ON d.id = s.department_id WHERE s.id = ${serviceId}::uuid`;
  return row ?? null;
}

export async function definitionIdOfService(db, serviceId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM lab_test_definition WHERE service_id = ${serviceId}::uuid`;
  return row?.id ?? null;
}

/** The definition ids of these services: a Map from service id to definition id (services with none are absent). */
export async function definitionIdsOfServices(db, serviceIds) {
  if (serviceIds.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT service_id::text AS "serviceId", id::text AS id FROM lab_test_definition WHERE service_id = ANY(${serviceIds}::uuid[])`;
  return new Map(rows.map((x) => [x.serviceId, x.id]));
}

/** A definition with its service: { id, serviceId, code, name, container, needsPathologist } or null. */
export async function definitionById(db, id, { lock = false } = {}) {
  const [row] = await db.$queryRaw`
    SELECT d.id::text AS id, d.service_id::text AS "serviceId", s.code, s.name, d.container::text AS container, d.needs_pathologist AS "needsPathologist"
      FROM lab_test_definition d JOIN billable_service s ON s.id = d.service_id WHERE d.id = ${id}::uuid ${lock ? Prisma.sql`FOR UPDATE OF d` : Prisma.empty}`;
  return row ?? null;
}

export function parametersOf(db, definitionId) {
  return db.$queryRaw`
    SELECT id::text AS id, code, name, unit, kind::text AS kind, decimals, "position" AS position
      FROM lab_test_parameter WHERE definition_id = ${definitionId}::uuid ORDER BY "position"`;
}

export async function versionsOf(db, definitionId) {
  return db.$queryRaw`
    SELECT version, status::text AS status, effective_from::text AS "effectiveFrom", note, id::text AS id
      FROM lab_range_set WHERE definition_id = ${definitionId}::uuid ORDER BY version DESC`;
}

/** The ranges and rules of a set, by parameter code, as the contract shows them. */
export async function contentOfSet(db, setId) {
  const [ranges, rules] = await Promise.all([
    db.$queryRaw`
      SELECT p.code AS "parameterCode", r.sex::text AS sex, r.age_min_days AS "ageMinDays", r.age_max_days AS "ageMaxDays", r.low::text AS low, r.high::text AS high
        FROM lab_range r JOIN lab_test_parameter p ON p.id = r.parameter_id WHERE r.set_id = ${setId}::uuid ORDER BY p."position", r.age_min_days, r.sex::text`,
    db.$queryRaw`
      SELECT p.code AS "parameterCode", r.critical_low::text AS "criticalLow", r.critical_high::text AS "criticalHigh", r.delta_kind::text AS "deltaKind",
             r.delta_threshold::text AS "deltaThreshold", r.delta_window_days AS "deltaWindowDays"
        FROM lab_parameter_rule r JOIN lab_test_parameter p ON p.id = r.parameter_id WHERE r.set_id = ${setId}::uuid ORDER BY p."position"`,
  ]);
  return {
    ranges: ranges.map((r) => ({ ...r, low: decimal(r.low), high: decimal(r.high) })),
    rules: rules.map((r) => ({ ...r, criticalLow: decimal(r.criticalLow), criticalHigh: decimal(r.criticalHigh), deltaThreshold: decimal(r.deltaThreshold) })),
  };
}

// ---- Writers
export async function insertDefinition(tx, { serviceId, container, needsPathologist }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO lab_test_definition (service_id, container, needs_pathologist)
    VALUES (${serviceId}::uuid, ${container}::lab_container, ${needsPathologist}) RETURNING id::text AS id`;
  return row.id;
}

export async function updatePathologistFlag(tx, { definitionId, needsPathologist }) {
  await tx.$executeRaw`UPDATE lab_test_definition SET needs_pathologist = ${needsPathologist} WHERE id = ${definitionId}::uuid`;
}

/** Writes the parameters in the order given; a Map from code to id. */
export async function insertParameters(tx, definitionId, parameters) {
  const ids = new Map();
  let position = 0;
  for (const p of parameters) {
    position += 1;
    const [{ id }] = await tx.$queryRaw`
      INSERT INTO lab_test_parameter (definition_id, code, name, unit, kind, decimals, "position")
      VALUES (${definitionId}::uuid, ${p.code}, ${p.name}, ${p.unit}, ${p.kind}::lab_parameter_kind, ${p.decimals}, ${position}) RETURNING id::text AS id`;
    ids.set(p.code, id);
  }
  return ids;
}

/** Writes an APPROVED set (naming its request) with its ranges and rules; the set id. `parameterIds`: code -> id. */
export async function insertApprovedSet(tx, { definitionId, version, effectiveFrom, note, approvalRequestId, ranges, rules, parameterIds }) {
  const [{ id: setId }] = await tx.$queryRaw`
    INSERT INTO lab_range_set (definition_id, version, status, effective_from, note, approval_request_id)
    VALUES (${definitionId}::uuid, ${version}, 'APPROVED', ${effectiveFrom}::date, ${note}, ${approvalRequestId}::uuid) RETURNING id::text AS id`;
  for (const r of ranges) {
    await tx.$executeRaw`
      INSERT INTO lab_range (set_id, parameter_id, sex, age_min_days, age_max_days, low, high)
      VALUES (${setId}::uuid, ${parameterIds.get(r.parameterCode)}::uuid, ${r.sex}::lab_range_sex, ${r.ageMinDays}, ${r.ageMaxDays}, ${r.low}::numeric, ${r.high}::numeric)`;
  }
  for (const r of rules) {
    await tx.$executeRaw`
      INSERT INTO lab_parameter_rule (set_id, parameter_id, critical_low, critical_high, delta_kind, delta_threshold, delta_window_days)
      VALUES (${setId}::uuid, ${parameterIds.get(r.parameterCode)}::uuid, ${r.criticalLow}::numeric, ${r.criticalHigh}::numeric,
              ${r.deltaKind}::lab_delta_kind, ${r.deltaThreshold}::numeric, ${r.deltaWindowDays}::int)`;
  }
  return setId;
}
