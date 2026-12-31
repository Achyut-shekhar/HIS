// Ward care rules (Phase 2 slice 19, docs/decisions/0023-ward-care.md), pure and shared: the server uses them to store a score,
// decide "needs review" and "not seen today"; the screens use them to preview a score while typing.
// Instants are Date objects or ISO strings (UTC); dates are YYYY-MM-DD hospital dates (dates.js). Nothing here
// reads the clock: callers pass `now`.
//
// Observation field names everywhere (contract, rows, these functions):
//   respiratoryRate (breaths a minute), spo2 (%), onOxygen (boolean), systolicBp, diastolicBp (mmHg), pulse (a minute),
//   temperatureTenths (tenths of a degree C: 36.1 C is 361), consciousness (OBS_CONSCIOUSNESS), painScore (0 to 10).
// A missing measure is null or undefined.

import { addDays, hospitalDate, startOfHospitalDay } from "./dates.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const OBS_CONSCIOUSNESS = Object.freeze(["ALERT", "NEW_CONFUSION", "VOICE", "PAIN", "UNRESPONSIVE"]);
export const OBS_CONSCIOUSNESS_LABELS = Object.freeze({
  ALERT: "Alert",
  NEW_CONFUSION: "New confusion",
  VOICE: "Responds to voice",
  PAIN: "Responds to pain",
  UNRESPONSIVE: "Unresponsive",
});

/** Plausible ranges (inclusive) of W4; the contract and the database CHECKs use the same numbers. */
export const OBSERVATION_RANGES = Object.freeze({
  respiratoryRate: Object.freeze({ min: 0, max: 80 }),
  spo2: Object.freeze({ min: 50, max: 100 }),
  systolicBp: Object.freeze({ min: 40, max: 300 }),
  diastolicBp: Object.freeze({ min: 20, max: 200 }),
  pulse: Object.freeze({ min: 20, max: 300 }),
  temperatureTenths: Object.freeze({ min: 250, max: 450 }),
  painScore: Object.freeze({ min: 0, max: 10 }),
});
/** The fields that count as a measure ("at least one measure"). Pain and consciousness count; the note does not. */
export const OBSERVATION_MEASURES = Object.freeze(["respiratoryRate", "spo2", "onOxygen", "systolicBp", "diastolicBp", "pulse", "temperatureTenths", "consciousness", "painScore"]);

// ---- Observation timing (W4)
export const OBSERVATION_WINDOW_MINUTES = 120; // at most this long between taken and recorded
export const OBSERVATION_FUTURE_ALLOWANCE_MINUTES = 2; // clock allowance into the future
export const LATE_ENTRY_MINUTES = 30; // recorded more than this long after it was taken: shown as a late entry

const ms = (t) => (t instanceof Date ? t.getTime() : new Date(t).getTime());

/** True when an entry was recorded strictly more than 30 minutes after it was taken. */
export function isLateEntry(observedAt, recordedAt) {
  return ms(recordedAt) - ms(observedAt) > LATE_ENTRY_MINUTES * MINUTE;
}

/**
 * Whether the time an observation (or a fluid entry, which has no arrival check) was taken is acceptable when it is
 * recorded: null when fine, else "FUTURE" (more than 2 minutes ahead of recordedAt), "TOO_OLD" (more than 2 hours
 * before it) or "BEFORE_ARRIVAL" (before the patient reached the ward; pass arrivedAt, or leave it out to skip).
 * Exactly 2 minutes ahead and exactly 2 hours old are accepted.
 */
export function observedAtProblem({ observedAt, recordedAt, arrivedAt = null }) {
  const o = ms(observedAt);
  const r = ms(recordedAt);
  if (!Number.isFinite(o) || !Number.isFinite(r)) return "FUTURE";
  if (o > r + OBSERVATION_FUTURE_ALLOWANCE_MINUTES * MINUTE) return "FUTURE";
  if (r - o > OBSERVATION_WINDOW_MINUTES * MINUTE) return "TOO_OLD";
  // whole minutes: the screens record minutes, the arrival is stamped with seconds (the database guards compare the same way)
  if (arrivedAt !== null && arrivedAt !== undefined && o < Math.floor(ms(arrivedAt) / MINUTE) * MINUTE) return "BEFORE_ARRIVAL";
  return null;
}

// ---- The early-warning scale (W5)
export const EWS_PARAMETERS = Object.freeze(["RESPIRATORY_RATE", "SPO2", "OXYGEN", "SYSTOLIC_BP", "PULSE", "CONSCIOUSNESS", "TEMPERATURE"]);
export const EWS_PARAMETER_LABELS = Object.freeze({
  RESPIRATORY_RATE: "Respiratory rate",
  SPO2: "SpO2",
  OXYGEN: "Air or oxygen",
  SYSTOLIC_BP: "Systolic BP",
  PULSE: "Pulse",
  CONSCIOUSNESS: "Consciousness",
  TEMPERATURE: "Temperature",
});
export const EWS_BANDS = Object.freeze(["ZERO", "LOW", "LOW_MEDIUM", "MEDIUM", "HIGH"]);
export const EWS_BAND_LABELS = Object.freeze({ ZERO: "Zero", LOW: "Low", LOW_MEDIUM: "Low-medium", MEDIUM: "Medium", HIGH: "High" });
/** Rank of a band for comparisons; null (not scored) has no rank. */
export const EWS_BAND_RANK = Object.freeze({ ZERO: 0, LOW: 1, LOW_MEDIUM: 2, MEDIUM: 3, HIGH: 4 });
export const EWS_STATUSES = Object.freeze(["PROVISIONAL", "APPROVED"]);
export const EWS_PARAMETER_COUNT = EWS_PARAMETERS.length;

/**
 * The value of one scale parameter as the number the band rows are written in (the stored units):
 * OXYGEN is 1 on oxygen and 0 on air; CONSCIOUSNESS is 0 for ALERT and 1 for any other level; TEMPERATURE is tenths of a degree.
 * Returns null when the measure is missing.
 */
export function parameterValue(obs, parameter) {
  const o = obs ?? {};
  switch (parameter) {
    case "RESPIRATORY_RATE":
      return o.respiratoryRate ?? null;
    case "SPO2":
      return o.spo2 ?? null;
    case "OXYGEN":
      return typeof o.onOxygen === "boolean" ? (o.onOxygen ? 1 : 0) : null;
    case "SYSTOLIC_BP":
      return o.systolicBp ?? null;
    case "PULSE":
      return o.pulse ?? null;
    case "CONSCIOUSNESS":
      return (o.consciousness === null || o.consciousness === undefined) ? null : o.consciousness === "ALERT" ? 0 : 1;
    case "TEMPERATURE":
      return o.temperatureTenths ?? null;
    default:
      throw new RangeError("unknown early-warning parameter");
  }
}

const row = (parameter, low, high, points) => Object.freeze({ parameter, low, high, points });

/**
 * Version 1, PROVISIONAL: a default modelled on NEWS2 (Royal College of Physicians, 2017), SpO2 scale 1 only. The
 * hospital's clinicians must confirm or replace it. A band row is { parameter, low, high, points }: low and high are
 * inclusive in the stored units, null meaning no limit. The server stores this as data (ews_scale_version and
 * ews_scale_band) and scores with whatever version the row names, passing it here in the same shape.
 */
export const DEFAULT_EWS_SCALE = Object.freeze({
  version: 1,
  status: "PROVISIONAL",
  name: "NEWS2-based default (SpO2 scale 1)",
  /** total at or above these decide the band; a single parameter at singleParameterPoints gives LOW_MEDIUM. */
  thresholds: Object.freeze({ medium: 5, high: 7, singleParameterPoints: 3 }),
  /** minutes between observations, by the latest scored band. */
  intervalMinutes: Object.freeze({ ZERO: 720, LOW: 360, LOW_MEDIUM: 60, MEDIUM: 60, HIGH: 30 }),
  bands: Object.freeze([
    row("RESPIRATORY_RATE", null, 8, 3),
    row("RESPIRATORY_RATE", 9, 11, 1),
    row("RESPIRATORY_RATE", 12, 20, 0),
    row("RESPIRATORY_RATE", 21, 24, 2),
    row("RESPIRATORY_RATE", 25, null, 3),
    row("SPO2", null, 91, 3),
    row("SPO2", 92, 93, 2),
    row("SPO2", 94, 95, 1),
    row("SPO2", 96, null, 0),
    row("OXYGEN", 1, 1, 2),
    row("OXYGEN", 0, 0, 0),
    row("SYSTOLIC_BP", null, 90, 3),
    row("SYSTOLIC_BP", 91, 100, 2),
    row("SYSTOLIC_BP", 101, 110, 1),
    row("SYSTOLIC_BP", 111, 219, 0),
    row("SYSTOLIC_BP", 220, null, 3),
    row("PULSE", null, 40, 3),
    row("PULSE", 41, 50, 1),
    row("PULSE", 51, 90, 0),
    row("PULSE", 91, 110, 1),
    row("PULSE", 111, 130, 2),
    row("PULSE", 131, null, 3),
    row("CONSCIOUSNESS", 0, 0, 0),
    row("CONSCIOUSNESS", 1, 1, 3),
    row("TEMPERATURE", null, 350, 3),
    row("TEMPERATURE", 351, 360, 1),
    row("TEMPERATURE", 361, 380, 0),
    row("TEMPERATURE", 381, 390, 1),
    row("TEMPERATURE", 391, null, 2),
  ]),
});

/** The band of a scored observation from its total and highest single-parameter points. */
export function bandFor(total, highestSingle, scale = DEFAULT_EWS_SCALE) {
  const t = scale.thresholds;
  if (total >= t.high) return "HIGH";
  if (total >= t.medium) return "MEDIUM";
  if (highestSingle >= t.singleParameterPoints) return "LOW_MEDIUM";
  return total === 0 ? "ZERO" : "LOW";
}

/** The points one value earns on one parameter; throws RangeError when no band row matches (a broken scale or a non-integer). */
export function pointsFor(parameter, value, scale = DEFAULT_EWS_SCALE) {
  if (!Number.isInteger(value)) throw new RangeError("a score needs a whole-number measure");
  for (const b of scale.bands) {
    if (b.parameter === parameter && ((b.low === null) || value >= b.low) && (b.high === null || value <= b.high)) return b.points;
  }
  throw new RangeError("the scale has no band for this value");
}

/** How many of the seven scale parameters an observation has. */
export function recordedParameterCount(obs) {
  return EWS_PARAMETERS.filter((p) => parameterValue(obs, p) !== null).length;
}

/**
 * Scores one observation against a scale given as data. With all seven parameters:
 *   { calculated: true, recorded: 7, points: { RESPIRATORY_RATE: n, SPO2, OXYGEN, SYSTOLIC_BP, PULSE, CONSCIOUSNESS, TEMPERATURE },
 *     total, highestSingle, band, scaleVersion }
 * With fewer: { calculated: false, recorded: n, points: null, total: null, highestSingle: null, band: null, scaleVersion }
 * (the screen says "Score not calculated (n of 7 recorded)", see scoreNotCalculatedText).
 */
export function scoreObservation(obs, scale = DEFAULT_EWS_SCALE) {
  const recorded = recordedParameterCount(obs);
  if (recorded < EWS_PARAMETER_COUNT) {
    return { calculated: false, recorded, points: null, total: null, highestSingle: null, band: null, scaleVersion: scale.version };
  }
  const points = {};
  let total = 0;
  let highestSingle = 0;
  for (const p of EWS_PARAMETERS) {
    const pts = pointsFor(p, parameterValue(obs, p), scale);
    points[p] = pts;
    total += pts;
    if (pts > highestSingle) highestSingle = pts;
  }
  return { calculated: true, recorded, points, total, highestSingle, band: bandFor(total, highestSingle, scale), scaleVersion: scale.version };
}

export const scoreNotCalculatedText = (recorded) => `Score not calculated (${recorded} of ${EWS_PARAMETER_COUNT} recorded)`;

/** Minutes between observations after a scored observation of this band. */
export const observationIntervalMinutes = (band, scale = DEFAULT_EWS_SCALE) => scale.intervalMinutes[band];

/**
 * When the next observation is due, and whether it is overdue at `now` (strictly after the due time).
 *   latest: { observedAt, band } of the latest SCORED observation not entered in error, or null;
 *   wardArrivedAt: when the patient reached the ward (used with the LOW interval when there is no scored observation).
 * Returns { dueAt: ISO string, overdue: boolean }.
 */
export function observationsDue({ latest, wardArrivedAt, now, scale = DEFAULT_EWS_SCALE }) {
  const base = latest ? ms(latest.observedAt) + scale.intervalMinutes[latest.band] * MINUTE : ms(wardArrivedAt) + scale.intervalMinutes.LOW * MINUTE;
  return { dueAt: new Date(base).toISOString(), overdue: ms(now) > base };
}

// ---- Needs review (W6)
/**
 * The current run: the unbroken series, ending at the latest, of scored observations at MEDIUM or above. A scored
 * observation below MEDIUM ends it; unscored observations (band null) are ignored. `observations` are those not
 * entered in error, each { id, observedAt, band | null, reviewed: boolean } in any order (oldest first by observedAt,
 * input order breaking ties). Returns the run oldest first (empty when the latest scored one is below MEDIUM).
 */
export function currentRun(observations) {
  const scored = observations
    .map((o, i) => ({ o, i }))
    .filter(({ o }) => o.band !== null && o.band !== undefined)
    .sort((a, b) => ms(a.o.observedAt) - ms(b.o.observedAt) || a.i - b.i)
    .map(({ o }) => o);
  const run = [];
  for (let k = scored.length - 1; k >= 0; k--) {
    if (EWS_BAND_RANK[scored[k].band] < EWS_BAND_RANK.MEDIUM) break;
    run.unshift(scored[k]);
  }
  return run;
}

/**
 * True when the latest scored observation is MEDIUM or HIGH and no review exists on an observation of the current
 * run whose band is at least the latest band. A review clears the flag; a rise from MEDIUM to HIGH raises it again;
 * a return below MEDIUM clears it.
 */
export function needsReview(observations) {
  const run = currentRun(observations);
  if (run.length === 0) return false;
  const latestRank = EWS_BAND_RANK[run[run.length - 1].band];
  return !run.some((o) => o.reviewed && EWS_BAND_RANK[o.band] >= latestRank);
}

/** The amber flag of W6: a single parameter at 3 with a total below MEDIUM; shows a message but needs no review. */
export const showsSingleSignFlag = (band) => band === "LOW_MEDIUM";

// ---- Fluids (W7)
export const FLUID_DIRECTIONS = Object.freeze(["IN", "OUT"]);
export const FLUID_ROUTES = Object.freeze({
  IN: Object.freeze(["ORAL", "IV", "TUBE_FEED", "BLOOD", "OTHER"]),
  OUT: Object.freeze(["URINE", "DRAIN", "VOMIT", "STOOL", "ASPIRATE", "OTHER"]),
});
export const FLUID_ROUTE_LABELS = Object.freeze({
  ORAL: "Oral",
  IV: "IV",
  TUBE_FEED: "Tube feed",
  BLOOD: "Blood",
  URINE: "Urine",
  DRAIN: "Drain",
  VOMIT: "Vomit",
  STOOL: "Stool",
  ASPIRATE: "Aspirate",
  OTHER: "Other",
});
export const FLUID_VOLUME_RANGE = Object.freeze({ min: 1, max: 5000 }); // mL
export const FLUID_PREVIOUS_DAYS = 3;
export const ENTRY_STATUSES = Object.freeze(["ACTIVE", "ENTERED_IN_ERROR"]);

/** Totals of the active entries { observedAt, direction, volumeMl, status? } whose hospital date is `date`. */
export function fluidDayTotals(entries, date) {
  let inMl = 0;
  let outMl = 0;
  for (const e of entries) {
    if (e.status === "ENTERED_IN_ERROR" || hospitalDate(new Date(ms(e.observedAt))) !== date) continue;
    if (e.direction === "IN") inMl += e.volumeMl;
    else outMl += e.volumeMl;
  }
  return { date, inMl, outMl, balanceMl: inMl - outMl };
}

/**
 * The fluid day (midnight to midnight, hospital time) and the totals of the FLUID_PREVIOUS_DAYS days before it,
 * most recent first: { day: totals of `date`, previousDays: [totals of date-1, date-2, date-3] }.
 */
export function fluidSummary(entries, date) {
  return {
    day: fluidDayTotals(entries, date),
    previousDays: Array.from({ length: FLUID_PREVIOUS_DAYS }, (_, i) => fluidDayTotals(entries, addDays(date, -(i + 1)))),
  };
}

// ---- Risk assessments (W8)
export const RISK_KINDS = Object.freeze(["FALL", "PRESSURE"]);
export const RISK_KIND_LABELS = Object.freeze({ FALL: "Fall risk", PRESSURE: "Pressure-sore risk" });
export const RISK_LEVEL_VALUES = Object.freeze(["LOW", "HIGH"]);
export const RISK_SCORE_RANGE = Object.freeze({ min: 0, max: 100 });
export const RISK_REASSESS_HOURS = 24;

/**
 * Whether a risk reassessment of one kind is due at `now`. latestAssessedAt: the latest assessment of that kind not
 * entered in error (the admission's nursing assessment counts as the first of each kind); null when none.
 * transferReceivedAt: when the current ward received a transfer (null for the first stay: pass it only for a ward
 * transfer). Due when there is none, when 24 hours have passed (due exactly at 24 hours), or when the latest one
 * was made before the transfer was received. Returns { dueAt: ISO string | null, due: boolean } (dueAt null when
 * there is no assessment to count from).
 */
export function riskReassessmentDue({ latestAssessedAt, transferReceivedAt = null, now }) {
  if ((latestAssessedAt === null || latestAssessedAt === undefined)) return { dueAt: null, due: true };
  let dueMs = ms(latestAssessedAt) + RISK_REASSESS_HOURS * HOUR;
  if (transferReceivedAt !== null && ms(latestAssessedAt) < ms(transferReceivedAt)) dueMs = Math.min(dueMs, ms(transferReceivedAt));
  return { dueAt: new Date(dueMs).toISOString(), due: ms(now) >= dueMs };
}

// ---- Not seen today (W9)
export const ROUND_DUE_TIME_DEFAULT = "12:00";
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isRoundDueTime = (v) => typeof v === "string" && HHMM.test(v);

/** The instant the round is due on a hospital date: that date at the due time (HH:MM, hospital time). */
export function roundDueInstant(date, dueTime = ROUND_DUE_TIME_DEFAULT) {
  const m = typeof dueTime === "string" && dueTime.match(HHMM);
  if (!m) throw new RangeError("the round due time must be HH:MM");
  return new Date(startOfHospitalDay(date).getTime() + (Number(m[1]) * 60 + Number(m[2])) * MINUTE);
}

/**
 * "Not seen today" for an admission IN_WARD, computed from the rows, never stored.
 *   date: the hospital date asked about; now; dueTime (HH:MM, default 12:00);
 *   arrivedAt: when the patient reached the ward (the admission's ward arrival);
 *   firstSignedAt: the first-signed times of the admission's round notes (any doctor).
 * Rule: as of "now" for today (as of that day's due time for a past date, which is how Ward rounds recomputes it),
 * it is Not seen when the as-of instant is at or after the due time, the patient arrived before the due time, and no
 * note was first signed on `date` (hospital date) at or before the as-of instant. A future date is never Not seen.
 */
export function notSeenToday({ date, now, dueTime = ROUND_DUE_TIME_DEFAULT, arrivedAt, firstSignedAt }) {
  const today = hospitalDate(new Date(ms(now)));
  if (date > today) return false;
  const due = roundDueInstant(date, dueTime).getTime();
  const asOf = date === today ? ms(now) : due;
  if (asOf < due || ms(arrivedAt) >= due) return false;
  return !firstSignedAt.some((t) => ms(t) <= asOf && hospitalDate(new Date(ms(t))) === date);
}
