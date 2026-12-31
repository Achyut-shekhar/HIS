// Runs one job for one run key: claim the lease, run the handler with a heartbeat going, record the end state. Used by the scheduler
// (pg-boss fires a job), the sweeper (catching up a key) and the tests. Never throws for a job's own failure: it is recorded as FAILED
// with its error code, logged with ids and codes only (a Prisma error is reduced by errorForLog), and returned as an outcome.
//
// The handler receives `run`:
//   run.job, run.runKey, run.date (the key when it is a date), run.triggeredBy ("SCHEDULER" | "SWEEPER" | "START")
//   run.prisma, run.config, run.logger (carries job and runKey), run.now() (the clock; tests inject one)
//   run.withTx(fn, opts)   a system-user transaction for one chunk of work (withJobTx), requestId filled in
//   run.checkpoint()       extends the lease now and throws JobLeaseLost if the claim was taken over: call it between chunks
//   run.signal             aborted when the lease is lost: stop at the next chance
//   run.maint              the his_maint pool (pg.Pool) or null; only the purges use it
// and returns counts ({ name: whole number }) or nothing; a run that ran to the end but found something for a person to look at returns
// `needsReview(counts)` (recorded NEEDS_REVIEW: done, never run again, shown on the Background jobs screen; slice 28). It throws JobSkip(code) when it cannot start for a missing setting
// (recorded SKIPPED, not FAILED).
import { isDateOnly } from "@his/shared/dates";
import { errorForLog } from "../http/problem.js";
import { pgCode } from "../db/tx.js";
import { claimRun, finishRun, heartbeat, safeErrorCode } from "./job-run.js";
import { withJobTx } from "./with-job-tx.js";

/** A run that cannot start for a missing setting: recorded SKIPPED with `code` (for example MAINT_DATABASE_URL_MISSING). */
export class JobSkip extends Error {
  constructor(code) {
    super(code);
    this.name = "JobSkip";
    this.code = code;
  }
}

/** What a handler returns when it ran to the end and found something to look at: the run ends NEEDS_REVIEW (not FAILED) with these counts. */
export class JobReview {
  constructor(counts) {
    this.counts = counts ?? {};
  }
}
export const needsReview = (counts) => new JobReview(counts);

/** The claim was taken over (the lease lapsed): this run must stop and write nothing more. */
export class JobLeaseLost extends Error {
  constructor() {
    super("job lease lost");
    this.name = "JobLeaseLost";
    this.code = "LEASE_LOST";
  }
}

/** The error code to record for any thrown value: a SQLSTATE first, then a problem or job code, else JOB_ERROR. */
export function errorCodeOf(err) {
  return safeErrorCode(pgCode(err) ?? (typeof err?.code === "string" ? err.code : undefined));
}

/**
 * runJob({ prisma, config, logger, job, runKey, triggeredBy, workerId, maint, clock })
 *   job: { name, handler }. clock: { now(): Date } for tests; without it the database clock decides leases.
 * Returns { outcome: "SUCCEEDED" | "NEEDS_REVIEW" | "FAILED" | "SKIPPED" | "NOT_CLAIMED" | "LEASE_LOST", counts?, errorCode? }.
 */
export async function runJob({ prisma, config, logger, job, runKey, triggeredBy = "SCHEDULER", workerId, maint = null, clock }) {
  const at = () => (clock ? clock.now() : undefined);
  const leaseSec = config.JOB_LEASE_SEC;
  const claim = await claimRun(prisma, { job: job.name, runKey, workerId, leaseSec, triggeredBy, at: at() });
  const log = logger.child({ job: job.name, runKey });
  if (!claim) {
    log.debug("run not claimed (done, or running elsewhere)");
    return { outcome: "NOT_CLAIMED" };
  }

  const abort = new AbortController();
  let lost = false;
  const beat = async () => {
    const ok = await heartbeat(prisma, { id: claim.id, workerId, leaseSec, at: at() });
    if (!ok) {
      lost = true;
      abort.abort();
    }
    return ok;
  };
  const timer = setInterval(() => {
    beat().catch((err) => log.warn({ err: errorForLog(err) }, "heartbeat failed")); // the lease simply lapses if the database stays away
  }, config.JOB_HEARTBEAT_SEC * 1000);
  timer.unref?.();

  const run = {
    job: job.name,
    runKey,
    date: isDateOnly(runKey) ? runKey : null,
    triggeredBy,
    prisma,
    config,
    logger: log,
    maint,
    signal: abort.signal,
    now: () => (clock ? clock.now() : new Date()),
    withTx: (fn, opts = {}) => withJobTx(prisma, fn, { requestId: `job:${job.name}:${runKey}`, ...opts }),
    async checkpoint() {
      if (lost || !(await beat())) throw new JobLeaseLost();
    },
  };

  log.info({ attempt: claim.attempts, triggeredBy }, "job run started");
  try {
    const result = (await job.handler(run)) ?? {};
    const review = result instanceof JobReview;
    const counts = review ? result.counts : result;
    const status = review ? "NEEDS_REVIEW" : "SUCCEEDED";
    if (lost) throw new JobLeaseLost();
    if (!(await finishRun(prisma, { id: claim.id, workerId, status, counts, at: at() }))) throw new JobLeaseLost();
    log.info({ counts }, review ? "job run finished, needs review" : "job run succeeded");
    return { outcome: status, counts };
  } catch (err) {
    if (err instanceof JobLeaseLost) {
      log.error({ errorCode: "LEASE_LOST" }, "job lease lost; another worker took the run over");
      return { outcome: "LEASE_LOST", errorCode: "LEASE_LOST" };
    }
    if (err instanceof JobSkip) {
      await finishRun(prisma, { id: claim.id, workerId, status: "SKIPPED", errorCode: err.code, at: at() }).catch(() => {});
      log.warn({ errorCode: err.code }, "job run skipped");
      return { outcome: "SKIPPED", errorCode: err.code };
    }
    const errorCode = errorCodeOf(err);
    // Never wrapped: errorForLog reduces a Prisma error to its type, codes and frames (its message can hold query values).
    log.error({ err: errorForLog(err), errorCode }, "job run failed");
    await finishRun(prisma, { id: claim.id, workerId, status: "FAILED", errorCode, at: at() }).catch((e) => log.error({ err: errorForLog(e) }, "could not record the failure"));
    return { outcome: "FAILED", errorCode };
  } finally {
    clearInterval(timer);
  }
}
