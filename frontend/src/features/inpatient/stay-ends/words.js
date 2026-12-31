// What the "Other ways the stay ends" section says, in plain words: the refusals of its reads and writes. A code without words falls back to
// the discharge words (and from there the ward-care words).
import { PROBLEM } from "@his/shared/problems";
import { STAY_END_BLOCK_TEXT, LAMA_RELATIVE_REQUIRED_TEXT, STAY_END_TIME_PROBLEM_TEXT } from "@his/shared/contracts/stay-ends";
import { dischargeRefusalText } from "../discharge/words.js";

export const STAY_END_WORDS = Object.freeze({
  [PROBLEM.PATIENT_DECEASED]: `${STAY_END_BLOCK_TEXT.PATIENT_DECEASED}.`,
  [PROBLEM.END_RECORD_EXISTS]: "How this stay ends is recorded already. The section has been read again.",
  [PROBLEM.END_RECORD_STATE_CHANGED]: "This record was changed on another screen just now (or this step is not possible in its state). It has been read again: check it, then try again.",
  [PROBLEM.REFERRAL_SUMMARY_UNSIGNED]: `${STAY_END_BLOCK_TEXT.REFERRAL_SUMMARY_UNSIGNED}: the Referral summary is on the Summary part above.`,
  [PROBLEM.BODY_RELEASE_MLC]: `${STAY_END_BLOCK_TEXT.BODY_RELEASE_MLC}.`,
  [PROBLEM.CERTIFICATE_NOT_SIGNED]: "The certificate is not signed yet, so it cannot be printed.",
  [PROBLEM.WITNESS_SAME_AS_RECORDER]: "The witness must be someone other than you. Choose another witness.",
  [PROBLEM.DEATH_VOID_TOO_LATE]: `${STAY_END_BLOCK_TEXT.DEATH_VOID_TOO_LATE}.`,
  [PROBLEM.DEATH_VOID_PENDING]: "A correction of this death is already waiting for approval.",
  [PROBLEM.RECORD_SIGNED]: "The certificate is signed already. Amend it instead.",
  [PROBLEM.NOTE_VERSION_STALE]: "The certificate was amended on another screen just now. It has been read again: check it, then amend again.",
  [PROBLEM.REGISTRAR_REPORT_EXISTS]: "The registrar report is recorded already. The page has been read again.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This was already saved. The section has been read again.",
});

/** The words for a refused stay-end read or write. */
export function stayEndRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.LAMA_RELATIVE_REQUIRED) {
    const reason = err.problem?.reason ?? err.reason;
    return `${LAMA_RELATIVE_REQUIRED_TEXT[reason] ?? "A relative signs the LAMA form"}.`;
  }
  if (err.code === PROBLEM.STAY_END_TIME_INVALID) {
    const reason = err.problem?.reason ?? err.reason;
    return `${STAY_END_TIME_PROBLEM_TEXT[reason] ?? "That time is not allowed"}.`;
  }
  return STAY_END_WORDS[err.code] ?? dischargeRefusalText(err);
}
