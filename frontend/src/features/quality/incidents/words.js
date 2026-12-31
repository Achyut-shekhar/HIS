// What the incident screens say, in plain words: the refusals of slice 34 and the state words. A code without words here falls back to the generic message
// (describeError), never shown raw. Plain text only: no description, no name.
import {
  ACTION_LIST_FILTER_LABELS,
  CONTRIBUTING_FACTOR_LABELS,
  DUE_DATE_PROBLEM_LABELS,
  HARM_LABELS,
  INCIDENT_ACTION_STATUS_LABELS,
  INCIDENT_CATEGORY_LABELS,
  INCIDENT_EVENT_LABELS,
  INCIDENT_STATUS_LABELS,
  INCIDENT_TIME_PROBLEM_LABELS,
  MY_WORK_TAB_LABELS,
  PERSON_REFUSAL_LABELS,
} from "@his/shared/incident-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

/** The problem codes of this slice in plain words. */
export const INCIDENT_PROBLEM_WORDS = Object.freeze({
  [PROBLEM.INCIDENT_NOT_OPEN]: "This incident is closed or declined, so it no longer changes.",
  [PROBLEM.INCIDENT_WRONG_STATE]: "This incident was just changed by someone else, so this cannot be done now. Reload it and look again.",
  [PROBLEM.OWN_INCIDENT]: "Nobody grades, investigates, records findings for, declines or closes an incident they reported, and the investigator does not close it. Ask another member of the quality team.",
  [PROBLEM.INVESTIGATOR_NOT_ALLOWED]: "This person cannot investigate this incident: the person who reported it cannot, and the person must be on active duty with a login.",
  [PROBLEM.ACTION_OWNER_NOT_ALLOWED]: "This person cannot own an action: they must be on active duty with a login.",
  [PROBLEM.ACTIONS_OPEN]: "Every action must be done or dropped before the incident is closed.",
  [PROBLEM.ACTION_NOT_OPEN]: "This action is done or dropped already. Reload the incident.",
  [PROBLEM.NOT_ACTION_OWNER]: "Only the person the action is given to can mark it done.",
  [PROBLEM.INCIDENT_TIME_NOT_ALLOWED]: "The time of the event cannot be in the future, and an incident is reported within 90 days of it happening.",
  [PROBLEM.INCIDENT_DUE_NOT_ALLOWED]: "The due date must be from today to 90 days ahead.",
  [PROBLEM.NO_STAFF_RECORD]: "Your login is not linked to a staff record, so you cannot report incidents or see your own work. Ask HR.",
  [PROBLEM.NOT_FOUND]: "This incident or action was not found.",
  [PROBLEM.CONFLICT]: "This was changed on another screen just now. It has been read again: check it, then try again.",
});

/** The words for a refused incident read or write, else the server's own words. */
export function incidentRefusalText(err) {
  if (!err) return null;
  return INCIDENT_PROBLEM_WORDS[err.code] ?? describeError(err).message;
}

const wordsOf = (labels) => (value) => labels[value] ?? "";
export const incidentCategoryWords = wordsOf(INCIDENT_CATEGORY_LABELS);
export const harmWords = wordsOf(HARM_LABELS);
export const contributingFactorWords = wordsOf(CONTRIBUTING_FACTOR_LABELS);
export const incidentStatusWords = wordsOf(INCIDENT_STATUS_LABELS);
export const actionStatusWords = wordsOf(INCIDENT_ACTION_STATUS_LABELS);
export const incidentEventWords = wordsOf(INCIDENT_EVENT_LABELS);
export const workTabWords = wordsOf(MY_WORK_TAB_LABELS);
export const actionFilterWords = wordsOf(ACTION_LIST_FILTER_LABELS);
export const dueDateProblemWords = wordsOf(DUE_DATE_PROBLEM_LABELS);
export const incidentTimeProblemWords = wordsOf(INCIDENT_TIME_PROBLEM_LABELS);
export const personRefusalWords = wordsOf(PERSON_REFUSAL_LABELS);

/** The plain line the report form shows (QG16): the name is kept confidential, and incidents are about events, not complaints about a colleague. */
export const REPORT_FORM_NOTICE =
  "Your name is kept confidential: only the quality team and the medical superintendent see it. An incident report is about an event. A complaint about a colleague's conduct goes to HR, not here.";
