// GET /platform/jobs and /platform/jobs/:name/runs (spec W11, W14): permission platform.jobs.read, hospital-wide; the screen's facts.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOB_NAMES, JOB_RUNS_SHOWN, JOBS_REFRESH_SECONDS } from "@his/shared/census-rules";
import { Browser, createTestContext, createUnit, loginAs } from "#test/helpers.js";
import { createJobsModule } from "./index.js";
import { recordRun } from "./job-run.js";
import { defineJob } from "./registry.js";

let ctx;
let it_admin;
let superintendent;
let cashier;
let unitAdmin;

beforeAll(async () => {
  const custom = defineJob({ name: JOB_NAMES.CENSUS, cron: "10 1 * * *", handler: async () => {} }); // a module overriding the default schedule
  ctx = await createTestContext({ modules: [createJobsModule({ jobs: [custom] })] });
  const unit = await createUnit(ctx.prisma);
  [it_admin, superintendent, cashier, unitAdmin] = await Promise.all([
    loginAs(ctx, { roles: ["it_admin"] }),
    loginAs(ctx, { roles: ["medical_superintendent"] }),
    loginAs(ctx, { roles: ["cashier"] }),
    loginAs(ctx, { roles: ["it_admin"], unitId: unit.id }),
  ]);
});
afterAll(async () => ctx.close());

describe("who may read", () => {
  it("IT admin and medical superintendent: 200; a cashier and a unit-only grant: 403; nobody logged in: 401", async () => {
    for (const who of [it_admin, superintendent]) {
      expect((await who.browser.get("/api/v1/platform/jobs")).status).toBe(200);
      expect((await who.browser.get(`/api/v1/platform/jobs/${JOB_NAMES.SWEEPER}/runs`)).status).toBe(200);
    }
    for (const who of [cashier, unitAdmin]) {
      expect((await who.browser.get("/api/v1/platform/jobs")).status).toBe(403);
      expect((await who.browser.get(`/api/v1/platform/jobs/${JOB_NAMES.SWEEPER}/runs`)).status).toBe(403);
    }
    expect((await new Browser(ctx.app).get("/api/v1/platform/jobs")).status).toBe(401);
  });
});

describe("GET /platform/jobs", () => {
  it("lists every job of the catalogue with its words, the registered schedule and the shape the screen reads", async () => {
    const res = await it_admin.browser.get("/api/v1/platform/jobs");
    expect(res.body.refreshSeconds).toBe(JOBS_REFRESH_SECONDS);
    expect(new Date(res.body.now).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(res.body.jobs.map((j) => j.name)).toEqual(Object.values(JOB_NAMES));
    for (const job of res.body.jobs) {
      expect(Object.keys(job).sort()).toEqual(["cron", "deadlineText", "keyKind", "label", "lastRun", "lastSuccessAt", "link", "name", "overdue", "overdueKeys", "runs", "schedule"]);
    }
    const by = Object.fromEntries(res.body.jobs.map((j) => [j.name, j]));
    expect(by[JOB_NAMES.CENSUS]).toMatchObject({ cron: "10 1 * * *", schedule: "Every day at 01:10", keyKind: "DATE", link: "census", deadlineText: "Due by 02:00 the next day" });
    expect(by[JOB_NAMES.EXPIRE_HOLDS]).toMatchObject({ schedule: "Every 5 minutes", keyKind: "TICK", deadlineText: null, overdueKeys: [], link: null });
    expect(by[JOB_NAMES.AUDIT_PARTITIONS]).toMatchObject({ schedule: "On day 1 of every month at 02:00", keyKind: "MONTH", deadlineText: "Due by 08:00 on the 1st of the month" });
    expect(by[JOB_NAMES.SWEEPER].schedule).toBe("Every hour at 20 minutes past");
    expect(by[JOB_NAMES.PURGE_REFRESH_TOKENS].schedule).toBe("Every day at 03:30");
  });

  it("shows a job's last runs newest first, its last success, and an overdue run (a FAILED row is not a success)", async () => {
    const job = JOB_NAMES.PURGE_IDEMPOTENCY_KEYS;
    const [today, yesterday] = [`rt-${randomUUID().slice(0, 8)}`, `rt-${randomUUID().slice(0, 8)}`]; // keys of their own: other files' real runs share this database
    const insert = (runKey, status, startedAt, extra) => recordRun(ctx.prisma, { job, runKey, status, startedAt, errorCode: extra.error, counts: extra.counts, workerId: "host:1:abc" });
    await insert(yesterday, "SUCCEEDED", new Date(Date.now() - 86_400_000), { counts: { deleted: 12 } });
    await insert(today, "FAILED", new Date(), { error: "42501" });
    const res = await superintendent.browser.get("/api/v1/platform/jobs");
    const row = res.body.jobs.find((j) => j.name === job);
    expect(row.runs.filter((r) => r.runKey === today || r.runKey === yesterday).map((r) => r.status)).toEqual(["FAILED", "SUCCEEDED"]); // newest first
    expect(row.lastRun).toMatchObject({ runKey: today, status: "FAILED", errorCode: "42501", claimedBy: "host:1:abc", counts: {} });
    expect(row.runs.find((r) => r.runKey === yesterday)).toMatchObject({ counts: { deleted: 12 }, errorCode: null });
    expect(Number.isNaN(new Date(row.lastSuccessAt).getTime())).toBe(false);
    expect(row.runs.length).toBeLessThanOrEqual(JOB_RUNS_SHOWN);
    expect(JSON.stringify(row)).not.toMatch(/patient|uhid/i);
  });
});

describe("GET /platform/jobs/:name/runs", () => {
  it("honours limit, refuses an unknown job and a bad limit with a problem answer", async () => {
    const job = JOB_NAMES.PURGE_RATE_LIMITS;
    for (let i = 0; i < 3; i++) {
      await recordRun(ctx.prisma, { job, runKey: `r-${randomUUID().slice(0, 8)}`, status: "SUCCEEDED", workerId: "h:1:x" });
    }
    const two = await it_admin.browser.get(`/api/v1/platform/jobs/${job}/runs?limit=2`);
    expect(two.status).toBe(200);
    expect(two.body.runs).toHaveLength(2);
    expect((await it_admin.browser.get(`/api/v1/platform/jobs/${job}/runs`)).body.runs.length).toBeGreaterThanOrEqual(3);
    expect((await it_admin.browser.get("/api/v1/platform/jobs/not.a_job/runs")).status).toBe(422);
    expect((await it_admin.browser.get(`/api/v1/platform/jobs/${job}/runs?limit=0`)).status).toBe(422);
    expect((await it_admin.browser.get(`/api/v1/platform/jobs/${job}/runs?limit=101`)).status).toBe(422);
    expect((await it_admin.browser.get(`/api/v1/platform/jobs/${job}/runs?extra=1`)).status).toBe(422);
  });
});
