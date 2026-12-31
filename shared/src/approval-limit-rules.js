// Generic approval-limit rules shared by Billing's limits by role (slice 28) and the purchase and stock adjustment limits of Stores (slice 29).
// Pure; amounts are integer paise; a limit of null means "no limit"; a role with no row cannot approve. billing-control-rules.js re-exports these.
const paise = (n, name) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`${name} must be whole paise from 0`);
  return n;
};

/**
 * The decider's limit for one scope from the limits of the roles they hold, as they apply to the bill (a role granted hospital-wide, or for the
 * bill's department). `limits` has one entry per held role that HAS a row for the scope: { maxPaise: number | null } (null = no limit). A role
 * with no row contributes nothing; no entry at all = cannot approve. The highest wins; null (no limit) beats every number.
 * Returns { canApprove, unlimited, maxPaise } (maxPaise null when unlimited or when cannot approve).
 */
export function deciderLimit(limits) {
  const rows = Array.isArray(limits) ? limits : [];
  if (rows.length === 0) return { canApprove: false, unlimited: false, maxPaise: null };
  let max = 0;
  for (const r of rows) {
    if (r === null || r === undefined || (r.maxPaise !== null && r.maxPaise !== undefined && (!Number.isSafeInteger(r.maxPaise) || r.maxPaise < 0))) throw new RangeError("a limit is whole paise from 0 or null");
    if (r.maxPaise === null || r.maxPaise === undefined) return { canApprove: true, unlimited: true, maxPaise: null };
    if (r.maxPaise > max) max = r.maxPaise;
  }
  return { canApprove: true, unlimited: false, maxPaise: max };
}
/** Is `amountPaise` within a limit from deciderLimit()? Exactly the limit is allowed. */
export function withinLimit(limit, amountPaise) {
  paise(amountPaise, "amountPaise");
  if (!limit?.canApprove) return false;
  return limit.unlimited || amountPaise <= limit.maxPaise;
}
/** The refusal the engine gives for an approve or reject above the limit: { allowed } or { allowed: false, limitPaise, amountPaise } (BL7: reject is limited too). */
export function limitDecision(limit, amountPaise) {
  return withinLimit(limit, amountPaise) ? { allowed: true } : { allowed: false, limitPaise: limit?.canApprove ? limit.maxPaise : 0, amountPaise };
}
/** The text of the limit for a screen: "No limit", "Up to <amount>" or "Cannot approve". `format` is formatPaise. */
export const limitText = (maxPaise, format) => (maxPaise === null ? "No limit" : maxPaise === undefined ? "Cannot approve" : `Up to ${format(maxPaise)}`);
/** A change to a limit: the new value must differ from the current one (undefined current = none yet). */
export const limitChangeProblem = (currentMaxPaise, proposedMaxPaise) =>
  currentMaxPaise !== undefined && currentMaxPaise === proposedMaxPaise ? "SAME_LIMIT" : null;
