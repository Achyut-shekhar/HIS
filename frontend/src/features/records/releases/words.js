// What the Releases page says, in plain words: the refusals of its reads and writes.
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

export const RELEASE_WORDS = Object.freeze({
  [PROBLEM.RELEASE_BASIS_MISSING]: "The requester, the basis or its papers do not satisfy the rules:",
  [PROBLEM.RELEASE_NEEDS_MS]: "Only the medical superintendent can decide this request (a medico-legal stay, a police requisition or a court order).",
  [PROBLEM.RELEASE_STATE_CHANGED]: "This request was changed on another screen just now (decided, cancelled or released). The list has been read again: check it, then try again.",
  [PROBLEM.RELEASE_NOT_RELEASED]: "The release slip is printed after the copies have been released.",
  [PROBLEM.RELEASE_ID_MISMATCH]: "The ID shown does not match the ID proof on the request. Check the kind and the last 4 characters.",
  [PROBLEM.CONFLICT]: "This request was changed on another screen just now. The list has been read again: check it, then try again.",
  [PROBLEM.NOT_FOUND]: "This request or stay was not found, or the stay has not ended.",
  [PROBLEM.PATIENT_DECEASED]: "That patient has died, so this cannot be done as for a living patient.",
});

/** The words for a refused release read or write, else the server's own words. */
export function releaseRefusalText(err) {
  if (!err) return null;
  return RELEASE_WORDS[err.code] ?? describeError(err).message;
}

/** What a release_basis_missing refusal lists: [{ code, text }]. */
export function problemsOf(err) {
  const list = err?.problem?.problems;
  return Array.isArray(list) ? list.filter((m) => m && typeof m.text === "string") : [];
}
