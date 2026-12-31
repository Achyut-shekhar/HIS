// Approval limits by role (slice 28, E2), read through the database: billing_decider_limits(user, scope) lists the limits of the roles the user holds now (hospital-wide, live
// grants, the role holding the scope's approve permission) that have a current row; the rule that picks one is deciderLimit in shared (the highest wins, no limit beats a number,
// no row = cannot approve). The same function backs the trigger that refuses an approval above the limit (HIS36), so the service and the database never disagree.
import { ABOVE_YOUR_LIMIT, deciderLimit, limitDecision } from "@his/shared/billing-control-rules";
import { PROBLEM } from "@his/shared/problems";
import { fromDbPaise } from "#platform/db/money.js";
import { HttpProblem } from "#platform/http/problem.js";

/** { canApprove, unlimited, maxPaise } of `userId` for the scope (DISCOUNT, CONCESSION or WRITE_OFF). */
export async function limitOf(db, userId, scope) {
  const rows = await db.$queryRaw`SELECT max_paise::text AS max FROM billing_decider_limits(${userId}::uuid, ${scope})`;
  return deciderLimit(rows.map((r) => ({ maxPaise: r.max === null ? null : fromDbPaise(r.max) })));
}

/** The refusal (403 above_approval_limit { limitPaise, amountPaise }) of an approve or a reject above the decider's limit; nothing when it is within. */
export async function checkLimit(db, userId, scope, amountPaise) {
  const limit = await limitOf(db, userId, scope);
  const d = limitDecision(limit, amountPaise);
  if (!d.allowed) {
    throw new HttpProblem(403, PROBLEM.ABOVE_APPROVAL_LIMIT, "This is above your approval limit: the medical superintendent decides", { limitPaise: d.limitPaise, amountPaise: d.amountPaise });
  }
}

/** Map<requestId, boolean>: true when `userId` may decide the request, i.e. its amount (amountOf(request), a promise) is within their limit. */
export async function withinLimitFor(db, userId, scope, requests, amountOf) {
  const limit = await limitOf(db, userId, scope);
  const out = new Map();
  for (const r of requests) out.set(r.id, limitDecision(limit, await amountOf(r)).allowed);
  return out;
}

/**
 * blockedBy for a list: ABOVE_YOUR_LIMIT for a viewer who can approve this scope (they hold a limit) and whose limit is too low. A viewer with no limit at all (the proposer, a clerk)
 * is not told "above your limit": they cannot decide it either way. `own` is the kind's own staleness mark for the request, which comes first.
 */
export async function aboveYourLimitMarks(db, actor, scope, requests, amountOf) {
  const out = new Map();
  if (!actor?.userId) return out;
  const limit = await limitOf(db, actor.userId, scope);
  if (!limit.canApprove) return out;
  for (const r of requests) if (!limitDecision(limit, await amountOf(r)).allowed) out.set(r.id, ABOVE_YOUR_LIMIT);
  return out;
}
