// What the complaint screens say, in plain words: the refusals of slice 35 and the state words. A code without words here falls back to the generic message
// (describeError), never shown raw. Plain text only: no complaint text, no name.
import {
  COMPLAINT_CATEGORY_LABELS,
  COMPLAINT_EVENT_LABELS,
  COMPLAINT_OUTCOME_LABELS,
  COMPLAINT_RECEIVED_VIA_LABELS,
  COMPLAINT_SOURCE_LABELS,
  COMPLAINT_STATUS_LABELS,
  COMPLAINT_TAB_LABELS,
  DUE_DATE_PROBLEM_LABELS,
  REPLY_METHOD_LABELS,
} from "@his/shared/feedback-rules";
import { PROBLEM } from "@his/shared/problems";
import { paperDateProblemWords } from "../feedback/words.js";
import { describeError } from "../../../shared/errors.js";

/** The problem codes of this slice in plain words. */
export const COMPLAINT_PROBLEM_WORDS = Object.freeze({
  [PROBLEM.COMPLAINT_NOT_OPEN]: "This complaint is closed or withdrawn, so it no longer changes.",
  [PROBLEM.COMPLAINT_WRONG_STATE]: "This complaint was just changed by someone else, or it has been replied to already, so this cannot be done now. Reload it and look again.",
  [PROBLEM.COMPLAINT_REPLY_FIRST]: "The patient asked to be contacted, so reply to them before closing the complaint.",
  [PROBLEM.COMPLAINT_DUE_NOT_ALLOWED]: "The reply due date cannot be before the complaint was received, or more than 30 days after.",
  [PROBLEM.NO_STAFF_RECORD]: "Your login is not linked to a staff record. Ask HR.",
  [PROBLEM.NOT_FOUND]: "This complaint was not found.",
  [PROBLEM.CONFLICT]: "This was changed on another screen just now. It has been read again: check it, then try again.",
});

/** The words for a refused complaint read or write, else the server's own words. */
export function complaintRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.COMPLAINT_DUE_NOT_ALLOWED && DUE_DATE_PROBLEM_LABELS[err.reason]) return DUE_DATE_PROBLEM_LABELS[err.reason];
  if (err.code === PROBLEM.FEEDBACK_DATE_NOT_ALLOWED) return paperDateProblemWords(err.reason) || "The date received cannot be in the future or more than 30 days ago.";
  return COMPLAINT_PROBLEM_WORDS[err.code] ?? describeError(err).message;
}

const wordsOf = (labels) => (value) => labels[value] ?? "";
export const complaintCategoryWords = wordsOf(COMPLAINT_CATEGORY_LABELS);
export const complaintSourceWords = wordsOf(COMPLAINT_SOURCE_LABELS);
export const complaintViaWords = wordsOf(COMPLAINT_RECEIVED_VIA_LABELS);
export const complaintStatusWords = wordsOf(COMPLAINT_STATUS_LABELS);
export const complaintTabWords = wordsOf(COMPLAINT_TAB_LABELS);
export const complaintEventWords = wordsOf(COMPLAINT_EVENT_LABELS);
export const replyMethodWords = wordsOf(REPLY_METHOD_LABELS);
export const outcomeWords = wordsOf(COMPLAINT_OUTCOME_LABELS);
