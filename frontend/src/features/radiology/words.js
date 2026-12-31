// What the radiology screens say, in plain words: modalities, booking and study
// statuses, and the API's refusals. A code without words here is never shown raw.
import { CONTRAST_STATUS_TEXT, IMAGING_STATUS_TEXT, MODALITY_LABELS, REPORT_SECTIONS } from "@his/shared/contracts/radiology";
import { PROBLEM } from "@his/shared/problems";
import { describeError, fieldErrors } from "../../shared/errors.js";

export { fieldErrors };

export const modalityWords = (m) => MODALITY_LABELS[m] ?? "Unknown";

export const PRIORITY_WORDS = Object.freeze({ ROUTINE: "Routine", URGENT: "Urgent" });
export const priorityWords = (p) => PRIORITY_WORDS[p] ?? "Unknown";

/** A booking or study's state in words. */
export const BOOKING_STATUS_WORDS = Object.freeze({
  BOOKED: "Booked",
  CHECKED_IN: "Checked in",
  STARTED: "In progress",
  FINISHED: "Done",
  CANCELLED: "Cancelled",
  NO_SHOW: "Did not come",
});
export const bookingStatusWords = (s) => BOOKING_STATUS_WORDS[s] ?? "Unknown";
export const BOOKING_STATUS_COLOR = Object.freeze({ BOOKED: "blue", CHECKED_IN: "cyan", STARTED: "orange", FINISHED: "green", CANCELLED: "gray", NO_SHOW: "red" });

/** The To book list's state. */
export const TO_BOOK_STATE_WORDS = Object.freeze({
  READY: "Ready to book",
  WAITING_FOR_PAYMENT: "Waiting for payment",
  CONTRAST_CHECK: "Contrast: checked at Start",
});
export const toBookStateWords = (s) => TO_BOOK_STATE_WORDS[s] ?? "Unknown";

export const contrastWords = (status) => CONTRAST_STATUS_TEXT[status] ?? "Unknown";

/** The doctor's status words, from the server's `statusText`, else from the code. */
export const imagingStatusWords = (study) => {
  if (study?.status === "BOOKED" && study.booking?.text) return study.booking.text;
  return study?.statusText ?? IMAGING_STATUS_TEXT[study?.status] ?? "Unknown";
};

export const CRITICAL_SOURCE_WORDS = Object.freeze({ LAB: "Lab", RADIOLOGY: "Radiology" });
export const sourceWords = (source) => CRITICAL_SOURCE_WORDS[source] ?? "Lab";

export const REPORTING_TAB_WORDS = Object.freeze({ to_report: "To report", drafts: "Drafts", released: "Released" });

/** "20 min" for a slot length. */
export const slotWords = (minutes) => `${minutes} min`;

/** The reason an outside_hours refusal names. */
const HOURS_REASON = Object.freeze({
  bad_time: "That is not a valid time.",
  in_the_past: "That time has already passed.",
  too_far: "Bookings are open for the next 30 days only.",
  outside_hours: "Studies are booked between 08:00 and 20:00.",
  crosses_midnight: "A study cannot run past midnight.",
});

const COMMON = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This is not there any more. Reload the page.",
  [PROBLEM.CONFLICT]: "Someone else changed this just now. It has been read again: check it, then try again.",
  [PROBLEM.INVALID_STATE]: "This has moved on (for example it was cancelled or started on another screen). It has been read again.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This was already saved.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: something was refused.",
  [PROBLEM.SLOT_TAKEN]: "That time was just taken or is not free. Choose another time.",
  [PROBLEM.MACHINE_DOWN]: "The machine is down at that time. Choose another time or machine.",
  [PROBLEM.MACHINE_OUT_OF_SERVICE]: "This machine is out of service for a breakdown, so nothing can be booked on it. Choose another machine.",
  [PROBLEM.DOWNTIME_OVER_BOOKING]: "Some bookings fall in that period. Move or cancel them first.",
  [PROBLEM.WRONG_MODALITY]: "This study cannot be done on that machine. Choose a machine of the right kind.",
  [PROBLEM.NOT_BOOKABLE]: "This order cannot be booked (it may be cancelled, already booked or not an imaging study). The list has been read again.",
  [PROBLEM.NOT_PAID]: "This study is not paid yet. The patient pays at the cashier first, then it can be booked or started.",
  [PROBLEM.CLINICAL_QUESTION_REQUIRED]: "Write the clinical question for each imaging study (at least 5 characters).",
  [PROBLEM.CONTRAST_CHECK_FAILED]: "Contrast cannot be given: the patient needs a released creatinine from the last 30 days, at or below 1.5 mg/dL. Order kidney function tests first.",
  [PROBLEM.CONSENT_MISSING]: "Record the patient's written consent for contrast first.",
  [PROBLEM.ID_NOT_CHECKED]: "Confirm the patient's name and UHID with the patient first.",
  [PROBLEM.ORDER_CANCELLED]: "The order for this study was cancelled, so it cannot be done. Cancel the booking.",
  [PROBLEM.BOOKING_CLOSED]: "This booking is already closed (cancelled, finished or marked Did not come). It has been read again.",
  [PROBLEM.NOT_YET_ENDED]: "Did not come can be marked only after the booked time has ended.",
  [PROBLEM.STUDY_NOT_FINISHED]: "The study is not finished yet, so it cannot be reported.",
  [PROBLEM.REPORT_INCOMPLETE]: "Fill in Technique, Findings and Impression first.",
  [PROBLEM.REPORT_FROZEN]: "This report is released and frozen. Use Amend to change it.",
  [PROBLEM.NOT_RELEASED]: "This report has not been released yet.",
  [PROBLEM.ALREADY_RELEASED]: "This report was already released.",
  [PROBLEM.MACHINE_CODE_IN_USE]: "Another machine already has this code. Choose a different code.",
  [PROBLEM.DOWNTIME_NOT_ACTIVE]: "This downtime has already ended.",
  [PROBLEM.CRITICAL_NEEDS_RECIPIENT]: "A critical finding is closed only by naming who was told, or by the ordering doctor.",
  [PROBLEM.CRITICAL_CLOSED]: "This critical finding is already closed.",
  [PROBLEM.NOT_ORDERING_DOCTOR]: "Only the doctor who ordered this study can acknowledge its critical finding.",
});

const REPORT_SECTIONS_COUNT = REPORT_SECTIONS.length;

/** The words for a refused radiology action, else the server's own words. */
export function radiologyRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.OUTSIDE_HOURS) return HOURS_REASON[err.problem?.reason] ?? HOURS_REASON.outside_hours;
  if (err.code === PROBLEM.REPORT_INCOMPLETE) {
    const sections = err.problem?.sections;
    if (Array.isArray(sections) && sections.length > 0 && sections.length < REPORT_SECTIONS_COUNT) return `Fill in ${sections.map((s) => String(s).charAt(0).toUpperCase() + String(s).slice(1)).join(", ")} first.`;
  }
  if (err.code === PROBLEM.VALIDATION_FAILED) {
    const first = (err.errors ?? []).map((e) => e?.message).find((m) => typeof m === "string" && m.trim() !== "");
    if (first) return first;
  }
  return COMMON[err.code] ?? describeError(err).message;
}

/** Words for a stale-version refusal (409): the page reads the row again. */
export const isStale = (err) => err?.code === PROBLEM.CONFLICT || err?.code === PROBLEM.INVALID_STATE;

/**
 * Whether a To book item can be booked now. An emergency study is never held for payment (slice 14): while it is
 * unpaid the server flags it payLater, and it is bookable even if its state still says it is waiting for payment.
 */
export const isBookable = (item) => item.state !== "WAITING_FOR_PAYMENT" || item.payLater === true;
