// What the Reviews page says, in plain words: the refusals of its reads and writes.
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

export const REVIEW_WORDS = Object.freeze({
  [PROBLEM.REVIEW_CLOSED]: "This review is closed, so it cannot change. Add an addendum instead. It has been read again.",
  [PROBLEM.REVIEW_NOT_CLOSABLE]: "The review cannot be closed yet:",
  [PROBLEM.REVIEW_ACTION_DONE]: "This action is marked Done already. The list has been read again.",
  [PROBLEM.NOTE_VERSION_STALE]: "This was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.NOT_FOUND]: "This review or action was not found, or it is not in your department.",
});

/** The words for a refused review read or write, else the server's own words. */
export function reviewRefusalText(err) {
  if (!err) return null;
  return REVIEW_WORDS[err.code] ?? describeError(err).message;
}

/** What a review_not_closable refusal says is missing: [{ code, text }]. */
export function missingOf(err) {
  const list = err?.problem?.missing;
  return Array.isArray(list) ? list.filter((m) => m && typeof m.text === "string") : [];
}
