// Laboratory rules shared by the API (which decides) and the web app (which
// shows the same words), written once (Phase 1 slice 11,
// docs/decisions/0015-laboratory.md, L3-L9). Pure: no clock, no I/O.
// Numeric results travel as decimal STRINGS ("13.5"), never floats, so a value
// is compared exactly (at most MAX_RESULT_DECIMALS places, scaled to integers).
import { daysBetween } from "./dates.js";

export const SAMPLE_STATUSES = Object.freeze(["AWAITING_COLLECTION", "COLLECTED", "RECEIVED", "REJECTED"]);
export const SAMPLE_CONTAINERS = Object.freeze(["EDTA", "FLUORIDE", "PLAIN", "URINE"]);
export const CONTAINER_LABELS = Object.freeze({
  EDTA: "EDTA (lavender)",
  FLUORIDE: "Fluoride (grey)",
  PLAIN: "Plain / serum (red)",
  URINE: "Urine container",
});
export const REJECT_REASONS = Object.freeze(["CLOTTED", "HAEMOLYSED", "MISLABELLED", "INSUFFICIENT", "OTHER"]);
export const REJECT_REASON_LABELS = Object.freeze({
  CLOTTED: "clotted",
  HAEMOLYSED: "haemolysed",
  MISLABELLED: "mislabelled",
  INSUFFICIENT: "insufficient",
  OTHER: "other",
});
export const RESULT_FLAGS = Object.freeze(["NORMAL", "LOW", "HIGH", "CRITICAL_LOW", "CRITICAL_HIGH", "NO_RANGE"]);
export const CRITICAL_FLAGS = Object.freeze(["CRITICAL_LOW", "CRITICAL_HIGH"]);
export const DELTA_FLAGS = Object.freeze(["DELTA"]);
export const PARAMETER_KINDS = Object.freeze(["NUMERIC", "TEXT"]);
export const RANGE_SEXES = Object.freeze(["ANY", "MALE", "FEMALE"]);
export const DELTA_KINDS = Object.freeze(["ABSOLUTE", "PERCENT"]);
export const WORKLIST_TABS = Object.freeze(["to_enter", "to_verify", "to_release", "released"]);
export const CRITICAL_STATUSES = Object.freeze(["open", "overdue", "closed"]);
export const COMMUNICATION_HOWS = Object.freeze(["PHONE", "IN_PERSON"]);
/** What a test is, from the lab's side. */
export const LAB_TEST_STATUSES = Object.freeze(["COLLECTED", "RECEIVED", "RESULTED", "VERIFIED", "RELEASED"]);
/** The doctor's words for each ordered lab test (L8). */
export const LAB_STATUS_WORDS = Object.freeze([
  "WAITING_FOR_PAYMENT",
  "WAITING_FOR_COLLECTION",
  "COLLECTED",
  "IN_THE_LAB",
  "SAMPLE_REJECTED",
  "RESULT_READY",
  "AMENDED",
  "CANCELLED",
]);
export const LAB_STATUS_TEXT = Object.freeze({
  WAITING_FOR_PAYMENT: "Waiting for payment",
  WAITING_FOR_COLLECTION: "Waiting for collection",
  COLLECTED: "Collected",
  IN_THE_LAB: "In the lab",
  SAMPLE_REJECTED: "Sample rejected – recollection due",
  RESULT_READY: "Result ready",
  AMENDED: "Amended",
  CANCELLED: "Cancelled",
});

/** An open critical value shows Overdue this many minutes after it opened (provisional, open item 3). */
export const CRITICAL_ESCALATION_MINUTES = 30;
/** A lab test ordered again within this many days is warned about (provisional, open item 4). */
export const DUPLICATE_TEST_DAYS = 7;
export const PROVISIONAL_RANGES_LINE = "Reference ranges are provisional, pending the pathologists' approval";
export const MAX_RESULT_DECIMALS = 4;
export const MAX_COLLECT_CONTAINERS = 4;
export const MAX_ITEMS_PER_CONTAINER = 20;
export const MAX_RESULT_VALUES = 40;
export const MAX_TEXT_RESULT_LENGTH = 200;
export const SAMPLE_NO_PATTERN = /^SM-\d{4}-\d{6}$/;

const DECIMAL = /^-?\d{1,9}(?:\.\d{1,4})?$/;
const SCALE = 10 ** MAX_RESULT_DECIMALS;

/** True for a numeric result as typed: optional minus, up to 9 digits, up to 4 decimals. */
export const isDecimalString = (s) => typeof s === "string" && DECIMAL.test(s.trim());

/** A decimal string as an integer of 1/10000 units; null when it is not a decimal. */
export function toScaled(value) {
  if (typeof value === "number") value = String(value);
  if (!isDecimalString(value)) return null;
  const s = value.trim();
  const neg = s.startsWith("-");
  const [i, f = ""] = (neg ? s.slice(1) : s).split(".");
  const n = Number(i) * SCALE + Number(f.padEnd(MAX_RESULT_DECIMALS, "0"));
  return neg ? -n : n;
}

/** Age in whole days at `onDate` (the collection day) from the birth date; null when the birth date is after it. */
export function ageInDaysAt(birthDate, onDate) {
  const d = daysBetween(birthDate, onDate);
  return d < 0 ? null : d;
}

/**
 * The reference range for this patient: ranges are
 * { sex: RANGE_SEXES, ageMinDays, ageMaxDays|null (exclusive), low|null, high|null } with decimal-string limits.
 * A range for the patient's own sex wins over an ANY range. Sex OTHER matches ANY only.
 * Returns the range or null (NO_RANGE; never treated as normal).
 */
export function selectRange(ranges, sex, ageDays) {
  if (ageDays === null || ageDays === undefined || ageDays < 0) return null;
  const fits = (r) => ageDays >= r.ageMinDays && (r.ageMaxDays === null || r.ageMaxDays === undefined || ageDays < r.ageMaxDays);
  const own = ranges.find((r) => r.sex !== "ANY" && r.sex === sex && fits(r));
  return own ?? ranges.find((r) => r.sex === "ANY" && fits(r)) ?? null;
}

/**
 * The flag for a NUMERIC value: critical limits first (they hold whatever the range), then
 * NO_RANGE when no range fits (never "normal"), else LOW, HIGH or NORMAL. `range` is from selectRange;
 * `critical` is { low, high } decimal strings or null. A TEXT value has no flag (null).
 */
export function flagFor(value, range, critical = null) {
  const v = toScaled(value);
  if (v === null) return null;
  const cl = critical?.low === null || critical?.low === undefined ? null : toScaled(critical.low);
  const ch = critical?.high === null || critical?.high === undefined ? null : toScaled(critical.high);
  if (cl !== null && v <= cl) return "CRITICAL_LOW";
  if (ch !== null && v >= ch) return "CRITICAL_HIGH";
  if (!range) return "NO_RANGE";
  const lo = (range.low === null || range.low === undefined) ? null : toScaled(range.low);
  const hi = (range.high === null || range.high === undefined) ? null : toScaled(range.high);
  if (lo !== null && v < lo) return "LOW";
  if (hi !== null && v > hi) return "HIGH";
  return "NORMAL";
}

/**
 * The delta check against the last released value of the same parameter. `rule` is
 * { kind: DELTA_KINDS, threshold, windowDays }; `daysSince` whole days since the previous value's collection.
 * Returns { delta: boolean, change } (change is the signed difference as a decimal string, or null).
 * Not checked (delta false) when there is no previous value, no rule, or the previous value is outside the window.
 * PERCENT is of the previous value; a previous value of 0 is a delta when the new one is not 0.
 */
export function deltaCheck(value, previous, rule, daysSince) {
  const none = { delta: false, change: null };
  const cur = toScaled(value);
  const prev = previous === null || previous === undefined ? null : toScaled(previous);
  if (cur === null || prev === null || !rule) return none;
  if (daysSince < 0 || daysSince > rule.windowDays) return none;
  const t = toScaled(rule.threshold);
  if (t === null) return none;
  const diff = cur - prev;
  const change = fromScaled(diff);
  const abs = Math.abs(diff);
  if (rule.kind === "ABSOLUTE") return { delta: abs > t, change };
  if (prev === 0) return { delta: diff !== 0, change };
  // |diff| / |prev| * 100 > t / SCALE  <=>  |diff| * 100 * SCALE > t * |prev|
  return { delta: abs * 100 * SCALE > t * Math.abs(prev), change };
}

/** An integer of 1/10000 units back to a decimal string without trailing zeros. */
export function fromScaled(n) {
  const neg = n < 0;
  const a = Math.abs(n);
  const i = Math.floor(a / SCALE);
  const f = String(a % SCALE).padStart(MAX_RESULT_DECIMALS, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${i}${f ? `.${f}` : ""}`;
}

/** Minutes an entry has been open at `now` (both instants as Date or ISO string). */
export function minutesOpen(openedAt, now) {
  return Math.floor((new Date(now).getTime() - new Date(openedAt).getTime()) / 60000);
}

/** Overdue when still open this many minutes after it opened. */
export function isCriticalOverdue(openedAt, now, closedAt = null) {
  return closedAt === null && minutesOpen(openedAt, now) >= CRITICAL_ESCALATION_MINUTES;
}
