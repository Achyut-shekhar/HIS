// What the Dues page says about a refused read, in plain words. A code without words falls back to the server's own words.
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

export const DUES_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to the Dues page. Ask IT if you need it.",
});

export function duesWords(err) {
  if (!err) return null;
  return DUES_WORDS[err.code] ?? describeError(err).message;
}
