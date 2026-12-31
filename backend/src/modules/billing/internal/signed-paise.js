// A signed amount of paise read from the text of a BIGINT column (`col::text`): a difference or an expected cash that
// may be below zero. fromDbPaise (platform/db/money.js) refuses a negative, as every stored price and payment is one
// or more; only the day close and the expected cash of a session can be negative. Throws on anything but a safe integer.
const SIGNED = /^-?(?:0|[1-9][0-9]*)$/;

/** "-1250" -> -1250 (a safe-integer number of paise). */
export function fromDbSignedPaise(text) {
  if (typeof text !== "string" || !SIGNED.test(text) || text.length > 17) throw new TypeError("fromDbSignedPaise needs the text of a BIGINT column");
  const n = Number(text);
  if (!Number.isSafeInteger(n)) throw new RangeError("fromDbSignedPaise: the amount is outside the safe integer range");
  return n === 0 ? 0 : n; // never -0
}
