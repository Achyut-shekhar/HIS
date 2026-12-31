// Rupees as text, for screens and form readings: the rupee sign and
// formatPaise (Indian grouping, two decimals). Amounts stay integer paise;
// shared/src/money.js does the only conversion between text and paise.
import { formatPaise } from "@his/shared/money";

export const RUPEE = "\u20B9";

/** 125050 -> RUPEE + "1,250.50". Throws (formatPaise) on anything but whole paise from 0. */
export function formatRupees(paise) {
  return `${RUPEE}${formatPaise(paise)}`;
}
