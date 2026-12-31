// The complaint intake job (slice 35, E5): quality.complaint_intake, every 5 minutes (a TICK job). A complaint the patient page made is written inside his_feedback_submit, a database function that cannot
// call the alert engine, so this job raises the alert (kind quality.complaint) for every such complaint that has none, once per complaint: the marker is the complaint's ALERT_RAISED event.
// The candidates are found with SQL; each is then locked FOR UPDATE SKIP LOCKED in its own short transaction and judged again (still OPEN, still no marker, read in a new statement after the lock), so a
// complaint another run or a reassignment holds is left to the next run, and two racing runs raise it once (the marker and the engine's one open alert per source). Runs as the system user (run.withTx).
// It returns counts only: no complaint number, department or name reaches the log.
import { JOB_NAMES } from "@his/shared/census-rules";
import { ALERT_KINDS } from "@his/shared/alert-rules";
import { raiseAlert } from "#platform/alerts/index.js";
import * as repo from "./complaints.repo.js";

export const INTAKE_BATCH = 200;
export const alertTitle = (number, departmentName) => `Complaint ${number} for ${departmentName}`.slice(0, 200);

/** Raises the alert of one complaint in the caller's transaction at `now`: { raised, skipped }. */
export async function intakeOne(tx, id, now) {
  await repo.lockTimeout(tx);
  const row = await repo.lockForIntake(tx, id);
  if (!row) return { raised: false, skipped: true };
  if (await repo.hasAlertEvent(tx, id)) return { raised: false, skipped: false };
  // No patient in the alert: it names the complaint and its department only.
  await raiseAlert(tx, { kind: "quality.complaint", sourceKind: ALERT_KINDS["quality.complaint"].sourceKind, sourceId: row.id, title: alertTitle(row.number, row.departmentName), departmentId: row.departmentId, now });
  await repo.insertEvent(tx, { complaintId: id, kind: "ALERT_RAISED", byStaffId: null });
  return { raised: true, skipped: false };
}

export function complaintIntakeJob() {
  return {
    name: JOB_NAMES.QUALITY_COMPLAINT_INTAKE,
    async handler(run) {
      const now = run.now();
      let examined = 0;
      let raised = 0;
      let skipped = 0;
      for (const { id } of await repo.intakeCandidates(run.prisma, INTAKE_BATCH)) {
        examined += 1;
        const out = await run.withTx((tx) => intakeOne(tx, id, now));
        if (out.raised) raised += 1;
        if (out.skipped) skipped += 1;
        await run.checkpoint?.();
      }
      const counts = { examined, raised, skipped };
      run.logger.info({ counts }, "complaint intake run");
      return counts;
    },
  };
}
