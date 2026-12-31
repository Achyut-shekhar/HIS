// Approval limits for purchase orders and stock adjustments (slice 29, E10), read through the database exactly as billing's are (modules/billing/internal/limits.js):
// pharmacy_decider_limits(user, scope) lists the limits of the roles the user holds now (hospital-wide, live, holding the scope's approve permission) that have a current
// row; deciderLimit (shared) picks one (the highest wins, no limit beats a number, no row = cannot approve). The same function backs the trigger that refuses an approval
// above the limit (HIS37), so the service and the database never disagree.
//
// What a later kind (pharmacy.purchase_order, pharmacy.stock_adjustment) does:
//   const limits = limitHooks({ kind: PURCHASE_ORDER_KIND, amountOf: async (db, request) => totalPaise });
//   kind def: { ..., annotate: (db, requests, ctx) => limits.annotate(db, requests, ctx, ownMarks?), checkDecider: limits.checkDecider, canDecideFor: limits.canDecideFor }
//   and, when raising the request, inside its transaction, right after approvals.requestApproval(...):  await recordLimitedAmount(tx, KIND, subjectId, amountPaise)
// The database refuses to approve a limited request that has no recorded amount (HIS37), so recordLimitedAmount is not optional.
import { ABOVE_YOUR_LIMIT } from "@his/shared/billing-control-rules";
import { deciderLimit, limitDecision } from "@his/shared/approval-limit-rules";
import { PROBLEM } from "@his/shared/problems";
import { STORES_LIMITED_KINDS } from "@his/shared/stores-rules";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";
import { HttpProblem } from "#platform/http/problem.js";

export { ABOVE_YOUR_LIMIT };

/** { canApprove, unlimited, maxPaise } of `userId` for the scope (PURCHASE_ORDER or STOCK_ADJUSTMENT). */
export async function limitOf(db, userId, scope) {
  const rows = await db.$queryRaw`SELECT max_paise::text AS max FROM pharmacy_decider_limits(${userId}::uuid, ${scope})`;
  return deciderLimit(rows.map((r) => ({ maxPaise: r.max === null ? null : fromDbPaise(r.max) })));
}

/** The refusal (403 above_approval_limit { limitPaise, amountPaise }) of an approve or a reject above the decider's limit; nothing when it is within. */
export async function checkLimit(db, userId, scope, amountPaise) {
  const d = limitDecision(await limitOf(db, userId, scope), amountPaise);
  if (!d.allowed) {
    throw new HttpProblem(403, PROBLEM.ABOVE_APPROVAL_LIMIT, "This is above your approval limit: someone with a higher limit decides", { limitPaise: d.limitPaise, amountPaise: d.amountPaise });
  }
}

/** Map<requestId, boolean>: true when `userId` may decide the request, its amount (amountOf(request), a promise) being within their limit. */
export async function withinLimitFor(db, userId, scope, requests, amountOf) {
  const limit = await limitOf(db, userId, scope);
  const out = new Map();
  for (const r of requests) {
    const amount = await amountOf(r);
    out.set(r.id, Number.isSafeInteger(amount) && amount >= 0 ? limitDecision(limit, amount).allowed : false); // a request with no amount (no order behind it) is decided by nobody, and never crashes a list
  }
  return out;
}

/**
 * Map<requestId, "above_your_limit"> for a viewer who can approve this scope (they hold a limit) and whose limit is too low. A viewer with no limit at all (the maker, a clerk)
 * is not told "above your limit": they cannot decide it either way.
 */
export async function aboveYourLimitMarks(db, actor, scope, requests, amountOf) {
  const out = new Map();
  if (!actor?.userId) return out;
  const limit = await limitOf(db, actor.userId, scope);
  if (!limit.canApprove) return out;
  for (const r of requests) {
    const amount = await amountOf(r);
    if (Number.isSafeInteger(amount) && amount >= 0 && !limitDecision(limit, amount).allowed) out.set(r.id, ABOVE_YOUR_LIMIT);
  }
  return out;
}

/**
 * The three hooks of a limited kind from its amount reader. `amountOf(db, request)` returns the amount in paise (an order's total, an adjustment's absolute value).
 * annotate(db, requests, { actor }, ownMarks) gives blockedBy: the kind's own staleness mark first (ownMarks: Map requestId -> string|null), else "above_your_limit".
 */
export function limitHooks({ kind, amountOf }) {
  const scope = STORES_LIMITED_KINDS[kind];
  if (!scope) throw new RangeError("limitHooks: not a limited kind");
  return Object.freeze({
    scope,
    checkDecider: async (tx, request, actor) => checkLimit(tx, actor.userId, scope, await amountOf(tx, request)),
    canDecideFor: (db, requests, actor) => withinLimitFor(db, actor.userId, scope, requests, (r) => amountOf(db, r)),
    annotate: async (db, requests, { actor } = {}, ownMarks = new Map()) => {
      const above = await aboveYourLimitMarks(db, actor, scope, requests, (r) => amountOf(db, r));
      return new Map(requests.map((r) => [r.id, { blockedBy: ownMarks.get(r.id) ?? above.get(r.id) ?? null }]));
    },
  });
}

/** Writes the amount a limited approval is checked against (insert-only; the database refuses an approval with none). Call inside the raising transaction. */
export async function recordLimitedAmount(tx, kind, subjectId, amountPaise) {
  if (!STORES_LIMITED_KINDS[kind]) throw new RangeError("recordLimitedAmount: not a limited kind");
  await tx.$executeRaw`INSERT INTO pharmacy_limited_amount (kind, subject_id, amount_paise) VALUES (${kind}, ${subjectId}::uuid, ${toDbPaise(amountPaise)})`;
}
