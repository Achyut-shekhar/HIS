// Medicine orders of an admission (slice 20, M4): the rows, their findings, the dose times. Decimals are read as text; timestamps as Dates.

export const ACTIVE_STATUSES = ["PENDING_VERIFY", "AWAITING_SECOND_CHECK", "VERIFIED"];

/** The order row locked FOR UPDATE (no joins), or null. */
export async function lockOrder(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, admission_id::text AS "admissionId", version, status::text AS status, frequency::text AS frequency, generic_id::text AS "genericId",
           stop_at AS "stopAt", high_alert AS "highAlert"
      FROM ip_med_order WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** The admission's orders that are stored as active (not rejected or stopped), locked FOR UPDATE in id order: the duplicate and interaction checks. */
export function lockActiveOrders(tx, admissionId) {
  return tx.$queryRaw`
    SELECT o.id::text AS id, o.version, o.generic_id::text AS "genericId", o.frequency::text AS frequency, o.status::text AS status, o.start_at AS "startAt",
           o.stop_at AS "stopAt", i.code AS "itemCode", g.name AS "genericName", coalesce(i.brand_name, g.name) AS "itemName"
      FROM ip_med_order o JOIN drug_item i ON i.id = o.item_id JOIN drug_generic g ON g.id = o.generic_id
     WHERE o.admission_id = ${admissionId}::uuid AND o.status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK', 'VERIFIED')
     ORDER BY o.id FOR UPDATE OF o`;
}

export async function insertOrder(tx, o) {
  const [row] = await tx.$queryRaw`
    INSERT INTO ip_med_order (admission_id, encounter_id, patient_id, ordered_by_staff_id, item_id, generic_id, high_alert, dose, dose_unit, route, frequency,
                              start_at, days, stop_at, first_dose_now, indication, min_interval_hours, instructions, allergy_check, allergy_override_reason,
                              dose_check, dose_rule_id, dose_override_reason, interaction_set_id, replaces_order_id)
    VALUES (${o.admissionId}::uuid, ${o.encounterId}::uuid, ${o.patientId}::uuid, ${o.orderedByStaffId}::uuid, ${o.itemId}::uuid, ${o.genericId}::uuid, ${o.highAlert},
            ${o.dose}::numeric, ${o.doseUnit}::pharmacy_dose_unit, ${o.route}::pharmacy_route, ${o.frequency}::opd_frequency,
            ${o.startAt}::timestamptz, ${o.days}::int, ${o.stopAt}::timestamptz, ${o.firstDoseNow}, ${o.indication}, ${o.minIntervalHours}::int, ${o.instructions},
            ${o.allergyCheck}::opd_allergy_check, ${o.allergyOverrideReason}, ${o.doseCheck}::opd_dose_check, ${o.doseRuleId}::uuid, ${o.doseOverrideReason},
            ${o.interactionSetId}::uuid, ${o.replacesOrderId}::uuid)
    RETURNING id::text AS id`;
  return row.id;
}

export async function insertFinding(tx, f) {
  await tx.$executeRaw`
    INSERT INTO ip_med_order_interaction (order_id, other_order_id, interaction_id, severity, override_reason)
    VALUES (${f.orderId}::uuid, ${f.otherOrderId}::uuid, ${f.interactionId}::uuid, ${f.severity}::drug_interaction_severity, ${f.overrideReason})`;
}

/** UPDATE to STOPPED (the guard sets who and when). Returns the rows changed (1). */
export function stopOrder(tx, { id, reason, version }) {
  return tx.$executeRaw`
    UPDATE ip_med_order SET status = 'STOPPED', stop_reason = ${reason}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK', 'VERIFIED')`;
}

/** The dose times: { OD: ["09:00"], ... } as the SQL slot function reads them. */
export async function frequencyTimes(db) {
  const rows = await db.$queryRaw`SELECT frequency::text AS frequency, to_char(time_of_day, 'HH24:MI') AS at FROM ip_med_frequency_time ORDER BY frequency, time_of_day`;
  const out = { OD: [], BD: [], TDS: [], QID: [], HS: [], SOS: [], STAT: [] };
  for (const r of rows) out[r.frequency].push(r.at);
  return out;
}

export async function birthDateOf(db, patientId) {
  const [row] = await db.$queryRaw`SELECT birth_date::text AS "birthDate" FROM patient WHERE id = ${patientId}::uuid`;
  return row?.birthDate ?? null;
}

export async function allergyReviewed(db, encounterId) {
  const [row] = await db.$queryRaw`SELECT 1 AS ok FROM allergy_review WHERE encounter_id = ${encounterId}::uuid LIMIT 1`;
  return row !== undefined;
}
