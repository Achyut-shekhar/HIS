// The three housekeeping purges (spec W8) and the monthly audit-partition job (W9). They run through the his_maint pool, in batches (each
// batch its own transaction, so no purge holds a long lock), and record how many rows they removed in their job_run. Without a pool
// (MAINT_DATABASE_URL missing) a run is SKIPPED with a code, never FAILED.
//
// Why each delete is safe:
// - refresh_token: only the tokens of sessions that ENDED more than N days ago (N = refresh_token_retention_days, default 90). "Ended" is
//   revoked_at set or absolute_expires_at passed (a session that timed out from idleness and was never used again may never get revoked_at,
//   so checking revoked_at alone would leave its tokens behind forever). refresh() refuses a token of an ended session with a 401 and writes
//   no security event, and refuses an unknown (deleted) token the same way, so removing these rows changes nothing the user sees. A live
//   session's tokens are never selected. security_event is never touched (a refresh_reuse alert stays; the token rows only said which token
//   was used when).
// - rate_limit: rows whose window ended an hour ago. The limiter overwrites an expired row on its next use anyway. A row with no expiry
//   is never deleted.
// - idempotency_key: older than 30 days. The engine has no replay window of its own, so a same-user same-key request after 30 days is
//   treated as new; client keys are one per form, so that is the intended end of a replay.
import { IDEMPOTENCY_KEY_RETENTION_DAYS, JOB_NAMES } from "@his/shared/census-rules";
import { getRefreshTokenRetentionDays } from "../settings/index.js";
import { JobSkip } from "./runner.js";

export const MAINT_MISSING_CODE = "MAINT_DATABASE_URL_MISSING";

const EXPIRED_RATE_LIMIT_GRACE_MS = 3_600_000;

export const PURGE_SQL = Object.freeze({
  refreshTokens: `
    DELETE FROM refresh_token WHERE id IN (
      SELECT rt.id FROM refresh_token rt JOIN session s ON s.id = rt.session_id
       WHERE least(coalesce(s.revoked_at, 'infinity'::timestamptz), s.absolute_expires_at) < now() - make_interval(days => $1::int)
       LIMIT $2)`,
  rateLimits: `
    DELETE FROM rate_limit WHERE key IN (
      SELECT key FROM rate_limit WHERE expire IS NOT NULL AND expire < (extract(epoch FROM now()) * 1000)::bigint - $1::bigint
       LIMIT $2)`,
  idempotencyKeys: `
    DELETE FROM idempotency_key WHERE id IN (
      SELECT id FROM idempotency_key WHERE created_at < now() - make_interval(days => $1::int)
       LIMIT $2)`,
});

/** Deletes in batches of `batch` until a batch comes back short; extends the lease between batches. Returns the rows deleted. */
export async function deleteInBatches(run, sql, firstParam, batch) {
  let total = 0;
  for (;;) {
    const { rowCount } = await run.maint.query(sql, [firstParam, batch]);
    total += rowCount;
    if (rowCount < batch) return total;
    await run.checkpoint();
  }
}

function requireMaint(run) {
  if (!run.maint) throw new JobSkip(MAINT_MISSING_CODE);
}

/** The purge job definitions (the platform's own jobs; the worker registers them with the modules' jobs). */
export function purgeJobs() {
  return [
    {
      name: JOB_NAMES.PURGE_REFRESH_TOKENS,
      async handler(run) {
        requireMaint(run);
        const days = await getRefreshTokenRetentionDays(run.prisma);
        return { deleted: await deleteInBatches(run, PURGE_SQL.refreshTokens, days, run.config.PURGE_BATCH_SIZE), retentionDays: days };
      },
    },
    {
      name: JOB_NAMES.PURGE_RATE_LIMITS,
      async handler(run) {
        requireMaint(run);
        return { deleted: await deleteInBatches(run, PURGE_SQL.rateLimits, EXPIRED_RATE_LIMIT_GRACE_MS, run.config.PURGE_BATCH_SIZE) };
      },
    },
    {
      name: JOB_NAMES.PURGE_IDEMPOTENCY_KEYS,
      async handler(run) {
        requireMaint(run);
        return { deleted: await deleteInBatches(run, PURGE_SQL.idempotencyKeys, IDEMPOTENCY_KEY_RETENTION_DAYS, run.config.PURGE_BATCH_SIZE) };
      },
    },
  ];
}

/** Months of audit partitions kept ahead of the current one. */
export const AUDIT_PARTITION_MONTHS_AHEAD = 3;

/**
 * Makes sure audit_event has monthly partitions for this month and the next three, through his_job_audit_partitions (a SECURITY DEFINER
 * function his_maint alone may call). Rows already in the default partition are not moved (a partition cannot be cut out of rows already
 * in the default one); the run logs a warning with their count when there are any.
 */
export function auditPartitionsJob() {
  return {
    name: JOB_NAMES.AUDIT_PARTITIONS,
    async handler(run) {
      requireMaint(run);
      const { rows } = await run.maint.query("SELECT his_job_audit_partitions($1::int)::int8 AS in_default", [AUDIT_PARTITION_MONTHS_AHEAD]);
      const inDefault = Number(rows[0].in_default);
      if (inDefault > 0) run.logger.warn({ rowsInDefaultPartition: inDefault }, "audit rows sit in the default partition (they arrived before their month's partition existed)");
      return { monthsAhead: AUDIT_PARTITION_MONTHS_AHEAD, rowsInDefaultPartition: inDefault };
    },
  };
}
