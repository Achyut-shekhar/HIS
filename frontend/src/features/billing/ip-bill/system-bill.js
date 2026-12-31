// "Made by the system on day N of the stay" (slice 28, E6): an interim bill the worker made on the set day says so on the bill view and the print,
// where the person's name would be. A bill made by a person keeps "by <name>". The server sends madeBySystem and systemDayNumber on the bill.
import { systemInterimText } from "@his/shared/billing-control-rules";
import { formatInstant } from "../../../shared/when.js";

/** The words after "Made <time>": the person, or the system's day-of-stay text. */
export function madeByWords(bill) {
  if (bill.madeBySystem) return bill.systemDayNumber ? systemInterimText(bill.systemDayNumber) : "Made by the system";
  return `Made ${formatInstant(bill.madeAt)} by ${bill.madeBy?.fullName ?? "-"}`;
}

/** The whole "Made ..." sentence start: for a system bill the time follows the text. */
export function madeLine(bill) {
  return bill.madeBySystem ? `${madeByWords(bill)}, ${formatInstant(bill.madeAt)}` : madeByWords(bill);
}
