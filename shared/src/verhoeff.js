// Verhoeff check digits (dihedral group D5). One check digit catches every
// single-digit typo and every swap of two neighbouring digits, which are the
// mistakes people make when they read a number off a card or type it in.
// Used for UHIDs (uhid.js) and any other printed number we issue.
//
// The tables are computed from their definitions, not typed in: a hand-copied
// table with one wrong entry still passes the textbook examples but silently
// misses some digit swaps (that happened here once; the swap test in
// verhoeff.test.js caught it). Any other copy of this algorithm, such as the
// SQL function his_verhoeff_valid, must be cross-checked against this file.

// D: multiplication in the dihedral group D5. 0-4 are rotations, 5-9 reflections.
const D = Array.from({ length: 10 }, (_, j) =>
  Array.from({ length: 10 }, (_, k) => {
    if (j < 5) return k < 5 ? (j + k) % 5 : ((j + k) % 5) + 5;
    return k < 5 ? ((j - k + 5) % 5) + 5 : (j - k + 5) % 5;
  }),
);
// P[i]: the permutation applied to the digit in position i (counted from the
// right, the check digit being position 0): Verhoeff's sigma raised to the
// power i. It repeats every 8 positions.
const SIGMA = [1, 5, 7, 6, 2, 8, 3, 0, 9, 4];
const P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]];
for (let i = 1; i < 8; i++) P.push(P[i - 1].map((x) => SIGMA[x]));
// INV[j]: the k with D[j][k] = 0.
const INV = D.map((row) => row.indexOf(0));

/** The tables, read-only, so tests (and cross-checks of other copies) can inspect them. */
export const VERHOEFF_TABLES = Object.freeze({
  D: Object.freeze(D.map((row) => Object.freeze([...row]))),
  P: Object.freeze(P.map((row) => Object.freeze([...row]))),
  INV: Object.freeze([...INV]),
});

const DIGITS = /^\d+$/; // ASCII 0-9 only: \d without the u flag

/** The Verhoeff check digit (a one-character string) for a non-empty string of digits. Throws on anything else. */
export function verhoeffCheckDigit(digits) {
  if (typeof digits !== "string" || !DIGITS.test(digits)) {
    throw new TypeError("verhoeffCheckDigit needs a non-empty string of digits");
  }
  let c = 0;
  const n = digits.length;
  for (let i = 0; i < n; i++) c = D[c][P[(i + 1) % 8][digits.charCodeAt(n - 1 - i) - 48]];
  return String(INV[c]);
}

/**
 * True when the last digit is the correct Verhoeff check digit for the rest.
 * False for anything that is not a string of at least two digits (a check
 * digit with nothing to check is not a number we issue).
 */
export function isVerhoeffValid(digitsWithCheck) {
  if (typeof digitsWithCheck !== "string" || digitsWithCheck.length < 2 || !DIGITS.test(digitsWithCheck)) return false;
  let c = 0;
  const n = digitsWithCheck.length;
  for (let i = 0; i < n; i++) c = D[c][P[i % 8][digitsWithCheck.charCodeAt(n - 1 - i) - 48]];
  return c === 0;
}
