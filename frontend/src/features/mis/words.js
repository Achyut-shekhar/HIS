// What the governance screens say, in plain words: the refusals of slice 36 and the state words. A code without words here falls back to the generic message
// (describeError), never shown raw.
import { PROBLEM } from "@his/shared/problems";
import { LIVE_FROM_PROBLEM_TEXT, THRESHOLD_UNIT_LABELS } from "@his/shared/contracts/mis";
import { DEPARTMENT_MIN_DOCTORS, MONTHLY_AUDIENCE_PROBLEM_TEXT, QUERIES_PER_SCORECARD, formatKpiValue } from "@his/shared/kpi-rules";
import { describeError } from "../../shared/errors.js";

/** The problem codes of this slice in plain words. */
export const MIS_PROBLEM_WORDS = Object.freeze({
  [PROBLEM.REDFLAG_RULE_UNCHANGED]: "Nothing was changed. Change the number, the level, the owner or on or off first.",
  [PROBLEM.REDFLAG_SIGNAL_UNKNOWN]: "This red flag does not exist. Reload the page.",
  [PROBLEM.REDFLAG_RULE_STALE]: "Someone else changed this red flag first. The page now shows their version: look at it and decide again.",
  [PROBLEM.REDFLAG_OWNER_NOT_FOUND]: "That owner could not be found: the role does not exist, or the person is not active staff. Choose again.",
  [PROBLEM.REAUTH_REQUIRED]: "Not done: your password was not confirmed.",
  [PROBLEM.NOT_FOUND]: "This was not found. It may not be one you can see.",
  // The monthly MIS (slice 37).
  [PROBLEM.KPI_UNKNOWN]: "This KPI does not exist. Reload the page.",
  [PROBLEM.KPI_PROPOSAL_PENDING]: "A definition for this KPI is already waiting for the medical superintendent's signature. Wait for it to be decided.",
  [PROBLEM.KPI_DEFINITION_UNCHANGED]: "Nothing is different from the signed definition. Change the text or the target first.",
  [PROBLEM.MONTHLY_PACK_SHADOW]: "This is a shadow pack. It is never released: only you see it.",
  [PROBLEM.MONTHLY_PACK_RELEASED]: "This pack was already released.",
  [PROBLEM.SCORECARD_QUERY_CLOSED]: "This scorecard was released, so queries can no longer be raised on it.",
  [PROBLEM.SCORECARD_QUERY_LIMIT]: `You have already raised ${QUERIES_PER_SCORECARD} queries on this scorecard. That is the most.`,
  [PROBLEM.SCORECARD_QUERY_ANSWERED]: "This query was already answered. Reload the page.",
});

/** The words for a refused read or write, else the server's own words. */
export function misRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.REDFLAG_THRESHOLD_OUT_OF_RANGE) {
    const { min, max, unit } = err.problem ?? {};
    return Number.isInteger(min) && Number.isInteger(max)
      ? `Choose a number from ${min} to ${max} ${THRESHOLD_UNIT_LABELS[unit] ?? ""}.`.replace(/ \.$/, ".")
      : "That number is outside the range this red flag allows.";
  }
  if (err.code === PROBLEM.KPI_TARGET_OUT_OF_RANGE) {
    const { min, max, unit } = err.problem ?? {};
    return Number.isInteger(min) && Number.isInteger(max) && unit
      ? `The target must be from ${formatKpiValue(unit, min)} to ${formatKpiValue(unit, max)} (${UNIT_HINTS[unit] ?? unit}).`
      : "That target is outside the range this KPI allows.";
  }
  if (err.code === PROBLEM.MONTHLY_AUDIENCE_MONTH_NOT_ALLOWED) return MONTHLY_AUDIENCE_PROBLEM_TEXT[err.reason ?? err.problem?.reason] ?? "Choose this month or a later one.";
  if (err.code === PROBLEM.DIGEST_AUDIENCE_DATE_NOT_ALLOWED) return LIVE_FROM_PROBLEM_TEXT[err.reason ?? err.problem?.reason] ?? "Choose today or a later date.";
  return MIS_PROBLEM_WORDS[err.code] ?? describeError(err).message;
}

export const AUDIENCE_WORDS = Object.freeze({ SHADOW: "Shadow", LIVE: "Live" });

/** How a KPI's whole number is read, for a target field and its refusal. */
export const UNIT_HINTS = Object.freeze({
  COUNT: "a whole number",
  PAISE: "paise: 100 paise make 1 rupee",
  PERCENT_TENTHS: "tenths of a percent: 125 means 12.5%",
  PER_1000_TENTHS: "tenths per 1000 patient-days: 12 means 1.2",
  DAYS_TENTHS: "tenths of a day: 45 means 4.5 days",
  SCORE_TENTHS: "tenths of a point: 42 means 4.2 out of 5",
  MINUTES: "whole minutes",
});

export const NOT_SHOWN_DEPARTMENT = `Not shown: fewer than ${DEPARTMENT_MIN_DOCTORS} doctors in the department`;
