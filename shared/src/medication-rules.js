// Medication loop rules (Phase 2 slice 20, docs/decisions/0024-medication-loop.md), pure and shared. The server
// decides with them; the screens preview with them. Nothing here reads the clock: callers pass `now`. Instants are Date
// objects or ISO strings (UTC); every function that returns an instant returns an ISO string. Dates are YYYY-MM-DD
// hospital dates and times of day are "HH:MM" in hospital time (dates.js). The SQL slot function (ip_med_slots) reads the
// same times from the table ip_med_frequency_time, seeded from DEFAULT_FREQUENCY_TIMES; a backend test proves they agree.
import { addDays, hospitalDate, startOfHospitalDay } from "./dates.js";
import { SHIFTS, SHIFT_LABELS, SHIFT_STARTS_MINUTES, shiftOf } from "./shifts.js";
import { checkDose, DOSES_A_DAY, fromMilli, toMilli } from "./prescription-rules.js";
import { COUNTED_DOSE_UNITS, MAX_DISPENSE_QUANTITY } from "./pharmacy-rules.js";

const MIN = 60_000;
const HOUR = 3_600_000;

// ---- Constants
/** MD1: dose times per frequency, hospital time. SOS has none (given when needed); STAT is once, at the order's start. */
export const DEFAULT_FREQUENCY_TIMES = Object.freeze({
  OD: Object.freeze(["09:00"]),
  BD: Object.freeze(["09:00", "21:00"]),
  TDS: Object.freeze(["06:00", "14:00", "22:00"]),
  QID: Object.freeze(["06:00", "12:00", "18:00", "00:00"]),
  HS: Object.freeze(["22:00"]),
  SOS: Object.freeze([]),
  STAT: Object.freeze([]),
});
/** MD2: a dose is DUE this long before and after its time; a STAT dose from its start to STAT_DUE_AFTER_MINUTES after. */
export const DUE_WINDOW_MINUTES = 60;
export const STAT_DUE_AFTER_MINUTES = 30;
/** MD5: an order runs 1 to 14 days (not STAT). */
export const MIN_ORDER_DAYS = 1;
export const MAX_ORDER_DAYS = 14;
/** Start: up to this far ahead, and no more than this far in the past. */
export const MAX_START_AHEAD_HOURS = 24;
export const MAX_START_PAST_MINUTES = 15;
/** A dose is charted up to this long after it was given (as the 2-hour back entry of slice 19), and never later than now plus the clock allowance. */
export const MAX_ADMINISTRATION_AGE_HOURS = 2;
export const ADMINISTRATION_CLOCK_ALLOWANCE_MINUTES = 3;
export const SOS_INTERVAL_HOURS = Object.freeze({ min: 1, max: 24 });
export const SOS_INDICATION_MAX = 120;
export const SOS_PREFILL_DOSES = 3;
export const SUPPLY_PREFILL_HOURS = 24;
export const MED_REASON_MAX = 200;
export const MED_NOTE_MAX = 200;
export const MAX_SLOT_RANGE_DAYS = 31;

export const MED_FREQUENCIES = Object.freeze(Object.keys(DEFAULT_FREQUENCY_TIMES));
export const MED_ORDER_STATUSES = Object.freeze(["PENDING_VERIFY", "AWAITING_SECOND_CHECK", "VERIFIED", "REJECTED", "STOPPED", "COMPLETED"]);
/** Stored statuses; COMPLETED is computed (orderStatusAt) once stop_at has passed, never stored. */
export const MED_ORDER_STORED_STATUSES = Object.freeze(["PENDING_VERIFY", "AWAITING_SECOND_CHECK", "VERIFIED", "REJECTED", "STOPPED"]);
/** Orders that count as "active" for the duplicate and interaction checks. */
export const ACTIVE_ORDER_STATUSES = Object.freeze(["PENDING_VERIFY", "AWAITING_SECOND_CHECK", "VERIFIED"]);
export const MED_ORDER_STATUS_LABELS = Object.freeze({
  PENDING_VERIFY: "Waiting for the pharmacist",
  AWAITING_SECOND_CHECK: "Waiting for the second check",
  VERIFIED: "Verified",
  REJECTED: "Rejected by pharmacy",
  STOPPED: "Stopped",
  COMPLETED: "Completed",
});
export const INTERACTION_SEVERITIES = Object.freeze(["MAJOR", "MODERATE"]);
export const INTERACTION_SET_STATUSES = Object.freeze(["PROVISIONAL", "APPROVED"]);
export const PROVISIONAL_INTERACTIONS_TEXT = "Provisional interaction list";
export const SLOT_STATES = Object.freeze(["NOT_DUE", "DUE", "OVERDUE", "MISSED"]);
export const ADMINISTRATION_OUTCOMES = Object.freeze(["GIVEN", "HELD", "REFUSED", "MISSED"]);
/** What a slot shows: its time-based state until it is charted, then the outcome. */
export const SLOT_DISPLAY_STATES = Object.freeze(["NOT_DUE", "DUE", "OVERDUE", "MISSED", "GIVEN", "HELD", "REFUSED", "MISSED_CLOSED"]);
export const HELD_REASONS = Object.freeze(["NIL_BY_MOUTH", "OFF_WARD", "CLINICAL_DOCTOR_INFORMED", "NOT_AVAILABLE", "OTHER"]);
export const HELD_REASON_LABELS = Object.freeze({
  NIL_BY_MOUTH: "Nil by mouth",
  OFF_WARD: "Patient off the ward",
  CLINICAL_DOCTOR_INFORMED: "Clinical reason (doctor informed)",
  NOT_AVAILABLE: "Medicine not available",
  OTHER: "Other",
});
/** MD7: a scan can be replaced by one of these (with a note). Wrong patient and wrong medicine are never overridable. */
export const SCAN_OVERRIDE_REASONS = Object.freeze(["SCANNER_NOT_WORKING", "WRISTBAND_UNREADABLE", "LABEL_DAMAGED"]);
export const SCAN_OVERRIDE_LABELS = Object.freeze({
  SCANNER_NOT_WORKING: "Scanner not working",
  WRISTBAND_UNREADABLE: "Wristband unreadable (identity checked another way)",
  LABEL_DAMAGED: "Label damaged",
});
/** MD8: a dose outside its window is charted with one of these and a note. */
export const TIMING_REASONS = Object.freeze(["GIVEN_EARLY", "GIVEN_LATE"]);
export const TIMING_REASON_LABELS = Object.freeze({ GIVEN_EARLY: "Given early", GIVEN_LATE: "Given late" });
export const DISCARD_REASONS = Object.freeze(["OPENED", "DAMAGED", "COLD_CHAIN_BROKEN", "EXPIRED"]);
export const DISCARD_REASON_LABELS = Object.freeze({ OPENED: "Opened", DAMAGED: "Damaged", COLD_CHAIN_BROKEN: "Cold chain broken", EXPIRED: "Expired" });
export const RETURN_REASONS = Object.freeze(["ORDER_STOPPED", "DISCHARGE", "NOT_NEEDED", "PATIENT_LEFT"]);
export const RETURN_REASON_LABELS = Object.freeze({ ORDER_STOPPED: "Order stopped", DISCHARGE: "Discharge", NOT_NEEDED: "Not needed", PATIENT_LEFT: "Patient left" });
export const RETURN_STATUSES = Object.freeze(["PENDING_CHECK", "CHECKED"]);
export const PHARMACY_ORDER_TABS = Object.freeze(["verify", "second-check", "rejected"]);
export const MED_ENTRY_STATUSES = Object.freeze(["ACTIVE", "ENTERED_IN_ERROR"]);
export const WRONG_PATIENT_TEXT = "Wrong patient. This wristband belongs to someone else.";
export const WRONG_MEDICINE_TEXT = "This medicine is not for this order.";
export const NO_UNITS_LEFT_TEXT = "No units left on this label";

// ---- Label code
/** 32 characters, none that look alike (no 0, 1, I, O). */
export const LABEL_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const LABEL_CODE_LENGTH = 10;
const LABEL_CODE_RE = new RegExp(`^[${LABEL_CODE_ALPHABET}]{${LABEL_CODE_LENGTH}}$`);
/** True for a well-formed label code (no patient data, nothing sequential in it). Does not normalise. */
export const isLabelCode = (value) => typeof value === "string" && LABEL_CODE_RE.test(value);
/** What a scanner gave, as a label code: trimmed and upper-case; null when it is not one. */
export function parseLabelCode(input) {
  if (typeof input !== "string") return null;
  const code = input.trim().toUpperCase();
  return isLabelCode(code) ? code : null;
}
/** A new label code from a source of random integers (randomInt(max) in 0..max-1), e.g. crypto.randomInt. */
export function makeLabelCode(randomInt) {
  let out = "";
  for (let i = 0; i < LABEL_CODE_LENGTH; i++) out += LABEL_CODE_ALPHABET[randomInt(LABEL_CODE_ALPHABET.length)];
  return out;
}

// ---- Time helpers
function ms(value, what = "instant") {
  const t = value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(t)) throw new TypeError(`${what} must be a valid instant`);
  return t;
}
const iso = (t) => new Date(t).toISOString();

function isTimeOfDay(s) {
  return typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/** The instant of "HH:MM" hospital time on a hospital date. */
export function instantAt(dateOnly, hhmm) {
  if (!isTimeOfDay(hhmm)) throw new TypeError("expected HH:MM");
  const [h, m] = hhmm.split(":").map(Number);
  return iso(startOfHospitalDay(dateOnly).getTime() + (h * 60 + m) * MIN);
}

// ---- Slots
/**
 * The dose instants of an order in [from, to) (from inclusive, to exclusive), oldest first, as ISO strings:
 *   regular frequency  every time of `times[frequency]` on each hospital day, from startAt (inclusive) to stopAt (exclusive);
 *   firstDoseNow       and startAt itself as well (one dose, never twice when a time equals startAt);
 *   STAT               startAt only (stopAt is ignored: a STAT order is one dose);
 *   SOS                none (given when needed).
 * A stop at 14:30 means the 14:00 dose is a slot and the 14:30 one is not. `times` is the frequency table as data
 * (default DEFAULT_FREQUENCY_TIMES); at most MAX_SLOT_RANGE_DAYS days are walked (RangeError beyond).
 */
export function generateSlots({ frequency, startAt, stopAt = null, firstDoseNow = false, from, to, times = DEFAULT_FREQUENCY_TIMES }) {
  const start = ms(startAt, "startAt");
  const lo = Math.max(ms(from, "from"), start);
  let hi = ms(to, "to");
  if (!Object.hasOwn(times, frequency)) throw new TypeError("unknown frequency");
  if (hi - ms(from, "from") > MAX_SLOT_RANGE_DAYS * 24 * HOUR) throw new RangeError(`ask for at most ${MAX_SLOT_RANGE_DAYS} days`);
  if (frequency === "SOS") return [];
  if (frequency === "STAT") return start >= lo && start < hi ? [iso(start)] : [];
  if (stopAt !== null && stopAt !== undefined) hi = Math.min(hi, ms(stopAt, "stopAt"));
  if (lo >= hi) return [];
  const out = new Set();
  if (firstDoseNow && start >= lo && start < hi) out.add(start);
  let day = hospitalDate(new Date(lo));
  const lastDay = hospitalDate(new Date(hi - 1));
  for (; day <= lastDay; day = addDays(day, 1)) {
    for (const hhmm of times[frequency]) {
      const t = Date.parse(instantAt(day, hhmm));
      if (t >= lo && t < hi) out.add(t);
    }
  }
  return [...out].sort((a, b) => a - b).map(iso);
}

/** Whether `scheduledFor` is one of the order's slots (compared as instants). */
export function isSlotOf(order, scheduledFor, times = DEFAULT_FREQUENCY_TIMES) {
  const t = ms(scheduledFor, "scheduledFor");
  return generateSlots({ ...order, from: iso(t), to: iso(t + 1), times }).length === 1;
}

// ---- Shifts (MD3): moved to shifts.js in slice 21 and re-exported here unchanged.
export { SHIFTS, SHIFT_LABELS, SHIFT_STARTS_MINUTES, shiftOf };

// ---- Slot state
/** The end of the due window of a slot: 60 minutes after it (STAT: 30 minutes after its start). */
export const windowEnd = (scheduledFor, frequency) => ms(scheduledFor, "scheduledFor") + (frequency === "STAT" ? STAT_DUE_AFTER_MINUTES : DUE_WINDOW_MINUTES) * MIN;
export const windowStart = (scheduledFor, frequency) => ms(scheduledFor, "scheduledFor") - (frequency === "STAT" ? 0 : DUE_WINDOW_MINUTES * MIN);

/**
 * The state of an uncharted slot at `now`:
 *   NOT_DUE  before the window opens (60 minutes before; a STAT dose opens at its start);
 *   DUE      from the window's start to its end, both edges included (60 minutes either side; STAT: 0 to +30 minutes);
 *   OVERDUE  after the window, until the end of the slot's shift;
 *   MISSED   from the end of the slot's shift, or the end of its window when that is later (a 13:30 dose stays DUE to 14:30).
 * With `outcome` (the charted result, GIVEN | HELD | REFUSED | MISSED) the outcome shows instead: MISSED then reads
 * "MISSED_CLOSED" (a missed dose closed with a reason).
 */
export function slotState({ scheduledFor, frequency, now, outcome = null }) {
  if (outcome) return outcome === "MISSED" ? "MISSED_CLOSED" : outcome;
  const t = ms(now, "now");
  if (t < windowStart(scheduledFor, frequency)) return "NOT_DUE";
  const wEnd = windowEnd(scheduledFor, frequency);
  if (t <= wEnd) return "DUE";
  const shiftEnd = Date.parse(shiftOf(scheduledFor).end);
  return t >= Math.max(shiftEnd, wEnd) ? "MISSED" : "OVERDUE";
}

/** True when a dose given at `at` is outside the slot's due window (needs a timing reason, MD8). */
export function isOutsideWindow({ scheduledFor, frequency, at }) {
  const t = ms(at, "at");
  return t < windowStart(scheduledFor, frequency) || t > windowEnd(scheduledFor, frequency);
}

/** The timing reason a late or early dose would need: GIVEN_EARLY, GIVEN_LATE, or null inside the window. */
export function timingReasonNeeded({ scheduledFor, frequency, at }) {
  if (!isOutsideWindow({ scheduledFor, frequency, at })) return null;
  return ms(at, "at") < windowStart(scheduledFor, frequency) ? "GIVEN_EARLY" : "GIVEN_LATE";
}

/** Whether a dose given at `administeredAt` can be charted at `now`: not in the future (3 minutes' clock allowance) and not over 2 hours old. Returns null or "in_future" | "too_old". */
export function administeredAtProblem(administeredAt, now) {
  const t = ms(administeredAt, "administeredAt");
  const n = ms(now, "now");
  if (t > n + ADMINISTRATION_CLOCK_ALLOWANCE_MINUTES * MIN) return "in_future";
  if (t < n - MAX_ADMINISTRATION_AGE_HOURS * HOUR) return "too_old";
  return null;
}

// ---- SOS
/** When the next SOS dose may be given: lastGivenAt + the minimum interval (ISO); null when none was given. */
export function sosNextAllowedAt(lastGivenAt, minIntervalHours) {
  if (lastGivenAt === null || lastGivenAt === undefined) return null;
  return iso(ms(lastGivenAt, "lastGivenAt") + minIntervalHours * HOUR);
}
/** True when a dose at `at` respects the minimum interval after the last one given (always true with none given). The edge is allowed. */
export function sosIntervalOk({ lastGivenAt, minIntervalHours, at }) {
  const next = sosNextAllowedAt(lastGivenAt, minIntervalHours);
  return next === null || ms(at, "at") >= Date.parse(next);
}

// ---- Units
/** The dose in thousandths of a unit when doses are counted in whole dispensed units (tablet, capsule); null otherwise. */
export function countedDoseMilli(dose, doseUnit) {
  if (!COUNTED_DOSE_UNITS.includes(doseUnit)) return null;
  return toMilli(dose);
}
/**
 * Units left on a label's line, as a number (a half tablet leaves .5). Counted units (tablet, capsule): supplied - given - returned.
 * Other units (vials, bottles) are not counted per dose, so given is ignored: supplied - returned. `givenMilli` is the
 * sum of the given doses of the line in thousandths of a unit.
 */
export function unitsLeft({ supplied, givenMilli = 0, returned = 0, counted }) {
  return counted ? (supplied * 1000 - givenMilli - returned * 1000) / 1000 : supplied - returned;
}
/** Whether the line still holds this dose: always true for uncounted lines with at least one unit left. */
export function hasUnitsFor({ supplied, givenMilli = 0, returned = 0, dose, doseUnit }) {
  const doseMilli = countedDoseMilli(dose, doseUnit);
  if (doseMilli === null) return unitsLeft({ supplied, returned, counted: false }) >= 1;
  return supplied * 1000 - givenMilli - returned * 1000 >= doseMilli;
}
/** The most a nurse may return from a line: counted units that are whole and left (floor of what is left); others supplied - returned. */
export function maxReturnUnits({ supplied, givenMilli = 0, returned = 0, counted }) {
  return Math.max(0, Math.floor(unitsLeft({ supplied, givenMilli, returned, counted })));
}
/** Whether a return check adds up: back on the shelf + discarded = units returned, none negative. */
export function returnCheckAddsUp({ units, restocked, discarded }) {
  return [units, restocked, discarded].every(Number.isSafeInteger) && restocked >= 0 && discarded >= 0 && units >= 1 && restocked + discarded === units;
}

/**
 * The quantity a dispense line is pre-filled with (whole units), or null when the pharmacist enters it.
 * Counted units (tablet, capsule): dose x the doses in the next 24 hours from `now` (rounded up to a whole unit);
 * SOS: 3 doses; STAT: one dose. Injections and liquids: null, except STAT which is 1. Never above MAX_DISPENSE_QUANTITY.
 */
export function prefillQuantity({ dose, doseUnit, frequency, startAt, stopAt = null, firstDoseNow = false, now, times = DEFAULT_FREQUENCY_TIMES }) {
  const milli = countedDoseMilli(dose, doseUnit);
  let units;
  if (frequency === "STAT") units = milli === null ? 1 : Math.ceil(milli / 1000);
  else if (milli === null) units = null;
  else if (frequency === "SOS") units = Math.ceil((milli * SOS_PREFILL_DOSES) / 1000);
  else {
    const n = ms(now, "now");
    const slots = generateSlots({ frequency, startAt, stopAt, firstDoseNow, from: iso(n), to: iso(n + SUPPLY_PREFILL_HOURS * HOUR), times });
    units = slots.length === 0 ? null : Math.ceil((milli * slots.length) / 1000);
  }
  return units !== null && units >= 1 && units <= MAX_DISPENSE_QUANTITY ? units : null;
}
/** Whether the supply in hand covers the doses of the next 24 hours: for counted units only (others: null, the pharmacist judges). */
export function supplyCoversNext24h({ supplied, givenMilli = 0, returned = 0, dose, doseUnit, frequency, startAt, stopAt = null, firstDoseNow = false, now, times = DEFAULT_FREQUENCY_TIMES }) {
  const milli = countedDoseMilli(dose, doseUnit);
  if (milli === null) return null;
  if (frequency === "SOS") return supplied * 1000 - givenMilli - returned * 1000 >= milli;
  const n = ms(now, "now");
  const slots = generateSlots({ frequency, startAt, stopAt, firstDoseNow, from: iso(n), to: iso(n + SUPPLY_PREFILL_HOURS * HOUR), times });
  return supplied * 1000 - givenMilli - returned * 1000 >= milli * slots.length;
}

// ---- Order checks
/** The order's status at `now`: a stored active status past stopAt reads COMPLETED. STAT has no stop time, so it never does. */
export function orderStatusAt({ status, stopAt = null }, now) {
  if (ACTIVE_ORDER_STATUSES.includes(status) && stopAt !== null && stopAt !== undefined && ms(now, "now") >= ms(stopAt, "stopAt")) return "COMPLETED";
  return status;
}
/** True while the order counts for the duplicate and interaction checks (an active status, not past its stop). */
export const isActiveOrder = (order, now) => ACTIVE_ORDER_STATUSES.includes(orderStatusAt(order, now));

/**
 * MD4: the active order that makes a new one a duplicate, or null. The same generic active (not STAT, not past its stop)
 * is a duplicate of a regular or SOS order; a STAT order is never a duplicate, and a STAT order beside it does not count.
 * `active` is [{ id, genericId, frequency, status, stopAt }].
 */
export function duplicateOrder({ genericId, frequency }, active, now) {
  if (frequency === "STAT") return null;
  return active.find((o) => o.genericId === genericId && o.frequency !== "STAT" && isActiveOrder(o, now)) ?? null;
}

/**
 * Interaction findings of a new order's generic against the other active orders, using one interaction set given as data:
 * pairs [{ id, genericAId, genericBId, severity, advice }] (either order of the pair matches). Returns
 * [{ otherOrderId, interactionId, severity, advice }], MAJOR first, then by other order id.
 */
export function interactionFindings(genericId, others, pairs) {
  const out = [];
  for (const o of others) {
    if (o.genericId === genericId) continue;
    for (const p of pairs) {
      const hit = (p.genericAId === genericId && p.genericBId === o.genericId) || (p.genericBId === genericId && p.genericAId === o.genericId);
      if (hit) out.push({ otherOrderId: o.id, interactionId: p.id, severity: p.severity, advice: p.advice });
    }
  }
  const rank = (s) => (s === "MAJOR" ? 0 : 1);
  return out.sort((a, b) => rank(a.severity) - rank(b.severity) || (a.otherOrderId < b.otherOrderId ? -1 : a.otherOrderId > b.otherOrderId ? 1 : 0));
}

/**
 * What an order still needs before it can be saved, as [{ field, code }] with code "allergy_reason_required",
 * "dose_reason_required" or "interaction_reason_required" (field "interactionOverrides"): an allergy MATCH needs
 * allergyOverrideReason, an OUT_OF_RANGE dose doseOverrideReason, and every MAJOR finding an entry of
 * interactionOverrides ([{ otherOrderId, reason }]) naming its other order. MODERATE needs nothing.
 */
export function orderOverrideProblems({ allergyCheck, doseCheck, interactions }, { allergyOverrideReason = null, doseOverrideReason = null, interactionOverrides = [] } = {}) {
  const out = [];
  if (allergyCheck === "MATCH" && !allergyOverrideReason) out.push({ field: "allergyOverrideReason", code: "allergy_reason_required" });
  if (doseCheck === "OUT_OF_RANGE" && !doseOverrideReason) out.push({ field: "doseOverrideReason", code: "dose_reason_required" });
  const given = new Set(interactionOverrides.map((o) => o.otherOrderId));
  if (interactions.some((f) => f.severity === "MAJOR" && !given.has(f.otherOrderId))) out.push({ field: "interactionOverrides", code: "interaction_reason_required" });
  return out;
}

/** The doses a day an SOS order can reach: 24 / minIntervalHours, rounded down, at least 1. */
export const sosDosesPerDay = (minIntervalHours) => Math.max(1, Math.floor(24 / minIntervalHours));

/**
 * The dose check of an inpatient order (M4.3): the e-prescription's checkDose, and for SOS the daily total is dose x
 * sosDosesPerDay(minIntervalHours) checked against the rule's maximum daily dose. Returns { result, dailyDose } as checkDose does.
 */
export function inpatientDoseCheck({ dose, frequency, minIntervalHours = null, rule, adult }) {
  const base = checkDose({ dose, frequency, rule, adult });
  if (frequency !== "SOS" || !rule || !adult || minIntervalHours === null) return base;
  const daily = toMilli(dose) * sosDosesPerDay(minIntervalHours);
  const out = base.result === "OUT_OF_RANGE" || daily > toMilli(rule.maxDaily);
  return { result: out ? "OUT_OF_RANGE" : "IN_RANGE", dailyDose: fromMilli(daily) };
}

/** An order's start and stop from the doctor's input: stop = start + days (same time of day), null for STAT and when days is null. */
export function stopAtFor({ startAt, days, frequency }) {
  if (frequency === "STAT" || days === null || days === undefined) return null;
  return iso(ms(startAt, "startAt") + days * 24 * HOUR);
}

/** Start time problem for an order at `now`: "in_past" (more than 15 minutes ago), "too_far_ahead" (over 24 hours) or null. */
export function startAtProblem(startAt, now) {
  const t = ms(startAt, "startAt");
  const n = ms(now, "now");
  if (t < n - MAX_START_PAST_MINUTES * MIN) return "in_past";
  if (t > n + MAX_START_AHEAD_HOURS * HOUR) return "too_far_ahead";
  return null;
}
/** The words for a frequency on a label: "STAT", or "When needed: <indication>, at least <n> h apart", or the code. */
export function frequencyLabelText({ frequency, indication = null, minIntervalHours = null }) {
  if (frequency === "STAT") return "STAT";
  if (frequency === "SOS") return `When needed: ${indication ?? ""}, at least ${minIntervalHours} h apart`;
  return frequency;
}

/** Doses a regular frequency gives a day (re-exported for the screens). */
export { DOSES_A_DAY };
