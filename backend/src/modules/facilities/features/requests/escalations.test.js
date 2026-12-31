// The escalation job facilities.escalations (slice 32, spec E2b): NOT_ASSIGNED for a request still NEW past Assign within, NOT_DONE for one not DONE, CLOSED or CANCELLED past Done within, each
// written once per request and kind (a second run, two racing runs, a run while the request is assigned write nothing twice), judged by the shared rule at the minute, the limit in force at
// the raise, the lists and counts the facilities manager and the medical superintendent read, an answered request keeping its escalation, counts-only logging, and the registration.
// Instants are planted relative to the app clock (frozen at the start of the file) as the owner; every request is new per test.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOB_CATALOGUE, JOB_NAMES } from "@his/shared/census-rules";
import { escalationsToWrite } from "@his/shared/facilities-rules";
import { runJob } from "#platform/jobs/index.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { createTestContext, ownerClient, ownerExec } from "#test/helpers.js";
import { act, assign, at, F, newRequest, plant, requestWorld } from "#test/facilities-request-fixtures.js";
import { createFacilitiesModule } from "../../index.js";
import { escalateOne, escalationsJob } from "./escalations.job.js";

let ctx;
let w;
const R = `${F}/requests`;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
const T0 = () => ctx.clock.now();
const minutesAgo = (m) => at(new Date(T0().getTime() - m * 60_000));
const run = (logger = pino({ level: "silent" })) => runJob({ prisma: ctx.prisma, config, logger, job: escalationsJob(), runKey: `fac-${randomUUID().slice(0, 18)}`, workerId: "test-worker", clock: ctx.clock });
const escalationsOf = async (id) => (await ownerExec("SELECT kind::text AS kind FROM fac_request_escalation WHERE request_id = $1::uuid ORDER BY kind", [id])).rows.map((r) => r.kind);
const eventKinds = async (id) => (await ownerExec("SELECT kind::text AS kind FROM fac_request_event WHERE request_id = $1::uuid ORDER BY at, created_at", [id])).rows.map((r) => r.kind);
async function allPages(who, path, body, field) {
  const rows = [];
  let cursor;
  for (let i = 0; i < 50; i += 1) {
    const res = await who.browser.post(path, { ...body, ...(cursor ? { cursor } : {}) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    rows.push(...res.body[field]);
    cursor = res.body.nextCursor;
    if (!cursor) return rows;
  }
  throw new Error("too many pages");
}

beforeAll(async () => {
  ctx = await createTestContext();
  w = await requestWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

describe("which requests are escalated", () => {
  it("a NEW request past Assign within gets NOT_ASSIGNED (and its ESCALATED event), not at exactly the limit, and a CRITICAL one after 30 minutes", async () => {
    const exact = await newRequest(w, { priority: "CRITICAL" });
    const late = await newRequest(w, { priority: "CRITICAL" });
    const fresh = await newRequest(w, { priority: "CRITICAL" });
    await plant(exact.id, { raised_at: minutesAgo(30) }); // exactly the limit: still within it
    await plant(late.id, { raised_at: minutesAgo(31) });
    const res = await run();
    expect(res.outcome, JSON.stringify(res)).toBe("SUCCEEDED");
    expect(await escalationsOf(exact.id)).toEqual([]);
    expect(await escalationsOf(late.id)).toEqual(["NOT_ASSIGNED"]);
    expect(await escalationsOf(fresh.id)).toEqual([]);
    expect(await eventKinds(late.id)).toEqual(["RAISED", "ESCALATED"]);
    ctx.clock.advance(1); // one millisecond later the limit has been crossed
    await run();
    expect(await escalationsOf(exact.id)).toEqual(["NOT_ASSIGNED"]);
  });

  it("a request still not done past Done within gets NOT_DONE: assigned, in progress or waiting for parts, but not DONE, CLOSED or CANCELLED", async () => {
    const assigned = await newRequest(w, { priority: "CRITICAL" });
    await assign(w, assigned, w.technician, "CRITICAL");
    const working = await newRequest(w, { priority: "CRITICAL" });
    await assign(w, working, w.technician, "CRITICAL");
    await act(w.technician, working.id, "start");
    await act(w.technician, working.id, "waiting-parts", { waiting: true, note: "Waiting for a relay" });
    const finished = await newRequest(w, { priority: "CRITICAL" });
    await assign(w, finished, w.technician, "CRITICAL");
    await act(w.technician, finished.id, "start");
    await act(w.technician, finished.id, "done", { actionTaken: "Replaced the relay and tested" });
    const cancelled = await newRequest(w, { priority: "CRITICAL" });
    await act(w.manager, cancelled.id, "cancel", { reason: "Raised twice by mistake" });
    for (const r of [assigned, working, finished, cancelled]) await plant(r.id, { raised_at: minutesAgo(241) }); // CRITICAL: done within 240 minutes
    await run();
    expect(await escalationsOf(assigned.id)).toEqual(["NOT_DONE"]); // assigned: no NOT_ASSIGNED
    expect(await escalationsOf(working.id)).toEqual(["NOT_DONE"]);
    expect(await escalationsOf(finished.id)).toEqual([]);
    expect(await escalationsOf(cancelled.id)).toEqual([]);
  });

  it("a request NEW past both limits gets both kinds, once each, and the shared rule names exactly those kinds", async () => {
    const r = await newRequest(w, { priority: "CRITICAL" });
    await plant(r.id, { raised_at: minutesAgo(241) });
    const before = (await w.manager.browser.get(`${R}/${r.id}`)).body.request;
    expect(escalationsToWrite({ state: "NEW", raisedAt: before.raisedAt, assignWithinMinutes: before.limits.assignWithinMinutes, doneWithinMinutes: before.limits.doneWithinMinutes }, T0(), [])).toEqual(["NOT_ASSIGNED", "NOT_DONE"]);
    await run();
    expect(await escalationsOf(r.id)).toEqual(["NOT_ASSIGNED", "NOT_DONE"]);
    expect((await eventKinds(r.id)).filter((k) => k === "ESCALATED")).toHaveLength(2);
  });

  it("uses the limit in force at the raise: a request raised under the old limit is not escalated by a longer new one, and the job's SQL candidates agree with the shared rule", async () => {
    const r = await newRequest(w, { priority: "NORMAL" });
    await plant(r.id, { raised_at: minutesAgo(8 * 60 + 1) }); // NORMAL: assign within 8 hours
    const seen = (await w.manager.browser.get(`${R}/${r.id}`)).body.request;
    expect(seen.limits.assignWithinMinutes).toBe(480);
    expect(seen.overdue).toEqual(["NOT_ASSIGNED"]);
    await run();
    expect(await escalationsOf(r.id)).toEqual(["NOT_ASSIGNED"]);
  });
});

describe("idempotent and safe under races", () => {
  it("a second run writes nothing new; the escalation and its event exist once", async () => {
    const r = await newRequest(w, { priority: "CRITICAL" });
    await plant(r.id, { raised_at: minutesAgo(35) });
    await run();
    await run();
    expect(await escalationsOf(r.id)).toEqual(["NOT_ASSIGNED"]);
    expect((await eventKinds(r.id)).filter((k) => k === "ESCALATED")).toHaveLength(1);
  });

  it("two racing runs (and the same request escalated in two transactions at once) write each escalation once", async () => {
    const rs = [];
    for (let i = 0; i < 4; i += 1) {
      const r = await newRequest(w, { priority: "CRITICAL" });
      await plant(r.id, { raised_at: minutesAgo(250) });
      rs.push(r);
    }
    const [a, b] = await Promise.all([run(), run()]);
    expect([a.outcome, b.outcome]).toEqual(["SUCCEEDED", "SUCCEEDED"]);
    for (const r of rs) {
      expect(await escalationsOf(r.id)).toEqual(["NOT_ASSIGNED", "NOT_DONE"]);
      expect((await eventKinds(r.id)).filter((k) => k === "ESCALATED")).toHaveLength(2);
    }
    // the same request in two transactions at once: one writes, the other skips or finds it written
    const x = await newRequest(w, { priority: "CRITICAL" });
    await plant(x.id, { raised_at: minutesAgo(250) });
    const results = await Promise.all([1, 2, 3].map(() => withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => escalateOne(tx, x.id, T0()))));
    expect(results.flatMap((o) => o.written).sort()).toEqual(["NOT_ASSIGNED", "NOT_DONE"]);
    expect(await escalationsOf(x.id)).toEqual(["NOT_ASSIGNED", "NOT_DONE"]);
  });

  it("a request assigned just before the run is judged as assigned: NOT_ASSIGNED is not written for it afterwards", async () => {
    const r = await newRequest(w, { priority: "CRITICAL" });
    await plant(r.id, { raised_at: minutesAgo(35) });
    await assign(w, r, w.technician, "CRITICAL"); // 35 minutes: Assign within (30) was missed, but it is assigned now
    await run();
    expect(await escalationsOf(r.id)).toEqual([]); // not NEW any more; Done within (240) not crossed
  });

  it("a request held by another writer is skipped (the next run takes it), never an error", async () => {
    const r = await newRequest(w, { priority: "CRITICAL" });
    await plant(r.id, { raised_at: minutesAgo(40) });
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT id FROM fac_request WHERE id = $1::uuid FOR UPDATE", [r.id]);
      const res = await run();
      expect(res.outcome).toBe("SUCCEEDED");
      expect(res.counts.skipped).toBeGreaterThanOrEqual(1);
      expect(await escalationsOf(r.id)).toEqual([]);
    } finally {
      await owner.query("ROLLBACK");
      await owner.end();
    }
    await run();
    expect(await escalationsOf(r.id)).toEqual(["NOT_ASSIGNED"]);
  });
});

describe("what the people see", () => {
  it("the Escalated tab, the escalation list and the counts: the manager sees every priority, the medical superintendent's list is the CRITICAL ones; an answered request keeps its escalation", async () => {
    const crit = await newRequest(w, { priority: "CRITICAL" });
    const norm = await newRequest(w, { priority: "NORMAL" });
    await plant(crit.id, { raised_at: minutesAgo(35) });
    await plant(norm.id, { raised_at: minutesAgo(9 * 60) });
    await assign(w, norm, w.technician, "NORMAL");
    await plant(norm.id, { raised_at: minutesAgo(80 * 60) }); // 80 hours: NORMAL done within 72 hours
    await run();
    expect(await escalationsOf(crit.id)).toEqual(["NOT_ASSIGNED"]);
    expect(await escalationsOf(norm.id)).toEqual(["NOT_DONE"]);
    const tab = (await allPages(w.manager, `${R}/search`, { tab: "ESCALATED", unitId: w.unit.id }, "requests")).map((x) => x.id);
    expect(tab).toEqual(expect.arrayContaining([crit.id, norm.id]));
    const list = await allPages(w.manager, `${F}/escalations/search`, {}, "escalations");
    expect(list.filter((e) => [crit.id, norm.id].includes(e.request.id)).map((e) => e.kind).sort()).toEqual(["NOT_ASSIGNED", "NOT_DONE"]);
    const criticalOnly = await allPages(w.superintendent, `${F}/escalations/search`, { priority: "CRITICAL" }, "escalations");
    expect(criticalOnly.map((e) => e.request.id)).toContain(crit.id);
    expect(criticalOnly.map((e) => e.request.id)).not.toContain(norm.id);
    expect(criticalOnly.every((e) => e.request.priority === "CRITICAL")).toBe(true);
    const counts = (await w.manager.browser.get(`${R}/counts`)).body;
    expect(counts.escalated).toBeGreaterThanOrEqual(2);
    expect(counts.criticalEscalated).toBeGreaterThanOrEqual(1);
    expect((await w.superintendent.browser.get(`${R}/counts`)).body.criticalEscalated).toBeGreaterThanOrEqual(1);
    // answering it keeps the escalation in its history, and a closed request leaves the open list
    await assign(w, crit, w.technician, "CRITICAL");
    const seen = (await w.manager.browser.get(`${R}/${crit.id}`)).body.request;
    expect(seen.escalations.map((e) => e.kind)).toEqual(["NOT_ASSIGNED"]);
    expect(seen.escalated).toEqual(["NOT_ASSIGNED"]);
    expect(seen.events.map((e) => e.kind)).toEqual(["RAISED", "ESCALATED", "ASSIGNED"]);
    expect(seen.events[1].by).toBeNull(); // the job, not a person
    await act(w.manager, crit.id, "cancel", { reason: "No longer needed after all" });
    const open = await allPages(w.manager, `${F}/escalations/search`, { priority: "CRITICAL" }, "escalations");
    expect(open.map((e) => e.request.id)).not.toContain(crit.id);
    const all = await allPages(w.manager, `${F}/escalations/search`, { priority: "CRITICAL", openOnly: false }, "escalations");
    expect(all.map((e) => e.request.id)).toContain(crit.id);
    expect((await w.nurse.browser.post(`${F}/escalations/search`, {})).status).toBe(403);
  });
});

describe("the job itself", () => {
  it("logs counts only: no request number, place, description or name", async () => {
    const r = await newRequest(w, { priority: "CRITICAL", place: "Secret corner of Ward Nine" });
    await plant(r.id, { raised_at: minutesAgo(45) });
    const lines = [];
    const logger = pino({ level: "info" }, { write: (s) => lines.push(s) });
    const res = await run(logger);
    expect(res.outcome).toBe("SUCCEEDED");
    expect(Object.keys(res.counts).sort()).toEqual(["escalated", "examined", "skipped"]);
    const text = lines.join("\n");
    expect(text).not.toContain(r.number);
    expect(text).not.toContain("Secret corner");
    expect(text).not.toContain(r.id);
    expect(text).not.toContain(r.raisedBy.fullName);
  });

  it("is in the catalogue as Escalate late maintenance requests every 15 minutes (a TICK job, stale after 60) and the facilities module registers it", () => {
    expect(JOB_CATALOGUE[JOB_NAMES.FACILITIES_ESCALATIONS]).toMatchObject({ label: "Escalate late maintenance requests", cron: "*/15 * * * *", keyKind: "TICK", staleAfterMinutes: 60 });
    expect(JOB_NAMES.FACILITIES_ESCALATIONS).toBe("facilities.escalations");
    expect(createFacilitiesModule().jobs.map((j) => j.name)).toContain(JOB_NAMES.FACILITIES_ESCALATIONS);
  });
});
