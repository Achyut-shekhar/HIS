// What the Background jobs screen shows (spec W11): each job with its schedule in plain words, its last runs and whether a run is
// overdue. Read-only; nothing here is patient data.
import { hospitalDate } from "@his/shared/dates";
import { JOB_CATALOGUE, JOB_NAMES, JOB_RUNS_SHOWN, JOBS_REFRESH_SECONDS, jobScheduleText, overdueRuns } from "@his/shared/census-rules";
import { successFacts } from "./job-run.js";
import { firstDateOf } from "./sweeper.js";

const at = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** "Due by 02:00 the next day" for a job with a deadline; null for a frequent job. */
export function deadlineText(name) {
  const def = JOB_CATALOGUE[name];
  if (!def?.deadline) return null;
  const when = at(def.deadline.minutes);
  if (def.keyKind === "MONTH") return `Due by ${when} on the 1st of the month`;
  return `Due by ${when} ${def.deadline.dayOffset === 0 ? "the same day" : "the next day"}`;
}

const toRun = (r) => ({
  id: r.id,
  runKey: r.runKey,
  status: r.status,
  startedAt: r.startedAt.toISOString(),
  finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  claimedBy: r.claimedBy,
  counts: r.counts,
  errorCode: r.errorCode,
});

/** The last `limit` runs of a job, newest first. */
export async function listRuns(prisma, name, limit = JOB_RUNS_SHOWN) {
  const rows = await prisma.$queryRaw`
    SELECT id, run_key AS "runKey", status::text AS status, started_at AS "startedAt", finished_at AS "finishedAt", claimed_by AS "claimedBy", counts, error_code AS "errorCode"
      FROM job_run WHERE job = ${name} ORDER BY started_at DESC, id LIMIT ${limit}`;
  return rows.map(toRun);
}

/**
 * GET /platform/jobs. `jobs` is the registry as a Map or array of the registered job definitions (for their cron and firstDate); every
 * job of the catalogue is listed whether or not a definition is registered here.
 */
export async function listJobs({ prisma, now, jobs = [] }) {
  const registered = new Map((jobs instanceof Map ? [...jobs.values()] : jobs).map((j) => [j.name, j]));
  const t = now();
  const recent = await prisma.$queryRaw`
    SELECT id, job, run_key AS "runKey", status::text AS status, started_at AS "startedAt", finished_at AS "finishedAt", claimed_by AS "claimedBy", counts, error_code AS "errorCode"
      FROM (SELECT j.*, row_number() OVER (PARTITION BY job ORDER BY started_at DESC, id) AS n FROM job_run j) x
     WHERE n <= ${JOB_RUNS_SHOWN} ORDER BY job, started_at DESC, id`;
  const out = [];
  for (const name of Object.values(JOB_NAMES)) {
    const def = JOB_CATALOGUE[name];
    const job = registered.get(name);
    const runs = recent.filter((r) => r.job === name).map(toRun);
    const { lastSuccessAt, keys: won } = await successFacts(prisma, name, def.keyKind, hospitalDate(t));
    const { overdue, keys } = overdueRuns(name, {
      now: t,
      succeededKeys: won,
      lastSuccessAt,
      firstDate: def.catchUp ? await firstDateOf(job, prisma) : null,
      workerUpSince: null, // the API cannot know when the worker started: a frequent job with no success at all is not called overdue
    });
    const cron = job?.cron ?? def.cron;
    out.push({
      name,
      label: def.label,
      schedule: jobScheduleText(name, cron),
      cron,
      keyKind: def.keyKind,
      lastRun: runs[0] ?? null,
      lastSuccessAt: lastSuccessAt ? lastSuccessAt.toISOString() : null,
      overdue,
      overdueKeys: def.keyKind === "TICK" ? [] : keys,
      deadlineText: deadlineText(name),
      link: def.link ?? null,
      runs,
    });
  }
  return { now: t.toISOString(), refreshSeconds: JOBS_REFRESH_SECONDS, jobs: out };
}
