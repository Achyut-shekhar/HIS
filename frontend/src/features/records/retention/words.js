// What the Retention page says, in plain words: the refusals of its reads and writes.
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

export const RETENTION_WORDS = Object.freeze({
  [PROBLEM.RETENTION_PROPOSAL_PENDING]: "A change to this class is already waiting for the medical superintendent. Wait for the decision, or ask for it to be rejected first.",
  [PROBLEM.RETENTION_RULE_EXISTS]: "This class already has a rule that starts on that date. Choose a later date.",
});

/** The words for a refused retention write, else the server's own words. */
export function retentionRefusalText(err) {
  if (!err) return null;
  return RETENTION_WORDS[err.code] ?? describeError(err).message;
}

/** One rule in words: "Held with no end date", or "10 years after the end" (a minor: ", or until age 21 if later"). */
export function ruleText(rule) {
  if (rule.hold) return "Held with no end date";
  const years = `${rule.years} ${rule.years === 1 ? "year" : "years"} after the end`;
  return rule.minorUntilAge ? `${years}, or until age ${rule.minorUntilAge} if that is later` : years;
}
