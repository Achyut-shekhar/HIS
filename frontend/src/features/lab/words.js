// What the laboratory screens say, in plain words: containers, flags,
// statuses, and the API's refusals. A code without words here is never shown raw.
import {
  CONTAINER_LABELS,
  CRITICAL_ESCALATION_MINUTES,
  LAB_STATUS_TEXT,
  REJECT_REASON_LABELS,
  REJECT_REASONS,
} from "@his/shared/lab-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError, fieldErrors } from "../../shared/errors.js";

export { CRITICAL_ESCALATION_MINUTES, REJECT_REASONS };

export const containerWords = (c) => CONTAINER_LABELS[c] ?? "Unknown container";
export const rejectReasonWords = (r) => REJECT_REASON_LABELS[r] ?? "unknown reason";
/** "Haemolysed" for a rejection reason (the lower-case words, first letter up). */
export const rejectReasonTitle = (r) => {
  const w = rejectReasonWords(r);
  return w.charAt(0).toUpperCase() + w.slice(1);
};

export const PRIORITY_WORDS = Object.freeze({ ROUTINE: "Routine", URGENT: "Urgent" });
export const priorityWords = (p) => PRIORITY_WORDS[p] ?? "Unknown";

/** A test's state on the collection list. */
export const COLLECTION_STATE_WORDS = Object.freeze({
  WAITING_FOR_PAYMENT: "Waiting for payment",
  READY: "Ready to collect",
  COLLECTED: "Collected",
});
/** "Recollect: haemolysed" for a recollection; the state's words otherwise. */
export function collectionStateWords(test) {
  if (test.state === "RECOLLECT") return test.recollectReason ? `Recollect: ${rejectReasonWords(test.recollectReason)}` : "Recollect";
  return COLLECTION_STATE_WORDS[test.state] ?? "Unknown";
}

export const FLAG_WORDS = Object.freeze({
  NORMAL: "Normal",
  LOW: "Low",
  HIGH: "High",
  CRITICAL_LOW: "Critical low",
  CRITICAL_HIGH: "Critical high",
  NO_RANGE: "No range",
});
export const flagWords = (f) => (f ? FLAG_WORDS[f] ?? "Unknown" : "");

/** The reference range as printed: "13 to 17", "up to 5", "from 4", the range's own text, or "No range". */
export function rangeWords(range) {
  if (!range) return "No range";
  if (range.text) return range.text;
  const { low, high } = range;
  if (low !== null && low !== undefined && high !== null && high !== undefined) return `${low} to ${high}`;
  if (high !== null && high !== undefined) return `up to ${high}`;
  if (low !== null && low !== undefined) return `from ${low}`;
  return "No range";
}

export const TEST_STATUS_WORDS = Object.freeze({
  COLLECTED: "Collected",
  RECEIVED: "Received",
  RESULTED: "Resulted, not verified",
  VERIFIED: "Verified",
  RELEASED: "Released",
});
export const testStatusWords = (s) => TEST_STATUS_WORDS[s] ?? "Unknown";

/** The doctor's status words, from the server's `statusText`, else from the code. */
export const labStatusWords = (test) => test?.statusText ?? LAB_STATUS_TEXT[test?.status] ?? "Unknown";

export const CRITICAL_STATUS_WORDS = Object.freeze({ open: "Open", overdue: "Overdue", closed: "Closed" });
export const HOW_WORDS = Object.freeze({ PHONE: "By phone", IN_PERSON: "In person" });
export const howWords = (h) => HOW_WORDS[h] ?? "Unknown";
export const CLOSED_HOW_WORDS = Object.freeze({ COMMUNICATION: "Told", ACKNOWLEDGED: "Acknowledged by the doctor" });

/** "5 minutes", "1 hour 5 min", "2 days" for an age in whole minutes. */
export function minutesWords(minutes) {
  const m = Math.max(0, Math.floor(Number(minutes) || 0));
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.floor(m / 60);
  if (h < 24) return m - h * 60 > 0 ? `${h} h ${m - h * 60} min` : `${h} hour${h === 1 ? "" : "s"}`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"}`;
}

/** The API's refusals, in words (codes of shared/problems.js). */
const COMMON = Object.freeze({
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This is not there any more. Reload the page.",
  [PROBLEM.CONFLICT]: "Someone else changed this just now. It has been read again: check it, then try again.",
  [PROBLEM.INVALID_STATE]: "This test has moved on (for example it was cancelled or verified on another screen). It has been read again.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This was already saved.",
  [PROBLEM.NOT_PAID]: "This test is not paid yet, so no sample can be collected. The patient pays at the cashier first.",
  [PROBLEM.ID_NOT_CHECKED]: "Confirm the patient's name and UHID with the patient first.",
  [PROBLEM.NOT_COLLECTABLE]: "One of these tests cannot be collected now (it may be cancelled, already collected or not a lab test). The list has been read again.",
  [PROBLEM.SAMPLE_NOT_FOUND]: "No sample has this number. Check the label and type it again.",
  [PROBLEM.ALREADY_RECEIVED]: "This sample was already received.",
  [PROBLEM.SAMPLE_NOT_RECEIVED]: "This sample has not been received in the lab yet.",
  [PROBLEM.SAME_PERSON]: "Someone else must release this test: not the person who entered or verified it.",
  [PROBLEM.ALREADY_RELEASED]: "This test was already released.",
  [PROBLEM.NOT_VERIFIED]: "This test must be verified before it can be released.",
  [PROBLEM.RESULT_INCOMPLETE]: "Enter a value for every parameter first.",
  [PROBLEM.RESULT_INVALID]: "A value does not fit its parameter: numbers for numeric parameters, words for text ones.",
  [PROBLEM.RESULT_FROZEN]: "This result is verified and can no longer be edited. A pathologist can amend it once it is released.",
  [PROBLEM.CRITICAL_NEEDS_RECIPIENT]: "A critical value is closed only by naming who was told, or by the ordering doctor.",
  [PROBLEM.CRITICAL_CLOSED]: "This critical value is already closed.",
  [PROBLEM.ITEM_CANCELLED]: "This test was cancelled, so nothing more can be done with it. The page has been read again.",
  [PROBLEM.NOT_ORDERING_DOCTOR]: "Only the doctor who ordered this test can acknowledge its critical value.",
  [PROBLEM.VALIDATION_FAILED]: "Check the form: something was refused.",
});

/** The words for a refused lab action, else the server's own words. */
export function labRefusalText(err) {
  if (!err) return null;
  // The server's own words for a 422 say what to change (sample number format, a recollection collected apart...).
  if (err.code === PROBLEM.VALIDATION_FAILED) {
    const first = (err.errors ?? []).map((e) => e?.message).find((m) => typeof m === "string" && m.trim() !== "");
    if (first) return first;
  }
  // A rejected sample is told apart from a received one by the server's title.
  if (err.code === PROBLEM.ALREADY_RECEIVED && /reject/i.test(err.message ?? "")) return "This sample was rejected, so it cannot be received. Collect the tests again.";
  return COMMON[err.code] ?? describeError(err).message;
}

/** The parameters the server named in a result_incomplete or result_invalid refusal, as codes. */
export function refusedParameters(err) {
  const list = err?.problem?.parameters;
  return Array.isArray(list) ? list.map((p) => (typeof p === "string" ? p : p?.parameter ?? p?.code)).filter(Boolean) : [];
}

export { fieldErrors };

/** Words for a stale-version refusal (409): the page reads the row again. */
export const isStale = (err) => err?.code === PROBLEM.CONFLICT || err?.code === PROBLEM.INVALID_STATE;
