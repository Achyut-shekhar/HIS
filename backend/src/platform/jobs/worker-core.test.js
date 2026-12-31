// The worker with a real pg-boss on the test database (once: its queue and schedule rows stay in this worker's database copy). pg-boss
// runs as his_app with migrate and createSchema off, so the grants of the pgboss schema migration are what is proven here.
import { PgBoss } from "pg-boss";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOB_NAMES } from "@his/shared/census-rules";
import { createPrisma } from "#platform/db/client.js";
import { pgCode } from "#platform/db/tx.js";
import { ownerClient, testConfig, testDb } from "#test/helpers.js";
import { createWorker } from "./worker-core.js";

let prisma;
let owner;
const lines = [];
const logger = pino({ level: "info" }, { write: (l) => lines.push(JSON.parse(l)) });
beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 4 });
  owner = await ownerClient();
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.end();
});

describe("the runtime role and the pgboss schema", () => {
  it("his_app can use the schema but not create or alter anything in it; no other role can touch it", async () => {
    const err = await prisma.$executeRawUnsafe("CREATE TABLE pgboss.not_allowed (id int)").catch((e) => e);
    expect(pgCode(err)).toBe("42501");
    expect(pgCode(await prisma.$executeRawUnsafe("ALTER TABLE pgboss.job ADD COLUMN x int").catch((e) => e))).toBe("42501");
    expect(pgCode(await prisma.$executeRawUnsafe("DROP TABLE pgboss.version").catch((e) => e))).toBe("42501");
    const q = async (sql) => (await owner.query(sql)).rows[0].ok;
    expect(await q("SELECT has_schema_privilege('his_app', 'pgboss', 'USAGE') AS ok")).toBe(true);
    expect(await q("SELECT has_schema_privilege('his_app', 'pgboss', 'CREATE') AS ok")).toBe(false);
    for (const role of ["his_report", "his_maint"]) expect(await q(`SELECT has_schema_privilege('${role}', 'pgboss', 'USAGE') AS ok`), role).toBe(false);
    expect((await owner.query("SELECT version FROM pgboss.version")).rows[0].version).toBe(49);
  });
});

describe("start and stop", () => {
  it("creates a queue and a schedule per job, records the start-up sweep, and a second worker starts on the same database", async () => {
    const config = testConfig({ WORKER_STOP_SEC: "10", MAINT_DATABASE_URL: "" }); // this test is about the missing login: the developer's own .env may hold one
    const seen = [];
    const census = { name: JOB_NAMES.CENSUS, firstDate: async () => null, handler: async (run) => { seen.push(run.runKey); } };
    const worker = createWorker({ config, prisma, logger, moduleJobs: [census] });
    await worker.start();
    try {
      const names = [...worker.registry.keys()].sort();
      expect(names).toEqual([JOB_NAMES.ALERT_ESCALATIONS, JOB_NAMES.AUDIT_PARTITIONS, JOB_NAMES.CENSUS, JOB_NAMES.PURGE_IDEMPOTENCY_KEYS, JOB_NAMES.PURGE_RATE_LIMITS, JOB_NAMES.PURGE_REFRESH_TOKENS, JOB_NAMES.SWEEPER].sort());
      const queues = (await owner.query("SELECT name, retry_limit, expire_seconds FROM pgboss.queue WHERE name = ANY($1) ORDER BY name", [names])).rows;
      expect(queues.map((q) => q.name)).toEqual(names);
      for (const q of queues) expect(q).toMatchObject({ retry_limit: 0, expire_seconds: config.JOB_EXPIRE_SEC });
      const schedules = Object.fromEntries((await owner.query("SELECT name, cron, timezone FROM pgboss.schedule WHERE name = ANY($1)", [names])).rows.map((r) => [r.name, r]));
      expect(schedules[JOB_NAMES.CENSUS]).toMatchObject({ cron: "5 0 * * *", timezone: "Asia/Kolkata" });
      expect(schedules[JOB_NAMES.SWEEPER]).toMatchObject({ cron: "20 * * * *", timezone: "Asia/Kolkata" });
      // The sweeper ran once at start (triggered by START) and, with no MAINT_DATABASE_URL here, the monthly partition job was SKIPPED.
      const runs = (await owner.query("SELECT job, status, triggered_by, error_code FROM job_run WHERE job = ANY($1) AND triggered_by IN ('START', 'SWEEPER') AND claimed_by = $2 ORDER BY job", [names, worker.workerId])).rows;
      expect(runs).toEqual(expect.arrayContaining([
        { job: JOB_NAMES.SWEEPER, status: "SUCCEEDED", triggered_by: "START", error_code: null },
        { job: JOB_NAMES.AUDIT_PARTITIONS, status: "SKIPPED", triggered_by: "SWEEPER", error_code: "MAINT_DATABASE_URL_MISSING" },
      ]));
      expect(lines.some((l) => l.code === "MAINT_DATABASE_URL_MISSING" && l.level === 40)).toBe(true); // one warning at start
    } finally {
      await worker.stop();
    }
    const again = createWorker({ config, prisma, logger, moduleJobs: [census] });
    await again.start();
    await again.stop();
    expect(seen).toEqual([]); // census not switched on: no date was run
  }, 60_000);

  it("a schedule left by a job that no longer exists is removed at start", async () => {
    const config = testConfig({ WORKER_STOP_SEC: "10", MAINT_DATABASE_URL: "" }); // this test is about the missing login: the developer's own .env may hold one
    // What an older version of the worker may have left: a queue and a cron schedule that no registry knows.
    const old = new PgBoss({ connectionString: config.DATABASE_URL, schema: "pgboss", migrate: false, createSchema: false, reindex: false, supervise: false, schedule: false, max: 2 });
    old.on("error", () => {});
    await old.start();
    await old.createQueue("old.removed_job");
    await old.schedule("old.removed_job", "0 4 * * *", {}, { tz: "Asia/Kolkata" });
    await old.stop({ graceful: true, close: true, timeout: 5000 });
    expect((await owner.query("SELECT count(*)::int AS n FROM pgboss.schedule WHERE name = 'old.removed_job'")).rows[0].n).toBe(1);
    const worker = createWorker({ config, prisma, logger });
    await worker.start();
    await worker.stop();
    expect((await owner.query("SELECT count(*)::int AS n FROM pgboss.schedule WHERE name = 'old.removed_job'")).rows[0].n).toBe(0);
  }, 60_000);
});
