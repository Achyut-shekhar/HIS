// Plants ICU rows in the past, for the demo seed and tests (slice 23). The database stamps the time of every row it writes and the live rules
// allow two hours of back-entry and 48 hours for a device, so "a ventilator put in yesterday" or "an hourly entry 2.5 hours ago" cannot be made
// through the API. As the database owner, in ONE transaction, each row written acting as its nurse or doctor, with the guards of the ICU rows
// off for the inserts and on again before the commit. The table CHECKs, the deferred pairing trigger (an entry's observation and ICU row stand
// and enter error together), the audit triggers and the foreign keys stay in force. Never part of the API; his_dev behind the demo seed's checks.
import pg from "pg";
import { gcsTotal, meanArterialPressure } from "@his/shared/icu-rules";

const GUARDS = [
  ["ip_observation", "ip_observation_guard"],
  ["ip_icu_observation", "ip_icu_observation_guard"],
  ["ip_fluid_entry", "ip_fluid_entry_guard"],
  ["ip_device_episode", "ip_device_episode_guard"],
];

/**
 * ops: a list of
 *   { type: "entry", admissionId, userId (the nurse's login), observedAt, recordedAt, values (the vitals as nursing.plant), icu: { cvpCmH2o, gcsEye,
 *     gcsVerbal (1..5 | "T"), gcsMotor, pupilLeftMm, pupilLeftReaction, pupilRightMm, pupilRightReaction, rass, ventMode, fio2, peep, setRate,
 *     tidalVolumeMl, peakPressure, glucoseMgDl, infusions }, fluids: [{ direction, route, volumeMl }], score (scoreObservation's answer),
 *     scaleVersionId, error?: { at, reason, userId } }   MAP and the GCS total are computed here, as the API does.
 *   { type: "device", admissionId, userId (who records), kind, detail, side?, insertedAt, insertedWhere, insertedByStaffId?, recordedAt, note?,
 *     removed?: { at, reason, reasonNote?, userId }, error?: { at, reason, userId } }
 * All times are ISO strings. Returns the number of ops planted.
 */
export async function plantIcu({ url, ops }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  const staffOf = async (userId) => {
    const { rows } = await owner.query("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [userId]);
    if (!rows[0]?.id) throw new Error("plantIcu: a login without a staff record");
    return rows[0].id;
  };
  const actAs = (userId) => owner.query("SELECT set_config('app.user_id', $1, true)", [userId]);
  try {
    await owner.query("BEGIN");
    for (const [table, trigger] of GUARDS) await owner.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    for (const op of ops) {
      await actAs(op.userId);
      const staff = await staffOf(op.userId);
      if (op.type === "entry") {
        const v = op.values ?? {};
        const g = op.icu ?? {};
        const s = op.score;
        const errorBy = op.error ? await staffOf(op.error.userId) : null; // a planted entry in error is written so: the pairing check is made at commit on the row as written
        const gcs = gcsTotal({ gcsEye: g.gcsEye, gcsVerbal: g.gcsVerbal, gcsMotor: g.gcsMotor });
        const { rows } = await owner.query(
          `INSERT INTO ip_observation (admission_id, encounter_id, patient_id, observed_at, recorded_at, recorded_by_staff_id, respiratory_rate, spo2, on_oxygen,
                  systolic_bp, diastolic_bp, pulse, temperature_tenths, consciousness, pain_score, note, scale_version_id, score_calculated, points, total_points,
                  highest_single_points, band, icu_entry, status, error_reason, error_at, error_by_staff_id, version)
           SELECT a.id, a.encounter_id, a.patient_id, $2::timestamptz, $3::timestamptz, $4::uuid, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::uuid, $16, $17::jsonb, $18, $19, $20, true,
                  $21, $22, $23::timestamptz, $24::uuid, $25
             FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
          [op.admissionId, op.observedAt, op.recordedAt, staff, v.respiratoryRate ?? null, v.spo2 ?? null, v.onOxygen ?? null, v.systolicBp ?? null, v.diastolicBp ?? null, v.pulse ?? null,
            v.temperatureTenths ?? null, v.consciousness ?? null, v.painScore ?? null, v.note ?? null, op.scaleVersionId, s.calculated, s.calculated ? JSON.stringify(s.points) : null, s.total, s.highestSingle, s.band,
            op.error ? "ENTERED_IN_ERROR" : "ACTIVE", op.error?.reason ?? null, op.error?.at ?? null, op.error ? errorBy : null, op.error ? 1 : 0],
        );
        const id = rows[0].id;
        await owner.query(
          `INSERT INTO ip_icu_observation (id, admission_id, patient_id, observed_at, mean_arterial_pressure, cvp_cmh2o, gcs_eye, gcs_verbal, gcs_verbal_t, gcs_motor, gcs_total,
                  pupil_left_mm, pupil_left_reaction, pupil_right_mm, pupil_right_reaction, rass, vent_mode, fio2, peep, set_rate, tidal_volume_ml, peak_pressure, glucose_mg_dl, infusions, status, version)
           SELECT $1::uuid, a.id, a.patient_id, $3::timestamptz, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::jsonb, $24, $25
             FROM admission a WHERE a.id = $2::uuid`,
          [id, op.admissionId, op.observedAt, meanArterialPressure(v.systolicBp, v.diastolicBp), g.cvpCmH2o ?? null, gcs ? g.gcsEye : null, gcs && g.gcsVerbal !== "T" ? g.gcsVerbal : null,
            gcs !== null && g.gcsVerbal === "T", gcs ? g.gcsMotor : null, gcs ? gcs.total : null, g.pupilLeftMm ?? null, g.pupilLeftReaction ?? null, g.pupilRightMm ?? null,
            g.pupilRightReaction ?? null, g.rass ?? null, g.ventMode ?? null, g.fio2 ?? null, g.peep ?? null, g.setRate ?? null, g.tidalVolumeMl ?? null, g.peakPressure ?? null,
            g.glucoseMgDl ?? null, JSON.stringify(g.infusions ?? []), op.error ? "ENTERED_IN_ERROR" : "ACTIVE", op.error ? 1 : 0],
        );
        for (const f of op.fluids ?? []) {
          await owner.query(
            `INSERT INTO ip_fluid_entry (admission_id, encounter_id, patient_id, observed_at, recorded_at, recorded_by_staff_id, direction, route, volume_ml, note,
                    status, error_reason, error_at, error_by_staff_id, version)
             SELECT a.id, a.encounter_id, a.patient_id, $2::timestamptz, $3::timestamptz, $4::uuid, $5, $6, $7, $8, $9, $10, $11::timestamptz, $12::uuid, $13
               FROM admission a WHERE a.id = $1::uuid`,
            [op.admissionId, op.observedAt, op.recordedAt, staff, f.direction, f.route, f.volumeMl, f.note ?? null, op.error ? "ENTERED_IN_ERROR" : "ACTIVE", op.error?.reason ?? null, op.error?.at ?? null, op.error ? errorBy : null, op.error ? 1 : 0],
          );
        }
      } else if (op.type === "device") {
        const { rows } = await owner.query(
          `INSERT INTO ip_device_episode (admission_id, patient_id, kind, detail, side, inserted_at, inserted_where, inserted_by_staff_id, recorded_at, recorded_by_staff_id, note)
           SELECT a.id, a.patient_id, $2, $3, $4, $5::timestamptz, $6, $7::uuid, $8::timestamptz, $9::uuid, $10 FROM admission a WHERE a.id = $1::uuid RETURNING id::text AS id`,
          [op.admissionId, op.kind, op.detail, op.side ?? null, op.insertedAt, op.insertedWhere, op.insertedByStaffId ?? null, op.recordedAt, staff, op.note ?? null],
        );
        const id = rows[0].id;
        if (op.removed) {
          await actAs(op.removed.userId);
          await owner.query(
            `UPDATE ip_device_episode SET status = 'REMOVED', removed_at = $2::timestamptz, removal_reason = $3, removal_reason_note = $4, removed_by_staff_id = $5::uuid, version = version + 1
              WHERE id = $1::uuid`,
            [id, op.removed.at, op.removed.reason, op.removed.reasonNote ?? null, await staffOf(op.removed.userId)],
          );
        }
        if (op.error) {
          await actAs(op.error.userId);
          await owner.query(
            "UPDATE ip_device_episode SET status = 'ENTERED_IN_ERROR', error_reason = $2, error_at = $3::timestamptz, error_by_staff_id = $4::uuid, version = version + 1 WHERE id = $1::uuid",
            [id, op.error.reason, op.error.at, await staffOf(op.error.userId)],
          );
        }
      } else {
        throw new Error(`plantIcu: unknown row type ${op.type}`);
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
