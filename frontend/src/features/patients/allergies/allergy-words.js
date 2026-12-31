// What the allergy screens say: severities, the list's state, and the API's
// refusals in plain words. Pure.
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

export const SEVERITIES = Object.freeze(["SEVERE", "MODERATE", "MILD", "UNKNOWN"]);
export const SEVERITY_WORDS = Object.freeze({ SEVERE: "Severe", MODERATE: "Moderate", MILD: "Mild", UNKNOWN: "Severity unknown" });
export const severityWords = (s) => SEVERITY_WORDS[s] ?? SEVERITY_WORDS.UNKNOWN;

/** Severe first, then moderate, mild and unknown; an unknown code sorts with unknown. */
const rank = (s) => {
  const i = SEVERITIES.indexOf(s);
  return i === -1 ? SEVERITIES.length - 1 : i;
};

/** The allergies still on the list (not entered in error), severe first, then by substance. */
export function activeAllergies(view) {
  return (view?.allergies ?? [])
    .filter((a) => a.status === "ACTIVE")
    .sort((a, b) => rank(a.severity) - rank(b.severity) || String(a.substance).localeCompare(String(b.substance)));
}

/** The allergies marked entered in error, newest first as the API sends them. */
export const allergiesInError = (view) => (view?.allergies ?? []).filter((a) => a.status === "ENTERED_IN_ERROR");

/**
 * What the list says as a whole: "HAS_ALLERGIES" whenever one is on the list
 * (whatever the state says), "NONE_KNOWN" only with none on it, else
 * "UNKNOWN" (never recorded). Never "none" by default.
 */
export function allergySummary(view) {
  if (activeAllergies(view).length > 0) return "HAS_ALLERGIES";
  return view?.state === "NONE_KNOWN" ? "NONE_KNOWN" : "UNKNOWN";
}

export const SUMMARY_WORDS = Object.freeze({
  NONE_KNOWN: "No known allergies",
  UNKNOWN: "Allergies not recorded",
});

/** "Penicillin (Severe)". */
export const allergyLabel = (a) => `${a.substance} (${severityWords(a.severity)})`;

/**
 * The words for a refused allergy write. `action`: "add", "error" (entered in
 * error) or "none" (No known allergies). Field errors (422) are shown by the form.
 */
export function allergyRefusalText(err, action) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.FORBIDDEN:
      return "You do not have access to record allergies. Ask IT if you need it.";
    case PROBLEM.NOT_FOUND:
      return action === "error"
        ? "This allergy is not on the list any more. The list has been read again."
        : "This patient's record is not there any more. Reload the page.";
    case PROBLEM.ACTIVE_ALLERGY_EXISTS:
      return "Not recorded: an allergy is on this patient's list. If it was recorded by mistake, mark it entered in error first.";
    case PROBLEM.CONFLICT:
      return "Someone changed this patient's allergies just now. The list has been read again: check it, then try again.";
    case PROBLEM.IDEMPOTENCY_KEY_REUSED:
      return "This allergy was already added. The list has been read again.";
    case PROBLEM.VALIDATION_FAILED:
      return "Check the form: something was refused.";
    default:
      if (action === "none" && err.status === 409) {
        return "Not recorded: an allergy is on this patient's list. If it was recorded by mistake, mark it entered in error first.";
      }
      return describeError(err).message;
  }
}
