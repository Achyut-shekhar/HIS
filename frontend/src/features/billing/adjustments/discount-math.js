// The discount a whole-number percent of a line makes, in integer paise (BigInt,
// rounded down so a percent never gives more than it says). Never a float.

const PERCENT_BASE = 100n;

/** Whole percent as typed: "10" -> 10; null for anything but 1..100 in plain digits. */
export function readPercent(typed) {
  const digits = typeof typed === "string" ? typed.trim() : "";
  if (!/^\d{1,3}$/.test(digits)) return null;
  const n = Number(digits);
  return n >= 1 && n <= 100 ? n : null;
}

/** The whole-percent share of an amount, rounded down, in paise; null when the inputs are not whole paise from 1 and a percent of 1..100. */
export function percentOfPaise(amountPaise, percent) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 1 || !Number.isInteger(percent) || percent < 1 || percent > 100) return null;
  return Number((BigInt(amountPaise) * BigInt(percent)) / PERCENT_BASE);
}
