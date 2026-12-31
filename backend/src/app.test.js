// createApp wiring: what module routers receive, which modules it accepts, and
// that request logs carry paths, never query strings.
import express from "express";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Browser, createClock, createTestContext } from "#test/helpers.js";
import { createApp } from "./app.js";

const silent = pino({ level: "silent" });

/** A pino logger whose lines (parsed) land in `lines`. */
function capturingLogger() {
  const lines = [];
  const logger = pino({ level: "debug" }, { write: (line) => lines.push(JSON.parse(line)) });
  return { logger, lines };
}

async function eventually(fn, { timeoutMs = 2000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (fn()) return;
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("module routers", () => {
  let ctx;
  beforeAll(async () => {
    ctx = await createTestContext({ clock: createClock("2026-06-30T18:29:59Z") });
  });
  afterAll(() => ctx.close());

  it("receive the injected clock as now()", async () => {
    const res = await new Browser(ctx.app).get("/api/v1/probe/clock");
    expect(res.body).toEqual({ now: "2026-06-30T18:29:59.000Z" });
    ctx.clock.advance(1000);
    expect((await new Browser(ctx.app).get("/api/v1/probe/clock")).body).toEqual({ now: "2026-06-30T18:30:00.000Z" });
  });

  it("receive { auth, prisma, config, logger, now }, now defaulting to the real clock", () => {
    let deps;
    createApp({
      config: ctx.config,
      prisma: ctx.prisma,
      logger: silent,
      auth: ctx.auth,
      modules: [{ path: "/capture", router: (d) => ((deps = d), express.Router()) }],
    });
    expect(Object.keys(deps).sort()).toEqual(["auth", "config", "logger", "now", "prisma"]);
    expect(deps.auth).toBe(ctx.auth);
    expect(Math.abs(deps.now().getTime() - Date.now())).toBeLessThan(5000);
  });

  it.each([
    ["a module without a router", [{ path: "/x" }]],
    ["a path without a slash", [{ path: "x", router: () => express.Router() }]],
    ["a nested path", [{ path: "/a/b", router: () => express.Router() }]],
    ["the auth routes' path", [{ path: "/auth", router: () => express.Router() }]],
    ["two modules on one path", [{ path: "/x", router: () => express.Router() }, { path: "/x", router: () => express.Router() }]],
  ])("refuses %s at start-up", (_, modules) => {
    expect(() => createApp({ config: ctx.config, prisma: ctx.prisma, logger: silent, auth: ctx.auth, modules })).toThrow();
  });

  it("refuses a clock that is not a function", () => {
    expect(() => createApp({ config: ctx.config, prisma: ctx.prisma, logger: silent, auth: ctx.auth, now: new Date() })).toThrow(TypeError);
  });
});

describe("request logs", () => {
  let ctx;
  let lines;
  beforeAll(async () => {
    const captured = capturingLogger();
    lines = captured.lines;
    ctx = await createTestContext({ logger: captured.logger });
  });
  afterAll(() => ctx.close());

  it("log the path without the query string, on outcome and error lines alike", async () => {
    const before = lines.length;
    const browser = new Browser(ctx.app);
    const missing = await browser.get("/api/v1/nothing-here?name=Syntheticname&mobile=6123456789");
    const boom = await browser.get("/api/v1/probe/boom?uhid=48219937010");
    expect([missing.status, boom.status]).toEqual([404, 500]);

    await eventually(() => lines.slice(before).filter((l) => l.req && l.res).length >= 2);
    const mine = lines.slice(before);
    const urls = mine.filter((l) => l.req).map((l) => l.req.url);
    expect(urls).toContain("/api/v1/nothing-here");
    expect(urls).toContain("/api/v1/probe/boom");
    expect(urls.every((u) => !u.includes("?"))).toBe(true);
    expect(mine.some((l) => l.msg === "request failed" && l.req?.url === "/api/v1/probe/boom")).toBe(true);
    const raw = JSON.stringify(mine);
    for (const value of ["Syntheticname", "6123456789", "48219937010"]) expect(raw).not.toContain(value);
  });
});
