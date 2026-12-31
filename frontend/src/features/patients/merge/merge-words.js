// What the merge screens say, in plain words: refusals by problem code, the clash lines and the merge states. A code
// without words here is never shown raw.
import { CLASH_TEXT, MERGE_STATUS_LABELS } from "@his/shared/patient-merge-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

const WORDS = Object.freeze({
  [PROBLEM.PATIENT_MERGED]: "One of these records was already merged into another. Open the record it was merged into.",
  [PROBLEM.MERGE_BLOCKED]: "This merge cannot go ahead yet: see the red lines and resolve them first.",
  [PROBLEM.MERGE_STALE]: "A record changed after this was prepared. Choose the two records again to see them as they are now.",
  [PROBLEM.MERGE_PENDING_EXISTS]: "A merge or reversal involving one of these records is already waiting for approval.",
  [PROBLEM.MERGE_SAME_RECORD]: "These are the same record. Choose a different record to merge.",
  [PROBLEM.MERGE_SURVIVOR_UNKNOWN]: "The record that stays cannot be an unknown patient. Choose the known record to stay.",
  [PROBLEM.MERGE_ALREADY_REVERSED]: "This merge was already reversed, or is not an applied merge.",
  [PROBLEM.MERGE_WARNINGS_NOT_ACKNOWLEDGED]: "Tick each warning to confirm you checked it.",
});

/** The words for a refused merge action, else the server's own words. */
export function mergeRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.VALIDATION_FAILED) {
    const first = (err.errors ?? []).map((e) => e?.message).find((m) => typeof m === "string" && m.trim() !== "");
    if (first) return first;
  }
  return WORDS[err.code] ?? describeError(err).message;
}

/** Whether the refusal means the preview is out of date and the records must be read again. */
export const isMergeStale = (err) => [PROBLEM.MERGE_STALE, PROBLEM.MERGE_BLOCKED, PROBLEM.PATIENT_MERGED, PROBLEM.MERGE_PENDING_EXISTS].includes(err?.code);

/** One clash in words (what is wrong and what to do). */
export const clashText = (code) => CLASH_TEXT[code] ?? "Check these two records.";

export const mergeStatusWords = (status) => MERGE_STATUS_LABELS[status] ?? "Unknown";

/** The nature of a visit clash detail, e.g. "(2 visits on 17 Dec 2026)": only numbers and dates, never clinical text. */
export function clashDetailText(clash, formatDay) {
  const d = clash.detail ?? {};
  const parts = [];
  if (typeof d.serviceDate === "string") parts.push(`on ${formatDay(d.serviceDate)}`);
  if (typeof d.visitCount === "number") parts.push(`${d.visitCount} visits`);
  if (typeof d.date === "string") parts.push(`on ${formatDay(d.date)}`);
  if (typeof d.dayCount === "number") parts.push(`${d.dayCount} appointments`);
  if (Array.isArray(d.kinds) && d.kinds.length > 0) parts.push(`identifier: ${d.kinds.join(", ")}`);
  return parts.join(", ");
}

/** A refused decision on a patients.merge or patients.unmerge request, in words (the approvals screen's outcomeWords). */
export const MERGE_OUTCOME_WORDS = Object.freeze(
  Object.fromEntries(
    [PROBLEM.MERGE_STALE, PROBLEM.MERGE_BLOCKED, PROBLEM.PATIENT_MERGED, PROBLEM.MERGE_PENDING_EXISTS, PROBLEM.MERGE_ALREADY_REVERSED, PROBLEM.MERGE_SURVIVOR_UNKNOWN, PROBLEM.MERGE_SAME_RECORD, PROBLEM.MERGE_WARNINGS_NOT_ACKNOWLEDGED].map((code) => [
      code,
      () => ({ message: `${WORDS[code]} Reject this request; the proposer can start again.`, offerReject: true }),
    ]),
  ),
);
