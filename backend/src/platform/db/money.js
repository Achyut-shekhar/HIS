// Money columns (BIGINT paise) across the Prisma boundary, like dates.js for
// DATE columns. The API and shared code carry a safe-integer number of paise
// (shared/src/money.js); Prisma wants and returns a BigInt. These two
// functions are the only place the two meet.
//
// Raw SQL always selects money as text, `amount_paise::text AS amount_paise`,
// and reads it back with fromDbPaise. canonicalJson refuses BigInt, so a
// payload converts first.
import { isPaise } from "@his/shared/money";

const DIGITS = /^(?:0|[1-9][0-9]*)$/;
const MAX = BigInt(Number.MAX_SAFE_INTEGER);

/** 125050 -> 125050n, for a Prisma write. Throws on anything but a safe integer >= 0. */
export function toDbPaise(n) {
  // The message names the shape, never the value: amounts stay out of logs.
  if (!isPaise(n, Number.MAX_SAFE_INTEGER)) throw new TypeError("toDbPaise needs a whole number of paise from 0");
  return BigInt(n);
}

/**
 * The BigInt Prisma read from a BIGINT column, or the text of `col::text` in
 * raw SQL -> a safe-integer number of paise. null (a nullable column) gives
 * null. Throws on anything else, a negative, or more than
 * Number.MAX_SAFE_INTEGER (which no CHECK lets in).
 */
export function fromDbPaise(v) {
  if (v === null) return null;
  let big;
  if (typeof v === "bigint") big = v;
  else if (typeof v === "string" && DIGITS.test(v) && v.length <= 16) big = BigInt(v);
  else throw new TypeError("fromDbPaise needs a BigInt or the text of a BIGINT column");
  if (big < 0n || big > MAX) throw new RangeError("fromDbPaise: the amount is outside 0 .. Number.MAX_SAFE_INTEGER");
  return Number(big);
}
