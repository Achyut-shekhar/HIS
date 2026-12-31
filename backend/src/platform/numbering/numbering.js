// Random printed numbers (UHIDs; later any number we print that must not
// reveal volumes or order): `digits` CSPRNG digits, the first never 0, then a
// Verhoeff check digit. Gap-free counters (OPD tokens, receipt numbers per
// financial year) are a different engine: series.js.
//
// Run inside the caller's transaction, holding the lock that makes isTaken
// exact (registration holds "patients.register"). The column's UNIQUE index is
// the backstop. A number is never reused: a merged patient keeps its UHID.
//
// Collisions: at 1M patients out of 9 x 10^9 UHIDs a redraw happens with
// probability about 1.1 x 10^-4; eight in a row about 10^-32. So running out of
// draws means the random source or isTaken is broken: it is a 500, logged.
import { randomInt } from "node:crypto";
import { verhoeffCheckDigit } from "@his/shared/verhoeff";

// crypto.randomInt needs max - min < 2^48: 10^14 - 10^13 fits, 10^15 - 10^14 does not.
export const MAX_RANDOM_DIGITS = 14;
const MAX_ATTEMPTS = 32;

/**
 * A free random number: `digits` random digits (first 1-9) + a Verhoeff check
 * digit, redrawn while `await isTaken(value)` is true.
 * - isTaken must answer exactly true or false. Anything else (a forgotten
 *   `return`, say) throws, rather than handing out a number nobody checked.
 * - random(min, max) must return a whole number in [min, max); the default is
 *   node:crypto's randomInt. A value outside that range throws.
 */
export async function issueRandomNumber({ digits, isTaken, attempts = 8, random = randomInt } = {}) {
  if (!Number.isSafeInteger(digits) || digits < 1 || digits > MAX_RANDOM_DIGITS) {
    throw new TypeError(`digits must be a whole number from 1 to ${MAX_RANDOM_DIGITS}`);
  }
  if (typeof isTaken !== "function") throw new TypeError("isTaken must be a function");
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > MAX_ATTEMPTS) {
    throw new TypeError(`attempts must be a whole number from 1 to ${MAX_ATTEMPTS}`);
  }
  if (typeof random !== "function") throw new TypeError("random must be a function");

  const min = 10 ** (digits - 1);
  const max = 10 ** digits;
  for (let i = 0; i < attempts; i++) {
    const n = random(min, max); // UHID: 10^9 .. 10^10 - 1
    if (!Number.isSafeInteger(n) || n < min || n >= max) {
      throw new RangeError("The random source returned a number outside its range");
    }
    const payload = String(n);
    const value = payload + verhoeffCheckDigit(payload);
    const taken = await isTaken(value);
    if (taken === false) return value;
    if (taken !== true) throw new TypeError("isTaken must resolve to true or false");
  }
  throw new Error(`No free number after ${attempts} draws: check the random source`);
}
