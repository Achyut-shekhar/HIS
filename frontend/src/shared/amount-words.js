// An amount in words, as a receipt writes it under the figures: "Rupees One
// Thousand Two Hundred Fifty and Fifty Paise Only", counted the Indian way
// (thousand, lakh, crore). Amounts stay integer paise: the digits are read as
// text (no division, no float), as shared/src/money.js does. Pure.
import { isPaise } from "@his/shared/money";

const ONES = Object.freeze([
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
]);
const TENS = Object.freeze(["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]);

/** "07" -> "Seven", "45" -> "Forty Five", "00" -> "": one or two digits as text. */
function upToNinetyNine(digits) {
  const n = Number(digits);
  if (n < 20) return ONES[n];
  const [tens, ones] = digits.padStart(2, "0");
  return [TENS[Number(tens)], ONES[Number(ones)]].filter(Boolean).join(" ");
}

/** "250" -> "Two Hundred Fifty": up to three digits as text. */
function upToNineHundredNinetyNine(digits) {
  const padded = digits.padStart(3, "0");
  const hundreds = Number(padded[0]);
  return [hundreds > 0 ? `${ONES[hundreds]} Hundred` : "", upToNinetyNine(padded.slice(1))].filter(Boolean).join(" ");
}

/** Whole rupees, written as digits without leading zeros ("0" for none), in Indian words: crore, lakh, thousand, hundred. */
function indianWords(digits) {
  if (/^0*$/.test(digits)) return "Zero";
  const last3 = digits.slice(-3);
  const thousands = digits.slice(-5, -3);
  const lakhs = digits.slice(-7, -5);
  const crores = digits.slice(0, -7);
  const parts = [];
  if (crores !== "" && !/^0*$/.test(crores)) parts.push(`${indianWords(crores.replace(/^0+/, ""))} Crore`);
  if (lakhs !== "" && Number(lakhs) > 0) parts.push(`${upToNinetyNine(lakhs)} Lakh`);
  if (thousands !== "" && Number(thousands) > 0) parts.push(`${upToNinetyNine(thousands)} Thousand`);
  if (Number(last3) > 0) parts.push(upToNineHundredNinetyNine(last3));
  return parts.join(" ");
}

/**
 * 125050 -> "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only";
 * 50000 -> "Rupees Five Hundred Only". Throws a TypeError on anything but
 * whole paise from 0 (as formatPaise does).
 */
export function amountInWords(paise) {
  if (!isPaise(paise, Number.MAX_SAFE_INTEGER)) throw new TypeError("amountInWords needs a whole number of paise from 0");
  const digits = String(paise).padStart(3, "0");
  const rupees = digits.slice(0, -2).replace(/^0+(?=\d)/, "");
  const fraction = digits.slice(-2);
  const paiseWords = Number(fraction) > 0 ? ` and ${upToNinetyNine(fraction)} Paise` : "";
  return `Rupees ${indianWords(rupees)}${paiseWords} Only`;
}
