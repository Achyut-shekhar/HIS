// What the workforce screens say, in plain words: the API's refusals of this slice and the state words. A code without words here falls back to the
// generic message (describeError), never shown raw. Plain text only: no leave reason, no name.
import {
  ENTRY_SOURCE_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  NOT_ROSTERABLE_LABELS,
  ROSTER_SHIFT_LABELS,
  ROSTER_STATUS_LABELS,
  SWAP_REFUSAL_LABELS,
  SWAP_STATUS_LABELS,
  WARNING_LABELS,
} from "@his/shared/roster-rules";
import { ATTENDANCE_STATUS_LABELS, PUNCH_REFUSAL_LABELS } from "@his/shared/attendance-rules";
import { PROBLEM } from "@his/shared/problems";
import {
  ATTENDANCE_STATE_LABELS,
  RENEWAL_KIND_LABELS,
  RENEWAL_THRESHOLD_LABELS,
  SESSION_STATUS_LABELS,
  TRAINING_DUE_STATUS_LABELS,
  TRAINING_RESULT_LABELS,
} from "@his/shared/training-rules";
import { CLEARANCE_FUNCTION_LABELS, CLEARANCE_ITEM_LABELS, CLEARANCE_OUTCOME_LABELS, EXIT_KIND_LABELS, EXIT_STATUS_LABELS, EXIT_WARNING_LABELS } from "@his/shared/exit-rules";
import { describeError } from "../../shared/errors.js";

/** The problem codes of this slice in plain words. */
export const WORKFORCE_PROBLEM_WORDS = Object.freeze({
  [PROBLEM.ROSTER_SHORTFALL]: "Some shifts have fewer staff than the target. Write why each is acceptable, then publish.",
  [PROBLEM.ROSTER_NOT_DRAFT]: "This roster is already published. Change it with Amend, a leave or a swap.",
  [PROBLEM.ROSTER_EXISTS]: "There is already a roster for this week. Open it instead.",
  [PROBLEM.ROSTER_WEEK_NOT_ALLOWED]: "A roster can be made for this week or up to 8 weeks ahead, starting on a Monday.",
  [PROBLEM.DOUBLE_BOOKED]: "This person already has an overlapping shift on a roster.",
  [PROBLEM.NOT_ROSTERABLE]: "This person cannot be put on that shift. Check the designation, department and last working date.",
  [PROBLEM.COVER_UNAVAILABLE]: "A named cover is no longer free for a shift. Reject this leave, and ask for it again with another cover.",
  [PROBLEM.SWAP_UNAVAILABLE]: "This swap can no longer be done: a shift or a person changed. Reject it; the shifts stay as they are.",
  [PROBLEM.SWAP_NOT_OPEN]: "This swap has already been agreed, declined, withdrawn or decided.",
  [PROBLEM.LEAVE_OVERLAPS]: "This person already has leave on some of these days.",
  [PROBLEM.LEAVE_NOT_CANCELLABLE]: "Only approved leave can be cancelled, and only before its first day.",
  [PROBLEM.LEAVE_DATES_NOT_ALLOWED]: "These dates are not allowed. Sick leave may start up to 7 days back; other leave starts today or later; at most 180 days.",
  [PROBLEM.PUNCH_FILE_TOO_LARGE]: "The punch file is over 2 MB or 20,000 rows. Nothing was imported. Split the file and import it in parts.",
  [PROBLEM.PUNCH_NOT_ALLOWED]: "That time is not allowed: not in the future, not older than 62 days, and not after the person's last working date.",
  [PROBLEM.OWN_ATTENDANCE]: "Nobody marks their own attendance. Ask someone else.",
  [PROBLEM.NO_STAFF_RECORD]: "Your login is not linked to an active staff record, so you have no shifts or leave here. Ask HR.",
  // Training, renewals and exit (slice 31)
  [PROBLEM.EXIT_OPEN]: "This person already has an open exit. Open it instead.",
  [PROBLEM.EXIT_NOT_OPEN]: "This exit is already completed or withdrawn, so it cannot be changed.",
  [PROBLEM.EXIT_NOT_ALLOWED]: "This person has already left. A person who left is not given another exit; HR makes a new staff record if they return.",
  [PROBLEM.LAST_WORKING_DATE_NOT_ALLOWED]: "The last working day must be today or later, and not before the notice date.",
  [PROBLEM.ACCESS_ALREADY_ENDED]: "This person's access has already ended, so the exit can no longer be changed or withdrawn.",
  [PROBLEM.LAST_ADMIN]: "This is the last IT administrator with access. Another administrator must be made first.",
  [PROBLEM.SESSION_FULL]: "The session has no seat left for everyone chosen. Choose fewer people or raise the seats.",
  [PROBLEM.SESSION_NOT_OPEN]: "This session is cancelled, held already or has started, so this cannot be done now.",
  [PROBLEM.TRAINING_NOT_BOOKABLE]: "Some people cannot be booked: they have left or leave before the session, or are already booked.",
  [PROBLEM.ATTENDANCE_WINDOW_CLOSED]: "Attendance can be recorded from the start of the session until 7 days after it ends.",
  [PROBLEM.OWN_RECORD]: "Nobody does this about themselves. Ask a colleague.",
  [PROBLEM.CLEARANCE_NOT_YOURS]: "This clearance item is cleared by another function.",
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This is not there any more, or it is not yours to see. Reload the page.",
  [PROBLEM.CONFLICT]: "This changed on another screen just now. Reload it, check it, then try again.",
});

/** The words of a refusal: this slice's own, else the generic message. */
export function workforceRefusalText(err) {
  return WORKFORCE_PROBLEM_WORDS[err?.code] ?? describeError(err).message;
}

const wordsOf = (labels) => (value) => labels[value] ?? "Unknown";
export const shiftWords = wordsOf(ROSTER_SHIFT_LABELS);
export const rosterStatusWords = wordsOf(ROSTER_STATUS_LABELS);
export const entrySourceWords = wordsOf(ENTRY_SOURCE_LABELS);
export const warningWords = wordsOf(WARNING_LABELS);
export const notRosterableWords = wordsOf(NOT_ROSTERABLE_LABELS);
export const attendanceStatusWords = wordsOf(ATTENDANCE_STATUS_LABELS);
export const leaveStatusWords = wordsOf(LEAVE_STATUS_LABELS);
export const leaveTypeWords = wordsOf(LEAVE_TYPE_LABELS);
export const swapStatusWords = wordsOf(SWAP_STATUS_LABELS);
export const swapRefusalWords = wordsOf(SWAP_REFUSAL_LABELS);
export const punchRefusalWords = wordsOf(PUNCH_REFUSAL_LABELS);
// Training, renewals and exit (slice 31): the state words, from the pure rules' labels.
export const trainingStatusWords = wordsOf(TRAINING_DUE_STATUS_LABELS);
export const sessionStatusWords = wordsOf(SESSION_STATUS_LABELS);
export const attendanceStateWords = wordsOf(ATTENDANCE_STATE_LABELS);
export const trainingResultWords = wordsOf(TRAINING_RESULT_LABELS);
export const renewalKindWords = wordsOf(RENEWAL_KIND_LABELS);
export const renewalThresholdWords = wordsOf(RENEWAL_THRESHOLD_LABELS);
export const exitKindWords = wordsOf(EXIT_KIND_LABELS);
export const exitStatusWords = wordsOf(EXIT_STATUS_LABELS);
export const exitWarningWords = wordsOf(EXIT_WARNING_LABELS);
export const clearanceItemWords = wordsOf(CLEARANCE_ITEM_LABELS);
export const clearanceFunctionWords = wordsOf(CLEARANCE_FUNCTION_LABELS);
export const clearanceOutcomeWords = wordsOf(CLEARANCE_OUTCOME_LABELS);
