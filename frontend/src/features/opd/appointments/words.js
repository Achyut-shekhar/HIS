// What the appointments screens say, in plain words: statuses, sources,
// reasons, reminder outcomes, day states and the API's refusals. A code
// without words here is never shown raw.
import { PROBLEM } from "@his/shared/problems";
import { describeError, retryAfterSec } from "../../../shared/errors.js";
import { DOCTOR_REASON_WORDS } from "../words.js";

export const APPOINTMENT_STATUS_WORDS = Object.freeze({ BOOKED: "Booked", CHECKED_IN: "Checked in", CANCELLED: "Cancelled" });
export const appointmentStatusWords = (s) => APPOINTMENT_STATUS_WORDS[s] ?? "Unknown";

export const SOURCE_WORDS = Object.freeze({ PHONE: "Phone", COUNTER: "At the counter", FOLLOW_UP: "Follow-up", REFERRAL: "Referral" });
export const sourceWords = (s) => SOURCE_WORDS[s] ?? "Unknown";
/** The two ways the front office chooses at the booking dialog; the others come prefilled from their lists. */
export const CHOOSABLE_SOURCES = Object.freeze(["PHONE", "COUNTER"]);

export const CANCEL_KIND_WORDS = Object.freeze({
  PATIENT_ASKED: "The patient asked",
  DOCTOR_UNAVAILABLE: "The doctor is not available",
  BOOKED_IN_ERROR: "Booked in error",
  RESCHEDULED: "Moved to another time",
});
export const cancelKindWords = (k) => CANCEL_KIND_WORDS[k] ?? "Unknown";

export const REMINDER_OUTCOME_WORDS = Object.freeze({
  REACHED: "Reached",
  NO_ANSWER: "No answer",
  WRONG_NUMBER: "Wrong number",
  WILL_NOT_COME: "Will not come",
});
export const reminderOutcomeWords = (o) => REMINDER_OUTCOME_WORDS[o] ?? "Unknown";

/** The labels of the buttons that record a call's outcome. */
export const REMINDER_BUTTON_WORDS = Object.freeze({
  REACHED: "Reached",
  NO_ANSWER: "No answer",
  WRONG_NUMBER: "Wrong number",
  WILL_NOT_COME: "Will not come",
});

export const DAY_STATE_WORDS = Object.freeze({ UPCOMING: "Upcoming", TODAY: "Today", DID_NOT_COME: "Did not come" });
export const dayStateWords = (s) => DAY_STATE_WORDS[s] ?? "Unknown";

export const TO_REBOOK_WORDS = "To rebook";
export const TO_REBOOK_EXPLANATION = "The doctor no longer offers this slot (the session ended or the doctor is unavailable). Phone the patient, then reschedule or cancel.";

const COMMON = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This appointment, patient or doctor is not there any more. Reload the page.",
  [PROBLEM.CONFLICT]: "This was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.APPOINTMENT_STATE_CHANGED]:
    "This appointment is no longer booked (it was checked in or cancelled on another screen), or it changed meanwhile. It has been read again.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "Your earlier attempt was already saved. It has been read again.",
  [PROBLEM.INVALID_STATE]: "This appointment can no longer be changed this way (its day has passed). Reload the page.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: something was refused.",
  [PROBLEM.TRY_AGAIN]: "The system was busy. Nothing was saved twice: try again.",
});

const SLOT = Object.freeze({
  [PROBLEM.SLOT_FULL]: "Every place of this slot is taken. Choose another slot.",
  [PROBLEM.SLOT_NOT_AVAILABLE]: "The doctor does not offer this slot that day (no session, the doctor is unavailable, or the slot has already ended). Choose another slot.",
  [PROBLEM.OUTSIDE_HORIZON]: "Appointments are booked from today up to 30 days ahead.",
  [PROBLEM.APPOINTMENT_EXISTS]: "This patient already has an appointment with this doctor that day.",
  [PROBLEM.PATIENT_MERGED]: "This patient record was merged into another. Choose the surviving record.",
});

function doctorWords(err) {
  const why = DOCTOR_REASON_WORDS[err.reason ?? err.problem?.reason];
  return why ? `This doctor cannot see patients now: the doctor ${why}. Choose another doctor, or ask HR or IT.` : "This doctor cannot see patients now. Choose another doctor, or ask HR or IT.";
}

/** The words for a refused booking or reschedule. */
export function bookingRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.DOCTOR_NOT_ELIGIBLE) return doctorWords(err);
  return SLOT[err.code] ?? COMMON[err.code] ?? describeError(err).message;
}

/** The words for a refused cancel or reminder outcome. */
export function appointmentRefusalText(err) {
  if (!err) return null;
  return COMMON[err.code] ?? describeError(err).message;
}

/** The words for a refused check-in. 409 visit_exists carries the visit's id (the screen offers to open it). */
export function checkInRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.VISIT_EXISTS:
      return "This patient already has a visit with this doctor today. Open it instead of making a second one. The appointment stays booked.";
    case PROBLEM.APPOINTMENT_EXISTS:
      return "This patient already has another appointment with this doctor that day. Open it instead; this appointment stays booked.";
    case PROBLEM.APPOINTMENT_NOT_TODAY:
      return "An appointment can be checked in only on its own day.";
    case PROBLEM.DOCTOR_NOT_ELIGIBLE:
      return doctorWords(err);
    case PROBLEM.PATIENT_MERGED:
      return SLOT[PROBLEM.PATIENT_MERGED];
    default:
      return COMMON[err.code] ?? describeError(err).message;
  }
}

/** The words for a failed list read. */
export function listRefusalText(err) {
  if (!err) return null;
  return COMMON[err.code] ?? describeError(err).message;
}

/** The words for a refused search. */
export function searchRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.RATE_LIMITED) {
    // The search shares the patient lookup limit (a search that finds nothing costs more), so the wait is in minutes.
    const minutes = Math.max(1, Math.ceil(retryAfterSec(err) / 60));
    return `Too many lookups in a short time (appointment and patient searches count together). Wait ${minutes} minute${minutes === 1 ? "" : "s"}, or ask your supervisor.`;
  }
  if (err.code === PROBLEM.VALIDATION_FAILED && err.errors?.[0]?.message) return err.errors[0].message;
  return COMMON[err.code] ?? describeError(err).message;
}
