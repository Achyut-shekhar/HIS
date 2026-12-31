// Emergency rules both sides need (Phase 2 slice 14, spec E3 to E5): the enums, the provisional triage scale, the
// name given to an unknown patient, the state and the waiting time of a case on the board, and the conversion rate.
// Pure: "now" and "today" are always passed in. Times are UTC instants (ISO strings or Dates); dates YYYY-MM-DD.
import { ageOn } from "./dates.js";

export const ARRIVAL_MODES = Object.freeze(["WALK_IN", "AMBULANCE", "POLICE", "REFERRED_IN"]);
export const TRIAGE_CATEGORIES = Object.freeze(["RED", "YELLOW", "GREEN"]);
export const DISPOSITION_KINDS = Object.freeze(["ADMIT", "HOME", "OPD", "LAMA", "DEATH", "REFERRED_OUT"]);
/** Dues at disposition, a snapshot billing computes: SETTLED nothing unpaid, OUTSTANDING cash still due, PANEL billed to a panel. */
export const DUES_STATUSES = Object.freeze(["SETTLED", "OUTSTANDING", "PANEL"]);
export const MLC_NATURES = Object.freeze(["ROAD_TRAFFIC", "ASSAULT", "BURNS", "POISONING", "FALL", "HANGING", "SEXUAL_ASSAULT", "ANIMAL_BITE", "OTHER"]);
export const INTIMATION_MODES = Object.freeze(["PHONE", "IN_PERSON", "WRITTEN"]);
export const MEDICATION_OUTCOMES = Object.freeze(["GIVEN", "NOT_GIVEN"]);
export const MEDICATION_ROUTES = Object.freeze(["ORAL", "IV", "IM", "SC", "SL", "TOPICAL", "INHALED", "RECTAL", "OTHER"]);
export const TRANSPORTS = Object.freeze(["HOSPITAL_AMBULANCE", "PRIVATE_AMBULANCE", "OWN_VEHICLE", "OTHER"]);
/** Who signed the LAMA form: the patient, or a relative or guardian. */
export const LAMA_SIGNER_RELATIONS = Object.freeze(["SELF", "FATHER", "MOTHER", "HUSBAND", "WIFE", "GUARDIAN", "OTHER"]);
/** The sexes an unknown patient can be given (the UNKNOWN value exists only for them). */
export const UNKNOWN_PATIENT_SEXES = Object.freeze(["FEMALE", "MALE", "UNKNOWN"]);
/** Case states on the board, computed from the timestamps and the disposition, never stored. */
export const CASE_STATES = Object.freeze(["WAITING_FOR_TRIAGE", "WAITING_FOR_DOCTOR", "WITH_DOCTOR", "DISPOSED", "HANDED_OVER"]);
export const CASE_STATE_LABELS = Object.freeze({
  WAITING_FOR_TRIAGE: "Waiting for triage",
  WAITING_FOR_DOCTOR: "Waiting for doctor",
  WITH_DOCTOR: "With doctor",
  DISPOSED: "Disposed",
  HANDED_OVER: "Handed over",
});
export const DISPOSITION_LABELS = Object.freeze({
  ADMIT: "Admit",
  HOME: "Home",
  OPD: "To OPD",
  LAMA: "LAMA",
  DEATH: "Death",
  REFERRED_OUT: "Referred out",
});

/** The board polls this often (seconds), with the passive header; a case stays on it this many hours after hand-over. */
export const BOARD_REFRESH_SECONDS = 30;
export const BOARD_HANDED_OVER_HOURS = 2;
/** With the board's "also show" switch on, a handed-over case stays listed this long. */
export const BOARD_HANDED_OVER_EXTENDED_HOURS = 24;
export const MAX_UNKNOWN_AGE_YEARS = 120;

/**
 * The seed scale (PROVISIONAL until clinicians approve it): the minutes a patient of each category may wait for a
 * doctor. `rank` orders the board. Real scales come from the database (GET /ed/triage-scale); this is the default
 * both sides and the seed use.
 */
export const DEFAULT_TRIAGE_SCALE = Object.freeze({
  RED: Object.freeze({ name: "Immediate", targetMinutes: 0, rank: 0 }),
  YELLOW: Object.freeze({ name: "Urgent", targetMinutes: 30, rank: 1 }),
  GREEN: Object.freeze({ name: "Standard", targetMinutes: 120, rank: 2 }),
});

const MINUTE_MS = 60_000;
const toMs = (t, what) => {
  const ms = t instanceof Date ? t.getTime() : typeof t === "string" ? Date.parse(t) : Number.NaN;
  if (!Number.isFinite(ms)) throw new TypeError(`${what} must be a Date or an ISO date-time`);
  return ms;
};

/** Whole minutes from `from` to `to`, never negative (a clock that runs behind shows 0, not a minus). */
export function minutesBetween(from, to) {
  return Math.max(0, Math.floor((toMs(to, "to") - toMs(from, "from")) / MINUTE_MS));
}

/**
 * The name the server gives an unknown patient: "Unknown male, about 35", "Unknown female, about 6",
 * "Unknown person, about 35" (sex UNKNOWN), and "..., under 1 year" for an infant. ageYears is a whole number 0..120.
 */
export function unknownPatientName({ sex, ageYears }) {
  if (!UNKNOWN_PATIENT_SEXES.includes(sex)) throw new RangeError("an unknown patient's sex is FEMALE, MALE or UNKNOWN");
  if (!Number.isInteger(ageYears) || ageYears < 0 || ageYears > MAX_UNKNOWN_AGE_YEARS) throw new RangeError("ageYears must be a whole number from 0 to 120");
  const who = sex === "MALE" ? "male" : sex === "FEMALE" ? "female" : "person";
  return `Unknown ${who}, ${ageYears === 0 ? "under 1 year" : `about ${ageYears}`}`;
}

/** Completed years of age on `date` (both YYYY-MM-DD); throws when the birth date is after `date`. */
export function ageYearsAt(birthDate, date) {
  return ageOn(birthDate, date).years;
}

/**
 * Where a case stands: HANDED_OVER once it departed, DISPOSED with a disposition, WITH_DOCTOR once a doctor
 * took it, WAITING_FOR_DOCTOR once triaged, else WAITING_FOR_TRIAGE. `c` is { firstTriagedAt, doctorFirstSeenAt,
 * disposedAt, departedAt } (null where not yet).
 */
export function caseState(c) {
  if (c.departedAt) return "HANDED_OVER";
  if (c.disposedAt) return "DISPOSED";
  if (c.doctorFirstSeenAt) return "WITH_DOCTOR";
  if (c.firstTriagedAt) return "WAITING_FOR_DOCTOR";
  return "WAITING_FOR_TRIAGE";
}

/**
 * The board's minutes for one case at `now`. `scale` maps a category to { targetMinutes } (DEFAULT_TRIAGE_SCALE
 * shape). Returns { arrivalToTriageMinutes, arrivalToDoctorMinutes, minutesSinceArrival, targetMinutes, overdue }:
 *   - the two arrival-to minutes are null until that moment happened;
 *   - targetMinutes is the CURRENT category's target to a doctor, null while untriaged;
 *   - overdue is true only while no doctor has seen the patient, the case is triaged and the wait is longer than
 *     the target (to the millisecond, so a RED case is overdue at once). It is never true after the doctor came.
 */
export function boardTimings(c, now, scale = DEFAULT_TRIAGE_SCALE) {
  const nowMs = toMs(now, "now");
  const arrivedMs = toMs(c.arrivedAt, "arrivedAt");
  const target = c.category ? (scale[c.category]?.targetMinutes ?? null) : null;
  const waitedMs = Math.max(0, nowMs - arrivedMs);
  return {
    arrivalToTriageMinutes: c.firstTriagedAt ? minutesBetween(c.arrivedAt, c.firstTriagedAt) : null,
    arrivalToDoctorMinutes: c.doctorFirstSeenAt ? minutesBetween(c.arrivedAt, c.doctorFirstSeenAt) : null,
    minutesSinceArrival: Math.floor(waitedMs / MINUTE_MS),
    targetMinutes: target,
    overdue: !c.doctorFirstSeenAt && !c.departedAt && target !== null && waitedMs > target * MINUTE_MS,
  };
}

/** Sort rank on the board: RED, YELLOW, GREEN, then untriaged (null). */
export function categoryRank(category, scale = DEFAULT_TRIAGE_SCALE) {
  return category ? (scale[category]?.rank ?? TRIAGE_CATEGORIES.length) : TRIAGE_CATEGORIES.length;
}

/** Array#sort comparator for board rows ({ category, arrivedAt }): by category, then the earlier arrival first. */
export function compareBoardRows(a, b, scale = DEFAULT_TRIAGE_SCALE) {
  return categoryRank(a.category, scale) - categoryRank(b.category, scale) || toMs(a.arrivedAt, "arrivedAt") - toMs(b.arrivedAt, "arrivedAt");
}

/**
 * The emergency conversion rate in percent to one decimal: (admitted + home + to OPD) over all arrivals, as the
 * workflows document defines it. null when nobody arrived. `counts` is { arrivals, byDisposition: { ADMIT, HOME, OPD, ... } }.
 */
export function conversionRate({ arrivals, byDisposition }) {
  if (!Number.isInteger(arrivals) || arrivals < 0) throw new RangeError("arrivals must be a whole number");
  if (arrivals === 0) return null;
  const n = (k) => byDisposition?.[k] ?? 0;
  const converted = n("ADMIT") + n("HOME") + n("OPD");
  return Math.round((converted * 1000) / arrivals) / 10;
}

