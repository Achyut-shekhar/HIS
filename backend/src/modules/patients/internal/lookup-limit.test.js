// The lookup limiter on its own, against the real counter table: points per
// lookup, the extra cost of a number miss, one log row per crossing, per-user
// counters, and refusing when the counters cannot be reached.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HttpProblem } from "#platform/http/problem.js";
import { createTestContext, resetRateLimits } from "#test/helpers.js";
import { createLookupLimit, LOOKUP_LIMITERS, RECORD_LOOKUP_LIMITED } from "./lookup-limit.js";

let ctx;
beforeAll(async () => {
  ctx = await createTestContext({ modules: [] });
});
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const limitsOf = (windowPoints, dayPoints, numberMissExtra = 2) => ({
  window: { points: windowPoints, durationSec: 60 },
  day: { points: dayPoints, durationSec: 86_400 },
  numberMissExtra,
});

/** Runs the middleware for a fresh request: "next" when it passes, else the error it threw. */
async function lookup(limit, user) {
  const req = { auth: { userId: user.userId, sessionId: user.sessionId } };
  const res = { locals: { requestId: randomUUID() } };
  let passed = false;
  try {
    await limit.middleware(req, res, () => {
      passed = true;
    });
  } catch (err) {
    return err;
  }
  return passed ? "next" : "neither";
}

const newUser = () => ({ userId: randomUUID(), sessionId: randomUUID() });
const limitedRows = (userId) =>
  ctx.prisma.securityEvent.findMany({ where: { kind: RECORD_LOOKUP_LIMITED, userId }, select: { detail: true, sessionId: true } });

describe("lookup limit", () => {
  it("passes until the window is used up, then 429 with Retry-After; the crossing is logged once", async () => {
    const limit = createLookupLimit({ auth: ctx.auth, prisma: ctx.prisma, limits: limitsOf(2, 100) });
    const user = newUser();
    expect(await lookup(limit, user)).toBe("next");
    expect(await lookup(limit, user)).toBe("next");
    const refused = await lookup(limit, user);
    expect(refused).toBeInstanceOf(HttpProblem);
    expect(refused).toMatchObject({ status: 429, code: "rate_limited" });
    expect(Number(refused.headers["Retry-After"])).toBeGreaterThanOrEqual(1);
    expect(Number(refused.headers["Retry-After"])).toBeLessThanOrEqual(60);
    expect(await lookup(limit, user)).toBeInstanceOf(HttpProblem);
    expect(await limitedRows(user.userId)).toEqual([{ detail: { limiter: LOOKUP_LIMITERS.window }, sessionId: user.sessionId }]);
  });

  it("the day counter refuses and logs on its own", async () => {
    const limit = createLookupLimit({ auth: ctx.auth, prisma: ctx.prisma, limits: limitsOf(100, 1) });
    const user = newUser();
    expect(await lookup(limit, user)).toBe("next");
    const refused = await lookup(limit, user);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers["Retry-After"])).toBeGreaterThan(60); // the day's wait, not a minute's
    expect(await limitedRows(user.userId)).toEqual([{ detail: { limiter: LOOKUP_LIMITERS.day }, sessionId: user.sessionId }]);
  });

  it("when both counters cross together, each is logged and the longer wait is given", async () => {
    const limit = createLookupLimit({ auth: ctx.auth, prisma: ctx.prisma, limits: limitsOf(1, 1) });
    const user = newUser();
    await lookup(limit, user);
    const refused = await lookup(limit, user);
    expect(Number(refused.headers["Retry-After"])).toBeGreaterThan(60);
    const logged = (await limitedRows(user.userId)).map((r) => r.detail.limiter).sort();
    expect(logged).toEqual([LOOKUP_LIMITERS.day, LOOKUP_LIMITERS.window].sort());
  });

  it("counts per user: one user over the limit leaves another untouched", async () => {
    const limit = createLookupLimit({ auth: ctx.auth, prisma: ctx.prisma, limits: limitsOf(1, 100) });
    const a = newUser();
    const b = newUser();
    await lookup(limit, a);
    expect((await lookup(limit, a)).status).toBe(429);
    expect(await lookup(limit, b)).toBe("next");
  });

  it("a number miss costs numberMissExtra more: a miss and its lookup take 3 points", async () => {
    const limit = createLookupLimit({ auth: ctx.auth, prisma: ctx.prisma, limits: limitsOf(4, 100) });
    const user = newUser();
    expect(await lookup(limit, user)).toBe("next"); // 1
    await limit.penalise(user); // 3
    expect(await lookup(limit, user)).toBe("next"); // 4
    expect((await lookup(limit, user)).status).toBe(429); // 5
  });

  it("a miss that pushes a counter over its limit is the logged crossing; later refusals are not logged again", async () => {
    const limit = createLookupLimit({ auth: ctx.auth, prisma: ctx.prisma, limits: limitsOf(3, 100) });
    const user = newUser();
    await lookup(limit, user); // 1
    await lookup(limit, user); // 2
    await limit.penalise(user); // 4: over 3, by the penalty
    expect(await limitedRows(user.userId)).toEqual([{ detail: { limiter: LOOKUP_LIMITERS.window }, sessionId: user.sessionId }]);
    expect((await lookup(limit, user)).status).toBe(429);
    await limit.penalise(user);
    expect(await limitedRows(user.userId)).toHaveLength(1);
  });

  it("numberMissExtra 0 makes a miss free", async () => {
    const limit = createLookupLimit({ auth: ctx.auth, prisma: ctx.prisma, limits: limitsOf(2, 100, 0) });
    const user = newUser();
    await limit.penalise(user);
    await limit.penalise(user);
    expect(await lookup(limit, user)).toBe("next");
    expect(await lookup(limit, user)).toBe("next");
  });

  it("refuses when a counter cannot be reached (fails closed), and never calls next", async () => {
    const down = new Error("counter store unreachable");
    const brokenAuth = {
      userLimiter: ({ keyPrefix }) =>
        keyPrefix === LOOKUP_LIMITERS.day
          ? { consume: async () => Promise.reject(down), penalty: async () => {} }
          : ctx.auth.userLimiter({ keyPrefix, points: 100, durationSec: 60 }),
    };
    const limit = createLookupLimit({ auth: brokenAuth, prisma: ctx.prisma, limits: limitsOf(100, 100) });
    const user = newUser();
    expect(await lookup(limit, user)).toBe(down);
    await expect(limit.penalise(user)).rejects.toBe(down);
  });

  it("needs an authenticated request: without req.auth it is a 500-class bug, not a pass", async () => {
    const limit = createLookupLimit({ auth: ctx.auth, prisma: ctx.prisma, limits: limitsOf(5, 5) });
    let called = false;
    await expect(limit.middleware({}, { locals: {} }, () => (called = true))).rejects.toThrow(/authenticated/);
    expect(called).toBe(false);
  });
});
