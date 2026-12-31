// The range of birth dates a lookup accepts around a given one. Ages are often
// estimated at the counter, and the older the patient the rougher the guess,
// so the window widens with age: at least `minYears` either side, or `pct` of
// the age, whichever is wider. It never reaches past today (nobody is born in
// the future) or before 1900 (the database refuses earlier birth dates).
//   duplicate check: { minYears: 5, pct: 0.15 }   name search: { minYears: 2, pct: 0.10 }
import { addDays, daysBetween, isDateOnly } from "@his/shared/dates";

/** The earliest birth date the database accepts (CHECK patient_birth_date_range). */
export const EARLIEST_BIRTH_DATE = "1900-01-01";

const DAYS_PER_YEAR = 365.25;

/**
 * { lo, hi } (YYYY-MM-DD, inclusive) around `birthDate` on `today`.
 * Half-width = max(minYears x 365.25 days, pct x age in days), rounded up.
 */
export function birthWindow(birthDate, today, { minYears, pct } = {}) {
  // Messages name the shape, never the value: these are birth dates.
  if (!isDateOnly(birthDate) || !isDateOnly(today)) throw new TypeError("birthWindow needs YYYY-MM-DD dates");
  if (typeof minYears !== "number" || !Number.isFinite(minYears) || minYears < 0 || minYears > 120) {
    throw new TypeError("birthWindow: minYears must be a number from 0 to 120");
  }
  if (typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || pct > 1) {
    throw new TypeError("birthWindow: pct must be a number from 0 to 1");
  }
  const ageDays = Math.max(0, daysBetween(birthDate, today));
  const half = Math.ceil(Math.max(minYears * DAYS_PER_YEAR, pct * ageDays));
  // Clamp by comparing distances first, so addDays never leaves its range.
  const lo = daysBetween(EARLIEST_BIRTH_DATE, birthDate) <= half ? EARLIEST_BIRTH_DATE : addDays(birthDate, -half);
  const hi = daysBetween(birthDate, today) <= half ? today : addDays(birthDate, half);
  return { lo, hi };
}
