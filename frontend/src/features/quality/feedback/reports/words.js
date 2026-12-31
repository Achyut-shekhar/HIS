// What the report screens say when a read is refused (slice 35). A code without words here falls back to the generic message (describeError). Plain text only.
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../../shared/errors.js";

/** The words for a refused report: a department the caller may not read is "not found" (a head of department sees their own only). */
export function reportRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.NOT_FOUND) return "That department was not found, or you may not read its feedback.";
  return describeError(err).message;
}
