// The nightly renewal alerts (slice 31, Hospital HR 7, spec E3 and E7): hr.renewal_alerts at 00:15 hospital time, one run per hospital date. For the run's date it
//   1. resolves the open alerts of renewed subjects, then
//   2. raises every threshold a registration (60, 30 and 7 days, expired) or a mandatory certificate (30 days, expired) has crossed and not yet had raised.
// Thresholds crossed before a subject was first seen are not back-filled: a subject never alerted gets only its current threshold (thresholdsToRaise with no previous date); a
// subject alerted before gets every threshold crossed after its latest raise (a missed night raises both). A second run of the same date raises nothing (the unique index and
// ON CONFLICT DO NOTHING), and a racing run waits behind the lock. It returns counts only: no names, ids or dates reach the log or the job screen.
import { JOB_NAMES } from "@his/shared/census-rules";
import { thresholdsToRaise } from "@his/shared/training-rules";
import { JobSkip } from "#platform/jobs/index.js";
import { lockByName } from "#platform/db/locks.js";
import * as repo from "./renewals.repo.js";

export const RENEWAL_JOB_LOCK = "hr.renewal_alerts";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Does the work of one date inside `tx` (a system-user transaction) and returns { resolved, raised_d60, raised_d30, raised_d7, raised_expired }. */
export async function raiseRenewalAlerts(tx, today) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', '30s', true)`;
  await lockByName(tx, RENEWAL_JOB_LOCK);
  const counts = { resolved: 0, raised_d60: 0, raised_d30: 0, raised_d7: 0, raised_expired: 0 };
  counts.resolved = await repo.resolveRenewed(tx, today);
  for (const c of await repo.candidates(tx, today)) {
    for (const threshold of thresholdsToRaise(c.kind, c.validUntil, today, c.raised, c.previousRunDate ?? null)) {
      const n = await repo.raise(tx, { kind: c.kind, subjectId: c.subjectId, staffId: c.staffId, threshold, validUntil: c.validUntil, today });
      counts[`raised_${threshold.toLowerCase()}`] += n;
    }
  }
  return counts;
}

export function renewalAlertsJob() {
  return {
    name: JOB_NAMES.HR_RENEWAL_ALERTS,
    async handler(run) {
      if (!run.date || !DATE.test(run.date)) throw new JobSkip("RENEWAL_ALERTS_BAD_DATE");
      const counts = await run.withTx((tx) => raiseRenewalAlerts(tx, run.date));
      run.logger.info({ counts }, "renewal alerts raised");
      return counts;
    },
  };
}
