// The lease of one run of a job (table job_run, spec W3). Four statements, each atomic:
//   claimRun     INSERT ... ON CONFLICT (job, run_key) DO UPDATE ... WHERE <the row may be claimed>: two workers claiming one key at once give
//                one RUNNING row and one refusal. A SUCCEEDED row is never claimed (and the database refuses to change it, HIS24); a FAILED or
//                SKIPPED row is claimed again (a retry); a RUNNING row is claimed only when its lease has lapsed (a takeover).
//   heartbeat    extends the lease while the claim is still ours.
//   finishRun    writes the end state while the claim is still ours.
// "Now" is the database clock unless a test passes `at`, so workers on hosts with different clocks agree. No patient data is ever written
// here: counts are numbers and error_code is a SQLSTATE or a problem code.
import { randomBytes } from "node:crypto";
import os from "node:os";
import { JOB_RUN_STATUSES } from "@his/shared/census-rules";
import { addDays } from "@his/shared/dates";

/** A label for this worker process: host, process id and a random suffix (so two processes on one host differ). Never a person. */
export function workerLabel() {
  return `${os.hostname().replace(/[^A-Za-z0-9.-]/g, "").slice(0, 40)}:${process.pid}:${randomBytes(3).toString("hex")}`;
}

const asDate = (at) => (at === undefined || at === null ? null : new Date(at));

/**
 * Claims (job, runKey). Returns the run row { id, job, runKey, attempts, startedAt } or null when it is not claimable:
 * already SUCCEEDED, or RUNNING under a live lease. `at` (a Date) replaces the database clock, for tests.
 */
export async function claimRun(prisma, { job, runKey, workerId, leaseSec, triggeredBy = "SCHEDULER", at } = {}) {
  const ts = asDate(at);
  const rows = await prisma.$queryRaw`
    WITH t AS (SELECT COALESCE(${ts}::timestamptz, now()) AS ts)
    INSERT INTO job_run AS r (job, run_key, claimed_by, lease_until, heartbeat_at, started_at, triggered_by)
    SELECT ${job}, ${runKey}, ${workerId}, t.ts + make_interval(secs => ${leaseSec}::double precision), t.ts, t.ts, ${triggeredBy} FROM t
    ON CONFLICT (job, run_key) DO UPDATE SET
      status = 'RUNNING', claimed_by = EXCLUDED.claimed_by, lease_until = EXCLUDED.lease_until, heartbeat_at = EXCLUDED.heartbeat_at,
      started_at = EXCLUDED.started_at, finished_at = NULL, attempts = r.attempts + 1, triggered_by = EXCLUDED.triggered_by,
      error_code = NULL, counts = '{}'::jsonb
    WHERE r.status IN ('FAILED', 'SKIPPED') OR (r.status = 'RUNNING' AND r.lease_until <= EXCLUDED.heartbeat_at)
    RETURNING r.id, r.job, r.run_key AS "runKey", r.attempts, r.started_at AS "startedAt"`;
  return rows[0] ?? null;
}

/** Extends the lease. False when the claim is no longer ours (taken over after a lapse, or already finished). */
export async function heartbeat(prisma, { id, workerId, leaseSec, at }) {
  const ts = asDate(at);
  const rows = await prisma.$queryRaw`
    WITH t AS (SELECT COALESCE(${ts}::timestamptz, now()) AS ts)
    UPDATE job_run SET lease_until = t.ts + make_interval(secs => ${leaseSec}::double precision), heartbeat_at = t.ts
      FROM t WHERE job_run.id = ${id}::uuid AND job_run.claimed_by = ${workerId} AND job_run.status = 'RUNNING'
    RETURNING job_run.id`;
  return rows.length === 1;
}

const CODE = /^[A-Za-z0-9_.-]{1,40}$/;
/** A value safe to store as an error code: a SQLSTATE or a problem code as it is, anything else "JOB_ERROR". */
export const safeErrorCode = (code) => (typeof code === "string" && CODE.test(code) ? code : "JOB_ERROR");

/** { name: whole number } only: anything else (text that could carry a name, nested objects) is dropped. */
export function safeCounts(counts) {
  const out = {};
  if (counts && typeof counts === "object" && !Array.isArray(counts)) {
    for (const [k, v] of Object.entries(counts)) if (/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k) && Number.isSafeInteger(v) && v >= 0) out[k] = v;
  }
  return out;
}

/** Writes the end state. status: SUCCEEDED, NEEDS_REVIEW, FAILED or SKIPPED (FAILED and SKIPPED need an errorCode). False when the claim is no longer ours. */
export async function finishRun(prisma, { id, workerId, status, counts = {}, errorCode = null, at }) {
  if (!JOB_RUN_STATUSES.includes(status) || status === "RUNNING") throw new TypeError("finishRun needs a finished status");
  const code = status === "FAILED" || status === "SKIPPED" ? safeErrorCode(errorCode) : null;
  const ts = asDate(at);
  const rows = await prisma.$queryRaw`
    UPDATE job_run SET status = ${status}::platform_job_run_status, finished_at = COALESCE(${ts}::timestamptz, now()),
      counts = ${JSON.stringify(safeCounts(counts))}::jsonb, error_code = ${code}
    WHERE id = ${id}::uuid AND claimed_by = ${workerId} AND status = 'RUNNING'
    RETURNING id`;
  return rows.length === 1;
}

/** The keys of `job` that are done (SUCCEEDED, or NEEDS_REVIEW: it ran to the end), among `keys` (an array of run keys). */
export async function succeededKeys(prisma, job, keys) {
  if (keys.length === 0) return new Set();
  const rows = await prisma.$queryRaw`SELECT run_key AS "runKey" FROM job_run WHERE job = ${job} AND status IN ('SUCCEEDED', 'NEEDS_REVIEW') AND run_key = ANY(${keys}::text[])`;
  return new Set(rows.map((r) => r.runKey));
}

/**
 * What the overdue rule needs about one job: the latest SUCCEEDED finish time, and (for a daily or monthly job) the SUCCEEDED run keys from
 * 40 days back. `today` is the hospital date; keys compare as text (dates and months sort the same way).
 */
export async function successFacts(prisma, job, keyKind, today) {
  const [{ last }] = await prisma.$queryRaw`SELECT max(finished_at) AS last FROM job_run WHERE job = ${job} AND status IN ('SUCCEEDED', 'NEEDS_REVIEW')`;
  if (keyKind === "TICK") return { lastSuccessAt: last ?? null, keys: [] };
  const floor = addDays(today, -40).slice(0, 7);
  const rows = await prisma.$queryRaw`SELECT run_key AS "runKey" FROM job_run WHERE job = ${job} AND status IN ('SUCCEEDED', 'NEEDS_REVIEW') AND run_key >= ${floor}`;
  return { lastSuccessAt: last ?? null, keys: rows.map((r) => r.runKey) };
}

/**
 * Writes one finished run as it would have been recorded (for the demo seed and tests: "a FAILED census row", "a SUCCEEDED purge"). The database
 * only accepts a run that starts RUNNING, so this inserts it RUNNING and finishes it in one transaction. Idempotent: an existing (job, runKey)
 * is left as it is and null is returned; otherwise the new run's id.
 */
export async function recordRun(prisma, { job, runKey, status, errorCode = null, counts = {}, startedAt = new Date(), finishedAt = startedAt, workerId = "seed", triggeredBy = "SCHEDULER" }) {
  if (!JOB_RUN_STATUSES.includes(status)) throw new TypeError("unknown status");
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      INSERT INTO job_run (job, run_key, claimed_by, lease_until, heartbeat_at, started_at, triggered_by)
      VALUES (${job}, ${runKey}, ${workerId}, ${startedAt}::timestamptz, ${startedAt}::timestamptz, ${startedAt}::timestamptz, ${triggeredBy})
      ON CONFLICT (job, run_key) DO NOTHING RETURNING id`;
    if (rows.length === 0) return null;
    if (status !== "RUNNING") {
      const code = status === "FAILED" || status === "SKIPPED" ? safeErrorCode(errorCode) : null;
      await tx.$executeRaw`
        UPDATE job_run SET status = ${status}::platform_job_run_status, finished_at = ${finishedAt}::timestamptz, error_code = ${code}, counts = ${JSON.stringify(safeCounts(counts))}::jsonb
         WHERE id = ${rows[0].id}::uuid`;
    }
    return rows[0].id;
  });
}
