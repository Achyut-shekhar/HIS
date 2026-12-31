// Day close rules without the database (spec slice 10, M10 and M12): what a closed day stores, the differences, why a
// day cannot be closed, and the accounts CSV (cells that look like formulas are escaped; no patient names).
import { formatPaisePlain } from "@his/shared/money";

export const MODES = Object.freeze(["CASH", "CARD", "UPI"]);

// count is null for a closed day read from its stored row (it keeps the day's counts, not each mode's).
const modeRows = (byMode) => MODES.map((mode) => ({ mode, count: byMode[mode]?.count ?? null, amountPaise: byMode[mode]?.amountPaise ?? 0 }));
const sum = (rows, key) => rows.reduce((total, r) => total + (r[key] ?? 0), 0);

/**
 * The totals of a day, from { receipts: { CASH|CARD|UPI: { count, amountPaise } }, refunds: same, expectedCashPaise,
 * countedCashPaise }:
 * { receipts: [{ mode, count (null on a stored close), amountPaise }] (all three modes), refunds: the same, receiptCount, refundCount,
 *   receiptsPaise, refundsPaise, netPaise, expectedCashPaise, countedCashPaise,
 *   cash | card | upi: { receivedPaise, refundedPaise, netPaise } }.
 * expectedCashPaise is the sessions' expected cash (their opening floats plus cash received less cash refunds paid).
 */
export function dayTotals({ receipts, refunds, expectedCashPaise, countedCashPaise, receiptCount, refundCount }) {
  const r = modeRows(receipts);
  const f = modeRows(refunds);
  const per = (mode) => {
    const received = r.find((x) => x.mode === mode).amountPaise;
    const refunded = f.find((x) => x.mode === mode).amountPaise;
    return { receivedPaise: received, refundedPaise: refunded, netPaise: received - refunded };
  };
  return {
    receipts: r,
    refunds: f,
    receiptCount: receiptCount ?? sum(r, "count"),
    refundCount: refundCount ?? sum(f, "count"),
    receiptsPaise: sum(r, "amountPaise"),
    refundsPaise: sum(f, "amountPaise"),
    netPaise: sum(r, "amountPaise") - sum(f, "amountPaise"),
    expectedCashPaise,
    countedCashPaise,
    cash: per("CASH"),
    card: per("CARD"),
    upi: per("UPI"),
  };
}

/**
 * The signed differences of a day: cash is counted less expected; card and UPI are what the terminals settled less what
 * the day received by that mode net of its refunds. Zero everywhere means no reason is needed.
 */
export function dayDifferences(totals, { cardSettledPaise, upiSettledPaise }) {
  return {
    cashPaise: totals.countedCashPaise - totals.expectedCashPaise,
    cardPaise: cardSettledPaise - totals.card.netPaise,
    upiPaise: upiSettledPaise - totals.upi.netPaise,
  };
}

export const hasDifference = (d) => d.cashPaise !== 0 || d.cardPaise !== 0 || d.upiPaise !== 0;

/**
 * Why a day cannot be closed: "TODAY_OR_FUTURE" (a business date is closed only after it has ended), "OPEN_SESSIONS"
 * (a cashier has not closed their session of that date), or null.
 */
export function blockedBy({ businessDate, today, openSessions }) {
  if (businessDate >= today) return "TODAY_OR_FUTURE";
  if (openSessions > 0) return "OPEN_SESSIONS";
  return null;
}

// ---- The accounts CSV (RFC 4180: CRLF lines, quotes doubled).

/** The characters that make a spreadsheet read a cell as a formula (M12), and the tab and return some add to hide one. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** One CSV cell: formula-like text gets a leading apostrophe, then quotes where the text needs them. */
export function csvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const csvLine = (cells) => cells.map(csvCell).join(",");

export const CSV_HEADER = Object.freeze(["type", "number", "business_date", "time_ist", "counter", "mode", "reference", "amount_rs", "receipt_no", "reason", "kind"]);

/**
 * The CSV of a closed day: a header, one row per receipt, then one per refund paid, oldest first. Amounts are plain
 * rupees from the money helper (no grouping or sign: the type says which way the money went). `rows` are
 * { type: "RECEIPT" | "REFUND", number, businessDate, timeIst, counter, mode, reference, amountPaise, receiptNo, reason, kind: "CHARGES" | "DEPOSIT" }.
 * No patient name, UHID or note is ever in it.
 */
export function dayCsv(rows) {
  const lines = [csvLine(CSV_HEADER)];
  for (const r of rows) {
    lines.push(csvLine([r.type, r.number, r.businessDate, r.timeIst, r.counter, r.mode, r.reference, formatPaisePlain(r.amountPaise), r.receiptNo, r.reason, r.kind]));
  }
  return `${lines.join("\r\n")}\r\n`;
}
