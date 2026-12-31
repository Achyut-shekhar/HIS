// What the alert screens say, in plain words: the refusals of slice 34 and the state words. A code without words here falls back to the generic message
// (describeError), never shown raw. Plain text only: no title, no name.
import {
  ALERT_EVENT_LABELS,
  ALERT_KIND_LABELS,
  ALERT_RECIPIENT_TYPE_LABELS,
  ALERT_SEVERITY_LABELS,
  ALERT_SETTLED_REASON_LABELS,
  ALERT_STATUS_LABELS,
  MY_ALERT_TAB_LABELS,
  RANGE_PROBLEM_LABELS,
} from "@his/shared/alert-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../shared/errors.js";

/** The problem codes of this slice in plain words. */
export const ALERT_PROBLEM_WORDS = Object.freeze({
  [PROBLEM.ALERT_NOT_OPEN]: "This alert was just acknowledged, settled or cancelled. Reload the list.",
  [PROBLEM.NOT_ALERT_RECIPIENT]: "Only a person the alert has reached can acknowledge it. Seeing every alert does not give that right.",
  [PROBLEM.SETTING_INVALID]: "Enter minutes from 5 to 1440 in steps of 5, for a level that has a deadline.",
  [PROBLEM.NO_STAFF_RECORD]: "Your login is not linked to a staff record, so you have no alerts of your own. Ask HR.",
  [PROBLEM.NOT_FOUND]: "This alert was not found.",
});

/** The words for a refused alert read or write, else the server's own words. */
export function alertRefusalText(err) {
  if (!err) return null;
  return ALERT_PROBLEM_WORDS[err.code] ?? describeError(err).message;
}

const wordsOf = (labels) => (value) => labels[value] ?? "";
export const alertKindWords = wordsOf(ALERT_KIND_LABELS);
export const alertSeverityWords = wordsOf(ALERT_SEVERITY_LABELS);
export const alertStatusWords = wordsOf(ALERT_STATUS_LABELS);
export const alertEventWords = wordsOf(ALERT_EVENT_LABELS);
export const settledReasonWords = wordsOf(ALERT_SETTLED_REASON_LABELS);
export const recipientTypeWords = wordsOf(ALERT_RECIPIENT_TYPE_LABELS);
export const myAlertTabWords = wordsOf(MY_ALERT_TAB_LABELS);
export const rangeProblemWords = wordsOf(RANGE_PROBLEM_LABELS);
