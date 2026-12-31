// What the Discharge tab says, in plain words: the refusals of its reads and writes. A code without words falls back to the ward-care words.
import { PROBLEM } from "@his/shared/problems";
import { GATE_PASS_REFUSAL_TEXT } from "@his/shared/contracts/discharge";
import { wardCareRefusalText } from "../words.js";

export const DISCHARGE_WORDS = Object.freeze({
  [PROBLEM.ADVICE_ALREADY_LIVE]: "Discharge is already advised for this patient. The tab has been read again.",
  [PROBLEM.DISCHARGE_NOT_ADVISED]: "Advise discharge first: this step needs a live discharge advice.",
  [PROBLEM.GATE_PASS_EXISTS]: "A gate pass is already issued, so this can no longer change. The final bill and the gate pass come first.",
  [PROBLEM.SUMMARY_NOT_SIGNABLE]: "The summary cannot be signed yet:",
  [PROBLEM.SUMMARY_SIGNER_ONLY]: "Only the patient's consultant or the head of the department signs the summary.",
  [PROBLEM.SUMMARY_NOT_SIGNED]: "Only a signed summary can be printed.",
  [PROBLEM.SUMMARY_DRAFT_OPEN]: "A summary draft is open already. The tab has been read again.",
  [PROBLEM.RECORD_SIGNED]: "This summary version is signed and cannot change. Amend it instead.",
  [PROBLEM.NOTE_VERSION_STALE]: "This was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.CLEARANCE_BLOCKED]: "The clearance cannot be recorded yet:",
  [PROBLEM.CLEARANCE_EXISTS]: "This clearance is recorded already. The tab has been read again.",
  [PROBLEM.CONFLICT]: "This was changed on another screen just now. It has been read again: check it, then try again.",
});

/** The words for a refused Discharge read or write. */
export function dischargeRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.GATE_PASS_MISMATCH) return GATE_PASS_REFUSAL_TEXT[err.reason ?? err.problem?.reason] ?? "This gate pass cannot be used.";
  if (err.code === PROBLEM.ADMISSION_NOT_IN_WARD) return "The patient is not in the ward any more (the stay has ended or was cancelled). The board has been read again.";
  return DISCHARGE_WORDS[err.code] ?? wardCareRefusalText(err);
}

/** The reasons a blocked problem carries (summary_not_signable, clearance_blocked): [{ code, text }]. */
export function reasonsOf(err) {
  const list = err?.problem?.reasons;
  return Array.isArray(list) ? list.filter((r) => r && typeof r.text === "string") : [];
}
