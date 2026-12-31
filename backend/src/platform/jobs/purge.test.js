// The housekeeping purges and the audit-partition job (spec W8, W9, W15), run through the SQL the worker runs. When PG_SUPERUSER_URL is in
// backend/.env the SQL runs as the real his_maint role (a superuser connection with `-c role=his_maint`; no password for his_maint is
// needed, and nothing in the cluster is changed); without it the owner connection stands in for the logic tests and the
// "as his_maint" tests are skipped. The grant tests read the catalogue and need no login at all.
import { randomUUID } from "node:crypto";
import pino from "pino";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "#platform/db/client.js";
import { pgCode, SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { setSetting, SETTING_KEYS } from "#platform/settings/index.js";
import { ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { auditPartitionsJob, deleteInBatches, MAINT_MISSING_CODE, PURGE_SQL, purgeJobs } from "./purge.js";
import { runJob } from "./runner.js";

const logger = pino({ level: "silent" });
let prisma;
let owner;
let pool; // the maintenance connection under test
let asRealMaint = false;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30, PURGE_BATCH_SIZE: 2 }; // a batch of 2 makes every purge loop

const jobNamed = (name) => purgeJobs().find((j) => j.name === name);
const run = (maint) => ({ prisma, config, logger, maint, checkpoint: async () => {}, now: () => new Date() });

/** A pool whose connections are the real his_maint role, or null when no superuser URL is available. */
async function realMaintPool() {
  const raw = process.env.PG_SUPERUSER_URL;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    url.pathname = `/${new URL(testDb().ownerUrl).pathname.slice(1)}`;
    const p = new pg.Pool({ connectionString: url.toString(), max: 2, options: "-c role=his_maint -c TimeZone=UTC" });
    const { rows } = await p.query("SELECT current_user AS u");
    if (rows[0].u !== "his_maint") throw new Error("not his_maint");
    return p;
  } catch {
    return null;
  }
}

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 4 });
  owner = await ownerClient();
  pool = await realMaintPool();
  asRealMaint = pool !== null;
  if (!pool) pool = new pg.Pool({ connectionString: testDb().ownerUrl, max: 2 });
});
afterAll(async () => {
  await ownerExec("DELETE FROM app_setting WHERE key = 'refresh_token_retention_days'");
  await prisma.$disconnect();
  await owner.end();
  await pool.end();
});

/** A session that ended `endedDaysAgo` days ago by revocation or by its absolute expiry (or is live: null), with a used token and, if live, an active one. */
async function sessionWithTokens({ revokedDaysAgo = null, expiredDaysAgo = null }) {
  const [{ id }] = (await ownerExec(
    `INSERT INTO session (user_id, token_version, idle_timeout_sec, absolute_expires_at, revoked_at)
     VALUES ($1, 0, 1800, now() + make_interval(days => $2::int * -1) + interval '1 second' * $3, CASE WHEN $4::int IS NULL THEN NULL ELSE now() - make_interval(days => $4::int) END) RETURNING id`,
    [SYSTEM_USER_ID, expiredDaysAgo ?? -1, 0, revokedDaysAgo],
  )).rows;
  const live = revokedDaysAgo === null && expiredDaysAgo === null;
  const hash = () => randomUUID().replaceAll("-", "").padEnd(64, "a");
  const tokens = [(await ownerExec("INSERT INTO refresh_token (session_id, token_hash, used_at) VALUES ($1, $2, now()) RETURNING id", [id, hash()])).rows[0].id];
  if (live) tokens.push((await ownerExec("INSERT INTO refresh_token (session_id, token_hash) VALUES ($1, $2) RETURNING id", [id, hash()])).rows[0].id);
  return { id, tokens };
}
const tokenExists = async (ids) => (await owner.query("SELECT id FROM refresh_token WHERE id = ANY($1::uuid[])", [ids])).rowCount;

describe("the refresh-token purge", () => {
  it("deletes the tokens of sessions that ended more than N days ago and nothing else; security_event is untouched", async () => {
    await ownerExec("DELETE FROM app_setting WHERE key = 'refresh_token_retention_days'"); // the default: 90 days
    const revokedOld = await sessionWithTokens({ revokedDaysAgo: 100 });
    const revokedRecent = await sessionWithTokens({ revokedDaysAgo: 10 });
    const idleOld = await sessionWithTokens({ expiredDaysAgo: 120 }); // never revoked: it timed out and was never used again
    const expiredRecent = await sessionWithTokens({ expiredDaysAgo: 5 });
    const live = await sessionWithTokens({});
    const revokedLongBeforeExpiry = await sessionWithTokens({ revokedDaysAgo: 200 }); // revoked long ago though its absolute expiry is in the future
    await ownerExec("INSERT INTO security_event (kind, session_id, user_id) VALUES ('refresh_reuse', $1, $2)", [revokedOld.id, SYSTEM_USER_ID]);
    const eventsBefore = (await owner.query("SELECT count(*)::int AS n FROM security_event")).rows[0].n;

    const out = await jobNamed("platform.purge_refresh_tokens").handler(run(pool));

    expect(out.retentionDays).toBe(90);
    expect(out.deleted).toBeGreaterThanOrEqual(3);
    expect(await tokenExists(revokedOld.tokens)).toBe(0);
    expect(await tokenExists(idleOld.tokens)).toBe(0);
    expect(await tokenExists(revokedLongBeforeExpiry.tokens)).toBe(0);
    expect(await tokenExists(revokedRecent.tokens)).toBe(1);
    expect(await tokenExists(expiredRecent.tokens)).toBe(1);
    expect(await tokenExists(live.tokens)).toBe(2); // a live session's tokens, the active one included, are never selected
    expect((await owner.query("SELECT count(*)::int AS n FROM security_event")).rows[0].n).toBe(eventsBefore);
    expect((await owner.query("SELECT count(*)::int AS n FROM session WHERE id = ANY($1::uuid[])", [[revokedOld.id, live.id, idleOld.id]])).rows[0].n).toBe(3); // sessions stay
  });

  it("follows the refresh_token_retention_days setting", async () => {
    const forty = await sessionWithTokens({ revokedDaysAgo: 40 });
    const ten = await sessionWithTokens({ revokedDaysAgo: 10 });
    await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.REFRESH_TOKEN_RETENTION_DAYS, 30));
    const out = await jobNamed("platform.purge_refresh_tokens").handler(run(pool));
    expect(out.retentionDays).toBe(30);
    expect(await tokenExists(forty.tokens)).toBe(0);
    expect(await tokenExists(ten.tokens)).toBe(1);
  });

  it("deletes in batches (a batch of 2 over 5 rows) and reports the total", async () => {
    const sessions = await Promise.all(Array.from({ length: 5 }, () => sessionWithTokens({ revokedDaysAgo: 400 })));
    let checkpoints = 0;
    const total = await deleteInBatches({ maint: pool, checkpoint: async () => (checkpoints += 1) }, PURGE_SQL.refreshTokens, 90, 2);
    expect(total).toBeGreaterThanOrEqual(5);
    expect(checkpoints).toBeGreaterThanOrEqual(2);
    expect(await tokenExists(sessions.flatMap((s) => s.tokens))).toBe(0);
  });
});

describe("the rate-limit purge", () => {
  it("deletes counters whose window ended more than an hour ago; never one with no expiry or a recent or future one", async () => {
    const now = Date.now();
    const ids = { old: `rl-${randomUUID()}`, recent: `rl-${randomUUID()}`, future: `rl-${randomUUID()}`, none: `rl-${randomUUID()}` };
    await ownerExec("INSERT INTO rate_limit (key, points, expire) VALUES ($1, 1, $2), ($3, 1, $4), ($5, 1, $6), ($7, 1, NULL)", [
      ids.old, now - 2 * 3_600_000, ids.recent, now - 10 * 60_000, ids.future, now + 60_000, ids.none,
    ]);
    const out = await jobNamed("platform.purge_rate_limits").handler(run(pool));
    expect(out.deleted).toBeGreaterThanOrEqual(1);
    const left = (await owner.query("SELECT key FROM rate_limit WHERE key = ANY($1::text[])", [Object.values(ids)])).rows.map((r) => r.key);
    expect(left.sort()).toEqual([ids.recent, ids.future, ids.none].sort());
  });
});

describe("the idempotency-key purge", () => {
  it("deletes keys older than 30 days and keeps newer ones", async () => {
    const client = await ownerClient();
    const [oldKey, newKey] = [randomUUID(), randomUUID()];
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await client.query("ALTER TABLE idempotency_key DISABLE TRIGGER his_stamp"); // so created_at can be back-dated; re-enabled in this transaction
      await client.query("INSERT INTO idempotency_key (key, scope, request_hash, created_at) VALUES ($1, 'probe.x', $3, now() - interval '31 days'), ($2, 'probe.x', $3, now() - interval '29 days')", [oldKey, newKey, "a".repeat(64)]);
      await client.query("ALTER TABLE idempotency_key ENABLE TRIGGER his_stamp");
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      await client.end();
    }
    const out = await jobNamed("platform.purge_idempotency_keys").handler(run(pool));
    expect(out.deleted).toBeGreaterThanOrEqual(1);
    const left = (await owner.query("SELECT key FROM idempotency_key WHERE key = ANY($1::uuid[])", [[oldKey, newKey]])).rows.map((r) => r.key);
    expect(left).toEqual([newKey]);
  });
});

describe("without MAINT_DATABASE_URL", () => {
  it("each purge and the partition job is SKIPPED with a code, not FAILED", async () => {
    for (const job of [...purgeJobs(), auditPartitionsJob()]) {
      const runKey = `skip-${randomUUID().slice(0, 8)}`;
      const out = await runJob({ prisma, config, logger, job, runKey, workerId: "w", maint: null });
      expect(out, job.name).toEqual({ outcome: "SKIPPED", errorCode: MAINT_MISSING_CODE });
      expect((await owner.query("SELECT status, error_code FROM job_run WHERE job = $1 AND run_key = $2", [job.name, runKey])).rows[0]).toEqual({ status: "SKIPPED", error_code: MAINT_MISSING_CODE });
    }
  });
});

describe("his_maint's grants are exactly what the jobs need", () => {
  const can = async (sql, params = []) => (await owner.query(sql, params)).rows[0].ok;

  it("column and table privileges: four SELECT column lists and DELETE on three tables, nothing else, in any schema", async () => {
    const { rows: columns } = await owner.query(`
      SELECT c.relname || '.' || a.attname AS col, p.priv
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) p(priv)
       WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') AND c.relkind IN ('r', 'p', 'v', 'm')
         AND has_column_privilege('his_maint', c.oid, a.attnum, p.priv)
       ORDER BY 1, 2`);
    expect(columns.map((r) => `${r.priv} ${r.col}`)).toEqual([
      "SELECT idempotency_key.created_at",
      "SELECT idempotency_key.id",
      "SELECT rate_limit.expire",
      "SELECT rate_limit.key",
      "SELECT refresh_token.id",
      "SELECT refresh_token.session_id",
      "SELECT session.absolute_expires_at",
      "SELECT session.id",
      "SELECT session.revoked_at",
    ]);
    const { rows: tables } = await owner.query(`
      SELECT n.nspname || '.' || c.relname AS tbl, p.priv
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('TRIGGER')) p(priv)
       WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') AND c.relkind IN ('r', 'p')
         AND has_table_privilege('his_maint', c.oid, p.priv)
       ORDER BY 1, 2`);
    expect(tables.map((r) => `${r.priv} ${r.tbl}`)).toEqual(["DELETE public.idempotency_key", "DELETE public.rate_limit", "DELETE public.refresh_token"]);
    // The column test above includes inherited table-level privileges: no table is readable whole, so a patient is out of reach.
    for (const t of ["patient", "audit_event", "app_user", "security_event", "job_run", "app_setting"]) {
      expect(await can("SELECT has_any_column_privilege('his_maint', $1, 'SELECT') AS ok", [`public.${t}`]), t).toBe(false);
    }
  });

  it("schemas, functions and sequences: USAGE on public only, one function, no sequence", async () => {
    expect(await can("SELECT has_schema_privilege('his_maint', 'public', 'USAGE') AS ok")).toBe(true);
    for (const [schema, priv] of [["public", "CREATE"], ["pgboss", "USAGE"], ["pgboss", "CREATE"], ["his_partitions", "USAGE"], ["his_partitions", "CREATE"]]) {
      expect(await can("SELECT has_schema_privilege('his_maint', $1, $2) AS ok", [schema, priv]), `${schema} ${priv}`).toBe(false);
    }
    expect(await can("SELECT has_function_privilege('his_maint', 'public.his_job_audit_partitions(int)', 'EXECUTE') AS ok")).toBe(true);
    for (const fn of ["public.his_ensure_audit_partitions(int)", "public.his_enable_audit(regclass, text, text[])"]) {
      expect(await can("SELECT has_function_privilege('his_maint', $1, 'EXECUTE') AS ok", [fn]), fn).toBe(false);
    }
    const { rows } = await owner.query(`
      WITH seq AS MATERIALIZED (
        SELECT c.oid, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind = 'S' AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast'))
      SELECT relname FROM seq WHERE has_sequence_privilege('his_maint', oid, 'USAGE') OR has_sequence_privilege('his_maint', oid, 'SELECT')`);
    expect(rows).toEqual([]);
  });

  it("as the real role: it cannot read a patient, update, or delete elsewhere; its own deletes work (skipped without a superuser login)", async (t) => {
    if (!asRealMaint) t.skip();
    const code = async (sql) => (await pool.query(sql).then(() => "ok", (e) => e.code));
    expect(await code("SELECT 1 FROM patient LIMIT 1")).toBe("42501");
    expect(await code("SELECT id FROM audit_event LIMIT 1")).toBe("42501");
    expect(await code("SELECT token_hash FROM refresh_token LIMIT 1")).toBe("42501");
    expect(await code("UPDATE refresh_token SET used_at = now() WHERE false")).toBe("42501");
    expect(await code("INSERT INTO rate_limit (key) VALUES ('x')")).toBe("42501");
    expect(await code("DELETE FROM session WHERE false")).toBe("42501");
    expect(await code("DELETE FROM patient WHERE false")).toBe("42501");
    expect(await code("TRUNCATE rate_limit")).toBe("42501");
    expect(await code("SELECT id FROM refresh_token LIMIT 1")).toBe("ok");
    expect(await code("DELETE FROM refresh_token WHERE false")).toBe("ok");
  });
});

describe("the audit-partition job", () => {
  const partitions = async () => (await owner.query(`SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'public.audit_event'::regclass ORDER BY 1`)).rows.map((r) => r.relname);
  const month = (offset) => {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + offset);
    return `audit_event_${d.getUTCFullYear()}_${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };

  it("creates exactly the missing monthly partitions and is idempotent", async () => {
    const before = await partitions();
    expect(before).toEqual(expect.arrayContaining([month(0), month(3), "audit_event_default"]));
    await owner.query(`DROP TABLE his_partitions.${month(2)}, his_partitions.${month(3)}`); // empty: nothing is audited in the future
    expect(await partitions()).not.toContain(month(3));
    const out = await auditPartitionsJob().handler(run(pool));
    expect(out).toMatchObject({ monthsAhead: 3 });
    expect(await partitions()).toEqual(before); // exactly the two that were missing came back
    await auditPartitionsJob().handler(run(pool));
    expect(await partitions()).toEqual(before);
  });

  it("reports the rows that sit in the default partition (and moves none)", async () => {
    const far = "2099-06-15T00:00:00Z";
    await ownerExec("INSERT INTO audit_event (table_name, row_id, action, occurred_at) VALUES ('probe', 'x', 'INSERT', $1)", [far]);
    const lines = [];
    const out = await auditPartitionsJob().handler({ ...run(pool), logger: pino({ level: "warn" }, { write: (l) => lines.push(l) }) });
    expect(out.rowsInDefaultPartition).toBeGreaterThanOrEqual(1);
    expect(lines.join("")).toContain("default partition");
    expect((await owner.query("SELECT tableoid::regclass::text AS p FROM audit_event WHERE table_name = 'probe' AND occurred_at = $1", [far])).rows[0].p).toBe("his_partitions.audit_event_default");
  });

  it("his_app, his_report and PUBLIC cannot run the function, nor the one it wraps; a silly month count is refused", async () => {
    for (const role of ["his_app", "his_report"]) {
      for (const fn of ["public.his_job_audit_partitions(int)", "public.his_ensure_audit_partitions(int)"]) {
        expect((await owner.query("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [role, fn])).rows[0].ok, `${role} ${fn}`).toBe(false);
      }
    }
    expect(pgCode(await prisma.$queryRaw`SELECT his_job_audit_partitions(3)`.catch((e) => e))).toBe("42501");
    expect(pgCode(await prisma.$queryRaw`SELECT his_ensure_audit_partitions(3)`.catch((e) => e))).toBe("42501");
    const { rows } = await owner.query("SELECT prosecdef, proconfig FROM pg_proc WHERE proname = 'his_job_audit_partitions'");
    expect(rows[0]).toEqual({ prosecdef: true, proconfig: ["search_path=pg_catalog, public"] });
    const silly = await pool.query("SELECT his_job_audit_partitions(99)").catch((e) => e.code);
    expect(silly).toBe("22023");
  });
});
