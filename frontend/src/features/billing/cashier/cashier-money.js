// The cashier's numbers, without rendering: a session's totals by mode, the
// cash expected in the drawer, the difference from what was counted, typed
// rupees read into paise, and the fees-due filter. Amounts stay integer
// paise; typed rupees are read only by shared/src/money.js. Pure.
import { PAYMENT_MODES } from "@his/shared/contracts/billing";
import { formatPaise, rupeesToPaise } from "@his/shared/money";
import { normaliseUhid } from "@his/shared/uhid";
import { RUPEE } from "../../../shared/rupees.js";

/** [{ mode, count, amountPaise }] for Cash, Card and UPI, in that order (none taken: 0). */
export function modeTotals(session) {
  const given = new Map((session?.totals ?? []).map((t) => [t.mode, t]));
  return PAYMENT_MODES.map((mode) => ({ mode, count: given.get(mode)?.count ?? 0, amountPaise: given.get(mode)?.amountPaise ?? 0 }));
}

/** The paise in a row of whole paise (amounts only: a sum, never a price). */
export function sumPaise(amounts) {
  let total = 0;
  for (const a of amounts) {
    if (!Number.isSafeInteger(a) || a < 0) throw new TypeError("sumPaise needs whole paise from 0");
    total += a;
  }
  if (!Number.isSafeInteger(total)) throw new RangeError("sumPaise: the total is too large");
  return total;
}

/**
 * Counted minus expected, in paise: 0 when they agree, more than 0 when the
 * drawer holds more than expected, less than 0 when it holds less.
 */
export function differencePaise(countedPaise, expectedPaise) {
  if (!Number.isSafeInteger(countedPaise) || !Number.isSafeInteger(expectedPaise)) throw new TypeError("differencePaise needs whole paise");
  return countedPaise - expectedPaise;
}

/** "₹10.00 more than expected", "₹10.00 less than expected", or "Matches the expected cash". */
export function differenceWords(diffPaise) {
  if (diffPaise === 0) return "Matches the expected cash";
  const amount = `${RUPEE}${formatPaise(Math.abs(diffPaise))}`;
  return diffPaise > 0 ? `${amount} more than expected` : `${amount} less than expected`;
}

/**
 * Typed rupees as { ok: true, paise, text } (text: how it reads, with the
 * rupee sign) or { ok: false, message }; { ok: false, message: null } for an
 * empty box.
 */
export function readRupees(typed) {
  const trimmed = typeof typed === "string" ? typed.trim() : "";
  if (trimmed === "") return { ok: false, message: null };
  const read = rupeesToPaise(trimmed);
  return read.ok ? { ok: true, paise: read.paise, text: `${RUPEE}${formatPaise(read.paise)}` } : read;
}

/**
 * The fees due that match the filter box: part of the patient's name (any
 * case), or digits of the UHID (spaces and dashes ignored). An empty box
 * keeps every row.
 */
export function filterDues(dues, typed) {
  const text = typeof typed === "string" ? typed.trim().toLowerCase().replace(/\s+/g, " ") : "";
  if (text === "") return dues;
  const digits = normaliseUhid(text);
  const byUhid = /^\d+$/.test(digits ?? "");
  return dues.filter((d) => (byUhid ? String(d.patient?.uhid ?? "").includes(digits) : String(d.patient?.fullName ?? "").toLowerCase().includes(text)));
}

/** The cash refunds paid out of a session, in paise (the CASH row of its refundTotals; 0 when none). */
export function cashRefundsPaid(session) {
  return (session?.refundTotals ?? []).find((t) => t.mode === "CASH")?.amountPaise ?? 0;
}
