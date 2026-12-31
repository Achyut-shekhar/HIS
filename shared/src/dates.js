// Hospital dates. "Today", "midnight" and "day end" always mean the hospital's
// time zone, never the server's or UTC. Date-only values travel as YYYY-MM-DD
// strings, never as JavaScript Date objects: Prisma would store the UTC date,
// so anything entered between 00:00 and 05:30 IST would land on the day before.

export const HOSPITAL_TIME_ZONE = "Asia/Kolkata";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const formatters = new Map();
function partsIn(timeZone, instant) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  const out = {};
  for (const p of f.formatToParts(instant)) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out;
}

/** True for a real calendar date written as YYYY-MM-DD. */
export function isDateOnly(value) {
  const m = typeof value === "string" && value.match(DATE_ONLY);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** The hospital-local calendar date of an instant, as YYYY-MM-DD. */
export function hospitalDate(instant = new Date(), timeZone = HOSPITAL_TIME_ZONE) {
  const p = partsIn(timeZone, instant);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

function assertDateOnly(value) {
  // The message names the shape, never the value: callers may pass a birth date.
  if (!isDateOnly(value)) throw new TypeError("expected a real YYYY-MM-DD date");
}

function assertWhole(n, what) {
  if (!Number.isSafeInteger(n)) throw new TypeError(`${what} must be a whole number`);
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(dateOnly, days) {
  assertDateOnly(dateOnly);
  assertWhole(days, "days");
  const [y, m, d] = dateOnly.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  const out = Number.isNaN(t.getTime()) ? "" : t.toISOString().slice(0, 10);
  if (!isDateOnly(out)) throw new RangeError("date out of range");
  return out;
}

function daysInMonth(year, month) {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/**
 * Adds whole calendar months. A day that does not exist in the target month
 * becomes that month's last day: addMonths("2026-03-31", -1) = "2026-02-28".
 */
export function addMonths(dateOnly, months) {
  assertDateOnly(dateOnly);
  assertWhole(months, "months");
  const [y, m, d] = dateOnly.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  const day = Math.min(d, daysInMonth(year, month));
  const out = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (!isDateOnly(out)) throw new RangeError("date out of range");
  return out;
}

/** Adds whole years, clamped to the month end: addYears("2028-02-29", -1) = "2027-02-28". */
export function addYears(dateOnly, years) {
  assertWhole(years, "years");
  return addMonths(dateOnly, years * 12);
}

/** Whole days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a, b) {
  assertDateOnly(a);
  assertDateOnly(b);
  const utc = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

/**
 * Completed age on `today`: { years, months, days }. A 29 February birthday
 * falls on 28 February in other years. Throws when the birth date is after
 * `today`; check that first (registrationRuleErrors does).
 */
export function ageOn(birthDate, today) {
  assertDateOnly(birthDate);
  assertDateOnly(today);
  if (birthDate > today) throw new RangeError("the birth date is after the given day");
  const [by, bm] = birthDate.split("-").map(Number);
  const [ty, tm] = today.split("-").map(Number);
  // Whole months completed, counted from the birth date each time (never
  // chained), so month-end clamping cannot accumulate.
  let months = (ty - by) * 12 + (tm - bm);
  if (addMonths(birthDate, months) > today) months -= 1;
  return {
    years: Math.floor(months / 12),
    months: months % 12,
    days: daysBetween(addMonths(birthDate, months), today),
  };
}

/**
 * The birth date implied by an age given on `today` ("34 years", "1 year 6
 * months", "15 days"): years and months are taken off together (clamped to the
 * month end), then days. birthDateFromAge("2026-03-31", { months: 1 }) = "2026-02-28".
 */
export function birthDateFromAge(today, { years = 0, months = 0, days = 0 } = {}) {
  for (const [n, what] of [[years, "years"], [months, "months"], [days, "days"]]) {
    assertWhole(n, what);
    if (n < 0) throw new RangeError(`${what} cannot be negative`);
  }
  return addDays(addMonths(today, -(years * 12 + months)), -days);
}

/** The instant a hospital-local day starts (00:00:00 in the hospital time zone). */
export function startOfHospitalDay(dateOnly, timeZone = HOSPITAL_TIME_ZONE) {
  assertDateOnly(dateOnly);
  const [y, m, d] = dateOnly.split("-").map(Number);
  const asUtc = Date.UTC(y, m - 1, d);
  // Offset of the zone at that moment; a second pass handles zones with DST.
  let guess = asUtc;
  for (let i = 0; i < 2; i++) {
    const p = partsIn(timeZone, new Date(guess));
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess = asUtc - (shown - guess);
  }
  return new Date(guess);
}

/**
 * Where a visit stands at its day's end (slice 9, decision C1), computed, never stored:
 *   OPEN       the visit's day is today (or later)
 *   CLOSED     its day has ended and it is COMPLETED, CANCELLED or NOT_SEEN
 *   LEFT_OPEN  its day has ended and it is still REGISTERED, WAITING or IN_CONSULTATION
 * `visit` is { serviceDate: "YYYY-MM-DD", status }; `today` the hospital date.
 */
export function visitDayState(visit, today) {
  assertDateOnly(visit.serviceDate);
  assertDateOnly(today);
  if (visit.serviceDate >= today) return "OPEN";
  return ["COMPLETED", "CANCELLED", "NOT_SEEN"].includes(visit.status) ? "CLOSED" : "LEFT_OPEN";
}

/**
 * The financial year (April to March) a hospital date falls in, as the four
 * digits receipt numbers carry: "2026-12-15" and "2027-03-31" are "2627",
 * "2027-04-01" is "2728". Pure string maths on the date.
 */
export function financialYearLabel(dateOnly) {
  assertDateOnly(dateOnly);
  const [y, m] = dateOnly.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  const two = (n) => String(((n % 100) + 100) % 100).padStart(2, "0");
  return `${two(start)}${two(start + 1)}`;
}
