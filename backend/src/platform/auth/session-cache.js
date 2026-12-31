// Per-process cache of session checks, for at most SESSION_CACHE_SEC. Revoking
// a session clears it here at once and, through Postgres NOTIFY, in every other
// API process, so revocation takes effect in seconds.
import pg from "pg";

export const AUTH_CHANNEL = "his_auth";

export function createSessionCache({ ttlMs, now = () => Date.now() }) {
  const entries = new Map(); // sessionId -> { value, at }
  let generation = 0; // bumped by every invalidation, so a load racing a revoke is not cached

  return {
    async get(sessionId, load) {
      const hit = entries.get(sessionId);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      const gen = generation;
      const value = await load();
      if (value && gen === generation) {
        if (entries.size >= 20000) entries.clear();
        entries.set(sessionId, { value, at: now() });
      } else {
        entries.delete(sessionId);
      }
      return value;
    },
    update(sessionId, fn) {
      const hit = entries.get(sessionId);
      if (hit) fn(hit.value);
    },
    invalidateSession(sessionId) {
      generation++;
      entries.delete(sessionId);
    },
    invalidateUser(userId) {
      generation++;
      for (const [sid, { value }] of entries) if (value.userId === userId) entries.delete(sid);
    },
    clear() {
      generation++;
      entries.clear();
    },
  };
}

/** Payload for pg_notify: "s:<sessionId>" or "u:<userId>". */
export const notifyPayload = { session: (id) => `s:${id}`, user: (id) => `u:${id}` };

/**
 * Listens for revocations from other processes on a dedicated connection
 * (Prisma cannot LISTEN). If the connection drops, the cache is cleared and the
 * listener reconnects with backoff.
 */
export function startAuthListener({ url, cache, logger }) {
  let client;
  let stopped = false;
  let delay = 500;
  let markReady;
  const ready = new Promise((resolve) => (markReady = resolve));

  async function connect() {
    if (stopped) return;
    client = new pg.Client({ connectionString: url });
    client.on("notification", (msg) => {
      const [kind, id] = String(msg.payload ?? "").split(":");
      if (kind === "s") cache.invalidateSession(id);
      else if (kind === "u") cache.invalidateUser(id);
      else cache.clear();
    });
    client.on("error", (err) => logger.warn({ err }, "auth listener error"));
    client.on("end", () => {
      cache.clear();
      if (!stopped) setTimeout(connect, (delay = Math.min(delay * 2, 30000)));
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${AUTH_CHANNEL}`);
      cache.clear(); // anything missed while disconnected
      delay = 500;
      markReady();
    } catch (err) {
      logger.warn({ err }, "auth listener could not connect; retrying");
      client.removeAllListeners("end");
      client.end().catch(() => {}); // LISTEN may have failed on an open connection
      if (!stopped) setTimeout(connect, (delay = Math.min(delay * 2, 30000)));
    }
  }

  connect();
  return {
    /** Resolves once revocations from other processes are being received. */
    ready,
    async stop() {
      stopped = true;
      await client?.end().catch(() => {});
    },
  };
}
