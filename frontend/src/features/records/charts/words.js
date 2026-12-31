// What the Charts and record screens say, in plain words: the refusals of their reads and writes.
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

export const RECORDS_WORDS = Object.freeze({
  [PROBLEM.RECORD_CLOSED]: "This medical record is closed, so this cannot change. It has been read again.",
  [PROBLEM.RECORD_INCOMPLETE]: "The record cannot be closed yet.",
  [PROBLEM.CODING_INVALID]: "The coding cannot be saved or closed as it is.",
  [PROBLEM.RECORD_REOPEN_PENDING]: "A reopening of this record is already waiting for the medical superintendent.",
  [PROBLEM.RECORD_NOT_CLOSED]: "Only a closed record can be reopened. The record has been read again.",
  [PROBLEM.ACCEPT_NOT_NEEDED]: "That item is complete already, or does not apply to this stay. The record has been read again.",
  [PROBLEM.CONFLICT]: "This record was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.NOT_FOUND]: "This stay was not found, or it has not ended yet.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This was already saved. The record has been read again.",
});

/** The words for a refused records read or write, else the server's own words. */
export function recordsRefusalText(err) {
  if (!err) return null;
  return RECORDS_WORDS[err.code] ?? describeError(err).message;
}

/** The list a refusal carries ({ blockers } or { problems }) as [{ code, text }]. */
export function refusalList(err, field) {
  const list = err?.problem?.[field];
  return Array.isArray(list) ? list.filter((m) => m && typeof m.text === "string") : [];
}
