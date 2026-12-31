// Per-user limits (createUserLimiter), against the real rate_limit table.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDb } from "#test/helpers.js";
import { classifyError } from "../http/problem.js";
import { createUserLimiter } from "./rate-limit.js";

let pool;
beforeAll(() => {
  pool = new pg.Pool({ connectionString: testDb().appUrl, max: 4 });
});
afterAll(() => pool.end());

// A fresh prefix per test keeps counters apart without clearing the table.
const prefix = () => `t_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const limiter = (opts) => createUserLimiter({ pool, keyPrefix: prefix(), points: 3, durationSec: 60, ...opts });

describe("createUserLimiter", () => {
  it("lets `points` requests through per window, then refuses with a Retry-After inside the window", async () => {
    const l = limiter();
    const user = randomUUID();
    for (let i = 0; i < 3; i++) expect(await l.consume(user)).toEqual({ ok: true });
    const refused = await l.consume(user);
    expect(refused).toMatchObject({ ok: false, firstRefusal: true });
    expect(refused.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(refused.retryAfterSec).toBeLessThanOrEqual(60);
    expect(Number.isInteger(refused.retryAfterSec)).toBe(true);
  });

  it("flags only the first refusal in a window, so it is logged once", async () => {
    const l = limiter();
    const user = randomUUID();
    for (let i = 0; i < 3; i++) await l.consume(user);
    const refusals = [];
    for (let i = 0; i < 4; i++) refusals.push(await l.consume(user));
    expect(refusals.map((r) => r.ok)).toEqual([false, false, false, false]);
    expect(refusals.map((r) => r.firstRefusal)).toEqual([true, false, false, false]);
  });

  it("counts parallel requests exactly: 12 at once give 3 passes and one first refusal", async () => {
    const l = limiter();
    const user = randomUUID();
    const results = await Promise.all(Array.from({ length: 12 }, () => l.consume(user)));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok && r.firstRefusal)).toHaveLength(1);
  });

  it("weighs a request by its cost", async () => {
    const l = limiter({ points: 5 });
    const user = randomUUID();
    expect((await l.consume(user, 3)).ok).toBe(true); // 3 of 5
    expect(await l.consume(user, 3)).toMatchObject({ ok: false, firstRefusal: true }); // 6: the first over
    expect(await l.consume(user, 1)).toMatchObject({ ok: false, firstRefusal: false }); // 7
  });

  it("penalty adds points", async () => {
    const l = limiter();
    const user = randomUUID();
    await l.penalty(user, 2);
    expect((await l.consume(user)).ok).toBe(true); // 3 of 3
    expect(await l.consume(user)).toMatchObject({ ok: false, firstRefusal: true });
  });

  it("keeps users and limiters apart", async () => {
    const keyPrefix = prefix();
    const a = createUserLimiter({ pool, keyPrefix, points: 1, durationSec: 60 });
    const other = createUserLimiter({ pool, keyPrefix: prefix(), points: 1, durationSec: 60 });
    const [alice, bob] = [randomUUID(), randomUUID()];
    expect((await a.consume(alice)).ok).toBe(true);
    expect((await a.consume(alice)).ok).toBe(false);
    expect((await a.consume(bob)).ok).toBe(true);
    expect((await other.consume(alice)).ok).toBe(true);
  });

  it("counts one user once, whatever the case of the id", async () => {
    const l = limiter({ points: 1 });
    const user = randomUUID();
    expect((await l.consume(user.toUpperCase())).ok).toBe(true);
    expect((await l.consume(user)).ok).toBe(false);
  });

  it("stores only the prefix and the user id as the key", async () => {
    const keyPrefix = prefix();
    const user = randomUUID();
    await createUserLimiter({ pool, keyPrefix, points: 2, durationSec: 60 }).consume(user);
    const { rows } = await pool.query("SELECT key, points FROM rate_limit WHERE key LIKE $1", [`${keyPrefix}:%`]);
    expect(rows).toEqual([{ key: `${keyPrefix}:${user}`, points: 1 }]);
  });

  it("fails closed: a store failure throws instead of letting the request through, and is answered 503", async () => {
    const dead = new pg.Pool({ connectionString: "postgresql://his_app:x@127.0.0.1:1/his_test", max: 1 });
    try {
      const l = createUserLimiter({ pool: dead, keyPrefix: prefix(), points: 3, durationSec: 60 });
      const err = await l.consume(randomUUID()).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(classifyError(err)).toMatchObject({ status: 503, code: "service_unavailable" });
      await expect(l.penalty(randomUUID(), 1)).rejects.toBeInstanceOf(Error);
    } finally {
      await dead.end();
    }
  });

  it.each([
    ["no pool", { pool: undefined }],
    ["an upper-case prefix", { keyPrefix: "Lookup" }],
    ["a prefix with a colon", { keyPrefix: "a:b" }],
    ["the login limiter's prefix", { keyPrefix: "login_user" }],
    ["zero points", { points: 0 }],
    ["fractional points", { points: 1.5 }],
    ["no window", { durationSec: 0 }],
  ])("refuses to build with %s", (_, opts) => {
    expect(() => createUserLimiter({ pool, keyPrefix: "lookup", points: 3, durationSec: 60, ...opts })).toThrow(TypeError);
  });

  it("counts by user id only, never by a typed value", async () => {
    const l = limiter();
    for (const key of ["9876543210", "Laxmi Devi", "", null, 42]) {
      await expect(l.consume(key)).rejects.toThrow(/user id/);
      await expect(l.penalty(key, 1)).rejects.toThrow(/user id/);
    }
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM rate_limit WHERE key LIKE '%9876543210%' OR key LIKE '%Laxmi%'");
    expect(rows[0].n).toBe(0);
  });

  it("refuses a cost or penalty that is not a whole number of at least 1", async () => {
    const l = limiter();
    for (const n of [0, -1, 1.5, NaN, "2"]) {
      await expect(l.consume(randomUUID(), n)).rejects.toThrow(TypeError);
      await expect(l.penalty(randomUUID(), n)).rejects.toThrow(TypeError);
    }
  });
});
