// Plants nursing rows in the past, for the demo seed and tests (the database stamps the time of every row it writes: an observation recorded
// "yesterday" or taken 10 hours ago cannot be made through the live rules, which allow two hours). As the database owner, in ONE transaction,
// each row written acting as its nurse or doctor, with the four nursing guards off for the inserts and on again before the commit. Everything
// else (the table CHECKs, the audit triggers, the foreign keys) stays in force. Never part of the API; his_dev behind the demo seed's checks.
import pg from "pg";

const GUARDS = [
  ["ip_observation", "ip_observation_guard"],
  ["ip_ews_review", "ip_ews_review_guard"],
  ["ip_fluid_entry", "ip_fluid_entry_guard"],
  ["ip_risk_assessment", "ip_risk_assessment_guard"],
];

/**
 * ops: a list of
 *   { type: "observation", admissionId, userId (the nurse's login), observedAt, recordedAt, values: { respiratoryRate, spo2, onOxygen, systolicBp,
 *     diastolicBp, pulse, temperatureTenths, consciousness, painScore, note }, score (scoreObservation's answer), scaleVersionId,
 *     error?: { at, reason, userId }, review?: { at, note, userId } }
 *   { type: "fluid", admissionId, userId, observedAt, recordedAt, direction, route, volumeMl, note?, error? }
 *   { type: "risk", admissionId, userId, kind, level, score?, note?, assessedAt, error? }
 * All times are ISO strings. Returns the number of rows planted.
 */
export async function plantNursing({ url, ops }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  const staffOf = async (userId) => {
    const { rows } = await owner.query("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [userId]);
    if (!rows[0]?.id) throw new Error("plantNursing: a login without a staff record");
    return rows[0].id;
  };
  const actAs = (userId) => owner.query("SELECT set_config('app.user_id', $1, true)", [userId]);
  try {
    await owner.query("BEGIN");
    for (const [table, trigger] of GUARDS) await owner.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    for (const op of ops) {
      await actAs(op.userId);
      const staff = await staffOf(op.userId);
      const v = op.values ?? {};
      let id;
      if (op.type === "observation") {
        const s = op.score;
        const { rows } = await owner.query(
          `INSERT INTO ip_observation (admission_id, encounter_id, patient_id, observed_at, recorded_at, recorded_by_staff_id, respiratory_rate, spo2, on_oxygen,
                  systolic_bp, diastolic_bp, pulse, temperature_tenths, consciousness, pain_score, note, scale_version_id, score_calculated, points, total_points,
                  highest_single_points, band)
           SELECT a.id, a.encounter_id, a.patient_id, $2::timestamptz, $3::timestamptz, $4::uuid, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::uuid, $16, $17::jsonb, $18, $19, $20
             FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
          [op.admissionId, op.observedAt, op.recordedAt, staff, v.respiratoryRate ?? null, v.spo2 ?? null, v.onOxygen ?? null, v.systolicBp ?? null, v.diastolicBp ?? null, v.pulse ?? null,
            v.temperatureTenths ?? null, v.consciousness ?? null, v.painScore ?? null, v.note ?? null, op.scaleVersionId, s.calculated, s.calculated ? JSON.stringify(s.points) : null, s.total, s.highestSingle, s.band],
        );
        id = rows[0].id;
        if (op.review) {
          await actAs(op.review.userId);
          await owner.query(
            "INSERT INTO ip_ews_review (observation_id, admission_id, reviewed_at, reviewed_by_staff_id, note) VALUES ($1::uuid, $2::uuid, $3::timestamptz, $4::uuid, $5)",
            [id, op.admissionId, op.review.at, await staffOf(op.review.userId), op.review.note],
          );
        }
      } else if (op.type === "fluid") {
        const { rows } = await owner.query(
          `INSERT INTO ip_fluid_entry (admission_id, encounter_id, patient_id, observed_at, recorded_at, recorded_by_staff_id, direction, route, volume_ml, note)
           SELECT a.id, a.encounter_id, a.patient_id, $2::timestamptz, $3::timestamptz, $4::uuid, $5, $6, $7, $8 FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
          [op.admissionId, op.observedAt, op.recordedAt, staff, op.direction, op.route, op.volumeMl, op.note ?? null],
        );
        id = rows[0].id;
      } else if (op.type === "risk") {
        const { rows } = await owner.query(
          `INSERT INTO ip_risk_assessment (admission_id, encounter_id, patient_id, assessed_by_staff_id, kind, level, score, note, assessed_at)
           SELECT a.id, a.encounter_id, a.patient_id, $2::uuid, $3, $4, $5, $6, $7::timestamptz FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
          [op.admissionId, staff, op.kind, op.level, op.score ?? null, op.note ?? null, op.assessedAt],
        );
        id = rows[0].id;
      } else {
        throw new Error(`plantNursing: unknown row type ${op.type}`);
      }
      if (op.error) {
        await actAs(op.error.userId);
        const table = { observation: "ip_observation", fluid: "ip_fluid_entry", risk: "ip_risk_assessment" }[op.type];
        await owner.query(
          `UPDATE ${table} SET status = 'ENTERED_IN_ERROR', error_reason = $2, error_at = $3::timestamptz, error_by_staff_id = $4::uuid, version = version + 1 WHERE id = $1::uuid`,
          [id, op.error.reason, op.error.at, await staffOf(op.error.userId)],
        );
      }
    }
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
    for (const [table, trigger] of GUARDS) await owner.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    await owner.query("COMMIT");
    return ops.length;
  } catch (err) {
    await owner.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await owner.end();
  }
}
