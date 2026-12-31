// What the doctor schedules screens say, in plain words. A code without words
// here is never shown raw.
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { DOCTOR_REASON_WORDS } from "../words.js";

export const WEEKDAY_WORDS = Object.freeze({ 1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday", 7: "Sunday" });
export const weekdayWords = (n) => WEEKDAY_WORDS[n] ?? "Unknown";

/** "1 booked appointment will need rebooking" / "N booked appointments will need rebooking" / none. */
export function impactWords(affected) {
  if (!Number.isSafeInteger(affected) || affected < 0) return "The number of booked appointments affected could not be read.";
  if (affected === 0) return "No booked appointment is affected.";
  if (affected === 1) return "1 booked appointment will need rebooking.";
  return `${affected} booked appointments will need rebooking.`;
}

export const placesWords = (perSlot) => (perSlot === 1 ? "1 patient per slot" : `${perSlot} patients per slot`);

const COMMON = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This session, doctor or department is not there any more. Reload the page.",
  [PROBLEM.CONFLICT]: "This was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.SCHEDULE_STALE]: "This session or unavailability already ended, was withdrawn or changed meanwhile. It has been read again.",
  [PROBLEM.SESSION_OVERLAP]: "This doctor already has a session on that weekday at overlapping times and dates. End the other one first, or choose other times.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "Your earlier attempt was already saved. It has been read again.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: something was refused.",
  [PROBLEM.TRY_AGAIN]: "The system was busy. Nothing was saved twice: try again.",
});

/** The words for a refused schedule change or a failed read. */
export function scheduleRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.DOCTOR_NOT_ELIGIBLE) {
    const why = DOCTOR_REASON_WORDS[err.reason ?? err.problem?.reason];
    return why ? `This doctor cannot see patients now: the doctor ${why}. Choose another doctor, or ask HR or IT.` : "This doctor cannot see patients now. Choose another doctor, or ask HR or IT.";
  }
  return COMMON[err.code] ?? describeError(err).message;
}
