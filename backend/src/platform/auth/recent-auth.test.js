// requireRecentAuth (decision D6): sensitive actions need the session to have
// proved who it is within the last 5 minutes. Completing a login counts, and
// so does the password change that re-issues the session; refreshing the
// access token does not.
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { REAUTH_MAX_AGE_SEC } from "@his/shared/contracts/auth";
import { PROBLEM } from "@his/shared/problems";
import { Browser, createClock, createStaffUser, createTestContext, ownerClient, resetLoginLimits } from "#test/helpers.js";
import { isRecentAuth, REAUTH_MAX_AGE_LIMIT_SEC, requireRecentAuth } from "./index.js";

const SEC = 1000;
const MIN = 60 * SEC;
const START = "2026-12-14T04:30:00Z";
const clock = createClock(START);
let ctx;

// A module with one sensitive action behind the default window, one behind a
// one-minute window, and one wired without authenticate() (a bug).
const sensitiveModule = {
  path: "/sensitive",
  router: ({ auth }) =>
    express
      .Router()
      .post("/", auth.authenticate(), requireRecentAuth(), (req, res) => res.status(204).end())
      .post("/short", auth.authenticate(), requireRecentAuth(60), (req, res) => res.status(204).end())
      .post("/unwired", requireRecentAuth(), (req, res) => res.status(204).end()),
};

beforeAll(async () => {
  ctx = await createTestContext({ clock, modules: [sensitiveModule] });
});
afterAll(() => ctx.close());
beforeEach(async () => {
  clock.set(START);
  await resetLoginLimits(ctx.prisma);
});

async function loggedIn(opts) {
  const user = await createStaffUser(ctx.prisma, opts);
  const browser = new Browser(ctx.app);
  const res = await browser.login(user.username, user.password);
  expect(res.status).toBe(200);
  return { user, browser };
}

const reauthAtOf = async (userId) =>
  (await ctx.prisma.session.findMany({ where: { userId, revokedAt: null }, select: { reauthAt: true } })).map((s) => s.reauthAt);

function expectReauthRequired(res) {
  expect(res.status).toBe(403);
  expect(res.body.code).toBe(PROBLEM.REAUTH_REQUIRED);
  expect(res.headers["content-type"]).toMatch(/^application\/problem\+json/);
}

describe("requireRecentAuth over HTTP", () => {
  it("the window is 5 minutes, shared with the screens", () => {
    expect(REAUTH_MAX_AGE_SEC).toBe(300);
  });

  it("completing a login counts: the new session's reauthAt is the login time", async () => {
    const { user, browser } = await loggedIn();
    expect(await reauthAtOf(user.id)).toEqual([new Date(START)]);
    expect((await browser.post("/api/v1/sensitive")).status).toBe(204);
  });

  it("passes at exactly 5 minutes after login and refuses 1 ms later", async () => {
    const { browser } = await loggedIn();
    clock.advance(REAUTH_MAX_AGE_SEC * SEC);
    expect((await browser.post("/api/v1/sensitive")).status).toBe(204);
    clock.advance(1);
    expectReauthRequired(await browser.post("/api/v1/sensitive"));
  });

  it("a route may ask for a shorter window", async () => {
    const { browser } = await loggedIn();
    clock.advance(MIN);
    expect((await browser.post("/api/v1/sensitive/short")).status).toBe(204);
    clock.advance(1);
    expectReauthRequired(await browser.post("/api/v1/sensitive/short"));
    expect((await browser.post("/api/v1/sensitive")).status).toBe(204);
  });

  it("refreshing the access token does not renew the proof", async () => {
    const { browser } = await loggedIn();
    clock.advance(4 * MIN);
    expect((await browser.refresh()).status).toBe(200);
    clock.advance(1 * MIN + SEC);
    expectReauthRequired(await browser.post("/api/v1/sensitive"));
    // The session itself is fine: only the sensitive action is refused.
    expect((await browser.me()).status).toBe(200);
  });

  it("a session without a reauthAt (made before this rule) is refused, not let through", async () => {
    const { user, browser } = await loggedIn();
    // The application never clears reauth_at; the owner stands in for a row
    // that predates the column.
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [user.id]);
      await owner.query("UPDATE session SET reauth_at = NULL WHERE user_id = $1", [user.id]);
      await owner.query("COMMIT");
    } finally {
      await owner.end();
    }
    ctx.auth.cache.invalidateUser(user.id);
    expectReauthRequired(await browser.post("/api/v1/sensitive"));
  });

  it("changing the password re-issues the session with a fresh reauthAt", async () => {
    const { user, browser } = await loggedIn({ roles: ["front_office"] });
    clock.advance(4 * MIN);
    const changed = await browser.post("/api/v1/auth/password", { currentPassword: user.password, newPassword: "a brand new passphrase 7" });
    expect(changed.status).toBe(200);
    const at = new Date(clock.now());
    expect(await reauthAtOf(user.id)).toEqual([at]);
    clock.advance(REAUTH_MAX_AGE_SEC * SEC);
    expect((await browser.post("/api/v1/sensitive")).status).toBe(204);
    clock.advance(1);
    expectReauthRequired(await browser.post("/api/v1/sensitive"));
  });

  // A logged-out browser that has its CSRF cookie, as the login page does.
  async function anonymous() {
    const browser = new Browser(ctx.app);
    expect((await browser.get("/api/v1/auth/csrf")).status).toBeLessThan(300);
    return browser;
  }

  it("a logged-out request is refused by authenticate() first", async () => {
    const res = await (await anonymous()).post("/api/v1/sensitive");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe(PROBLEM.AUTH_REQUIRED);
  });

  it("wired without authenticate() it fails closed as a 500", async () => {
    const res = await (await anonymous()).post("/api/v1/sensitive/unwired");
    expect(res.status).toBe(500);
    expect(res.body.code).toBe(PROBLEM.INTERNAL);
  });
});

describe("isRecentAuth", () => {
  const at = new Date(START);
  const after = (ms) => ({ reauthAt: at, authenticatedAt: new Date(at.getTime() + ms) });

  it("counts from reauthAt to the time the request was authenticated", () => {
    expect(isRecentAuth(after(0))).toBe(true);
    expect(isRecentAuth(after(300 * SEC))).toBe(true);
    expect(isRecentAuth(after(300 * SEC + 1))).toBe(false);
    expect(isRecentAuth(after(60 * SEC), 60)).toBe(true);
    expect(isRecentAuth(after(60 * SEC + 1), 60)).toBe(false);
  });

  it("does not trust a proof dated more than a moment in the future", () => {
    expect(isRecentAuth(after(-5 * SEC))).toBe(true);
    expect(isRecentAuth(after(-5 * SEC - 1))).toBe(false);
    expect(isRecentAuth(after(-24 * 60 * MIN))).toBe(false);
  });

  it("refuses anything that is not a pair of valid dates", () => {
    for (const principal of [
      undefined,
      null,
      {},
      { reauthAt: null, authenticatedAt: at },
      { reauthAt: at },
      { reauthAt: START, authenticatedAt: at },
      { reauthAt: at.getTime(), authenticatedAt: at },
      { reauthAt: new Date(NaN), authenticatedAt: at },
      { reauthAt: at, authenticatedAt: new Date(NaN) },
      { reauthAt: { getTime: () => at.getTime() }, authenticatedAt: at },
    ]) {
      expect(isRecentAuth(principal)).toBe(false);
    }
  });
});

describe("requireRecentAuth as middleware", () => {
  const run = (auth, maxAgeSec) => {
    const mw = maxAgeSec === undefined ? requireRecentAuth() : requireRecentAuth(maxAgeSec);
    let nextCalls = 0;
    try {
      mw({ auth }, {}, () => nextCalls++);
      return { nextCalls };
    } catch (err) {
      return { nextCalls, err };
    }
  };
  const at = new Date(START);

  it("calls next() once for a recent proof", () => {
    expect(run({ reauthAt: at, authenticatedAt: at })).toEqual({ nextCalls: 1 });
  });

  it("throws 403 reauth_required, never calling next(), for an old one", () => {
    const { nextCalls, err } = run({ reauthAt: at, authenticatedAt: new Date(at.getTime() + 301 * SEC) });
    expect(nextCalls).toBe(0);
    expect(err).toMatchObject({ status: 403, code: PROBLEM.REAUTH_REQUIRED });
  });

  it("throws a plain error (a 500) when there is no principal", () => {
    const { nextCalls, err } = run(undefined);
    expect(nextCalls).toBe(0);
    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBeUndefined();
  });

  it("refuses a bad window when the route is built", () => {
    for (const bad of [0, -1, 1.5, NaN, Infinity, "300", null, REAUTH_MAX_AGE_LIMIT_SEC + 1]) {
      expect(() => requireRecentAuth(bad)).toThrow(TypeError);
    }
    expect(() => requireRecentAuth(1)).not.toThrow();
    expect(() => requireRecentAuth(REAUTH_MAX_AGE_LIMIT_SEC)).not.toThrow();
  });
});
