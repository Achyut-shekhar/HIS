// ICU rules (Phase 2 slice 23, docs/decisions/0027-icu.md), pure and shared: the server uses them to compute and check; the
// screens use them to preview (MAP, GCS) while typing. Instants are Date objects or ISO strings (UTC); dates are YYYY-MM-DD
// hospital dates (dates.js). Nothing here reads the clock: callers pass `now`. The ranges are plausible INPUT bounds
// (the database CHECKs use the same numbers), not clinical thresholds: nothing clinical is hard-coded here.
//
// ICU field names everywhere (contract, rows, these functions):
//   cvpCmH2o, gcsEye, gcsVerbal (1..5 or "T"), gcsMotor, pupilLeftMm, pupilLeftReaction, pupilRightMm, pupilRightReaction, rass,
//   ventMode, fio2, peep, setRate, tidalVolumeMl, peakPressure, glucoseMgDl; MAP and the GCS total are computed, never typed.

import { addDays, daysBetween, hospitalDate } from "./dates.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ms = (t) => (t instanceof Date ? t.getTime() : new Date(t).getTime());

// ---- ICU chart fields (I2)
export const ICU_RANGES = Object.freeze({
  cvpCmH2o: Object.freeze({ min: -5, max: 40 }),
  gcsEye: Object.freeze({ min: 1, max: 4 }),
  gcsVerbal: Object.freeze({ min: 1, max: 5 }), // or "T" (intubated)
  gcsMotor: Object.freeze({ min: 1, max: 6 }),
  pupilMm: Object.freeze({ min: 1, max: 9 }),
  rass: Object.freeze({ min: -5, max: 4 }),
  fio2: Object.freeze({ min: 21, max: 100 }),
  peep: Object.freeze({ min: 0, max: 30 }),
  setRate: Object.freeze({ min: 0, max: 60 }),
  tidalVolumeMl: Object.freeze({ min: 50, max: 1500 }),
  peakPressure: Object.freeze({ min: 0, max: 80 }),
  glucoseMgDl: Object.freeze({ min: 20, max: 800 }),
});
export const ICU_NOTE_MAX = 500;
export const ICU_INFUSIONS_MAX = 10; // lines
export const ICU_INFUSION_TEXT_MAX = 120; // characters a line
export const ICU_FLUID_LINES_MAX = 10;
export const ICU_FLOWSHEET_HOURS = 24; // the flowsheet window; "Show the 24 hours before" moves it back
export const ICU_FLOWSHEET_MAX_HOURS_BACK = 24 * 14; // the flowsheet never goes back further than the observations window
export const ICU_BOARD_REFRESH_SECONDS = 60;

export const PUPIL_REACTIONS = Object.freeze(["BRISK", "SLUGGISH", "FIXED"]);
export const PUPIL_REACTION_LABELS = Object.freeze({ BRISK: "Brisk", SLUGGISH: "Sluggish", FIXED: "Fixed" });

export const VENT_MODES = Object.freeze(["VC", "PC", "SIMV", "PSV", "CPAP", "NIV", "HFNC", "NONE"]);
export const VENT_MODE_LABELS = Object.freeze({
  VC: "Volume control (VC)",
  PC: "Pressure control (PC)",
  SIMV: "SIMV",
  PSV: "Pressure support (PSV)",
  CPAP: "CPAP",
  NIV: "Non-invasive ventilation (NIV)",
  HFNC: "High-flow nasal oxygen (HFNC)",
  NONE: "Not ventilated",
});
/** Modes that need an active ventilator episode (invasive ventilation); NIV, HFNC and NONE do not (ICU5). */
export const VENT_MODES_NEEDING_EPISODE = Object.freeze(["VC", "PC", "SIMV", "PSV", "CPAP"]);
export const ventModeNeedsEpisode = (mode) => VENT_MODES_NEEDING_EPISODE.includes(mode);
/** The settings that only make sense with a mode (FiO2 alone is allowed: it is oxygen therapy too). */
export const VENT_SETTING_FIELDS = Object.freeze(["peep", "setRate", "tidalVolumeMl", "peakPressure"]);
/** Every field that counts as an ICU measure ("at least one measure": with the vitals or an intake and output line). */
export const ICU_MEASURES = Object.freeze([
  "cvpCmH2o", "gcsEye", "gcsVerbal", "gcsMotor", "pupilLeftMm", "pupilLeftReaction", "pupilRightMm", "pupilRightReaction",
  "rass", "ventMode", "fio2", "peep", "setRate", "tidalVolumeMl", "peakPressure", "glucoseMgDl",
]);

const isInt = (n) => Number.isInteger(n);

/** Mean arterial pressure from systolic and diastolic, rounded to a whole mmHg ((S + 2D) / 3); null when either is missing or D >= S. */
export function meanArterialPressure(systolic, diastolic) {
  if (!isInt(systolic) || !isInt(diastolic) || diastolic >= systolic) return null;
  return Math.round((systolic + 2 * diastolic) / 3);
}

/**
 * The Glasgow coma scale total. All three of eye, verbal and motor, or null. Verbal "T" (intubated, cannot speak) counts 1 and the
 * total is shown with a T: eye 3, verbal T, motor 5 is { total: 9, intubated: true, text: "9T" }.
 * Returns null unless all three are in range, or when some but not all are given (the contract refuses that with a 422).
 */
export function gcsTotal({ gcsEye, gcsVerbal, gcsMotor }) {
  const inRange = (v, r) => isInt(v) && v >= r.min && v <= r.max;
  const verbalT = gcsVerbal === "T";
  if (!inRange(gcsEye, ICU_RANGES.gcsEye) || !inRange(gcsMotor, ICU_RANGES.gcsMotor)) return null;
  if (!verbalT && !inRange(gcsVerbal, ICU_RANGES.gcsVerbal)) return null;
  const total = gcsEye + gcsMotor + (verbalT ? 1 : gcsVerbal);
  return { total, intubated: verbalT, text: verbalT ? `${total}T` : String(total) };
}
/** True when the GCS fields are all given or all missing (the all-or-none rule). */
export function gcsAllOrNone({ gcsEye, gcsVerbal, gcsMotor }) {
  const given = [gcsEye, gcsVerbal, gcsMotor].filter((v) => v !== null && v !== undefined).length;
  return given === 0 || given === 3;
}

// ---- Hourly rule (I2): due every hour; overdue 60 minutes plus 15 grace
export const ICU_HOURLY_MINUTES = 60;
export const ICU_GRACE_MINUTES = 15;
/**
 * { dueAt, overdue, overdueSince } for a patient in an ICU bed at `now`. The clock starts at the later of the arrival in the unit and the
 * last entry (not in error); dueAt is that plus 60 minutes. overdue is true once 75 minutes (60 plus the 15 grace) have passed since the
 * start (exactly 75 is overdue, 74 is not); overdueSince is dueAt (the board says "Hourly chart overdue since HH:MM") or null.
 * With neither an arrival nor an entry there is nothing to measure from: all null/false.
 */
export function icuHourlyDue({ lastEntryAt = null, arrivedInUnitAt = null, now }) {
  const times = [lastEntryAt, arrivedInUnitAt].filter((t) => t !== null && t !== undefined).map(ms).filter(Number.isFinite);
  if (times.length === 0) return { dueAt: null, overdue: false, overdueSince: null };
  const start = Math.max(...times);
  const dueAt = new Date(start + ICU_HOURLY_MINUTES * MINUTE);
  const overdue = ms(now) - start >= (ICU_HOURLY_MINUTES + ICU_GRACE_MINUTES) * MINUTE;
  return { dueAt, overdue, overdueSince: overdue ? dueAt : null };
}

// ---- Devices (I3)
export const DEVICE_KINDS = Object.freeze(["VENTILATOR", "CENTRAL_LINE", "URINARY_CATHETER"]);
export const DEVICE_KIND_LABELS = Object.freeze({ VENTILATOR: "Ventilator", CENTRAL_LINE: "Central line", URINARY_CATHETER: "Urinary catheter" });
/** Kinds of which only one may be active at a time per admission (a central line may be repeated). */
export const SINGLE_ACTIVE_KINDS = Object.freeze(["VENTILATOR", "URINARY_CATHETER"]);
/** What the detail field holds for each kind (for a central line it is the site). */
export const DEVICE_DETAILS = Object.freeze({
  VENTILATOR: Object.freeze(["ENDOTRACHEAL_TUBE", "TRACHEOSTOMY"]),
  CENTRAL_LINE: Object.freeze(["SUBCLAVIAN", "INTERNAL_JUGULAR", "FEMORAL", "PICC", "OTHER"]),
  URINARY_CATHETER: Object.freeze(["URETHRAL", "SUPRAPUBIC"]),
});
export const DEVICE_DETAIL_LABELS = Object.freeze({
  ENDOTRACHEAL_TUBE: "endotracheal tube",
  TRACHEOSTOMY: "tracheostomy",
  SUBCLAVIAN: "subclavian",
  INTERNAL_JUGULAR: "internal jugular",
  FEMORAL: "femoral",
  PICC: "PICC",
  OTHER: "other site",
  URETHRAL: "urethral",
  SUPRAPUBIC: "suprapubic",
});
export const DEVICE_SIDES = Object.freeze(["LEFT", "RIGHT"]);
export const DEVICE_SIDE_LABELS = Object.freeze({ LEFT: "left", RIGHT: "right" });
/** The side is for central lines only; it is required for every site except OTHER. */
export const deviceSideRequired = (kind, detail) => kind === "CENTRAL_LINE" && detail !== "OTHER";
export const deviceSideAllowed = (kind) => kind === "CENTRAL_LINE";
export const DEVICE_INSERTED_WHERE = Object.freeze(["THIS_UNIT", "OT", "EMERGENCY", "WARD", "OUTSIDE_HOSPITAL"]);
export const DEVICE_INSERTED_WHERE_LABELS = Object.freeze({
  THIS_UNIT: "In this unit",
  OT: "In the operation theatre",
  EMERGENCY: "In the emergency",
  WARD: "On a ward",
  OUTSIDE_HOSPITAL: "Outside the hospital",
});
/** Where a device may be inserted before the admission, and with no inserter named. */
export const DEVICE_PRE_ADMISSION_WHERE = Object.freeze(["OUTSIDE_HOSPITAL", "EMERGENCY"]);
export const DEVICE_REMOVAL_REASONS = Object.freeze(["NO_LONGER_NEEDED", "REPLACED", "ACCIDENTAL", "BLOCKED_OR_FAILED", "DEATH", "OTHER"]);
export const DEVICE_REMOVAL_REASON_LABELS = Object.freeze({
  NO_LONGER_NEEDED: "No longer needed",
  REPLACED: "Replaced",
  ACCIDENTAL: "Removed by accident",
  BLOCKED_OR_FAILED: "Blocked or failed",
  DEATH: "Patient died",
  OTHER: "Other",
});
export const DEVICE_NOTE_MAX = 200;
export const DEVICE_STATUSES = Object.freeze(["IN_PLACE", "REMOVED", "ENTERED_IN_ERROR"]);
export const DEVICE_STATUS_LABELS = Object.freeze({ IN_PLACE: "In place", REMOVED: "Removed", ENTERED_IN_ERROR: "Entered in error" });

/** True when `detail` is allowed for `kind`. */
export const deviceDetailAllowed = (kind, detail) => Object.hasOwn(DEVICE_DETAILS, kind) && DEVICE_DETAILS[kind].includes(detail);

/** "Ventilator (endotracheal tube)", "Central line (right internal jugular)", "Urinary catheter (urethral)". */
export function deviceLabel({ kind, detail = null, side = null }) {
  const base = DEVICE_KIND_LABELS[kind] ?? String(kind);
  const d = DEVICE_DETAIL_LABELS[detail];
  if (!d) return base;
  const s = side ? `${DEVICE_SIDE_LABELS[side] ?? ""} ` : "";
  return `${base} (${s}${d})`;
}
/** The board's text: "Ventilator day 3 (endotracheal tube)", "Central line day 5 (right internal jugular)", "Urinary catheter day 2". */
export function deviceBoardText({ kind, detail = null, side = null }, day) {
  const base = `${DEVICE_KIND_LABELS[kind] ?? String(kind)} day ${day}`;
  if (kind === "URINARY_CATHETER") return base;
  const d = DEVICE_DETAIL_LABELS[detail];
  if (!d) return base;
  return `${base} (${side ? `${DEVICE_SIDE_LABELS[side] ?? ""} ` : ""}${d})`;
}

/**
 * The day number of a device at an instant: calendar days (hospital dates) since insertion, the insertion day being day 1.
 * Inserted 23:50 and looked at 00:10 the next hospital day is day 2. null when the instant is before the insertion.
 */
export function deviceDay(insertedAt, at) {
  if (ms(at) < ms(insertedAt)) return null;
  return daysBetween(hospitalDate(new Date(ms(insertedAt))), hospitalDate(new Date(ms(at)))) + 1;
}

// ---- The 48-hour windows (I3, ICU7)
export const DEVICE_WINDOW_HOURS = 48;
export const DEVICE_FUTURE_ALLOWANCE_MINUTES = 1;
/**
 * Whether an insertion time is acceptable: null when fine, else "FUTURE" (more than one minute ahead of recordedAt) or
 * "BEFORE_ADMISSION" (more than 48 hours before the admission time, unless insertedWhere is OUTSIDE_HOSPITAL or EMERGENCY).
 * Exactly one minute ahead and exactly 48 hours before the admission are accepted.
 */
export function deviceInsertionProblem({ insertedAt, recordedAt, admittedAt, insertedWhere }) {
  const i = ms(insertedAt);
  if (!Number.isFinite(i) || !Number.isFinite(ms(recordedAt))) return "FUTURE";
  if (i > ms(recordedAt) + DEVICE_FUTURE_ALLOWANCE_MINUTES * MINUTE) return "FUTURE";
  if (!DEVICE_PRE_ADMISSION_WHERE.includes(insertedWhere) && i < ms(admittedAt) - DEVICE_WINDOW_HOURS * HOUR) return "BEFORE_ADMISSION";
  return null;
}
/** A record made more than 48 hours after the insertion (exactly 48 hours is on time) needs a note: "late record". */
export const isLateDeviceRecord = (insertedAt, recordedAt) => ms(recordedAt) - ms(insertedAt) > DEVICE_WINDOW_HOURS * HOUR;
/**
 * Whether a removal time is acceptable: null when fine, else "FUTURE" (more than one minute ahead of recordedAt), "BEFORE_INSERTION"
 * (earlier than the insertion; the same instant is fine) or "TOO_OLD" (more than 48 hours before recordedAt: the back-entry limit).
 */
export function deviceRemovalProblem({ removedAt, insertedAt, recordedAt }) {
  const r = ms(removedAt);
  if (!Number.isFinite(r) || !Number.isFinite(ms(recordedAt))) return "FUTURE";
  if (r > ms(recordedAt) + DEVICE_FUTURE_ALLOWANCE_MINUTES * MINUTE) return "FUTURE";
  if (r < ms(insertedAt)) return "BEFORE_INSERTION";
  if (r < ms(recordedAt) - DEVICE_WINDOW_HOURS * HOUR) return "TOO_OLD";
  return null;
}
export const DEVICE_TIME_REASONS = Object.freeze(["FUTURE", "BEFORE_ADMISSION", "BEFORE_INSERTION", "TOO_OLD"]);
export const DEVICE_TIME_TEXT = Object.freeze({
  FUTURE: "The time cannot be in the future",
  BEFORE_ADMISSION: "A device put in before the admission must be recorded as put in outside the hospital or in the emergency",
  BEFORE_INSERTION: "The device cannot be removed before it was put in",
  TOO_OLD: "A removal can be entered for the last 48 hours only",
});

// ---- Device days (I4, I5): counted at the midnight census instant
/** A device was in place at `asOf`: not entered in error, inserted_at <= asOf < removed_at (no removal: still in place). */
export function deviceActiveAt({ insertedAt, removedAt = null, enteredInError = false }, asOf) {
  if (enteredInError) return false;
  const t = ms(asOf);
  return ms(insertedAt) <= t && (removedAt === null || removedAt === undefined || t < ms(removedAt));
}
/**
 * Per device kind, the number of DISTINCT patients with at least one device of that kind in place at `asOf`.
 * `episodes` are { patientId, kind, insertedAt, removedAt, enteredInError }. Returns { VENTILATOR, CENTRAL_LINE, URINARY_CATHETER }.
 */
export function deviceCountsAt(episodes, asOf) {
  const sets = Object.fromEntries(DEVICE_KINDS.map((k) => [k, new Set()]));
  for (const e of episodes) if (sets[e.kind] && deviceActiveAt(e, asOf)) sets[e.kind].add(e.patientId);
  return Object.fromEntries(DEVICE_KINDS.map((k) => [k, sets[k].size]));
}
/**
 * Device utilisation ratio: device days divided by patient days, two decimals (half up); null when there are no patient days.
 * Rounded in whole hundredths so 1/8 is 0.13 whatever the binary floating-point value is.
 */
export function deviceUtilisationRatio(deviceDays, patientDays) {
  if (!isInt(deviceDays) || !isInt(patientDays) || patientDays <= 0 || deviceDays < 0) return null;
  return Math.floor((deviceDays * 200 + patientDays) / (2 * patientDays)) / 100;
}
/** ICU occupancy percent of beds in service, one decimal; null when no beds are in service. */
export function occupancyPercent(occupied, inService) {
  if (!isInt(occupied) || !isInt(inService) || inService <= 0 || occupied < 0) return null;
  return Math.floor((occupied * 2000 + inService) / (2 * inService)) / 10;
}
export const NO_CENSUS_TEXT = "No census for this day";
export const NO_INFECTION_EVENTS_TEXT = "Infection rates need infection events, which are not recorded yet.";

/** "YYYY-MM" is a real month. */
export const isMonth = (v) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) && v >= "0001-01";
/** Every date (YYYY-MM-DD) of a month, in order. */
export function monthDates(month) {
  if (!isMonth(month)) throw new TypeError("expected a YYYY-MM month");
  const first = `${month}-01`;
  const out = [];
  for (let d = first; d.startsWith(month); d = addDays(d, 1)) out.push(d);
  return out;
}
