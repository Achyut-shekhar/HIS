// What the feedback screens say, in plain words: the refusals of slice 35. A code without words here falls back to the generic message (describeError), never
// shown raw. Plain text only: no token, no name.
import { FEEDBACK_CHANNEL_LABELS, FEEDBACK_SOURCE_LABELS, PAPER_DATE_PROBLEM_LABELS, SLIP_REFUSAL_LABELS } from "@his/shared/feedback-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

/** The problem codes of the feedback slip and paper form in plain words. */
export const FEEDBACK_PROBLEM_WORDS = Object.freeze({
  [PROBLEM.FEEDBACK_NOT_ALLOWED]: "A feedback slip or paper form cannot be made for this visit or stay.",
  [PROBLEM.FEEDBACK_ALREADY_RECEIVED]: "This visit or stay has been answered already, so it gets no slip and no paper form.",
  [PROBLEM.FEEDBACK_DATE_NOT_ALLOWED]: "The date on the paper form cannot be in the future, more than 30 days ago, or before the visit or the day the stay ended.",
  [PROBLEM.NOT_FOUND]: "This visit or stay was not found.",
  [PROBLEM.CONFLICT]: "This was changed on another screen just now. It has been read again: check it, then try again.",
});

const wordsOf = (labels) => (value) => labels[value] ?? "";
export const slipRefusalWords = wordsOf(SLIP_REFUSAL_LABELS);
export const paperDateProblemWords = wordsOf(PAPER_DATE_PROBLEM_LABELS);
export const feedbackChannelWords = wordsOf(FEEDBACK_CHANNEL_LABELS);
export const feedbackSourceWords = wordsOf(FEEDBACK_SOURCE_LABELS);

/** The words for a refused slip or paper form: the reason when the server gave one, else the code's words, else the server's own words. */
export function feedbackRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.FEEDBACK_NOT_ALLOWED && slipRefusalWords(err.reason)) return slipRefusalWords(err.reason);
  if (err.code === PROBLEM.FEEDBACK_DATE_NOT_ALLOWED && paperDateProblemWords(err.reason)) return paperDateProblemWords(err.reason);
  return FEEDBACK_PROBLEM_WORDS[err.code] ?? describeError(err).message;
}
