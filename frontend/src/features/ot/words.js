// What the OT screens say in plain words (slice 22, Inpatient care 8). A code without words here falls back to the ward-care
// words, then to the server's own words; it is never shown raw. Pure.
import { PROBLEM } from "@his/shared/problems";
import { ANAESTHESIA_LABELS, ASA_LABELS, FITNESS_LABELS, OT_PROBLEM_WORDS, SIDE_LABELS } from "@his/shared/contracts/ot";
import { WRONG_PATIENT_TEXT } from "@his/shared/medication-rules";
import { formatTime } from "../../shared/when.js";
import { wardCareRefusalText } from "../inpatient/words.js";

export const sideWords = (s) => SIDE_LABELS[s] ?? "Unknown";
export const anaesthesiaWords = (t) => ANAESTHESIA_LABELS[t] ?? "Not chosen";
export const asaWords = (c) => ASA_LABELS[c] ?? "Unknown";
export const fitnessWords = (f) => FITNESS_LABELS[f] ?? "Unknown";

/** The short status badge (the server's statusText says it in a sentence). */
export const STATUS_WORDS = Object.freeze({ BOOKED: "Booked", CONFIRMED: "Confirmed", IN_PROGRESS: "In theatre", CLOSED: "Closed", CANCELLED: "Cancelled" });
export const STATUS_COLOURS = Object.freeze({ BOOKED: "orange", CONFIRMED: "green", IN_PROGRESS: "blue", CLOSED: "gray", CANCELLED: "gray" });
export const statusWords = (s) => STATUS_WORDS[s] ?? "Unknown";

/** Why a booking is on the anaesthetist's list. */
export const PAC_WHY_WORDS = Object.freeze({
  NO_CHECK: "No check yet",
  TOO_OLD: "Check is too old for the operation date",
  NOT_FIT: "Last check said not fit",
  DEFERRED: "Last check deferred",
});
export const pacWhyWords = (w) => PAC_WHY_WORDS[w] ?? "Needs a check";

const WORDS = Object.freeze({
  [PROBLEM.THEATRE_SLOT_TAKEN]: OT_PROBLEM_WORDS.theatre_slot_taken,
  [PROBLEM.BOOKING_STATE_CHANGED]: "This booking was changed on another screen just now (cancelled, started or already updated). It has been read again: check it, then try again.",
  [PROBLEM.BOOKING_NOT_CONFIRMED]: OT_PROBLEM_WORDS.booking_not_confirmed,
  [PROBLEM.CONSENT_EXISTS]: "A procedure consent is already recorded for this booking. It has been read again: void it first to record another.",
  [PROBLEM.CONSENT_MISSING]: OT_PROBLEM_WORDS.consent_missing,
  [PROBLEM.PAC_NOT_VALID]: OT_PROBLEM_WORDS.pac_not_valid,
  [PROBLEM.ADMISSION_NOT_IN_WARD]: "This patient is no longer in a bed of the ward, so nothing can be booked. The page has been read again.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This was already saved. The page has been read again.",
});

/** The words for a refused OT read or write, else the ward-care words. */
export function otRefusalText(err) {
  if (!err) return null;
  return WORDS[err.code] ?? wardCareRefusalText(err);
}

/** "Day view" labels. */
export const MALLAMPATI_WORDS = Object.freeze({ 1: "Class 1", 2: "Class 2", 3: "Class 3", 4: "Class 4" });

// ---- The OT day (slice 22, Inpatient care 9): check-in, times, checklist, records, items used, close.
const CASE_WORDS = Object.freeze({
  [PROBLEM.WRONG_PATIENT]: WRONG_PATIENT_TEXT,
  [PROBLEM.BOOKING_NOT_CONFIRMED]: "This booking is not confirmed yet: it needs a pre-anaesthetic check that says fit and the procedure consent. Nobody can be checked in before that.",
  [PROBLEM.CHECKLIST_INCOMPLETE]: "The checklist is not complete. The page has been read again.",
  [PROBLEM.CHECKLIST_PHASE_OUT_OF_ORDER]: "The phases are done in order: sign-in, then time-out, then sign-out. Incision needs the time-out and leaving the theatre needs the sign-out.",
  [PROBLEM.CHECKLIST_PHASE_DONE]: "This phase is already completed and cannot be changed. The page has been read again.",
  [PROBLEM.CASE_NOT_IN_PROGRESS]: "This case is closed, so nothing can be added or changed. The page has been read again.",
  [PROBLEM.RECORD_SIGNED]: "This record is signed and cannot be changed. Add an addendum instead. The page has been read again.",
  [PROBLEM.NOTE_VERSION_STALE]: "Someone saved this record while you were writing. It has been read again: check what is there, then save again.",
  [PROBLEM.ITEM_NOT_IN_OT_STORE]: OT_PROBLEM_WORDS.item_not_in_ot_store,
  [PROBLEM.SERIAL_REQUIRED]: OT_PROBLEM_WORDS.serial_required,
  [PROBLEM.SERIAL_ALREADY_USED]: OT_PROBLEM_WORDS.serial_already_used,
  [PROBLEM.INSUFFICIENT_STOCK]: "The OT store does not have that many units. Lower the units, or choose another batch.",
  [PROBLEM.ITEM_INACTIVE]: "That item is no longer in use. Choose another.",
  [PROBLEM.LINE_CANCELLED]: "That item's stock line was cancelled, so it cannot be used. The page has been read again.",
});

/** The words for a refused case read or write, else the booking words. Check-in too early names the time it opens. */
export function caseRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.CHECKIN_TOO_EARLY) {
    const opens = err.problem?.opensAt;
    return opens ? `Check-in opens 2 hours before the start, at ${formatTime(opens)}.` : OT_PROBLEM_WORDS.checkin_too_early;
  }
  if (err.code === PROBLEM.CASE_CANNOT_CLOSE) {
    const missing = (err.problem?.missing ?? []).map((m) => m.text);
    return missing.length > 0 ? `The case cannot be closed yet. Still needed: ${missing.join("; ")}.` : OT_PROBLEM_WORDS.case_cannot_close;
  }
  if (err.code === PROBLEM.VALIDATION_FAILED && (err.errors ?? []).length > 0) return err.errors.map((e) => e.message).join(". ");
  if (err.code === PROBLEM.INSUFFICIENT_STOCK && Number.isInteger(err.problem?.onHand)) {
    const n = err.problem.onHand;
    return `At most ${n} unit${n === 1 ? "" : "s"} from one batch. Lower the units, or choose another batch.`;
  }
  return CASE_WORDS[err.code] ?? otRefusalText(err);
}

export const CHECKLIST_ANSWER_WORDS = Object.freeze({ YES: "Yes", NO: "No", NOT_APPLICABLE: "Not applicable" });
export const OUT_TO_WORDS = Object.freeze({ WARD: "Ward", ICU: "ICU", OTHER: "Somewhere else" });
export const TIME_LABELS = Object.freeze({
  inOtAt: "In the theatre",
  anaesthesiaStartAt: "Anaesthesia start",
  incisionAt: "Incision",
  closureAt: "Closure",
  anaesthesiaEndAt: "Anaesthesia end",
  outOtAt: "Out of the theatre",
});
