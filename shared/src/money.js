// Money is integer paise everywhere: BIGINT in SQL, a safe-integer JSON number
// named ...Paise in the API, never a float. Rupees exist only as typed text
// (input) and formatted text (display); this file is the one conversion
// between them. Pure: runs in the browser and in Node. Every step is string or
// integer maths, so no amount is ever rounded.

/** Rs 1,00,00,000 in paise: a typo backstop, not a business rule (Open question 8). The tariff CHECKs use the same number. */
export const MAX_TARIFF_PAISE = 1_000_000_000;

const RUPEE = "\u20B9";
const SHAPE_MESSAGE = `Write the amount in rupees, e.g. 1250 or 1250.50, without commas or ${RUPEE}`;
const DECIMALS_MESSAGE = "At most 2 decimal places";
const CAP_MESSAGE = `At most ${RUPEE}1,00,00,000`;

// Whole rupees without leading zeros (except "0"), then 1-2 decimals.
const AMOUNT = /^(0|[1-9][0-9]{0,8})(?:\.([0-9]{1,2}))?$/;
// The same shape with any number of digits: told apart only for a clearer message.
const TOO_MANY_DECIMALS = /^(0|[1-9][0-9]*)\.[0-9]{3,}$/;
const TOO_LARGE = /^[1-9][0-9]{9,}(?:\.[0-9]{1,2})?$/;

/** A safe integer in [0, max]. */
export function isPaise(n, max = MAX_TARIFF_PAISE) {
  return Number.isSafeInteger(n) && n >= 0 && n <= max;
}

/**
 * "1250.50" -> { ok: true, paise: 125050 }. Digits, an optional "." and 1-2
 * decimals; no commas, rupee sign, spaces, signs, exponents or leading zeros
 * (except "0" and "0.xx"). Otherwise { ok: false, message }, never echoing the text.
 */
export function rupeesToPaise(text) {
  if (typeof text !== "string") return { ok: false, message: SHAPE_MESSAGE };
  if (TOO_MANY_DECIMALS.test(text)) return { ok: false, message: DECIMALS_MESSAGE };
  if (TOO_LARGE.test(text)) return { ok: false, message: CAP_MESSAGE };
  const m = AMOUNT.exec(text);
  if (!m) return { ok: false, message: SHAPE_MESSAGE };
  // At most 9 whole digits: whole * 100 + 99 < 2^53, so Number() is exact.
  const paise = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  if (!isPaise(paise)) return { ok: false, message: CAP_MESSAGE };
  return { ok: true, paise };
}

/**
 * 125050 -> "1,250.50", grouped the Indian way (1,00,00,000.00). Works on the
 * digits as text, so no division and no float. Throws a TypeError on anything
 * but a safe integer >= 0. The screens show the rupee sign before it.
 */
export function formatPaise(paise) {
  if (!isPaise(paise, Number.MAX_SAFE_INTEGER)) throw new TypeError("formatPaise needs a whole number of paise from 0");
  const digits = String(paise).padStart(3, "0"); // -0 prints as "0"
  const rupees = digits.slice(0, -2);
  const fraction = digits.slice(-2);
  if (rupees.length <= 3) return `${rupees}.${fraction}`;
  const head = rupees.slice(0, -3).replace(/\B(?=(?:[0-9]{2})+$)/g, ",");
  return `${head},${rupees.slice(-3)}.${fraction}`;
}

/**
 * 125050 -> "1250.50": plain rupees for a file an accounting package reads (no grouping, no rupee sign). The same
 * digit-string maths as formatPaise; throws a TypeError on anything but a safe integer >= 0.
 */
export function formatPaisePlain(paise) {
  if (!isPaise(paise, Number.MAX_SAFE_INTEGER)) throw new TypeError("formatPaisePlain needs a whole number of paise from 0");
  const digits = String(paise).padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
