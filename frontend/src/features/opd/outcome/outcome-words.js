// What the outcome screens say (slice 7): the outcome in words, the choices
// the doctor makes, and the API's refusals. The kinds, ward types and
// urgencies are the API's own strings (the backend's shared contract lists
// the same). A code without words here is never shown raw.
import {
  ADMISSION_URGENCIES,
  DIAGNOSIS_TEXT_MAX,
  FOLLOW_UP_MAX_DAYS,
  OUTCOME_NOTE_MAX,
  REFERRAL_REASON_MAX,
  WARD_TYPES as CONTRACT_WARD_TYPES,
} from "@his/shared/contracts/outcome";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { formatDay } from "../../../shared/when.js";

export const OUTCOME_KINDS = Object.freeze({ NONE: "NONE", FOLLOW_UP: "FOLLOW_UP", REFERRAL: "REFERRAL", ADMISSION: "ADMISSION" });

/** The doctor's four choices, in the order the panel shows them. */
export const OUTCOME_CHOICES = Object.freeze([
  Object.freeze({ value: OUTCOME_KINDS.NONE, label: "No follow-up needed" }),
  Object.freeze({ value: OUTCOME_KINDS.FOLLOW_UP, label: "Follow-up with a date" }),
  Object.freeze({ value: OUTCOME_KINDS.REFERRAL, label: "Referral to another department" }),
  Object.freeze({ value: OUTCOME_KINDS.ADMISSION, label: "Admission" }),
]);

export const WARD_TYPE_WORDS = Object.freeze({
  GENERAL: "General",
  SEMI_PRIVATE: "Semi-private",
  PRIVATE: "Private",
  ICU: "ICU",
  HDU: "HDU",
});
export const WARD_TYPES = CONTRACT_WARD_TYPES; // the contract's list; WARD_TYPE_WORDS names each
export const wardTypeWords = (w) => WARD_TYPE_WORDS[w] ?? "Unknown";

export const URGENCY_WORDS = Object.freeze({ ROUTINE: "Routine", URGENT: "Urgent" });
export const URGENCIES = ADMISSION_URGENCIES;
export const urgencyWords = (u) => URGENCY_WORDS[u] ?? "Unknown";

export { DIAGNOSIS_TEXT_MAX, FOLLOW_UP_MAX_DAYS, OUTCOME_NOTE_MAX };
export const REASON_MAX = REFERRAL_REASON_MAX;

export const RECORD_OUTCOME_FIRST = "Record the outcome before finishing";

export const REFERRAL_STATUS_WORDS = Object.freeze({ OPEN: "Open", VISITED: "Visited", CANCELLED: "Cancelled" });
export const ADMISSION_STATUS_WORDS = Object.freeze({
  REQUESTED: "Waiting for the admission desk",
  ADMITTED: "Admitted",
  ADMITTED_EXTERNALLY: "Admitted",
  CANCELLED: "Cancelled",
});

/**
 * The outcome in words, as a short line: "No follow-up needed", "Follow-up on
 * 23 Dec 2026", "Referred to Cardiology (Dr X)", "Admission requested to
 * Medicine". Only what the server sent is used (front office gets no reason
 * and no diagnosis).
 */
export function outcomeLine(outcome) {
  if (!outcome) return "No outcome recorded yet";
  switch (outcome.kind) {
    case OUTCOME_KINDS.NONE:
      return "No follow-up needed";
    case OUTCOME_KINDS.FOLLOW_UP:
      return outcome.followUpDate ? `Follow-up on ${formatDay(outcome.followUpDate)}` : "Follow-up";
    case OUTCOME_KINDS.REFERRAL: {
      const r = outcome.referral;
      if (!r?.department) return "Referral";
      return `Referred to ${r.department.name}${r.doctor ? ` (${r.doctor.fullName})` : ""}`;
    }
    case OUTCOME_KINDS.ADMISSION: {
      const a = outcome.admission;
      if (!a?.department) return "Admission requested";
      return `Admission requested to ${a.department.name}${a.consultant ? ` under ${a.consultant.fullName}` : ""}`;
    }
    default:
      return "Unknown outcome";
  }
}

/** "Medicine, ICD-10 J06.9 Acute ..." style diagnosis line for an admission. */
export function diagnosisLine(diagnosis) {
  if (!diagnosis) return "";
  return [diagnosis.code, diagnosis.text].filter(Boolean).join(" ");
}

const OUTCOME_WORDS = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to record the outcome. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "Only the visit's own doctor can record its outcome. Reload the page.",
  [PROBLEM.CONFLICT]: "The outcome was changed on another screen just now. It has been read again: check it, then save again.",
  [PROBLEM.INVALID_STATE]: "This visit is not with the doctor now, so its outcome cannot be changed. It has been read again.",
  [PROBLEM.VALIDATION_FAILED]:
    "Check the outcome: something was refused (for example the date, the department, or a consultant who cannot take admissions).",
});

/** The words for a refused outcome save, else the server's own words. */
export function outcomeRefusalText(err) {
  if (!err) return null;
  return OUTCOME_WORDS[err.code] ?? describeError(err).message;
}

/** The words for a refused Follow-ups or Referrals read. */
export function listRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.FORBIDDEN) return "You do not have access to this list. Ask IT if you need it.";
  return describeError(err).message;
}
