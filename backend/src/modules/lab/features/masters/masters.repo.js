// Lab test definitions (spec L3): a definition per lab service, its parameters, and versioned range sets
// (reference ranges by sex and age band, critical limits, a delta rule). Insert only: the guards (HIS18) refuse
// any change; a set is frozen once written. Numerics are read as text and passed to selectRange as decimal strings.
import { decimal } from "../../internal/lab-common.js";

/**
 * A test's definition with one range set (the given one, or the newest version of the service's test), or null:
 * { id, serviceId, container, needsPathologist, parameters: [{ id, code, name, unit, kind, decimals, position }],
 *   set: { id, version, status }, ranges: Map(parameterId -> [{ sex, ageMinDays, ageMaxDays, low, high }]),
 *   rules: Map(parameterId -> { critical: { low, high } | null, delta: { kind, threshold, windowDays } | null }) }.
 */
export async function loadDefinition(db, { serviceId, setId = null }) {
  const [def] = setId
    ? await db.$queryRaw`
        SELECT d.id::text AS id, d.service_id::text AS "serviceId", d.container::text AS container, d.needs_pathologist AS "needsPathologist",
               s.id::text AS "setId", s.version, s.status::text AS status
          FROM lab_range_set s JOIN lab_test_definition d ON d.id = s.definition_id WHERE s.id = ${setId}::uuid`
    : await db.$queryRaw`
        SELECT d.id::text AS id, d.service_id::text AS "serviceId", d.container::text AS container, d.needs_pathologist AS "needsPathologist",
               s.id::text AS "setId", s.version, s.status::text AS status
          FROM lab_test_definition d JOIN lab_range_set s ON s.definition_id = d.id
         WHERE d.service_id = ${serviceId}::uuid ORDER BY s.version DESC LIMIT 1`;
  if (!def) return null;
  const [parameters, ranges, rules] = await Promise.all([
    db.$queryRaw`
      SELECT id::text AS id, code, name, unit, kind::text AS kind, decimals, "position" AS position
        FROM lab_test_parameter WHERE definition_id = ${def.id}::uuid ORDER BY "position"`,
    db.$queryRaw`
      SELECT parameter_id::text AS "parameterId", sex::text AS sex, age_min_days AS "ageMinDays", age_max_days AS "ageMaxDays", low::text AS low, high::text AS high
        FROM lab_range WHERE set_id = ${def.setId}::uuid ORDER BY age_min_days, sex`,
    db.$queryRaw`
      SELECT parameter_id::text AS "parameterId", critical_low::text AS "criticalLow", critical_high::text AS "criticalHigh",
             delta_kind::text AS "deltaKind", delta_threshold::text AS "deltaThreshold", delta_window_days AS "deltaWindowDays"
        FROM lab_parameter_rule WHERE set_id = ${def.setId}::uuid`,
  ]);
  const rangeMap = new Map();
  for (const r of ranges) {
    const list = rangeMap.get(r.parameterId) ?? [];
    list.push({ sex: r.sex, ageMinDays: r.ageMinDays, ageMaxDays: r.ageMaxDays, low: decimal(r.low), high: decimal(r.high) });
    rangeMap.set(r.parameterId, list);
  }
  const ruleMap = new Map(
    rules.map((r) => [
      r.parameterId,
      {
        critical: r.criticalLow === null && r.criticalHigh === null ? null : { low: decimal(r.criticalLow), high: decimal(r.criticalHigh) },
        delta: r.deltaKind === null ? null : { kind: r.deltaKind, threshold: decimal(r.deltaThreshold), windowDays: r.deltaWindowDays },
      },
    ]),
  );
  return {
    id: def.id,
    serviceId: def.serviceId,
    container: def.container,
    needsPathologist: def.needsPathologist,
    parameters,
    set: { id: def.setId, version: def.version, status: def.status },
    ranges: rangeMap,
    rules: ruleMap,
  };
}

/**
 * Writes a test definition, its parameters and its first range set (PROVISIONAL) in the caller's transaction
 * (inside withTx). `parameters`: [{ code, name, unit, kind, decimals, ranges: [{ sex, ageMinDays, ageMaxDays, low, high }],
 * critical: { low, high }, delta: { kind, threshold, windowDays } }] in display order. Returns the definition id.
 * Used by the demo seed and the tests; the lab has no screen for editing masters yet (open item 1).
 */
export async function defineLabTest(tx, { serviceId, container, needsPathologist, parameters, effectiveFrom, note = "Provisional demo values awaiting the pathologists' approval" }) {
  const [{ id: definitionId }] = await tx.$queryRaw`
    INSERT INTO lab_test_definition (service_id, container, needs_pathologist)
    VALUES (${serviceId}::uuid, ${container}::lab_container, ${needsPathologist}) RETURNING id::text AS id`;
  const [{ id: setId }] = await tx.$queryRaw`
    INSERT INTO lab_range_set (definition_id, version, effective_from, note)
    VALUES (${definitionId}::uuid, 1, ${effectiveFrom}::date, ${note}) RETURNING id::text AS id`;
  let position = 0;
  for (const p of parameters) {
    position += 1;
    const [{ id: parameterId }] = await tx.$queryRaw`
      INSERT INTO lab_test_parameter (definition_id, code, name, unit, kind, decimals, "position")
      VALUES (${definitionId}::uuid, ${p.code}, ${p.name}, ${p.unit ?? null}, ${p.kind ?? "NUMERIC"}::lab_parameter_kind, ${p.decimals ?? 0}, ${position}) RETURNING id::text AS id`;
    for (const r of p.ranges ?? []) {
      await tx.$executeRaw`
        INSERT INTO lab_range (set_id, parameter_id, sex, age_min_days, age_max_days, low, high)
        VALUES (${setId}::uuid, ${parameterId}::uuid, ${r.sex ?? "ANY"}::lab_range_sex, ${r.ageMinDays ?? 0}, ${r.ageMaxDays ?? null}, ${r.low ?? null}::numeric, ${r.high ?? null}::numeric)`;
    }
    if (p.critical || p.delta) {
      await tx.$executeRaw`
        INSERT INTO lab_parameter_rule (set_id, parameter_id, critical_low, critical_high, delta_kind, delta_threshold, delta_window_days)
        VALUES (${setId}::uuid, ${parameterId}::uuid, ${p.critical?.low ?? null}::numeric, ${p.critical?.high ?? null}::numeric,
                ${p.delta?.kind ?? null}::lab_delta_kind, ${p.delta?.threshold ?? null}::numeric, ${p.delta?.windowDays ?? null}::int)`;
    }
  }
  return definitionId;
}

/** Which of these service ids have a lab test definition (a Set of ids). */
export async function definedServiceIds(db, serviceIds) {
  if (serviceIds.length === 0) return new Set();
  const rows = await db.$queryRaw`SELECT service_id::text AS id FROM lab_test_definition WHERE service_id = ANY(${serviceIds}::uuid[])`;
  return new Set(rows.map((r) => r.id));
}
