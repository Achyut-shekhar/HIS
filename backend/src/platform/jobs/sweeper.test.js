// The sweeper (spec W10, W15): catch-up order and its 31-day limit, retries, live leases left alone, the deadline rule for the other jobs,
// and the missed-run alarm (logged once per key, shown by the shared overdue rule).
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { JOB_NAMES } from "@his/shared/census-rules";
import { createPrisma } from "#platform/db/client.js";
import { ownerClient, testDb } from "#test/helpers.js";
import { claimRun } from "./job-run.js";
import { buildRegistry } from "./registry.js";
import { runJob } from "./runner.js";
import { alarmOverdue, candidateKeys, sweeperJob } from "./sweeper.js";

const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
let prisma;
let owner;
beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 6 });
  owner = await ownerClient();
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.end();
});

/** A fake world: the census with a recording handler, a sweeper over it, and a runner that is runJob on a fixed clock. */
function world({ now, firstDate, failOn = [], extra = [] }) {
  const clock = { now: () => new Date(now) };
  const calls = [];
  const census = {
    name: JOB_NAMES.CENSUS,
    firstDate: async () => firstDate,
    handler: async (run) => {
      calls.push(run.runKey);
      if (failOn.includes(run.runKey)) throw Object.assign(new Error("boom"), { code: "40001" });
      return { lines: 1 };
    },
  };
  const registry = new Map();
  const runner = (job, runKey, triggeredBy) => runJob({ prisma, config, logger: pino({ level: "silent" }), job, runKey, triggeredBy, workerId: "sweep-test", clock });
  let starting = false;
  const sweeper = sweeperJob({ registry, runner, workerStartedAt: new Date(now), alarmed: new Set(), onStart: () => starting });
  for (const [n, j] of buildRegistry([census, ...extra, sweeper])) registry.set(n, j);
  const sweep = (runKey = `s-${randomUUID().slice(0, 8)}`, { onStart = false } = {}) => {
    starting = onStart;
    return runJob({ prisma, config, logger: pino({ level: "silent" }), job: registry.get(JOB_NAMES.SWEEPER), runKey, workerId: "sweep-test", clock, triggeredBy: onStart ? "START" : "SCHEDULER" }).finally(() => (starting = false));
  };
  return { calls, registry, sweep, clock };
}
const NOON = (date) => `${date}T06:00:00Z`; // 11:30 in the hospital

describe("catch-up of the census", () => {
  it("runs every date without a success from the first date to yesterday, oldest first; then does nothing", async () => {
    const today = "2031-03-10";
    const w = world({ now: NOON(today), firstDate: "2031-03-05" });
    await runJob({ prisma, config, logger: pino({ level: "silent" }), job: w.registry.get(JOB_NAMES.CENSUS), runKey: "2031-03-07", workerId: "x", clock: w.clock }); // already done on time
    w.calls.length = 0;
    const out = await w.sweep();
    expect(out).toMatchObject({ outcome: "SUCCEEDED", counts: { caughtUp: 4, failed: 0, notClaimed: 0 } }); // (overdueKeys also counts the sweeper's own staleness against real runs other files left: not asserted)
    expect(w.calls).toEqual(["2031-03-05", "2031-03-06", "2031-03-08", "2031-03-09"]);
    expect((await owner.query("SELECT run_key, triggered_by FROM job_run WHERE job = $1 AND run_key = ANY($2) ORDER BY run_key", [JOB_NAMES.CENSUS, w.calls])).rows.map((r) => r.triggered_by)).toEqual(["SWEEPER", "SWEEPER", "SWEEPER", "SWEEPER"]);
    w.calls.length = 0;
    expect(await w.sweep()).toMatchObject({ counts: { caughtUp: 0 } });
    expect(w.calls).toEqual([]);
  });

  it("looks back at most 31 days even when the first date is older, and never before the first date", async () => {
    const today = "2032-03-10";
    const far = world({ now: NOON(today), firstDate: "2031-01-01" });
    await far.sweep();
    expect(far.calls).toHaveLength(31);
    expect(far.calls[0]).toBe(addDays(today, -31));
    expect(far.calls.at(-1)).toBe(addDays(today, -1));
    expect(far.calls).toEqual([...far.calls].sort());
    const near = world({ now: NOON("2033-03-10"), firstDate: "2033-03-09" });
    await near.sweep();
    expect(near.calls).toEqual(["2033-03-09"]);
  });

  it("does nothing when the census is not switched on, or the first date is today", async () => {
    const off = world({ now: NOON("2034-03-10"), firstDate: null });
    expect(await off.sweep()).toMatchObject({ counts: { caughtUp: 0 } }); // (the sweeper's own staleness is counted in overdueKeys: these clocks are years ahead of its real runs)
    const same = world({ now: NOON("2034-03-11"), firstDate: "2034-03-11" });
    await same.sweep();
    expect([...off.calls, ...same.calls]).toEqual([]);
  });

  it("retries a FAILED key, carries on past a failure, and leaves a key running under a live lease alone", async () => {
    const today = "2035-03-10";
    const w = world({ now: NOON(today), firstDate: "2035-03-05", failOn: ["2035-03-06"] });
    await claimRun(prisma, { job: JOB(), runKey: "2035-03-07", workerId: "someone-else", leaseSec: 120, at: new Date(NOON(today)) }); // running right now elsewhere
    const out = await w.sweep();
    expect(out.counts).toMatchObject({ caughtUp: 3, failed: 1, notClaimed: 1 }); // 05, 08, 09 done; 06 failed; 07 running elsewhere
    expect(w.calls).toEqual(["2035-03-05", "2035-03-06", "2035-03-08", "2035-03-09"]);
    expect((await owner.query("SELECT status, error_code FROM job_run WHERE job = $1 AND run_key = '2035-03-06'", [JOB()])).rows[0]).toEqual({ status: "FAILED", error_code: "40001" });
    const retry = world({ now: NOON(today), firstDate: "2035-03-05" }); // the cause is gone
    await retry.sweep();
    expect(retry.calls).toEqual(["2035-03-06"]); // 07 is still leased
    expect((await owner.query("SELECT status, attempts FROM job_run WHERE job = $1 AND run_key = '2035-03-06'", [JOB()])).rows[0]).toEqual({ status: "SUCCEEDED", attempts: 2 });
  });

  it("a catch-up is the same call as the on-time run: the handler gets the date and a SWEEPER trigger", async () => {
    const seen = [];
    const w = world({ now: NOON("2036-03-10"), firstDate: "2036-03-09" });
    w.registry.set(JOB_NAMES.CENSUS, { ...w.registry.get(JOB_NAMES.CENSUS), handler: async (run) => { seen.push({ date: run.date, by: run.triggeredBy }); } });
    await w.sweep();
    expect(seen).toEqual([{ date: "2036-03-09", by: "SWEEPER" }]);
  });
});
const JOB = () => JOB_NAMES.CENSUS;

describe("the other jobs", () => {
  it("a daily job (a purge) is run by the sweeper only once its deadline has passed without a success", async () => {
    const calls = [];
    const purge = { name: JOB_NAMES.PURGE_RATE_LIMITS, handler: async (run) => { calls.push(run.runKey); } };
    const base = { firstDate: null, extra: [purge] };
    const day = "2037-03-10";
    // The deadline is 08:00 hospital time = 02:30Z.
    await world({ ...base, now: `${day}T02:29:59Z` }).sweep();
    expect(calls).toEqual([]);
    await world({ ...base, now: `${day}T02:30:00Z` }).sweep(); // strictly after the deadline only
    expect(calls).toEqual([]);
    await world({ ...base, now: `${day}T02:30:01Z` }).sweep();
    expect(calls).toEqual([day]);
    await world({ ...base, now: `${day}T05:00:00Z` }).sweep();
    expect(calls).toEqual([day]); // succeeded: not again
  });

  it("a monthly job (audit partitions) runs at once when the worker starts, else after its deadline", async () => {
    const calls = [];
    const parts = { name: JOB_NAMES.AUDIT_PARTITIONS, handler: async (run) => { calls.push(run.runKey); } };
    const w = world({ now: "2038-03-10T06:00:00Z", firstDate: null, extra: [parts] });
    await w.sweep(undefined, { onStart: true });
    expect(calls).toEqual(["2038-03"]);
    const later = world({ now: "2038-04-01T02:29:00Z", firstDate: null, extra: [parts] }); // 07:59 on the 1st
    await later.sweep();
    expect(calls).toEqual(["2038-03"]);
    await world({ now: "2038-04-01T02:31:00Z", firstDate: null, extra: [parts] }).sweep();
    expect(calls).toEqual(["2038-03", "2038-04"]);
  });

  it("candidateKeys: a frequent job has none", async () => {
    expect(await candidateKeys(JOB_NAMES.EXPIRE_HOLDS, { now: new Date(), prisma })).toEqual([]);
  });
});

describe("the missed-run alarm", () => {
  const capture = () => {
    const lines = [];
    return { lines, logger: pino({ level: "error" }, { write: (l) => lines.push(JSON.parse(l)) }) };
  };

  it("logs each overdue census date once at error level, only after its deadline, and counts it", async () => {
    const { lines, logger } = capture();
    const alarmed = new Set();
    const registry = buildRegistry([{ name: JOB_NAMES.CENSUS, firstDate: async () => "2040-03-05", handler: async () => {} }]);
    // 2040-03-06 01:59:59 IST (= 03-05 20:29:59Z): the census of 03-05 is not yet due (due 02:00 on 03-06); 03-05 is the first date.
    expect(await alarmOverdue({ registry, prisma, logger, now: new Date("2040-03-05T20:29:59Z"), workerStartedAt: new Date(0), alarmed })).toBe(0);
    expect(await alarmOverdue({ registry, prisma, logger, now: new Date("2040-03-05T20:30:01Z"), workerStartedAt: new Date(0), alarmed })).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ job: JOB_NAMES.CENSUS, runKey: "2040-03-05", alert: "OVERDUE_JOB_RUN", level: 50 });
    // A day later: 03-05 and 03-06 are both overdue; only 03-06 is new to the log.
    expect(await alarmOverdue({ registry, prisma, logger, now: new Date("2040-03-06T20:31:00Z"), workerStartedAt: new Date(0), alarmed })).toBe(2);
    expect(lines.map((l) => l.runKey)).toEqual(["2040-03-05", "2040-03-06"]);
    for (const l of lines) expect(Object.keys(l).sort()).toEqual(["alert", "hostname", "job", "level", "msg", "pid", "runKey", "time"]); // ids and codes only
  });

  it("a key that succeeded is not overdue; the rule does not mind the job_run row's creation date", async () => {
    const { lines, logger } = capture();
    const registry = buildRegistry([{ name: JOB_NAMES.CENSUS, firstDate: async () => "2041-03-05", handler: async () => {} }]);
    await runJob({ prisma, config, logger: pino({ level: "silent" }), job: registry.get(JOB_NAMES.CENSUS), runKey: "2041-03-05", workerId: "w", clock: { now: () => new Date("2041-03-06T02:00:00Z") } });
    expect(await alarmOverdue({ registry, prisma, logger, now: new Date("2041-03-06T10:00:00Z"), workerStartedAt: new Date(0), alarmed: new Set() })).toBe(0);
    expect(lines).toEqual([]);
  });

  it("a frequent job is overdue when its last success is stale (30 minutes for the hold expiry), once", async () => {
    const { lines, logger } = capture();
    const registry = buildRegistry([{ name: JOB_NAMES.EXPIRE_HOLDS, handler: async () => {} }]);
    // Other files on this worker (the holds job test) leave a real-time success of this job in the shared database; the rule here is "no success yet".
    await owner.query("DELETE FROM job_run WHERE job = $1", [JOB_NAMES.EXPIRE_HOLDS]);
    const alarmed = new Set();
    const start = new Date("2042-03-10T06:00:00Z");
    expect(await alarmOverdue({ registry, prisma, logger, now: new Date(start.getTime() + 29 * 60_000), workerStartedAt: start, alarmed })).toBe(0);
    expect(await alarmOverdue({ registry, prisma, logger, now: new Date(start.getTime() + 31 * 60_000), workerStartedAt: start, alarmed })).toBe(1);
    await alarmOverdue({ registry, prisma, logger, now: new Date(start.getTime() + 40 * 60_000), workerStartedAt: start, alarmed });
    expect(lines).toHaveLength(1);
  });
});

describe("hospital dates in the sweeper's keys", () => {
  it("the day changes at 18:30Z", () => {
    expect(hospitalDate(new Date("2026-12-13T18:29:59Z"))).toBe("2026-12-13");
    expect(hospitalDate(new Date("2026-12-13T18:30:00Z"))).toBe("2026-12-14");
  });
});
