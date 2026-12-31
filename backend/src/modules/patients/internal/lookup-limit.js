// Per-user lookup limits for the patients module (sizes in ../patients.limits.js).
// Two counters per user, a 15-minute window and a day, both on the auth
// module's counter pool:
//
//   const lookupLimit = createLookupLimit({ auth, prisma, limits });
//   router.post("/search", ..., validate(...), lookupLimit.middleware, handler);
//   await lookupLimit.penalise(ctx); // a number lookup that found nothing
//
// - The middleware takes 1 point from both counters, after validation (a typo
//   costs nothing). If either refuses: 429 rate_limited with Retry-After.
// - The request that first goes over a counter's limit writes one
//   security_event (kind record_lookup_limited, detail { limiter }); later
//   refusals in the same window do not, so a script cannot flood the log.
// - A counter that cannot be reached (database down) refuses: it fails closed.
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";

/** The security_event kind written when a user first goes over a lookup limit. */
export const RECORD_LOOKUP_LIMITED = "record_lookup_limited";

/** Counter names: rate_limit key prefixes, and the `limiter` in the security event. */
export const LOOKUP_LIMITERS = Object.freeze({ window: "patient_lookup_15m", day: "patient_lookup_day" });

export function createLookupLimit({ auth, prisma, limits }) {
  const counters = Object.entries(LOOKUP_LIMITERS).map(([which, name]) => ({
    name,
    limiter: auth.userLimiter({ keyPrefix: name, points: limits[which].points, durationSec: limits[which].durationSec }),
  }));
  const missExtra = limits.numberMissExtra;

  function logFirstRefusals(ctx, outcomes) {
    return Promise.all(
      outcomes
        .filter((o) => !o.ok && o.firstRefusal)
        .map((o) =>
          prisma.securityEvent.create({
            data: { kind: RECORD_LOOKUP_LIMITED, userId: ctx.userId, sessionId: ctx.sessionId, detail: { limiter: o.name } },
            select: { id: true },
          }),
        ),
    );
  }

  /** Takes `cost` points from both counters: [{ name, ok, retryAfterSec?, firstRefusal? }]. Throws if a counter cannot be reached. */
  async function take(userId, cost) {
    const settled = await Promise.allSettled(counters.map((c) => c.limiter.consume(userId, cost)));
    const failed = settled.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
    return settled.map((r, i) => ({ name: counters[i].name, ...r.value }));
  }

  return {
    /** Express middleware: one point per lookup; 429 when over either limit. Needs auth.authenticate() before it. */
    async middleware(req, res, next) {
      const ctx = requestContext(req, res);
      const outcomes = await take(ctx.userId, 1);
      const refused = outcomes.filter((o) => !o.ok);
      if (refused.length === 0) return next();
      await logFirstRefusals(ctx, outcomes);
      throw problems.rateLimited(Math.max(...refused.map((o) => o.retryAfterSec)));
    },

    /**
     * A number lookup (UHID, mobile, old number) found nothing: it costs
     * numberMissExtra more points. Taken as a consume rather than a bare
     * penalty, so a miss that pushes a counter over its limit is the "first
     * refusal" and is logged; otherwise the next refusal would not be, and a
     * guesser's crossing would go unrecorded. `ctx` is requestContext(req, res).
     */
    async penalise(ctx) {
      if (missExtra === 0) return;
      const outcomes = await take(ctx.userId, missExtra);
      await logFirstRefusals(ctx, outcomes);
    },
  };
}
