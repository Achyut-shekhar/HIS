// The licence and statutory duty alerts job (slice 33, E6): facilities.compliance_alerts at 00:20 hospital time, one run per hospital date. For the run's date it writes, with the shared rule
// alertsToWrite, the alerts every ACTIVE licence term (its valid-until, while no later term follows it) and every active duty (its next due date) has reached and not had written yet:
//   a licence term   its lead time, 30 days (only when the lead time is more than 30), 7 days, and Expired (the day after valid-until)
//   a duty           its lead time and Overdue (the day after the due date)
// A threshold that fell before the item existed (the term was recorded, or the duty's due date was set, after it) is not written for days that have gone, except Expired and Overdue. A missed night
// is caught up by the next run (a later run writes every threshold reached since). A second run of the same date writes nothing more, and a racing run waits behind the named lock and then finds the
// rows there (the unique keys and ON CONFLICT DO NOTHING). It returns counts only: no name, id or date reaches the log or the job screen.
import { JOB_NAMES } from "@his/shared/census-rules";
import { hospitalDate } from "@his/shared/dates";
import { alertsToWrite, hasLaterTerm } from "@his/shared/facilities-compliance-rules";
import { lockByName } from "#platform/db/locks.js";
import { JobSkip } from "#platform/jobs/index.js";
import * as repo from "./compliance.repo.js";

export const COMPLIANCE_JOB_LOCK = "facilities.compliance_alerts";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Does the work of one date inside `tx` (a system-user transaction) and returns { raised_lead, raised_days_30, raised_days_7, raised_expired, raised_overdue }. */
export async function raiseComplianceAlerts(tx, today) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', '30s', true)`;
  await lockByName(tx, COMPLIANCE_JOB_LOCK);
  const counts = { raised_lead: 0, raised_days_30: 0, raised_days_7: 0, raised_expired: 0, raised_overdue: 0 };
  const written = await repo.writtenAlerts(tx);
  const write = async (kind, subjectId, dueOn, leadDays, addedOn) => {
    const already = written.get(`${kind}:${subjectId}:${dueOn}`) ?? [];
    for (const a of alertsToWrite({ subjectKind: kind, dueOn, leadDays, addedOn, written: already }, today)) {
      if ((await repo.insertAlert(tx, { kind, subjectId, dueOn, threshold: a.threshold, raisedOn: today })) === 1) counts[`raised_${a.threshold.toLowerCase()}`] += 1;
    }
  };
  const [licences, terms, duties] = await Promise.all([repo.activeLicences(tx), repo.termsOfActiveLicences(tx), repo.activeDuties(tx)]);
  for (const l of licences) {
    const own = terms.filter((t) => t.licenceId === l.id);
    for (const t of own) {
      if (t.validUntil === null || hasLaterTerm(own, t)) continue;
      await write("LICENCE", l.id, t.validUntil, l.leadDays, hospitalDate(t.recordedAt));
    }
  }
  for (const d of duties) await write("DUTY", d.id, d.dueOn, d.leadDays, hospitalDate(d.dueSetAt));
  return counts;
}

export function complianceAlertsJob() {
  return {
    name: JOB_NAMES.FACILITIES_COMPLIANCE_ALERTS,
    async handler(run) {
      if (!run.date || !DATE.test(run.date)) throw new JobSkip("COMPLIANCE_ALERTS_BAD_DATE");
      const counts = await run.withTx((tx) => raiseComplianceAlerts(tx, run.date));
      run.logger.info({ counts }, "compliance alerts raised");
      return counts;
    },
  };
}
