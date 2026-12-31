// Every failure reaches the client as problem+json with a code and a request id,
// and nothing internal leaks.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LIMITER_APPLICATION_NAME } from "#platform/auth/index.js";
import { Browser, createTestContext, loginAs, ownerClient, PROBE_LIMIT, PROBE_LOCK, resetRateLimits } from "./helpers.js";

let ctx;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());

function expectProblem(res, status, code) {
  expect(res.status).toBe(status);
  expect(res.headers["content-type"]).toMatch(/^application\/problem\+json/);
  expect(res.body).toMatchObject({ status, code });
  expect(res.body.requestId).toBe(res.headers["x-request-id"]);
  expect(typeof res.body.title).toBe("string");
}

describe("error responses", () => {
  it("an unknown API route is a 404 problem", async () => {
    expectProblem(await new Browser(ctx.app).get("/api/v1/nothing-here"), 404, "not_found");
  });

  it("malformed JSON is a 400, not a crash", async () => {
    const browser = new Browser(ctx.app);
    await browser.get("/api/v1/auth/csrf");
    const res = await browser.post("/api/v1/auth/login", '{"username": "a", ', { "Content-Type": "application/json" });
    expectProblem(res, 400, "bad_request");
    expect(JSON.stringify(res.body)).not.toMatch(/Unexpected|position|SyntaxError/);
  });

  it("an oversized body is a 413", async () => {
    const browser = new Browser(ctx.app);
    await browser.get("/api/v1/auth/csrf");
    const res = await browser.post("/api/v1/auth/login", { username: "a", password: "x".repeat(200_000) });
    expectProblem(res, 413, "payload_too_large");
  });

  it("validation errors name each field", async () => {
    const browser = new Browser(ctx.app);
    await browser.get("/api/v1/auth/csrf");
    const res = await browser.post("/api/v1/auth/login", { username: "", extra: 1 });
    expectProblem(res, 422, "validation_failed");
    const fields = res.body.errors.map((e) => e.field);
    expect(fields).toContain("username");
    expect(fields).toContain("password");
  });

  it("an unexpected error is a 500 that leaks nothing", async () => {
    const res = await new Browser(ctx.app).get("/api/v1/probe/boom");
    expectProblem(res, 500, "internal");
    expect(JSON.stringify(res.body)).not.toContain("internal detail");
    expect(res.text).not.toMatch(/at .*\.js/); // no stack trace
  });

  it("a duplicate unique value is a 409 duplicate", async () => {
    expectProblem(await new Browser(ctx.app).get("/api/v1/probe/duplicate"), 409, "duplicate");
  });

  it("a CHECK constraint violation is a 422 rule_violated", async () => {
    expectProblem(await new Browser(ctx.app).get("/api/v1/probe/rule"), 422, "rule_violated");
  });

  it("a malformed id is a 400, not a 500", async () => {
    expectProblem(await new Browser(ctx.app).get("/api/v1/probe/bad-uuid"), 400, "bad_request");
  });
});

describe("busy and rate-limited", () => {
  it("a lock wait that runs out (55P03) is 503 try_again with Retry-After: 1", async () => {
    const owner = await ownerClient();
    try {
      await owner.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [PROBE_LOCK]);
      const res = await new Browser(ctx.app).get("/api/v1/probe/lock-wait");
      expectProblem(res, 503, "try_again");
      expect(res.headers["retry-after"]).toBe("1");
      expect(JSON.stringify(res.body)).not.toMatch(/lock|55P03|timeout/i);
      await owner.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [PROBE_LOCK]);
      expect((await new Browser(ctx.app).get("/api/v1/probe/lock-wait")).status).toBe(200);
    } finally {
      await owner.end();
    }
  });

  it("past a per-user limit: 429 rate_limited, with Retry-After equal to retryAfterSec", async () => {
    await resetRateLimits(ctx.prisma);
    const { browser } = await loginAs(ctx, { roles: ["hr_executive"] });
    for (let i = 0; i < PROBE_LIMIT.points; i++) expect((await browser.get("/api/v1/probe/limited")).status).toBe(200);
    const res = await browser.get("/api/v1/probe/limited");
    expectProblem(res, 429, "rate_limited");
    expect(res.body.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(res.body.retryAfterSec).toBeLessThanOrEqual(PROBE_LIMIT.durationSec);
    expect(res.headers["retry-after"]).toBe(String(res.body.retryAfterSec));

    // Another user has their own count.
    const other = await loginAs(ctx, { roles: ["hr_executive"] });
    expect((await other.browser.get("/api/v1/probe/limited")).status).toBe(200);

    // resetRateLimits forgets the counts, so tests do not depend on order.
    await resetRateLimits(ctx.prisma);
    expect((await browser.get("/api/v1/probe/limited")).status).toBe(200);
  });

  it("auth.userLimiter always counts on the counter pool, whatever pool a caller passes", async () => {
    const wrongPool = { connect: () => Promise.reject(new Error("not the counter pool")) };
    const limiter = ctx.auth.userLimiter({ keyPrefix: "probe_pool", points: 1, durationSec: 60, pool: wrongPool });
    const { user } = await loginAs(ctx, { roles: ["hr_executive"] });
    expect(await limiter.consume(user.id)).toEqual({ ok: true });
  });

  it("a limited route still needs a login first", async () => {
    expectProblem(await new Browser(ctx.app).get("/api/v1/probe/limited"), 401, "auth_required");
  });
});

describe("when a counter connection drops", () => {
  it("it is logged, not fatal, and the next limited request opens a new one", async () => {
    const lines = [];
    const logger = pino({ level: "warn" }, { write: (line) => lines.push(JSON.parse(line)) });
    const local = await createTestContext({ logger });
    try {
      const { browser } = await loginAs(local, { roles: ["hr_executive"] }); // the login counters leave an idle connection
      // his_app may end its own sessions; only the counter pools carry this name.
      const ended = await local.prisma.$queryRaw`
        SELECT pg_terminate_backend(pid) AS ended FROM pg_stat_activity
        WHERE datname = current_database() AND application_name = ${LIMITER_APPLICATION_NAME}`;
      expect(ended.length).toBeGreaterThan(0);
      const deadline = Date.now() + 3000;
      while (!lines.some((l) => l.msg === "rate-limit pool: an idle connection was lost")) {
        if (Date.now() > deadline) throw new Error("the dropped connection was not logged");
        await new Promise((r) => setTimeout(r, 20));
      }
      expect((await browser.get("/api/v1/probe/limited")).status).toBe(200);
    } finally {
      await local.close();
    }
  });
});

describe("when the database is down", () => {
  let down;
  beforeAll(async () => {
    // Port 1 refuses connections immediately.
    down = await createTestContext({ config: { DATABASE_URL: "postgresql://his_app:x@127.0.0.1:1/his_test" } });
  });
  afterAll(() => down.close());

  it("health reports 503", async () => {
    const res = await new Browser(down.app).get("/api/v1/health");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "unavailable" });
  });

  it("login answers 503 service_unavailable with Retry-After", async () => {
    const browser = new Browser(down.app);
    await browser.get("/api/v1/auth/csrf"); // needs no database
    const res = await browser.post("/api/v1/auth/login", { username: "someone", password: "anything" });
    expectProblem(res, 503, "service_unavailable");
    expect(res.headers["retry-after"]).toBe("5");
  });
});
