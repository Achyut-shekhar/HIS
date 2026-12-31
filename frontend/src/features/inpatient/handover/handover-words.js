// What the handover screens say in plain words (slice 21, Inpatient care 6). A code without words here falls back to
// the ward-care words, then to the server's own words; it is never shown raw. Pure.
import { PROBLEM } from "@his/shared/problems";
import { HANDOVER_FLAG_LABELS, HANDOVER_NOT_STARTED_TEXT, HANDOVER_STATUS_LABELS, SHIFT_LABELS } from "@his/shared/contracts/handover-diet";
import { formatDay, formatTime } from "../../../shared/when.js";
import { wardCareRefusalText } from "../words.js";

export const handoverStatusWords = (status) => (status ? (HANDOVER_STATUS_LABELS[status] ?? "Unknown") : HANDOVER_NOT_STARTED_TEXT);
export const handoverFlagWords = (flag) => HANDOVER_FLAG_LABELS[flag] ?? "Unknown";
/** "Morning (08:00 to 14:00) shift of 20 Dec 2026". */
export const shiftWords = (shift) => `${SHIFT_LABELS[shift.shift] ?? shift.shift}, ${formatDay(shift.date)}`;
/** The shift's name alone: "Morning". */
export const shiftName = (shift) => (SHIFT_LABELS[shift] ?? String(shift)).split(" (")[0];

const STATIC_WORDS = Object.freeze({
  [PROBLEM.HANDOVER_NOT_SUBMITTED]: "This handover has not been handed over yet, so it cannot be accepted. It has been read again.",
  [PROBLEM.HANDOVER_ALREADY_CLOSED]: "This handover was handed over, accepted or closed on another screen just now. It has been read again.",
  [PROBLEM.HANDOVER_NOT_EDITABLE]: "Notes can be changed only while the handover is a draft, for this shift or the one before. It has been read again.",
  [PROBLEM.ADDENDUM_WINDOW_PASSED]: "An addendum can be added until 48 hours after the shift ended. That time has passed.",
  [PROBLEM.NOTE_VERSION_STALE]: "Another nurse saved this note since you opened it. Load their version, then write yours again.",
  [PROBLEM.SAME_NURSE]: "You wrote or handed over this handover. A nurse of the next shift accepts it.",
  [PROBLEM.ADMISSION_NOT_IN_WARD]: "This patient is no longer in a bed of the ward. The page has been read again.",
  [PROBLEM.NOT_IN_WARD]: "This patient is no longer in a bed of the ward. The page has been read again.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This was already saved. The page has been read again.",
});

/** "These beds have no note yet: M-01, M-02" from a handover_incomplete problem. */
export function missingBedsWords(beds) {
  const codes = (beds ?? []).map((b) => b.bedCode).filter(Boolean);
  return codes.length > 0 ? `These beds have no note yet: ${codes.join(", ")}. Write a note for each, then hand over.` : "Some patients have no note yet. Write a note for each, then hand over.";
}

/** The words for a refused handover read or write, else the ward-care words. */
export function handoverRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.HANDOVER_INCOMPLETE) return missingBedsWords(err.problem?.beds);
  if (err.code === PROBLEM.HANDOVER_TOO_EARLY) {
    const at = formatTime(err.problem?.opensAt);
    return at ? `Too early: this opens at ${at}.` : "Too early: this opens a little before the shift ends.";
  }
  return STATIC_WORDS[err.code] ?? wardCareRefusalText(err);
}

/** Codes after which the page is read again (the screen showed an old state). */
export const HANDOVER_STATE_CODES = new Set([
  PROBLEM.HANDOVER_NOT_SUBMITTED,
  PROBLEM.HANDOVER_ALREADY_CLOSED,
  PROBLEM.HANDOVER_NOT_EDITABLE,
  PROBLEM.ADMISSION_NOT_IN_WARD,
  PROBLEM.NOT_IN_WARD,
  PROBLEM.HANDOVER_INCOMPLETE,
]);
