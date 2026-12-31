// Plants a round note in the past, for the demo seed and tests (the database signs every note "now": a note of yesterday cannot be made
// through the live rules). As the database owner, in ONE transaction acting as the author's login, with the two round-note guards off for
// the inserts and on again before the commit (the deferred "has its first version" check still runs). Everything else (the table's shape
// CHECKs, the audit trigger, the foreign keys) stays in force. Never part of the API; his_dev behind the demo seed's checks, or a test copy.
import pg from "pg";

/**
 * { url (the owner's connection string), admissionId, authorUserId, signedAt (ISO), findings?, assessment, plan,
 *   amendments?: [{ signedAt, assessment, plan, findings?, reason }] }. Returns the note id.
 */
export async function plantRoundNote({ url, admissionId, authorUserId, signedAt, findings = null, assessment, plan, amendments = [] }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [authorUserId]);
    await owner.query("ALTER TABLE ip_round_note DISABLE TRIGGER ip_round_note_guard");
    await owner.query("ALTER TABLE ip_round_note_version DISABLE TRIGGER ip_round_note_version_guard");
    const { rows: [a] } = await owner.query(
      `SELECT a.encounter_id::text AS "encounterId", a.patient_id::text AS "patientId", u.staff_id::text AS "staffId"
         FROM admission a, app_user u WHERE a.id = $1::uuid AND u.id = $2::uuid`,
      [admissionId, authorUserId],
    );
    if (!a || !a.staffId) throw new Error("plantRoundNote: the admission or the author's staff record is missing");
    const { rows: [n] } = await owner.query(
      "INSERT INTO ip_round_note (admission_id, encounter_id, patient_id, author_staff_id, first_signed_at) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::timestamptz) RETURNING id::text AS id",
      [admissionId, a.encounterId, a.patientId, a.staffId, signedAt],
    );
    const versions = [{ signedAt, findings, assessment, plan, reason: null }, ...amendments.map((m) => ({ findings: null, ...m }))];
    for (const [i, v] of versions.entries()) {
      await owner.query(
        "INSERT INTO ip_round_note_version (note_id, version_no, findings, assessment, plan, signed_at, signed_by_staff_id, amendment_reason) VALUES ($1::uuid, $2, $3, $4, $5, $6::timestamptz, $7::uuid, $8)",
        [n.id, i + 1, v.findings ?? null, v.assessment, v.plan, v.signedAt, a.staffId, v.reason ?? null],
      );
    }
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE"); // runs the deferred "has a first version" check now: a table with pending trigger events cannot be altered
    await owner.query("ALTER TABLE ip_round_note_version ENABLE TRIGGER ip_round_note_version_guard");
    await owner.query("ALTER TABLE ip_round_note ENABLE TRIGGER ip_round_note_guard");
    await owner.query("COMMIT");
    return n.id;
  } catch (err) {
    await owner.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await owner.end();
  }
}
