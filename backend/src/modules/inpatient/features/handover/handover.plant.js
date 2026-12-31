// Plants handovers in the past, for the demo seed (the database stamps the time of every row it writes: a handover submitted three shifts ago,
// or accepted the evening before, cannot be made through the live rules, which write the shift in progress or the one before). As the database
// owner, in ONE transaction, the three handover guards off for the statements and on again before the commit; everything else (the table CHECKs,
// the unique indexes, the audit triggers, the foreign keys) stays in force. Never part of the API; his_dev behind the demo seed's checks.
import pg from "pg";

/**
 * ops: a list of
 *   { userId (whose login the audit rows name), unitId, key: { date, shift }, status: "SUBMITTED" | "ACCEPTED" | "CLOSED", submittedAt, submittedByStaffId,
 *     acceptedAt, acceptedByStaffId, acceptComment, closedAt, closedByStaffId, closeReason,
 *     notes: [{ admissionId, patientId, situation, background, assessment, recommendation, authorStaffIds: [ids, the last is the writer], writtenAt,
 *              facts: { ewsScore, ewsBand, missedDoses, dietSummary, inWardAtSubmit },
 *              addenda: [{ text, writtenByStaffId, writtenAt }] }] }
 * All times are ISO strings. Returns the number of handovers planted. A handover submitted needs every note's facts (the table's CHECK).
 */
export async function plantHandover({ url, ops }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    for (const t of ["ip_handover", "ip_handover_note", "ip_handover_addendum"]) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER ${t}_guard`);
    for (const op of ops) {
      await owner.query("SELECT set_config('app.user_id', $1, true)", [op.userId]);
      const version = op.status === "SUBMITTED" ? 1 : 2;
      const { rows } = await owner.query(
        `INSERT INTO ip_handover (unit_id, shift_date, shift, status, submitted_at, submitted_by_staff_id, accepted_at, accepted_by_staff_id, accept_comment,
                                  closed_at, closed_by_staff_id, close_reason, version)
         VALUES ($1::uuid, $2::date, $3, $4, $5::timestamptz, $6::uuid, $7::timestamptz, $8::uuid, $9, $10::timestamptz, $11::uuid, $12, $13) RETURNING id::text AS id`,
        [op.unitId, op.key.date, op.key.shift, op.status, op.submittedAt ?? null, op.submittedByStaffId ?? null, op.acceptedAt ?? null, op.acceptedByStaffId ?? null,
          op.acceptComment ?? null, op.closedAt ?? null, op.closedByStaffId ?? null, op.closeReason ?? null, version],
      );
      for (const n of op.notes ?? []) {
        const f = n.facts;
        const writer = n.authorStaffIds[n.authorStaffIds.length - 1];
        const note = await owner.query(
          `INSERT INTO ip_handover_note (handover_id, admission_id, patient_id, situation, background, assessment, recommendation, written_by_staff_id, written_at,
                                         author_staff_ids, ews_score, ews_band, missed_doses, diet_summary, in_ward_at_submit, version)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::uuid, $9::timestamptz, $10::uuid[], $11, $12, $13, $14, $15, 1) RETURNING id::text AS id`,
          [rows[0].id, n.admissionId, n.patientId, n.situation, n.background ?? null, n.assessment ?? null, n.recommendation ?? null, writer, n.writtenAt, n.authorStaffIds,
            f.ewsScore ?? null, f.ewsBand ?? null, f.missedDoses, f.dietSummary ?? null, f.inWardAtSubmit],
        );
        for (const d of n.addenda ?? []) {
          await owner.query("INSERT INTO ip_handover_addendum (note_id, text, written_by_staff_id, written_at) VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz)", [note.rows[0].id, d.text, d.writtenByStaffId, d.writtenAt]);
        }
      }
    }
    for (const g of ["ip_handover_addendum", "ip_handover_note", "ip_handover"]) await owner.query(`ALTER TABLE ${g} ENABLE TRIGGER ${g}_guard`);
    await owner.query("COMMIT");
    return ops.length;
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.end();
  }
}
