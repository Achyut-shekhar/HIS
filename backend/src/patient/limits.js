import { isIPv6 } from "node:net";

// In-memory request limits of the patient server (FC6). Memory only: a restart forgets them, which is acceptable for a limit whose job is to slow guessing
// (a token has 256 bits, so guessing is hopeless anyway) and bursts, and it keeps client addresses out of the database, the logs and every store.
// Limits: 30 requests and 5 submits per client per 10 minutes, 600 requests a minute for everyone together. A client is the address Express resolves with the
// configured proxy trust. The address is a map key in memory and is never written anywhere.
export const LIMITS = Object.freeze({
  clientWindowMs: 10 * 60_000,
  clientRequests: 30,
  clientSubmits: 5,
  overallWindowMs: 60_000,
  overallRequests: 600,
  maxClients: 50_000, // the table's size is bounded: a flood of distinct addresses cannot grow memory without limit
});

/** Fixed-window counters by key. take(key, now) -> { ok } or { ok: false, retryAfterSec }. */
class Windows {
  constructor(windowMs, max, maxKeys) {
    this.windowMs = windowMs;
    this.max = max;
    this.maxKeys = maxKeys;
    this.map = new Map(); // key -> { start, n }
  }

  take(key, now) {
    let w = this.map.get(key);
    if (w && now - w.start >= this.windowMs) w = undefined;
    if (!w) {
      if (!this.map.has(key) && this.map.size >= this.maxKeys) this.prune(now);
      w = { start: now, n: 0 };
      this.map.set(key, w); // re-inserted: the Map keeps insertion order, oldest first
    }
    if (w.n >= this.max) return { ok: false, retryAfterSec: Math.ceil((w.start + this.windowMs - now) / 1000) };
    w.n += 1;
    return { ok: true };
  }

  /** Drops finished windows; if the table is still full, drops the oldest entries (their clients simply start a fresh window). */
  prune(now) {
    for (const [k, w] of this.map) if (now - w.start >= this.windowMs) this.map.delete(k);
    for (const k of this.map.keys()) {
      if (this.map.size < this.maxKeys) break;
      this.map.delete(k);
    }
  }
}

/** The client's window key: an IPv4-mapped IPv6 address is its IPv4 address; any other IPv6 address is its /64 (a client holds a whole /64 and picks the low bits freely). */
export function clientKey(ip) {
  if (typeof ip !== "string" || ip === "") return "unknown";
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!isIPv6(ip)) return ip;
  const [head, tail = ""] = ip.split("%")[0].toLowerCase().split("::");
  const a = head === "" ? [] : head.split(":");
  const b = tail === "" || ip.indexOf("::") < 0 ? [] : tail.split(":");
  const full = ip.includes("::") ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
  return `${full.slice(0, 4).map((h) => parseInt(h || "0", 16).toString(16)).join(":")}::/64`;
}

/** The limiter: request(clientKey) counts every request; submit(clientKey) counts one more submit. now() is injectable for tests. */
export function createLimits({ now = Date.now, limits = LIMITS } = {}) {
  const requests = new Windows(limits.clientWindowMs, limits.clientRequests, limits.maxClients);
  const submits = new Windows(limits.clientWindowMs, limits.clientSubmits, limits.maxClients);
  const overall = new Windows(limits.overallWindowMs, limits.overallRequests, 1);
  return {
    request(client) {
      const t = now();
      // The client's own window first: a client already refused must not use up the budget every patient shares.
      const own = requests.take(clientKey(client), t);
      if (!own.ok) return own;
      return overall.take("all", t);
    },
    submit(client) {
      return submits.take(clientKey(client), now());
    },
  };
}
