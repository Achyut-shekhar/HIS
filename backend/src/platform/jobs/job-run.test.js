// Leases (spec W3, W15): two claims of one key at once give one RUNNING run; a lapsed lease is taken over; a SUCCEEDED key is never run
// again; the heartbeat extends the lease; a failed run records its error code and nothing else.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "#platform/db/client.js";
import { pgCode } from "#platform/db/tx.js";
import { ownerClient, testDb } from "#test/helpers.js";
import { claimRun, finishRun, heartbeat, safeCounts, safeErrorCode, succeededKeys, successFacts } from "./job-run.js";
import { JobLeaseLost, JobSkip, needsReview, runJob } from "./runner.js";

const JOB = "platform.sweeper"; // any catalogue job name: these tests use their own run keys
const LEASE = 120;
const config = { JOB_LEASE_SEC: LEASE, JOB_HEARTBEAT_SEC: 30 };
const logger = pino({ level: "silent" });
let prisma;
let owner;
const key = () => `t-${randomUUID().slice(0, 12)}`;
const rowOf = async (runKey) => (await owner.query("SELECT * FROM job_run WHERE job = $1 AND run_key = $2", [JOB, runKey])).rows;
const T0 = new Date("2026-12-18T10:00:00Z");
const at = (sec) => new Date(T0.getTime() + sec * 1000);

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 8 });
  owner = await ownerClient();
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.end();
});

describe("claiming a run", () => {
  it("two claims of one key at once give one RUNNING run and one refusal", async () => {
    const runKey = key();
    const claims = await Promise.all(Array.from({ length: 6 }, (_, i) => claimRun(prisma, { job: JOB, runKey, workerId: `w${i}`, leaseSec: LEASE })));
    expect(claims.filter(Boolean)).toHaveLength(1);
    const rows = await rowOf(runKey);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "RUNNING", attempts: 1, finished_at: null });
    expect(rows[0].claimed_by).toMatch(/^w[0-5]$/);
  });

  it("a RUNNING run under a live lease is not taken over, and a lapsed one is (the old worker then loses its claim)", async () => {
    const runKey = key();
    const first = await claimRun(prisma, { job: JOB, runKey, workerId: "old", leaseSec: LEASE, at: at(0) });
    expect(first).toMatchObject({ attempts: 1 });
    expect(await claimRun(prisma, { job: JOB, runKey, workerId: "new", leaseSec: LEASE, at: at(LEASE - 1) })).toBeNull();
    const second = await claimRun(prisma, { job: JOB, runKey, workerId: "new", leaseSec: LEASE, at: at(LEASE) }); // lease_until <= now: lapsed
    expect(second).toMatchObject({ id: first.id, attempts: 2 });
    expect((await rowOf(runKey))[0]).toMatchObject({ claimed_by: "new", status: "RUNNING", attempts: 2 });
    expect(await heartbeat(prisma, { id: first.id, workerId: "old", leaseSec: LEASE, at: at(LEASE + 1) })).toBe(false);
    expect(await finishRun(prisma, { id: first.id, workerId: "old", status: "SUCCEEDED", at: at(LEASE + 2) })).toBe(false);
    expect((await rowOf(runKey))[0].status).toBe("RUNNING");
  });

  it("the heartbeat extends the lease, so a healthy run is not taken over", async () => {
    const runKey = key();
    const run = await claimRun(prisma, { job: JOB, runKey, workerId: "w", leaseSec: LEASE, at: at(0) });
    expect(await heartbeat(prisma, { id: run.id, workerId: "w", leaseSec: LEASE, at: at(100) })).toBe(true);
    const [row] = await rowOf(runKey);
    expect(row.lease_until.toISOString()).toBe(at(100 + LEASE).toISOString());
    expect(await claimRun(prisma, { job: JOB, runKey, workerId: "other", leaseSec: LEASE, at: at(LEASE + 50) })).toBeNull(); // 170 < 220
    expect(await claimRun(prisma, { job: JOB, runKey, workerId: "other", leaseSec: LEASE, at: at(100 + LEASE) })).not.toBeNull();
  });

  it("a SUCCEEDED key is never claimed again, and the database refuses to change it (HIS24)", async () => {
    const runKey = key();
    const run = await claimRun(prisma, { job: JOB, runKey, workerId: "w", leaseSec: LEASE });
    expect(await finishRun(prisma, { id: run.id, workerId: "w", status: "SUCCEEDED", counts: { deleted: 3 } })).toBe(true);
    expect(await claimRun(prisma, { job: JOB, runKey, workerId: "w2", leaseSec: LEASE, at: new Date(Date.now() + 10 * 86_400_000) })).toBeNull();
    const err = await prisma.$executeRaw`UPDATE job_run SET status = 'RUNNING', finished_at = NULL WHERE id = ${run.id}::uuid`.catch((e) => e);
    expect(pgCode(err)).toBe("HIS24");
    const [row] = await rowOf(runKey);
    expect(row).toMatchObject({ status: "SUCCEEDED", counts: { deleted: 3 }, error_code: null });
  });

  it("a NEEDS_REVIEW run is finished like a SUCCEEDED one: no error code, never claimed again, never changed (HIS24), and it counts as done for the overdue rule (slice 28)", async () => {
    const runKey = key();
    const run = await claimRun(prisma, { job: JOB, runKey, workerId: "w", leaseSec: LEASE });
    expect(await finishRun(prisma, { id: run.id, workerId: "w", status: "NEEDS_REVIEW", counts: { DONE_NO_CHARGE: 2 } })).toBe(true);
    const [row] = await rowOf(runKey);
    expect(row).toMatchObject({ status: "NEEDS_REVIEW", counts: { DONE_NO_CHARGE: 2 }, error_code: null });
    expect(row.finished_at).not.toBeNull();
    expect(await claimRun(prisma, { job: JOB, runKey, workerId: "w2", leaseSec: LEASE, at: new Date(Date.now() + 10 * 86_400_000) })).toBeNull();
    const err = await prisma.$executeRaw`UPDATE job_run SET status = 'RUNNING', finished_at = NULL WHERE id = ${run.id}::uuid`.catch((e) => e);
    expect(pgCode(err)).toBe("HIS24");
    const err2 = await prisma.$executeRaw`UPDATE job_run SET status = 'SUCCEEDED' WHERE id = ${run.id}::uuid`.catch((e) => e);
    expect(pgCode(err2)).toBe("HIS24");
    expect([...(await succeededKeys(prisma, JOB, [runKey, "nope"]))]).toEqual([runKey]);
    const facts = await successFacts(prisma, JOB, "TICK", "2026-12-22");
    expect(facts.lastSuccessAt).not.toBeNull();
  });

  it("a FAILED or SKIPPED key is claimed again (a retry) and starts clean", async () => {
    const runKey = key();
    const run = await claimRun(prisma, { job: JOB, runKey, workerId: "w", leaseSec: LEASE });
    await finishRun(prisma, { id: run.id, workerId: "w", status: "FAILED", errorCode: "40001", counts: { done: 1 } });
    const again = await claimRun(prisma, { job: JOB, runKey, workerId: "w2", leaseSec: LEASE, triggeredBy: "SWEEPER" });
    expect(again).toMatchObject({ id: run.id, attempts: 2 });
    expect((await rowOf(runKey))[0]).toMatchObject({ status: "RUNNING", error_code: null, finished_at: null, counts: {}, triggered_by: "SWEEPER" });
    await finishRun(prisma, { id: run.id, workerId: "w2", status: "SKIPPED", errorCode: "MAINT_DATABASE_URL_MISSING" });
    expect(await claimRun(prisma, { job: JOB, runKey, workerId: "w3", leaseSec: LEASE })).not.toBeNull();
  });

  it("the database refuses a run that starts finished, a changed key and a FAILED run with no code", async () => {
    const runKey = key();
    const bad = await prisma.$executeRaw`INSERT INTO job_run (job, run_key, status, claimed_by, lease_until, finished_at) VALUES (${JOB}, ${runKey}, 'SUCCEEDED', 'w', now(), now())`.catch((e) => e);
    expect(pgCode(bad)).toBe("HIS24");
    const run = await claimRun(prisma, { job: JOB, runKey, workerId: "w", leaseSec: LEASE });
    expect(pgCode(await prisma.$executeRaw`UPDATE job_run SET run_key = 'other' WHERE id = ${run.id}::uuid`.catch((e) => e))).toBe("42501"); // the app role may not even write the key
    expect(pgCode(await owner.query("UPDATE job_run SET run_key = 'other' WHERE id = $1", [run.id]).catch((e) => ({ code: e.code })))).toBe("HIS24");
    const noCode = await prisma.$executeRaw`UPDATE job_run SET status = 'FAILED', finished_at = now() WHERE id = ${run.id}::uuid`.catch((e) => e);
    expect(pgCode(noCode)).toBe("23514");
  });
});

describe("what is stored", () => {
  it("counts keep only whole numbers under plain names; an error code only a SQLSTATE-like token", () => {
    expect(safeCounts({ deleted: 5, name: "Asha Rawat", nested: { a: 1 }, neg: -1, frac: 1.5, "bad key": 2, ok_2: 0 })).toEqual({ deleted: 5, ok_2: 0 });
    expect(safeCounts(null)).toEqual({});
    expect(safeErrorCode("23505")).toBe("23505");
    expect(safeErrorCode("Asha Rawat has no bed")).toBe("JOB_ERROR");
    expect(safeErrorCode(undefined)).toBe("JOB_ERROR");
  });
});

describe("runJob", () => {
  const run = (job, runKey, extra = {}) => runJob({ prisma, config, logger, job, runKey, workerId: `w-${randomUUID().slice(0, 6)}`, ...extra });

  it("records SUCCEEDED with counts, and a second run of the key does not call the handler", async () => {
    const runKey = key();
    let calls = 0;
    const job = { name: JOB, handler: async () => (calls += 1, { lines: 4, note: "ignored text" }) };
    expect(await run(job, runKey)).toEqual({ outcome: "SUCCEEDED", counts: { lines: 4, note: "ignored text" } });
    expect(await run(job, runKey)).toEqual({ outcome: "NOT_CLAIMED" });
    expect(calls).toBe(1);
    expect((await rowOf(runKey))[0]).toMatchObject({ status: "SUCCEEDED", counts: { lines: 4 }, error_code: null });
  });

  it("a handler that returns needsReview(counts) ends NEEDS_REVIEW with its counts, and the key is not run again", async () => {
    const runKey = key();
    let calls = 0;
    const job = { name: JOB, handler: async () => (calls += 1, needsReview({ DONE_NO_CHARGE: 1, note: "ignored text" })) };
    expect(await run(job, runKey)).toEqual({ outcome: "NEEDS_REVIEW", counts: { DONE_NO_CHARGE: 1, note: "ignored text" } });
    expect(await run(job, runKey)).toEqual({ outcome: "NOT_CLAIMED" });
    expect(calls).toBe(1);
    expect((await rowOf(runKey))[0]).toMatchObject({ status: "NEEDS_REVIEW", counts: { DONE_NO_CHARGE: 1 }, error_code: null });
  });

  it("two workers running one key at once run the handler once", async () => {
    const runKey = key();
    let calls = 0;
    const job = { name: JOB, handler: async () => { calls += 1; await new Promise((r) => setTimeout(r, 150)); return { n: 1 }; } };
    const outcomes = await Promise.all([run(job, runKey), run(job, runKey), run(job, runKey)]);
    expect(outcomes.map((o) => o.outcome).sort()).toEqual(["NOT_CLAIMED", "NOT_CLAIMED", "SUCCEEDED"]);
    expect(calls).toBe(1);
  });

  it("a failing handler is FAILED with its SQLSTATE and no message; patient text in the error never reaches the row or the log", async () => {
    const runKey = key();
    const lines = [];
    const capture = pino({ level: "debug" }, { write: (l) => lines.push(l) });
    const job = {
      name: JOB,
      handler: async (r) => {
        await r.prisma.$executeRaw`INSERT INTO job_run (job, run_key, status, claimed_by, lease_until) VALUES ('Asha Rawat', 'x', 'RUNNING', 'w', now())`; // a real database error
      },
    };
    const out = await run(job, runKey, { logger: capture });
    expect(out).toEqual({ outcome: "FAILED", errorCode: "23514" });
    const [row] = await rowOf(runKey);
    expect(row).toMatchObject({ status: "FAILED", error_code: "23514", counts: {} });
    expect(row.finished_at).not.toBeNull();
    expect(JSON.stringify(row)).not.toMatch(/Asha|Rawat/);
    expect(lines.join("")).not.toMatch(/Asha|Rawat/);
    expect(lines.join("")).toContain("23514");
  });

  it("an error that is not a database error records its own code when it looks like one, else JOB_ERROR", async () => {
    const a = key();
    const b = key();
    expect(await run({ name: JOB, handler: async () => { throw Object.assign(new Error("x"), { code: "census_running" }); } }, a)).toMatchObject({ errorCode: "census_running" });
    expect(await run({ name: JOB, handler: async () => { throw new Error("Rohit Bisht owes 500"); } }, b)).toMatchObject({ outcome: "FAILED", errorCode: "JOB_ERROR" });
  });

  it("a JobSkip is SKIPPED with its code, not FAILED", async () => {
    const runKey = key();
    expect(await run({ name: JOB, handler: async () => { throw new JobSkip("MAINT_DATABASE_URL_MISSING"); } }, runKey)).toEqual({ outcome: "SKIPPED", errorCode: "MAINT_DATABASE_URL_MISSING" });
    expect((await rowOf(runKey))[0]).toMatchObject({ status: "SKIPPED", error_code: "MAINT_DATABASE_URL_MISSING" });
  });

  it("checkpoint extends the lease, and throws JobLeaseLost once another worker has taken the run over", async () => {
    const runKey = key();
    let seen = null;
    const clock = { now: () => at(0) };
    const job = {
      name: JOB,
      handler: async (r) => {
        await r.checkpoint(); // ours: fine
        await claimRun(prisma, { job: JOB, runKey, workerId: "thief", leaseSec: LEASE, at: at(LEASE + 10) }); // lapsed from the clock's point of view
        try {
          await r.checkpoint();
        } catch (err) {
          seen = err;
          throw err;
        }
      },
    };
    // The handler runs on a clock stuck at 0, so its own heartbeat (at 0) cannot revive a lease the thief took: it loses the claim.
    const out = await run(job, runKey, { clock });
    expect(seen).toBeInstanceOf(JobLeaseLost);
    expect(out).toEqual({ outcome: "LEASE_LOST", errorCode: "LEASE_LOST" });
    expect((await rowOf(runKey))[0]).toMatchObject({ claimed_by: "thief", status: "RUNNING" });
  });

  it("run.withTx works as the system user with the job's request id", async () => {
    const runKey = key();
    let id = null;
    await run({ name: JOB, handler: async (r) => { id = await r.withTx(async (tx) => (await tx.$queryRaw`SELECT his_current_user_id()::text AS u, current_setting('app.request_id') AS rid`)[0]); } }, runKey);
    expect(id).toEqual({ u: "4e6f11f8-7568-4f99-a722-9781243261c1", rid: `job:${JOB}:${runKey}` });
  });
});
