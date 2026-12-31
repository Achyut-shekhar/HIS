// Moves the times of an OT booking and its case into the past, for the demo seed (slice 22, O12). The live rules write the time of NOW (a booking cannot start
// in the past, a case time is at most 2 hours late, a closed case never changes), so a case "closed yesterday" or a case that started over an hour ago
// is made through the real services as the people (every stock movement, charge and record exactly as the app writes them) and then moved back in time
// here. As the database owner, in ONE transaction, with the guards of the tables moved off for the statements and on again before the commit;
// everything else (the CHECKs, the unique and exclusion constraints, the foreign keys, the audit triggers, the deferred checks) stays in force.
// Only the times of the rows move: nothing is added or removed. Never part of the API; his_dev behind the demo seed's checks.
import pg from "pg";

const GUARDED = ["ot_booking", "ot_pac", "ot_procedure_consent", "ot_case", "ot_checklist_phase", "ot_anaesthesia_record", "ot_operation_note", "ot_item_use"];

/**
 * ops: a list of { userId (whose login the audit rows name), bookingId, bookingBackSec (the booking, its checks and its consent move this far back),
 *                  caseId | null, caseBackSec (the case, its phases, records and item lines move this far back) }. Returns the number of ops.
 */
export async function plantOtPast({ url, ops }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    for (const t of GUARDED) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER ${t}_guard`);
    for (const op of ops) {
      await owner.query("SELECT set_config('app.user_id', $1, true)", [op.userId]);
      const back = (sec) => `${Math.round(sec)} seconds`;
      if (op.bookingBackSec > 0) {
        const b = back(op.bookingBackSec);
        await owner.query("UPDATE ot_booking SET start_at = start_at - $2::interval, end_at = end_at - $2::interval, created_at = created_at - $2::interval WHERE id = $1::uuid", [op.bookingId, b]);
        await owner.query("UPDATE ot_pac SET signed_at = signed_at - $2::interval, created_at = created_at - $2::interval WHERE booking_id = $1::uuid", [op.bookingId, b]);
        await owner.query("UPDATE ot_procedure_consent SET signed_at = signed_at - $2::interval, created_at = created_at - $2::interval WHERE booking_id = $1::uuid", [op.bookingId, b]);
      }
      if (op.caseId && op.caseBackSec > 0) {
        const c = back(op.caseBackSec);
        await owner.query(
          `UPDATE ot_case SET created_at = created_at - $2::interval, in_ot_at = in_ot_at - $2::interval, anaesthesia_start_at = anaesthesia_start_at - $2::interval,
                  incision_at = incision_at - $2::interval, closure_at = closure_at - $2::interval, anaesthesia_end_at = anaesthesia_end_at - $2::interval,
                  out_ot_at = out_ot_at - $2::interval, closed_at = closed_at - $2::interval WHERE id = $1::uuid`,
          [op.caseId, c],
        );
        await owner.query("UPDATE ot_checklist_phase SET completed_at = completed_at - $2::interval, created_at = created_at - $2::interval WHERE case_id = $1::uuid", [op.caseId, c]);
        await owner.query("UPDATE ot_anaesthesia_record SET signed_at = signed_at - $2::interval, created_at = created_at - $2::interval WHERE case_id = $1::uuid", [op.caseId, c]);
        await owner.query("UPDATE ot_operation_note SET signed_at = signed_at - $2::interval, created_at = created_at - $2::interval WHERE case_id = $1::uuid", [op.caseId, c]);
        await owner.query("UPDATE ot_item_use SET created_at = created_at - $2::interval, cancelled_at = cancelled_at - $2::interval WHERE case_id = $1::uuid", [op.caseId, c]);
      }
    }
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
    for (const t of [...GUARDED].reverse()) await owner.query(`ALTER TABLE ${t} ENABLE TRIGGER ${t}_guard`);
    await owner.query("COMMIT");
    return ops.length;
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.end();
  }
}
