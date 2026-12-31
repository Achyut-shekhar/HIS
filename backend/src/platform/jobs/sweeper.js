// The hourly sweeper and the missed-run alarm (spec W10).
//
// Catch-up: for each job that is not frequent (a TICK job just runs again on its own schedule)
//   - a job the catalogue marks catchUp (the census): every date from max(its first date, today - 31) to yesterday with no SUCCEEDED run is
//     run now, oldest first. Each run computes as of its own date's instant, so a catch-up equals the on-time run;
//   - another daily job: today's key, once its deadline has passed without a success;
//   - a monthly job: this month's key, once its deadline has passed without a success (and at once when `onStart`: the audit partitions
//     are made when the worker starts).
// A key that is RUNNING under a live lease is left alone (the claim fails); a FAILED or SKIPPED key is tried again.
//
// Alarm: every job is checked with the shared overdue rule; each overdue key is logged at error level once per worker process. The Alert
// engine is not built, so nothing is sent to anyone yet: the Background jobs screen shows it red.
import { daysBetween, hospitalDate, isDateOnly } from "@his/shared/dates";
import { censusCatchUpDates, JOB_CATALOGUE, jobDeadline, JOB_NAMES, overdueRuns } from "@his/shared/census-rules";
import { getCensusFirstDate } from "../settings/index.js";
import { succeededKeys, successFacts } from "./job-run.js";

/** The first date of a job the sweeper catches up: its own firstDate function, or (the census) the census_first_date setting. */
export async function firstDateOf(job, prisma) {
  if (job?.firstDate) return (await job.firstDate({ prisma })) ?? null;
  return getCensusFirstDate(prisma);
}

/** The run keys the sweeper would look at for `job` now (before dropping the succeeded ones), oldest first. */
export async function candidateKeys(name, { now, prisma, job, onStart = false }) {
  const def = JOB_CATALOGUE[name];
  const today = hospitalDate(now);
  if (def.keyKind === "TICK") return [];
  if (def.keyKind === "MONTH") {
    const key = today.slice(0, 7);
    return onStart || jobDeadline(name, key).getTime() < now.getTime() ? [key] : [];
  }
  if (def.catchUp) {
    const first = await firstDateOf(job, prisma);
    const keys = censusCatchUpDates(today, first);
    // A catch-up job whose key is today (the digest, slice 36) is also run for today once its deadline has passed; the census (key = yesterday) never has today's key.
    if (!def.keyIsDayBefore && first !== null && isDateOnly(first) && daysBetween(first, today) >= 0 && jobDeadline(name, today).getTime() < now.getTime()) keys.push(today);
    return keys;
  }
  return jobDeadline(name, today).getTime() < now.getTime() ? [today] : [];
}

/**
 * The sweeper job. `registry` is the name -> job Map (the sweeper itself included); `runner(job, runKey, triggeredBy)` runs one key
 * (the worker passes runJob with its pools). `workerStartedAt` lets a frequent job count as overdue only after the worker has had the time to run it.
 * `alarmed` remembers the keys already logged. `onStart` is for the run the worker makes when it starts.
 */
export function sweeperJob({ registry, runner, workerStartedAt, alarmed = new Set(), onStart = () => false }) {
  return {
    name: JOB_NAMES.SWEEPER,
    async handler(run) {
      const now = run.now();
      const counts = { caughtUp: 0, failed: 0, skipped: 0, notClaimed: 0, overdueKeys: 0 };
      for (const job of registry.values()) {
        if (job.name === JOB_NAMES.SWEEPER) continue;
        const keys = await candidateKeys(job.name, { now, prisma: run.prisma, job, onStart: onStart() });
        const done = await succeededKeys(run.prisma, job.name, keys);
        for (const key of keys.filter((k) => !done.has(k))) {
          await run.checkpoint();
          const out = await runner(job, key, "SWEEPER");
          if (out.outcome === "SUCCEEDED" || out.outcome === "NEEDS_REVIEW") counts.caughtUp += 1;
          else if (out.outcome === "FAILED" || out.outcome === "LEASE_LOST") counts.failed += 1;
          else if (out.outcome === "SKIPPED") counts.skipped += 1;
          else counts.notClaimed += 1;
        }
      }
      counts.overdueKeys = await alarmOverdue({ registry, prisma: run.prisma, logger: run.logger, now, workerStartedAt, alarmed });
      return counts;
    },
  };
}

/** Logs (error level, once per key per process) every overdue run of every registered job; returns how many keys are overdue now. */
export async function alarmOverdue({ registry, prisma, logger, now, workerStartedAt, alarmed }) {
  let total = 0;
  for (const job of registry.values()) {
    const def = JOB_CATALOGUE[job.name];
    const facts = await successFacts(prisma, job.name, def.keyKind, hospitalDate(now));
    const firstDate = def.catchUp ? await firstDateOf(job, prisma) : null;
    const { overdue, keys } = overdueRuns(job.name, {
      now,
      succeededKeys: facts.keys,
      lastSuccessAt: facts.lastSuccessAt,
      firstDate,
      workerUpSince: workerStartedAt,
    });
    if (!overdue) continue;
    const marks = def.keyKind === "TICK" ? [`${job.name}:stale`] : keys.map((k) => `${job.name}:${k}`);
    total += marks.length;
    for (const mark of marks) {
      if (alarmed.has(mark)) continue;
      alarmed.add(mark);
      logger.error({ job: job.name, runKey: mark.slice(job.name.length + 1), alert: "OVERDUE_JOB_RUN" }, "a scheduled run is overdue (nobody is notified yet: the Alert engine is not built; see the Background jobs screen)");
    }
  }
  return total;
}
