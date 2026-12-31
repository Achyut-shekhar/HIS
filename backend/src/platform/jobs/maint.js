// The housekeeping connection: a small pg pool logged in as his_maint, used by the purge jobs and the audit-partition job and by
// nothing else. his_maint can DELETE from three tables and read the few columns their WHERE clauses need (migration
// 20261218130200); it cannot read a patient or change a row. No MAINT_DATABASE_URL: no pool, and those jobs are SKIPPED.
import pg from "pg";
import { errorForLog } from "../http/problem.js";

/** The pool, or null when MAINT_DATABASE_URL is not set. The caller ends it with pool.end(). */
export function createMaintPool({ config, logger }) {
  if (!config.MAINT_DATABASE_URL) return null;
  const pool = new pg.Pool({
    connectionString: config.MAINT_DATABASE_URL,
    max: config.WORKER_MAINT_POOL_MAX,
    idleTimeoutMillis: 10_000,
    // UTC like every connection here; a purge never waits longer than a minute for one statement.
    options: "-c TimeZone=UTC -c statement_timeout=60000 -c application_name=his_worker_maint",
  });
  // An idle connection the server closed must not crash the worker: the next use opens a new one.
  pool.on("error", (err) => logger.warn({ err: errorForLog(err) }, "idle maintenance connection error"));
  return pool;
}
