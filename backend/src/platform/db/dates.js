// Date-only columns (@db.Date) across the Prisma boundary. The API and shared
// code carry YYYY-MM-DD strings (shared/src/dates.js); Prisma wants and returns
// a Date at UTC midnight for a DATE column. These two functions are the only
// place the two meet, so no Date ever goes through a time zone on the way.
//
// Raw SQL selects date columns as text, `birth_date::text AS "birthDate"`,
// which gives YYYY-MM-DD directly and needs neither function.
import { isDateOnly } from "@his/shared/dates";

const DAY_MS = 86_400_000;

const isDate = (v) => Object.prototype.toString.call(v) === "[object Date]";

/** '2026-03-31' -> the Date Prisma stores as 2026-03-31. Throws on anything but a real YYYY-MM-DD date. */
export function toDbDate(dateOnly) {
  // The message names the shape, never the value: this carries birth dates.
  if (!isDateOnly(dateOnly)) throw new TypeError("toDbDate needs a real YYYY-MM-DD date");
  return new Date(`${dateOnly}T00:00:00Z`);
}

/**
 * A Date Prisma read from a DATE column -> 'YYYY-MM-DD'. null and undefined
 * (a nullable column) give null. Throws on a Date that is not a UTC midnight:
 * that is a timestamp, and slicing it would quietly give the wrong day.
 */
export function fromDbDate(date) {
  if (date === null || date === undefined) return null;
  if (!isDate(date) || Number.isNaN(date.getTime())) throw new TypeError("fromDbDate needs a Date from a DATE column");
  if (date.getTime() % DAY_MS !== 0) throw new RangeError("fromDbDate needs a date-only value (UTC midnight), not a timestamp");
  const out = date.toISOString().slice(0, 10);
  if (!isDateOnly(out)) throw new RangeError("date out of range");
  return out;
}
