// Plants medication history in the past, for the demo seed and tests (the database stamps the time of every row it writes: an order that began
// two days ago, or a dose charted yesterday, cannot be made through the live rules, which allow two hours). As the database owner, in ONE
// transaction, the order guard and the administration guard off for the statements and on again before the commit; everything else (the table
// CHECKs, the audit triggers, the foreign keys) stays in force. Never part of the API; his_dev behind the demo seed's checks.
import pg from "pg";

/**
 * ops: a list of
 *   { type: "order-times", userId, orderId, startAt, stopAt, orderedAt, verifiedAt }   move an order's history back (a dispense and its label were made at the live time)
 *   { type: "administration", userId (the nurse's login), orderId, scheduledFor | null, outcome, administeredAt, recordedAt, lineId?, wristbandCode?, labelCode?,
 *     scanOverrideReason?, scanOverrideNote?, timingReason?, timingNote?, heldReason?, note?, doseMilli?, error?: { at, reason, userId } }
 * All times are ISO strings. Returns the number of statements planted.
 */
export async function plantMedication({ url, ops }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  const actAs = (userId) => owner.query("SELECT set_config('app.user_id', $1, true)", [userId]);
  const staffOf = async (userId) => (await owner.query("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [userId])).rows[0]?.id;
  try {
    await owner.query("BEGIN");
    await owner.query("ALTER TABLE ip_med_order DISABLE TRIGGER ip_med_order_guard");
    await owner.query("ALTER TABLE ip_med_administration DISABLE TRIGGER ip_med_administration_guard");
    for (const op of ops) {
      await actAs(op.userId);
      if (op.type === "order-times") {
        await owner.query(
          "UPDATE ip_med_order SET start_at = $2::timestamptz, stop_at = $3::timestamptz, ordered_at = $4::timestamptz, verified_at = $5::timestamptz WHERE id = $1::uuid",
          [op.orderId, op.startAt, op.stopAt, op.orderedAt, op.verifiedAt],
        );
      } else if (op.type === "administration") {
        const wristbandMatched = op.outcome === "GIVEN" && !op.scanOverrideReason ? true : null;
        const { rows } = await owner.query(
          `INSERT INTO ip_med_administration (order_id, admission_id, encounter_id, patient_id, scheduled_for, outcome, administered_at, recorded_at, recorded_by_staff_id, line_id,
                  dose_milli, wristband_code, label_code, wristband_matched, label_matched, scan_override_reason, scan_override_note, timing_reason, timing_note, held_reason, note)
           SELECT o.id, o.admission_id, o.encounter_id, o.patient_id, $2::timestamptz, $3::ip_med_outcome, $4::timestamptz, $5::timestamptz, $6::uuid, $7::uuid,
                  $8::int, $9, $10, $11::boolean, $11::boolean, $12, $13, $14, $15, $16, $17
             FROM ip_med_order o WHERE o.id = $1::uuid RETURNING id::text AS id`,
          [op.orderId, op.scheduledFor ?? null, op.outcome, op.administeredAt, op.recordedAt, await staffOf(op.userId), op.lineId ?? null, op.doseMilli ?? null, op.wristbandCode ?? null,
            op.labelCode ?? null, wristbandMatched, op.scanOverrideReason ?? null, op.scanOverrideNote ?? null, op.timingReason ?? null, op.timingNote ?? null, op.heldReason ?? null, op.note ?? null],
        );
        if (op.error) {
          await actAs(op.error.userId);
          await owner.query(
            "UPDATE ip_med_administration SET status = 'ENTERED_IN_ERROR', error_reason = $2, error_at = $3::timestamptz, error_by_staff_id = $4::uuid, version = version + 1 WHERE id = $1::uuid",
            [rows[0].id, op.error.reason, op.error.at, await staffOf(op.error.userId)],
          );
        }
      }
    }
    await owner.query("ALTER TABLE ip_med_administration ENABLE TRIGGER ip_med_administration_guard");
    await owner.query("ALTER TABLE ip_med_order ENABLE TRIGGER ip_med_order_guard");
    await owner.query("COMMIT");
    return ops.length;
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.end();
  }
}
