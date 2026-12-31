// platform.job_missed (slice 36, E2): the daily jobs with a deadline (the job catalogue) whose run for the latest key already due has no success by its deadline plus `threshold` hours. The latest due key is the latest
// date whose deadline (plus the threshold) has passed (a job keyed to the day before, the census and the snapshot, runs one date behind). A job that catches up and has no first date yet (the census before it
// is switched on) is not due. The digest's own job is left out (it would flag itself while it runs late). Items are one per job, the oldest key first; the link is the Background jobs screen.
import { JOB_CATALOGUE, JOB_NAMES, jobDeadline } from "@his/shared/census-rules";
import { addDays, daysBetween, hospitalDate } from "@his/shared/dates";
import { RED_FLAG_ITEM_LIMITS } from "@his/shared/red-flag-rules";
import { succeededKeys } from "#platform/jobs/index.js";
import { getCensusFirstDate } from "#platform/settings/index.js";
import { misFirstDate } from "../features/snapshots/snapshot.job.js";

const HOUR = 3_600_000;

/** The first date of a catch-up job: the census has its setting, the mis jobs their own; none for another job. */
async function firstDateOf(db, name) {
  if (name === JOB_NAMES.CENSUS) return getCensusFirstDate(db);
  if (name === JOB_NAMES.MIS_DAILY_SNAPSHOT) return misFirstDate({ prisma: db });
  return null;
}

export const jobMissedSignal = Object.freeze({
  code: "platform.job_missed",
  async evaluate(db, { now, threshold }) {
    const today = hospitalDate(now);
    const late = [];
    for (const [name, def] of Object.entries(JOB_CATALOGUE)) {
      if (def.keyKind !== "DATE" || !def.deadline || name === JOB_NAMES.MIS_DIGEST) continue;
      let key = def.keyIsDayBefore ? addDays(today, -1) : today;
      while (jobDeadline(name, key).getTime() + threshold * HOUR >= now.getTime()) key = addDays(key, -1); // the latest key already due (at most two steps back)
      if (def.catchUp) {
        const first = await firstDateOf(db, name);
        if (first === null || daysBetween(first, key) < 0) continue;
      }
      if (!(await succeededKeys(db, name, [key])).has(key)) late.push({ name, label: def.label, key });
    }
    late.sort((a, b) => a.key.localeCompare(b.key) || a.name.localeCompare(b.name));
    return {
      count: late.length,
      items: late.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax).map((j) => ({
        ref: j.name,
        label: `${j.label}: the run for ${j.key} is not done`.slice(0, RED_FLAG_ITEM_LIMITS.labelMax),
        ownerStaffId: null,
        since: j.key,
        linkKey: "background_jobs",
        linkId: null,
      })),
    };
  },
});
