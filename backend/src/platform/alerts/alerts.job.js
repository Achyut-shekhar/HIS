// The escalation job (slice 34, E3): platform.alert_escalations, every 5 minutes (a TICK job; so an escalation can come up to 5 minutes after its deadline, QG18).
// The candidates are found with the SQL mirror of the shared rule; each one is then locked FOR UPDATE SKIP LOCKED in its own short transaction and judged again by the shared rule (escalateOne),
// so an alert acknowledged, settled or already moved in between is left alone, and two racing runs, or a run repeated, move each alert once per level. Runs as the system user (run.withTx).
// It returns counts only: no title, number, name or id reaches the log.
import { JOB_NAMES } from "@his/shared/census-rules";
import { escalateOne } from "./alerts.engine.js";
import * as repo from "./alerts.repo.js";

export const ESCALATION_BATCH = 500;

export function alertJobs() {
  return [
    {
      name: JOB_NAMES.ALERT_ESCALATIONS,
      async handler(run) {
        const now = run.now();
        let escalated = 0;
        let skipped = 0;
        let examined = 0;
        let levelsMoved = 0;
        for (const { id } of await repo.escalationCandidates(run.prisma, now, ESCALATION_BATCH)) {
          examined += 1;
          const out = await run.withTx((tx) => escalateOne(tx, id, now));
          if (out.escalated) escalated += 1;
          if (out.skipped) skipped += 1;
          levelsMoved += out.levelsMoved;
          await run.checkpoint?.();
        }
        const counts = { examined, escalated, skipped, levelsMoved };
        run.logger.info({ counts }, "alert escalations run");
        return counts;
      },
    },
  ];
}
