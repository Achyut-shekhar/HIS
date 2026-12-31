// The daily numbers and the digest's timing (Phase 2 slice 36, Quality and governance), pure. A measure is one daily count a module defines in code; the
// catalogue here holds codes, labels, units and owning modules for both sides. Frozen values are whole numbers (money in paise); the three derived figures
// are computed here with integer arithmetic only and shown to one decimal place. Dates are YYYY-MM-DD hospital dates; nothing here reads the clock.
//
// RF numbers refer to docs/decisions/0040-red-flags-digest.md (handover open decisions 11U). RF2: the 15 numbers and the 3 derived figures are provisional
// until the hospital signs a KPI dictionary. RF3: the times below. RF5: a recount looks back 7 days.
//
// DECISIONS WHERE THE SPEC WAS SILENT:
//  - A derived figure is in TENTHS OF A PERCENT (a whole number: 125 shows as "12.5%"), rounded half up on the exact fraction; it can exceed 1000 (more
//    admissions than visits is possible). Null when either number is null or the denominator is 0 or less. A negative numerator is refused (null).
//  - The 7-day average is over the days that have a number: a null day is left out, not counted as 0. It is null when no day has one. It comes as tenths of
//    a unit (a count of 14.5 is 145) and as a whole number rounded half up (for money in paise).
//  - The digest's audience: SHADOW (only the MS), LIVE (the president too). A digest is LIVE when the audience date is set and is on or before the digest date.
import { addDays, daysBetween, isDateOnly } from "./dates.js";

export const MEASURE_UNITS = Object.freeze(["COUNT", "PAISE"]);
const m = (label, unit, module) => Object.freeze({ label, unit, module });
/** code -> { label, unit, module (the module that counts it) }, in the order the digest shows them. */
export const MEASURES = Object.freeze({
  "opd.visits": m("OPD visits", "COUNT", "opd"),
  "patients.registrations": m("New patients registered", "COUNT", "patients"),
  "ed.arrivals": m("Emergency arrivals", "COUNT", "emergency"),
  "ed.admitted": m("Emergency patients admitted", "COUNT", "emergency"),
  "ipd.admissions": m("Admissions", "COUNT", "inpatient"),
  "ipd.admissions_from_opd": m("Admissions from OPD", "COUNT", "inpatient"),
  "ipd.discharges": m("Discharges", "COUNT", "inpatient"),
  "ipd.deaths": m("Deaths", "COUNT", "inpatient"),
  "ipd.lama": m("Left against medical advice", "COUNT", "inpatient"),
  "ipd.beds_occupied": m("Beds occupied at midnight", "COUNT", "inpatient"),
  "ipd.beds_in_service": m("Beds in service at midnight", "COUNT", "inpatient"),
  "ot.surgeries": m("Surgeries done", "COUNT", "inpatient"),
  "lab.tests_reported": m("Lab tests reported", "COUNT", "lab"),
  "rad.studies_reported": m("Radiology studies reported", "COUNT", "radiology"),
  "billing.collections": m("Collections", "PAISE", "billing"),
});
export const MEASURE_CODES = Object.freeze(Object.keys(MEASURES));
export const isMeasureCode = (code) => typeof code === "string" && Object.hasOwn(MEASURES, code);
export const measureLabel = (code) => MEASURES[code]?.label ?? code;

/** The three derived figures: code -> { label, numerator, denominator (measure codes) }. Provisional KPIs until a KPI dictionary is signed (RF2). */
export const DERIVED = Object.freeze({
  opd_to_inpatient: Object.freeze({ label: "OPD to inpatient conversion", numerator: "ipd.admissions_from_opd", denominator: "opd.visits" }),
  emergency_conversion: Object.freeze({ label: "Emergency conversion", numerator: "ed.admitted", denominator: "ed.arrivals" }),
  bed_occupancy: Object.freeze({ label: "Bed occupancy", numerator: "ipd.beds_occupied", denominator: "ipd.beds_in_service" }),
});
export const DERIVED_CODES = Object.freeze(Object.keys(DERIVED));
export const isDerivedCode = (code) => typeof code === "string" && Object.hasOwn(DERIVED, code);

// ---- Integer arithmetic
const isCount = (n) => Number.isSafeInteger(n);
/**
 * numerator / denominator as tenths of a percent, a whole number rounded half up with integers only; null when either is null, or the denominator is 0 or
 * negative, or the numerator is negative, or a value is not a safe integer (the product must stay exact).
 */
export function deriveTenths(numerator, denominator) {
  if (!isCount(numerator) || !isCount(denominator) || denominator <= 0 || numerator < 0) return null;
  const top = BigInt(numerator) * 2000n + BigInt(denominator);
  return Number(top / (2n * BigInt(denominator)));
}
/** A derived figure from the numbers of one date: `values` is { measureCode: integer|null }. Null when a number is missing. */
export function derive(code, values) {
  const d = DERIVED[code];
  if (!d) return null;
  return deriveTenths(values[d.numerator] ?? null, values[d.denominator] ?? null);
}
/** Every derived figure of one date's values: { code: tenths|null }. */
export const deriveAll = (values) => Object.fromEntries(DERIVED_CODES.map((c) => [c, derive(c, values)]));
/** Tenths of a percent as text, "12.5%"; "-" for null. */
export function tenthsPercentText(tenths) {
  if (!isCount(tenths)) return "-";
  return `${Math.floor(tenths / 10)}.${tenths % 10}%`;
}
/** Tenths of a unit as text, "14.5". */
export function tenthsText(tenths) {
  if (!isCount(tenths)) return "-";
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

/**
 * The average of up to 7 daily values (integers, or null for a day with no number). Null days are left out. Returns
 * { days: how many days had a number, tenths: average x 10 rounded half up | null, whole: average rounded half up | null }.
 */
export function sevenDayAverage(values) {
  const have = values.filter((v) => isCount(v));
  if (have.length === 0) return { days: 0, tenths: null, whole: null };
  const sum = have.reduce((a, b) => a + BigInt(b), 0n);
  const n = BigInt(have.length);
  const half = (num, den) => (num >= 0n ? (2n * num + den) / (2n * den) : -((2n * -num + den) / (2n * den)));
  return { days: have.length, tenths: Number(half(sum * 10n, n)), whole: Number(half(sum, n)) };
}

// ---- Timing (RF3, RF5)
export const DIGEST_TIME = "09:00";
export const DIGEST_CRON = "0 9 * * *";
export const DIGEST_DEADLINE_TIME = "09:15";
/** Minutes after the start of the digest date the digest is due by: 09:15. A digest built after this is "late". */
export const DIGEST_DEADLINE_MINUTES = 9 * 60 + 15;
export const SNAPSHOT_TIME = "00:30";
export const SNAPSHOT_CRON = "30 0 * * *";
/** The snapshot of key K (yesterday) is due by 08:00 on K + 1 (minutes after the start of that day). */
export const SNAPSHOT_DEADLINE_MINUTES = 8 * 60;
/** How many dates before the one being frozen a recount looks at, for restatements. */
export const RECOUNT_DAYS = 7;
/** The days the digest's average covers (the days before yesterday's numbers, yesterday included in the figures shown beside it). */
export const AVERAGE_DAYS = 7;
/** The most days (both ends counted) a numbers search covers. */
export const NUMBERS_RANGE_DAYS = 92;
/** Digest list page size. */
export const DIGEST_PAGE_SIZE = 30;

export const DIGEST_AUDIENCES = Object.freeze(["SHADOW", "LIVE"]);
export const DIGEST_AUDIENCE_LABELS = Object.freeze({ SHADOW: "Shadow: only the medical superintendent sees it", LIVE: "Live: the president receives it" });
/** The audience of the digest of `digestDate` when the president starts receiving it from `liveFrom` (null: not set, so SHADOW). */
export function digestAudience(liveFrom, digestDate) {
  return liveFrom !== null && liveFrom !== undefined && isDateOnly(liveFrom) && isDateOnly(digestDate) && daysBetween(liveFrom, digestDate) >= 0 ? "LIVE" : "SHADOW";
}
/** Why a "president starts receiving it from" date is refused, or null: "INVALID" (not a date) or "IN_THE_PAST" (before today). Today is allowed. */
export function liveFromProblem(liveFrom, today) {
  if (!isDateOnly(liveFrom) || !isDateOnly(today)) return "INVALID";
  return daysBetween(today, liveFrom) < 0 ? "IN_THE_PAST" : null;
}
export const LIVE_FROM_PROBLEM_TEXT = Object.freeze({ INVALID: "Enter the date as YYYY-MM-DD", IN_THE_PAST: "Choose today or a later date" });
/** The first and last date of the numbers a digest of `digestDate` shows: yesterday, and the 7 days before it for the average. */
export const digestNumberDates = (digestDate) => ({ yesterday: addDays(digestDate, -1), averageFrom: addDays(digestDate, -1 - AVERAGE_DAYS), averageTo: addDays(digestDate, -2) });
/** The dates a recount after freezing `key` looks at, oldest first: the RECOUNT_DAYS dates before it. */
export const recountDates = (key) => Array.from({ length: RECOUNT_DAYS }, (_, i) => addDays(key, i - RECOUNT_DAYS));
/** Whether a recount of a date found a restatement: the new value differs from the frozen one and from the latest restatement's value (null = none yet). Null values count (a null found to be a number). */
export const isNewRestatement = (frozen, recounted, latestRestated = undefined) => recounted !== frozen && (latestRestated === undefined || recounted !== latestRestated);
