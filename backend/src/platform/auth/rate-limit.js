// Brute-force protection: a strict per-username lockout and a looser per-IP
// limit (a whole ward shares one IP) for logins, and per-user limits for
// lookups (createUserLimiter). Counters live in Postgres, so every API process
// sees the same counts without Redis.
//
// Each attempt takes its point atomically BEFORE the password is checked (one
// INSERT ... ON CONFLICT ... RETURNING per counter). Checking first and counting
// afterwards would let parallel requests all pass the check before any failure
// is counted. A successful login gives the points back.
import { RateLimiterPostgres, RateLimiterRes } from "rate-limiter-flexible";

/** Store options every limiter shares: the rate_limit table over a pg pool. */
function storeOptions(pool) {
  return {
    storeClient: pool,
    storeType: "pool",
    tableName: "rate_limit",
    tableCreated: true, // created by migration; the app role cannot create tables
    clearExpiredByTimeout: false, // expired rows are cleared by a maintenance job
  };
}

export function createLoginLimiter({ pool, config }) {
  const common = {
    ...storeOptions(pool),
    duration: config.LOGIN_WINDOW_SEC,
    blockDuration: config.LOGIN_WINDOW_SEC,
  };
  const byUser = new RateLimiterPostgres({ ...common, keyPrefix: "login_user", points: config.LOGIN_FAILS_PER_USER });
  const byIp = new RateLimiterPostgres({ ...common, keyPrefix: "login_ip", points: config.LOGIN_FAILS_PER_IP });

  return {
    /**
     * Takes one attempt from both counters. False when either limit is reached.
     * A store failure (database down) throws, so the check fails closed.
     */
    async reserve(username, ip) {
      const results = await Promise.allSettled([byUser.consume(username), byIp.consume(ip)]);
      for (const r of results) {
        if (r.status === "rejected" && !(r.reason instanceof RateLimiterRes)) throw r.reason;
      }
      return results.every((r) => r.status === "fulfilled");
    },
    /** A correct password: clear the username's failures and return the IP's point. */
    async succeeded(username, ip) {
      await Promise.all([byUser.delete(username), byIp.reward(ip, 1)]);
    },
    /**
     * A correct password that still needs its second step: this attempt's
     * point goes back to both counters, but earlier failures stand. Only
     * succeeded() (after the code) forgets them, so a known password cannot
     * be used to reset the count between code guesses.
     */
    async refund(username, ip) {
      await Promise.all([byUser.reward(username, 1), byIp.reward(ip, 1)]);
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The counter's row key is "<keyPrefix>:<userId>". Prefixes are code
// constants; "login_" is the login limiter's, so a user limiter can never
// share (and reset) a login counter.
const KEY_PREFIX = /^[a-z][a-z0-9_]{0,62}$/;

function wholeAtLeastOne(n, what) {
  if (!Number.isSafeInteger(n) || n < 1) throw new TypeError(`${what} must be a whole number of at least 1`);
}

/**
 * A per-user counter: `points` per fixed window of `durationSec`, counted from
 * the user's first point in the window. No lockout beyond the window
 * (no blockDuration): when the window ends the user starts afresh.
 *
 * - consume(userId, cost = 1) takes `cost` points and answers { ok: true } or
 *   { ok: false, retryAfterSec, firstRefusal }. Refused requests still count,
 *   so `firstRefusal` is true exactly once per window: for the request that
 *   first went over (log that one, not every refusal).
 * - penalty(userId, n) adds n points (a lookup that found nothing, say).
 * - Keys are user ids (UUIDs), never anything typed in a request.
 * - A store failure throws, so a database outage refuses (fails closed).
 */
export function createUserLimiter({ pool, keyPrefix, points, durationSec } = {}) {
  if (!pool) throw new TypeError("createUserLimiter needs a pg pool");
  if (typeof keyPrefix !== "string" || !KEY_PREFIX.test(keyPrefix) || keyPrefix.startsWith("login_")) {
    throw new TypeError("keyPrefix must be lower-case letters, digits and _, and not start with login_");
  }
  wholeAtLeastOne(points, "points");
  wholeAtLeastOne(durationSec, "durationSec");
  const limiter = new RateLimiterPostgres({ ...storeOptions(pool), keyPrefix, points, duration: durationSec });

  const keyFor = (userId) => {
    if (typeof userId !== "string" || !UUID.test(userId)) throw new TypeError("a user limiter counts by user id (a UUID)");
    return userId.toLowerCase();
  };

  return {
    async consume(userId, cost = 1) {
      const key = keyFor(userId);
      wholeAtLeastOne(cost, "cost");
      try {
        await limiter.consume(key, cost);
        return { ok: true };
      } catch (rej) {
        if (!(rej instanceof RateLimiterRes)) throw rej; // the store failed: refuse, never let it through
        return {
          ok: false,
          retryAfterSec: Math.max(1, Math.ceil(rej.msBeforeNext / 1000)),
          firstRefusal: rej.consumedPoints - cost <= points,
        };
      }
    },
    async penalty(userId, n) {
      const key = keyFor(userId);
      wholeAtLeastOne(n, "n");
      await limiter.penalty(key, n);
    },
  };
}
