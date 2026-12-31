// The tariff timeline planner (spec section 3.3): pure. Given every row of one
// key (price list, service, doctor or none), a SET or END and the effective
// date D, it says what to write, or why nothing can be.
//
// A key's rows never overlap and at most one is open-ended. Void rows
// (validTo = validFrom: a future price cancelled before it started) are
// ignored. `latest` is the non-void row with the greatest validFrom.
//
// | Latest row                  | Condition   | SET (amount A)                              | END                    |
// | none                        |             | insert [D, inf)                             | nothing_to_end         |
// | open, starts before D       | amount = A  | no_change                                   | end latest at D        |
// | open, starts before D       | otherwise   | end latest at D; insert [D, inf)            | end latest at D        |
// | open, starts on D > today   | amount = A  | no_change                                   | void latest            |
// | open, starts on D > today   | otherwise   | void latest; insert; replaces_scheduled     | void latest            |
// | open, starts on D = today   |             | price_in_force_today                        | price_in_force_today   |
// | open, starts after D        |             | later_change_exists { from }                | later_change_exists    |
// | ended at E (no open row)    | D >= E      | insert [D, inf)                             | nothing_to_end         |
// | ended at E                  | D < E       | later_change_exists { from: E }             | later_change_exists    |
//
// Every new row is open-ended, so valid_to only ever goes from NULL to a date,
// once. A scheduled price is replaced only on its own start date, and only
// before that date. All money maths is on safe integers of paise.
import { PROBLEM } from "@his/shared/problems";
import { BILLING_LIMITS } from "../../billing.limits.js";

/** The planner's refusal codes (LineError and tariff_change_stale codes). */
export const PLAN_CODE = Object.freeze({
  NO_CHANGE: "no_change",
  NOTHING_TO_END: "nothing_to_end",
  PRICE_IN_FORCE_TODAY: "price_in_force_today",
  LATER_CHANGE_EXISTS: "later_change_exists",
});

/** Flags shown to the approver (never a block). */
export const FLAG = Object.freeze({
  NEW_PRICE: "new_price",
  ENDS_PRICE: "ends_price",
  REPLACES_SCHEDULED: "replaces_scheduled",
  ZERO_PRICE: "zero_price",
  LARGE_INCREASE: "large_increase",
  LARGE_DECREASE: "large_decrease",
});

const isVoid = (r) => r.validTo !== null && r.validTo === r.validFrom;

/** The non-void row with the greatest validFrom, or null. */
export function latestRow(rows) {
  let latest = null;
  for (const r of rows) if (!isVoid(r) && (latest === null || r.validFrom > latest.validFrom)) latest = r;
  return latest;
}

/** The non-void row in force on `day` ([validFrom, validTo) holds it), or null. */
export function rowInForce(rows, day) {
  return rows.find((r) => !isVoid(r) && r.validFrom <= day && (r.validTo === null || r.validTo > day)) ?? null;
}

/**
 * The display flags of a planned line: `action`, the new amount (SET), the old
 * amount in force on D (or null), and whether it replaces a scheduled price.
 */
export function lineFlags({ action, amountPaise, oldAmountPaise, replacesScheduled = false, ratio = BILLING_LIMITS.largeChangeRatio }) {
  const flags = [];
  if (action === "END") {
    flags.push(FLAG.ENDS_PRICE);
  } else {
    if (oldAmountPaise === null) flags.push(FLAG.NEW_PRICE);
    if (amountPaise === 0) flags.push(FLAG.ZERO_PRICE);
    if (oldAmountPaise !== null && oldAmountPaise > 0 && amountPaise >= ratio * oldAmountPaise) flags.push(FLAG.LARGE_INCREASE);
    if (oldAmountPaise !== null && oldAmountPaise > 0 && amountPaise * ratio <= oldAmountPaise) flags.push(FLAG.LARGE_DECREASE);
  }
  if (replacesScheduled) flags.push(FLAG.REPLACES_SCHEDULED);
  return flags;
}

const refuse = (code, from) => (from === undefined ? { ok: false, code } : { ok: false, code, from });

/**
 * Plans one line. `rows`: every row of the key, [{ id, amountPaise, validFrom,
 * validTo }] (dates YYYY-MM-DD, validTo null when open). Returns
 *   { ok: true, end, insert, basisTariffId, basisAmountPaise, flags }, where
 *   end is null or { tariffId, validTo: D, cancel } (cancel: the row is voided)
 *   and insert is null or { amountPaise, validFrom: D };
 * or { ok: false, code, from? }. Throws on a D before today (the callers
 * refuse a passed date first) or an action it does not know.
 */
export function planLine({ rows, action, amountPaise = null, effectiveFrom: D, today }) {
  if (D < today) throw new RangeError("planLine: the effective date is before today; refuse it before planning");
  if (action !== "SET" && action !== "END") throw new TypeError("planLine: action is SET or END");
  if (action === "SET" && !Number.isSafeInteger(amountPaise)) throw new TypeError("planLine: a SET needs an amount in paise");

  const latest = latestRow(rows);
  const basisTariffId = latest?.id ?? null;
  const basisAmountPaise = rowInForce(rows, D)?.amountPaise ?? null;
  const ok = ({ end = null, insert = null, replacesScheduled = false }) => ({
    ok: true,
    end,
    insert,
    basisTariffId,
    basisAmountPaise,
    flags: lineFlags({ action, amountPaise, oldAmountPaise: basisAmountPaise, replacesScheduled }),
  });
  const insert = action === "SET" ? { amountPaise, validFrom: D } : null;

  if (latest === null) return action === "SET" ? ok({ insert }) : refuse(PLAN_CODE.NOTHING_TO_END);

  if (latest.validTo !== null) {
    // Ended at E, and no open row (latest has the greatest start; rows never overlap).
    const E = latest.validTo;
    if (D < E) return refuse(PLAN_CODE.LATER_CHANGE_EXISTS, E);
    return action === "SET" ? ok({ insert }) : refuse(PLAN_CODE.NOTHING_TO_END);
  }

  // Open-ended latest row.
  if (latest.validFrom > D) return refuse(PLAN_CODE.LATER_CHANGE_EXISTS, latest.validFrom);
  if (latest.validFrom === D) {
    if (D <= today) return refuse(PLAN_CODE.PRICE_IN_FORCE_TODAY);
    // A scheduled price, replaced (or cancelled) on its own start date, before that date.
    if (action === "SET" && latest.amountPaise === amountPaise) return refuse(PLAN_CODE.NO_CHANGE);
    return ok({ end: { tariffId: latest.id, validTo: D, cancel: true }, insert, replacesScheduled: action === "SET" });
  }
  // Started before D.
  if (action === "SET" && latest.amountPaise === amountPaise) return refuse(PLAN_CODE.NO_CHANGE);
  return ok({ end: { tariffId: latest.id, validTo: D, cancel: false }, insert });
}

/**
 * Why a PENDING change effective from `effectiveFrom` can never be approved on
 * hospital date `today`: effective_date_passed once that date has passed
 * (apply refuses it, and the database refuses a past start), else null. The
 * inbox, the request page and a service's waiting changes all mark it so.
 */
export function changeBlockedBy(effectiveFrom, today) {
  return effectiveFrom < today ? PROBLEM.EFFECTIVE_DATE_PASSED : null;
}

/** The longest summary approval_request accepts. */
export const MAX_SUMMARY = 200;
/** Price list codes a summary names before "(+n more)". */
export const SUMMARY_LISTS = 3;
const TEN_DIGITS = /[0-9]{10}/;

/**
 * The approval request's summary, from codes, counts and dates only (never the
 * note, a name or an amount), at most 200 characters:
 * "From 2027-04-01: 24 lines (20 set, 4 end) on CASH, TPA-ALAKNANDA (+1 more); form".
 * `priceListCodes` are the lines' list codes in line order (repeats allowed);
 * a code holding a run of 10 digits is counted, not named (the summary CHECK
 * refuses such a run as a tripwire for phone numbers).
 */
export function summariseChange({ effectiveFrom, lines, priceListCodes, source }) {
  const set = lines.filter((l) => l.action === "SET").length;
  const end = lines.length - set;
  const counts = [set > 0 ? `${set} set` : null, end > 0 ? `${end} end` : null].filter(Boolean).join(", ");
  const distinct = [...new Set(priceListCodes)];
  const named = distinct.filter((c) => !TEN_DIGITS.test(c)).slice(0, SUMMARY_LISTS);
  const more = distinct.length - named.length;
  const on = named.length > 0 ? ` on ${named.join(", ")}${more > 0 ? ` (+${more} more)` : ""}` : ` on ${distinct.length} price list${distinct.length === 1 ? "" : "s"}`;
  const text = `From ${effectiveFrom}: ${lines.length} line${lines.length === 1 ? "" : "s"} (${counts})${on}; ${String(source).toLowerCase()}`;
  if (text.length > MAX_SUMMARY) throw new RangeError("summariseChange: the summary is too long"); // 3 codes of 16 characters cannot make it so: a bug
  return text;
}
