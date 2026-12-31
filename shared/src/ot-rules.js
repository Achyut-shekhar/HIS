// OT booking and the OT day rules (Phase 2 slice 22, workflows Inpatient care 8 and 9), pure and shared. The server decides
// with them; the screens preview with them. Nothing here reads the clock: callers pass `now` (Date or ISO string, UTC).
// Functions that return an instant return an ISO string. Hospital dates are YYYY-MM-DD (dates.js). OT1..OT14 are the
// defaults the hospital confirms (spec O15); the checklist wording is data below (OT4).
import { addDays, hospitalDate, isDateOnly, startOfHospitalDay } from "./dates.js";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

function ms(value, what) {
  const t = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(t)) throw new TypeError(`${what} must be a real instant`);
  return t;
}
const iso = (t) => new Date(t).toISOString();

// ---- Words and enumerations
export const BOOKING_STATUSES = Object.freeze(["BOOKED", "CONFIRMED", "IN_PROGRESS", "CLOSED", "CANCELLED"]);
export const BOOKING_STATUS_LABELS = Object.freeze({
  BOOKED: "Booked, waiting for the pre-anaesthetic check and consent",
  CONFIRMED: "Confirmed",
  IN_PROGRESS: "In the operation theatre",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
});
/** Statuses that hold a theatre slot (the exclusion constraint). */
export const BOOKING_ACTIVE_STATUSES = Object.freeze(["BOOKED", "CONFIRMED", "IN_PROGRESS"]);
/** Statuses in which a booking can still be rescheduled or cancelled (O3.3, O3.4). */
export const BOOKING_CHANGEABLE_STATUSES = Object.freeze(["BOOKED", "CONFIRMED"]);
/** The only moves of a booking's status (CONFIRMED <-> BOOKED when the pre-anaesthetic check or consent is gained or lost). */
export const BOOKING_TRANSITIONS = Object.freeze({
  BOOKED: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["BOOKED", "IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["CLOSED"],
  CLOSED: [],
  CANCELLED: [],
});
export const CASE_STATUSES = Object.freeze(["IN_PROGRESS", "CLOSED"]);
export const CASE_STATUS_LABELS = Object.freeze({ IN_PROGRESS: "In progress", CLOSED: "Closed" });

export const SIDES = Object.freeze(["LEFT", "RIGHT", "BILATERAL", "NOT_APPLICABLE"]);
export const SIDE_LABELS = Object.freeze({ LEFT: "Left", RIGHT: "Right", BILATERAL: "Both sides", NOT_APPLICABLE: "Not applicable" });

/** O5.2. */
export const ANAESTHESIA_TYPES = Object.freeze(["GENERAL", "SPINAL", "EPIDURAL", "REGIONAL_BLOCK", "LOCAL", "SEDATION"]);
export const ANAESTHESIA_LABELS = Object.freeze({
  GENERAL: "General anaesthesia",
  SPINAL: "Spinal",
  EPIDURAL: "Epidural",
  REGIONAL_BLOCK: "Regional block",
  LOCAL: "Local anaesthesia",
  SEDATION: "Sedation",
});
/**
 * O2.4: the billing service (category PROCEDURE) charged for a recorded anaesthesia type. The spec lists five codes; EPIDURAL
 * has none of its own and is charged as OT-ANAES-SPINAL (neuraxial). The hospital can split it later by adding a code here.
 */
export const ANAESTHESIA_SERVICE_CODES = Object.freeze({
  GENERAL: "OT-ANAES-GA",
  SPINAL: "OT-ANAES-SPINAL",
  EPIDURAL: "OT-ANAES-SPINAL",
  REGIONAL_BLOCK: "OT-ANAES-REGIONAL",
  LOCAL: "OT-ANAES-LOCAL",
  SEDATION: "OT-ANAES-SEDATION",
});
/** Per started 30 minutes (O8). */
export const OT_TIME_SERVICE_CODE = "OT-TIME-30";
export const OT_BLOCK_MINUTES = 30;

export const ASA_CLASSES = Object.freeze(["I", "II", "III", "IV", "V"]);
export const ASA_LABELS = Object.freeze({
  I: "ASA I: healthy patient",
  II: "ASA II: mild systemic disease",
  III: "ASA III: severe systemic disease",
  IV: "ASA IV: severe disease that is a constant threat to life",
  V: "ASA V: not expected to survive without the operation",
});
export const MALLAMPATI_CLASSES = Object.freeze([1, 2, 3, 4]);
export const FITNESS_VALUES = Object.freeze(["FIT", "FIT_WITH_CONDITIONS", "NOT_FIT", "DEFERRED"]);
export const FITNESS_LABELS = Object.freeze({
  FIT: "Fit for anaesthesia",
  FIT_WITH_CONDITIONS: "Fit with conditions",
  NOT_FIT: "Not fit",
  DEFERRED: "Deferred",
});
/** O3.5: only these fitness values let a booking be confirmed. */
export const CONFIRMING_FITNESS = Object.freeze(["FIT", "FIT_WITH_CONDITIONS"]);

/** The stock item kinds (O2.1). The table keeps its name drug_item. */
export const ITEM_KINDS = Object.freeze(["DRUG", "CONSUMABLE", "IMPLANT"]);
export const ITEM_KIND_LABELS = Object.freeze({ DRUG: "Medicine", CONSUMABLE: "Consumable", IMPLANT: "Implant" });
export const ITEM_USE_STATUSES = Object.freeze(["ACTIVE", "CANCELLED"]);
export const OUT_TO_VALUES = Object.freeze(["WARD", "ICU", "OTHER"]);
export const OUT_TO_LABELS = Object.freeze({ WARD: "Ward", ICU: "ICU", OTHER: "Other" });
export const CONSENT_SIGNED_MAX_AGE_DAYS = 7;

// ---- Limits (O3, O4, O5, O7)
export const MIN_DURATION_MIN = 15;
export const MAX_DURATION_MIN = 720;
export const BOOKING_HORIZON_DAYS = 30;
export const PAC_VALID_DAYS = 7;
export const CHECK_IN_OPENS_HOURS = 2;
/** O5.1 (slice 19 rule): a time is entered up to 2 hours late, and never later than now (a 2-minute clock allowance, as observations). */
export const CASE_TIME_MAX_AGE_HOURS = 2;
export const CASE_TIME_FUTURE_ALLOWANCE_MINUTES = 2;
export const PROCEDURE_TEXT_MAX = 200;
export const ASSISTANT_TEXT_MAX = 200;
export const IMPLANTS_NOTE_MAX = 300;
export const BOOKING_NOTES_MAX = 300;
export const IMPLANT_LINES_MAX = 10;
export const IMPLANT_QUANTITY_MAX = 20;
export const OT_REASON_MAX = 200;
export const PAC_HISTORY_MAX = 1000;
export const PAC_INVESTIGATIONS_MAX = 500;
export const PAC_CONDITIONS_MAX = 500;
export const PAC_AIRWAY_NOTES_MAX = 300;
export const PAC_FASTING_MAX = 200;
export const ANAESTHESIA_TEXT_MAX = 1000;
export const NOTE_STEPS_MAX = 4000;
export const NOTE_TEXT_MAX = 1000;
export const NOTE_SHORT_MAX = 500;
export const ADDENDUM_MAX = 1000;
export const ITEM_UNITS_MIN = 1;
export const ITEM_UNITS_MAX = 999;
export const SERIAL_MAX = 60;
/** A serial number as the hospital stores it: upper case, no spaces, letters, digits and . / _ - only. */
export const SERIAL_PATTERN = /^[A-Z0-9][A-Z0-9./_-]*$/;
export const OT_STORE_CODE = "OT";
export const OT_UNIT_CODE = "OT-MAIN";
export const THEATRE_CODES = Object.freeze(["OT-1", "OT-2"]);

// ---- Booking time rules
/** The duration is a whole number of minutes from 15 to 720. */
export function durationProblem(durationMin) {
  if (!Number.isInteger(durationMin) || durationMin < MIN_DURATION_MIN || durationMin > MAX_DURATION_MIN) return "bad_duration";
  return null;
}

/** When the booking ends (ISO). */
export function bookingEndAt(startAt, durationMin) {
  return iso(ms(startAt, "startAt") + durationMin * MIN);
}

/** True when two bookings of one theatre overlap (the exclusion constraint's range, end exclusive). */
export function slotsOverlap(a, b) {
  const aS = ms(a.startAt, "startAt");
  const bS = ms(b.startAt, "startAt");
  return aS < bS + b.durationMin * MIN && bS < aS + a.durationMin * MIN;
}

/**
 * O3.1: "in_past" when the start is before now, "too_far" when it is more than 30 days ahead (the edge is allowed), else null.
 * Instants, not dates: a start at 00:00 hospital time on day 31 is refused.
 */
export function bookingStartProblem(startAt, now) {
  const t = ms(startAt, "startAt");
  const n = ms(now, "now");
  if (t < n) return "in_past";
  if (t > n + BOOKING_HORIZON_DAYS * DAY) return "too_far";
  return null;
}

/** O3.1 / O11: the latest start the booking horizon allows (ISO). */
export function latestBookingStart(now) {
  return iso(ms(now, "now") + BOOKING_HORIZON_DAYS * DAY);
}

/** The hospital date a booking's start falls on (the schedule's day). */
export function scheduleDateOf(startAt) {
  return hospitalDate(new Date(ms(startAt, "startAt")));
}

/** The instants a schedule day covers: [from, to), the hospital day's midnight to midnight (UTC 18:30 to 18:30). */
export function scheduleDayBounds(date) {
  if (!isDateOnly(date)) throw new TypeError("expected a real YYYY-MM-DD date");
  return { from: startOfHospitalDay(date).toISOString(), to: startOfHospitalDay(addDays(date, 1)).toISOString() };
}

// ---- Pre-anaesthetic check and consent (O3.5, O4)
/** O4: a check is valid for the 7 days before the start: signedAt is at most 7 days (edge included) before startAt. */
export function pacValidAt(signedAt, startAt) {
  const s = ms(signedAt, "signedAt");
  const t = ms(startAt, "startAt");
  return s <= t && t - s <= PAC_VALID_DAYS * DAY;
}

/** The instant before which a check is too old for a booking starting at startAt (ISO). */
export function pacValidFrom(startAt) {
  return iso(ms(startAt, "startAt") - PAC_VALID_DAYS * DAY);
}

export const CONFIRMATION_MISSING_WORDS = Object.freeze({
  PAC_MISSING: "The pre-anaesthetic check is not done",
  PAC_NOT_FIT: "The latest pre-anaesthetic check does not say fit",
  PAC_TOO_OLD: "The pre-anaesthetic check is more than 7 days before the operation",
  CONSENT_MISSING: "The procedure consent is not recorded",
});

/**
 * O3.5: what stops a booking being CONFIRMED. `pac` is the latest check ({ fitness, signedAt }) or null; `consentRecorded` is
 * true when a live procedure consent exists. Returns the missing codes (empty means confirmed).
 */
export function confirmationMissing({ pac, consentRecorded, startAt }) {
  const out = [];
  if (!pac) out.push("PAC_MISSING");
  else if (!CONFIRMING_FITNESS.includes(pac.fitness)) out.push("PAC_NOT_FIT");
  else if (!pacValidAt(pac.signedAt, startAt)) out.push("PAC_TOO_OLD");
  if (!consentRecorded) out.push("CONSENT_MISSING");
  return out.map((code) => ({ code, text: CONFIRMATION_MISSING_WORDS[code] }));
}

/**
 * O4: a consent's signing time is not in the future (2-minute clock allowance) and at most 7 days before now:
 * "in_future" | "too_old" | null.
 */
export function consentSignedAtProblem(signedAt, now) {
  const t = ms(signedAt, "signedAt");
  const n = ms(now, "now");
  if (t > n + CASE_TIME_FUTURE_ALLOWANCE_MINUTES * MIN) return "in_future";
  if (t < n - CONSENT_SIGNED_MAX_AGE_DAYS * DAY) return "too_old";
  return null;
}

// ---- Check-in (O5.1)
/** When check-in opens for a booking (ISO): 2 hours before its start. */
export function checkInOpensAt(startAt) {
  return iso(ms(startAt, "startAt") - CHECK_IN_OPENS_HOURS * HOUR);
}
/** True from 2 hours before the start (the edge is open); there is no end: a late case may still be checked in. */
export function checkInOpen(startAt, now) {
  return ms(now, "now") >= ms(checkInOpensAt(startAt), "opensAt");
}

// ---- Case times (O5)
export const CASE_TIME_FIELDS = Object.freeze(["inOtAt", "anaesthesiaStartAt", "incisionAt", "closureAt", "anaesthesiaEndAt", "outOtAt"]);
export const CASE_TIME_LABELS = Object.freeze({
  inOtAt: "In the theatre",
  anaesthesiaStartAt: "Anaesthesia start",
  incisionAt: "Incision",
  closureAt: "Closure",
  anaesthesiaEndAt: "Anaesthesia end",
  outOtAt: "Out of the theatre",
});

/**
 * Each time that is set is not before the one set before it (equal is allowed), as the DB CHECK. `times` is { inOtAt, ... }
 * with null for not yet; the order is CASE_TIME_FIELDS and unset times are skipped (a later one is compared with the latest earlier one).
 * Returns [{ field, after }]: `field` is earlier than `after`, which was set before it.
 */
export function caseTimeOrderProblems(times) {
  const out = [];
  let last = null;
  for (const field of CASE_TIME_FIELDS) {
    const v = times?.[field];
    if (v === null || v === undefined) continue;
    const t = ms(v, field);
    if (last !== null && t < last.t) out.push({ field, after: last.field });
    else last = { field, t };
  }
  return out;
}

/** A time being entered: "in_future" beyond now + 2 minutes, "too_old" more than 2 hours before now, else null. */
export function caseTimeEntryProblem(at, now) {
  const t = ms(at, "time");
  const n = ms(now, "now");
  if (t > n + CASE_TIME_FUTURE_ALLOWANCE_MINUTES * MIN) return "in_future";
  if (t < n - CASE_TIME_MAX_AGE_HOURS * HOUR) return "too_old";
  return null;
}

/** O6: incision needs the time-out done; the sign-out must be done before the patient leaves. Returns the phase that is missing, or null. */
export function caseTimeGate(field, completedPhases) {
  if (field === "incisionAt" && !completedPhases.includes("TIME_OUT")) return "TIME_OUT";
  if (field === "outOtAt" && !completedPhases.includes("SIGN_OUT")) return "SIGN_OUT";
  return null;
}

/**
 * O6, in time: the incision is not earlier than the completed time-out, nor the patient's leaving the theatre earlier than the completed
 * sign-out. `given` holds the times being entered ({ incisionAt, outOtAt }, instants); `phases` the completed ones ([{ phase, completedAt }]).
 * The screen records whole minutes, so the comparison is with the minute in which the phase was completed. Returns the fields that break it. A phase that is not completed is the gate's business (caseTimeGate), not this one's.
 */
export function caseTimeBeforePhase(given, phases) {
  const at = (name) => phases.find((p) => p.phase === name)?.completedAt;
  const out = [];
  for (const [field, phase] of [["incisionAt", "TIME_OUT"], ["outOtAt", "SIGN_OUT"]]) {
    const done = at(phase);
    if (given[field] !== undefined && given[field] !== null && done !== undefined && ms(given[field], field) < Math.floor(ms(done, phase) / MIN) * MIN) out.push({ field, phase });
  }
  return out;
}

/**
 * Whole 30-minute blocks charged from in to out, per started block (O8): 30:00 is one block, 30:01 is two. Out equal to in is
 * charged one block. Out before in is a TypeError (the DB order check refuses it first).
 */
export function otBlocks(inOtAt, outOtAt) {
  const diff = ms(outOtAt, "outOtAt") - ms(inOtAt, "inOtAt");
  if (diff < 0) throw new TypeError("out of the theatre is before in");
  return Math.max(1, Math.ceil(diff / (OT_BLOCK_MINUTES * MIN)));
}

// ---- The WHO Surgical Safety Checklist (2009) as data (O6; OT4: the OT committee confirms the wording)
export const CHECKLIST_PHASES = Object.freeze(["SIGN_IN", "TIME_OUT", "SIGN_OUT"]);
export const CHECKLIST_PHASE_LABELS = Object.freeze({
  SIGN_IN: "Sign-in (before induction of anaesthesia)",
  TIME_OUT: "Time-out (before skin incision)",
  SIGN_OUT: "Sign-out (before the patient leaves the theatre)",
});
export const CHECKLIST_ANSWERS = Object.freeze(["YES", "NO", "NOT_APPLICABLE"]);
export const CHECKLIST_ANSWER_LABELS = Object.freeze({ YES: "Yes", NO: "No", NOT_APPLICABLE: "Not applicable" });
export const CHECKLIST_REASON_MAX = 200;

const yn = Object.freeze(["YES", "NO"]);
const yna = Object.freeze(["YES", "NO", "NOT_APPLICABLE"]);
const yesOrNa = Object.freeze(["YES", "NOT_APPLICABLE"]);
const item = (phase, code, text, answers, reasonOn = [], answerWords = {}) =>
  Object.freeze({ phase, code, text, answers, reasonOn: Object.freeze(reasonOn), answerWords: Object.freeze(answerWords) });

/**
 * Every item of the three phases, in order. `answers` are the allowed answers; `reasonOn` the answers that need a reason
 * (the safety items on NO, O6; the equipment item on YES, to say what); `answerWords` replace the plain Yes/No on a screen.
 * The risk items (allergy, airway, blood loss) are answered YES or NO and need no reason: NO means no such risk.
 */
export const CHECKLIST_ITEMS = Object.freeze([
  item("SIGN_IN", "IDENTITY_CONFIRMED", "Patient has confirmed identity, site, procedure and consent", yn, ["NO"]),
  item("SIGN_IN", "SITE_MARKED", "Site marked", yna, ["NO"]),
  item("SIGN_IN", "ANAESTHESIA_CHECK", "Anaesthesia machine and medication check complete", yn, ["NO"]),
  item("SIGN_IN", "PULSE_OXIMETER", "Pulse oximeter on the patient and working", yn, ["NO"]),
  item("SIGN_IN", "KNOWN_ALLERGY", "Does the patient have a known allergy?", yn),
  item("SIGN_IN", "DIFFICULT_AIRWAY", "Difficult airway or aspiration risk?", yn, [], { YES: "Yes, equipment and assistance available", NO: "No" }),
  item("SIGN_IN", "BLOOD_LOSS_RISK", "Risk of more than 500 ml blood loss (7 ml/kg in children)?", yn, [], { YES: "Yes, two IVs or central access and fluids planned", NO: "No" }),
  item("TIME_OUT", "TEAM_INTRODUCED", "All team members have introduced themselves by name and role", yn, ["NO"]),
  item("TIME_OUT", "TEAM_CONFIRMS_PATIENT", "Surgeon, anaesthetist and nurse confirm patient, site and procedure", yn, ["NO"]),
  item("TIME_OUT", "SURGEON_CRITICAL_STEPS", "Surgeon has reviewed critical steps, duration and expected blood loss", yn, ["NO"]),
  item("TIME_OUT", "ANAESTHETIST_CONCERNS", "Anaesthetist has reviewed patient-specific concerns", yn, ["NO"]),
  item("TIME_OUT", "NURSING_STERILITY", "Nursing team confirms sterility (including indicator results) and equipment", yn, ["NO"]),
  item("TIME_OUT", "ANTIBIOTIC_PROPHYLAXIS", "Antibiotic prophylaxis given in the last 60 minutes", yesOrNa),
  item("TIME_OUT", "IMAGING_DISPLAYED", "Essential imaging displayed", yesOrNa),
  item("SIGN_OUT", "PROCEDURE_RECORDED", "Procedure name recorded", yn, ["NO"]),
  item("SIGN_OUT", "COUNTS_CORRECT", "Instrument, sponge and needle counts are correct", yna, ["NO"]),
  item("SIGN_OUT", "SPECIMEN_LABELLED", "Specimen labelled with the patient's name", yna, ["NO"]),
  item("SIGN_OUT", "EQUIPMENT_PROBLEMS", "Equipment problems to address?", yn, ["YES"], { YES: "Yes (say what)", NO: "No" }),
  item("SIGN_OUT", "RECOVERY_CONCERNS", "Key concerns for recovery and management reviewed", yn, ["NO"]),
]);

export const CHECKLIST_ITEM_CODES = Object.freeze(CHECKLIST_ITEMS.map((i) => i.code));

/** The items of one phase, in order. */
export function checklistItems(phase) {
  return CHECKLIST_ITEMS.filter((i) => i.phase === phase);
}
/** The item with a code, or null. */
export function checklistItem(code) {
  return CHECKLIST_ITEMS.find((i) => i.code === code) ?? null;
}
/** True when this answer to this item needs a reason (a safety item answered NO, the equipment item answered YES). */
export function answerNeedsReason(code, answer) {
  return checklistItem(code)?.reasonOn.includes(answer) ?? false;
}
/** The words of an answer on a screen (the item's own words, else Yes / No / Not applicable). */
export function answerWords(code, answer) {
  return checklistItem(code)?.answerWords[answer] ?? CHECKLIST_ANSWER_LABELS[answer] ?? "";
}

/**
 * O6: the problems of the answers offered for a phase, as [{ field, code }] where field is the item code (or "items"):
 * `unknown_item` (not an item of the phase), `duplicate_item`, `missing_item` (every item is answered), `answer_not_allowed`,
 * `reason_required` (a NO on a safety item without a reason) and `reason_not_allowed` (a reason where none is asked for).
 * `items` is [{ code, answer, reason }]. An empty list means the phase can be completed.
 */
export function checklistProblems(phase, items) {
  const wanted = checklistItems(phase);
  if (wanted.length === 0) return [{ field: "phase", code: "unknown_phase" }];
  const out = [];
  const seen = new Set();
  for (const row of items) {
    const def = wanted.find((i) => i.code === row.code);
    if (!def) {
      out.push({ field: row.code, code: "unknown_item" });
      continue;
    }
    if (seen.has(row.code)) {
      out.push({ field: row.code, code: "duplicate_item" });
      continue;
    }
    seen.add(row.code);
    if (!def.answers.includes(row.answer)) out.push({ field: row.code, code: "answer_not_allowed" });
    else if (def.reasonOn.includes(row.answer)) {
      if (!row.reason) out.push({ field: row.code, code: "reason_required" });
    } else if (row.reason) out.push({ field: row.code, code: "reason_not_allowed" });
  }
  for (const def of wanted) if (!seen.has(def.code) && !out.some((p) => p.field === def.code)) out.push({ field: def.code, code: "missing_item" });
  return out;
}

/** The phases in order that are not yet completed. */
export function phasesLeft(completedPhases) {
  return CHECKLIST_PHASES.filter((p) => !completedPhases.includes(p));
}
/** The phase to do next (the first not completed), or null when all three are done. */
export function nextChecklistPhase(completedPhases) {
  return phasesLeft(completedPhases)[0] ?? null;
}
/** True when all three phases are completed. */
export function checklistComplete(completedPhases) {
  return phasesLeft(completedPhases).length === 0;
}
/**
 * O6: phases are in order. Null when `phase` may be completed now: it is not completed yet and every phase before it is.
 * "already_completed" | "out_of_order" | "unknown_phase" otherwise.
 */
export function checklistOrderProblem(completedPhases, phase) {
  const idx = CHECKLIST_PHASES.indexOf(phase);
  if (idx < 0) return "unknown_phase";
  if (completedPhases.includes(phase)) return "already_completed";
  if (CHECKLIST_PHASES.slice(0, idx).some((p) => !completedPhases.includes(p))) return "out_of_order";
  return null;
}

// ---- Closing the case (O8)
export const CLOSE_MISSING_WORDS = Object.freeze({
  SIGN_IN_MISSING: "The sign-in checklist is not completed",
  TIME_OUT_MISSING: "The time-out checklist is not completed",
  SIGN_OUT_MISSING: "The sign-out checklist is not completed",
  OPERATION_NOTE_UNSIGNED: "The operation note is not signed",
  ANAESTHESIA_RECORD_UNSIGNED: "The anaesthesia record is not signed",
  IN_OT_TIME_MISSING: "The time in the theatre is not recorded",
  INCISION_TIME_MISSING: "The incision time is not recorded",
  CLOSURE_TIME_MISSING: "The closure time is not recorded",
  OUT_OT_TIME_MISSING: "The time out of the theatre is not recorded",
});
export const CLOSE_MISSING_CODES = Object.freeze(Object.keys(CLOSE_MISSING_WORDS));

/**
 * What stops a case closing, as [{ code, text }] in a fixed order (empty means it can close). `completedPhases` are the
 * completed checklist phases, `operationNoteSigned` and `anaesthesiaSigned` booleans, `times` { inOtAt, incisionAt, closureAt, outOtAt, ... }.
 * Time order problems are not listed: the database refuses them when the times are saved.
 */
export function closeMissing({ completedPhases, operationNoteSigned, anaesthesiaSigned, times }) {
  const out = [];
  if (!completedPhases.includes("SIGN_IN")) out.push("SIGN_IN_MISSING");
  if (!completedPhases.includes("TIME_OUT")) out.push("TIME_OUT_MISSING");
  if (!completedPhases.includes("SIGN_OUT")) out.push("SIGN_OUT_MISSING");
  if (!operationNoteSigned) out.push("OPERATION_NOTE_UNSIGNED");
  if (!anaesthesiaSigned) out.push("ANAESTHESIA_RECORD_UNSIGNED");
  if (!times?.inOtAt) out.push("IN_OT_TIME_MISSING");
  if (!times?.incisionAt) out.push("INCISION_TIME_MISSING");
  if (!times?.closureAt) out.push("CLOSURE_TIME_MISSING");
  if (!times?.outOtAt) out.push("OUT_OT_TIME_MISSING");
  return out.map((code) => ({ code, text: CLOSE_MISSING_WORDS[code] }));
}

// ---- Items used (O7)
/** An IMPLANT line is one unit with a serial; any other line is 1 to 999 units. Returns a problem code or null. */
export function itemUseProblem({ kind, units, serialNo }) {
  if (!ITEM_KINDS.includes(kind)) return "bad_kind";
  if (!Number.isInteger(units) || units < ITEM_UNITS_MIN || units > ITEM_UNITS_MAX) return "bad_units";
  if (kind === "IMPLANT") {
    if (units !== 1) return "implant_one_unit";
    if (!serialNo) return "serial_required";
  } else if (serialNo) return "serial_not_allowed";
  return null;
}

/** The side in words. */
export function sideWords(side) {
  return SIDE_LABELS[side] ?? "";
}

// ---- Signing (O5.3, O5.4): what a record needs before it is signed and frozen. Returns the fields missing, as codes.
export function anaesthesiaSignMissing(record) {
  const out = [];
  if (!record?.anaesthesiaType) out.push("anaesthesiaType");
  if (!record?.asaClass) out.push("asaClass");
  if (!record?.drugsAndDoses) out.push("drugsAndDoses");
  return out;
}
export function operationNoteSignMissing(note) {
  const out = [];
  if (!note?.procedureText) out.push("procedureText");
  if (!note?.side) out.push("side");
  if (!note?.findings) out.push("findings");
  if (!note?.steps) out.push("steps");
  return out;
}
