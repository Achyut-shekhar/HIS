// What the approval limit screens, the concession screens and the approvals badge say (slice 28): the refusals in plain words, keyed by the problem
// code. Plain text only: no patient data. A code without words here falls back to the generic message.
import { CONCESSION_REFUSAL_TEXT, LIMIT_CHANGE_PROBLEM_TEXT, LIMIT_SCOPE_LABELS } from "@his/shared/billing-control-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { formatRupees } from "../../../shared/Money.jsx";

export const scopeLabel = (scope) => LIMIT_SCOPE_LABELS[scope] ?? "Unknown";
export const NO_LIMIT_TEXT = "No limit";

function common(err) {
  switch (err.code) {
    case PROBLEM.APPROVAL_ALREADY_DECIDED:
      return "That request was already decided.";
    case PROBLEM.CONFLICT:
      return "This changed on another screen just now. It has been read again: check it, then try again.";
    case PROBLEM.NOT_FOUND:
      return "This is not there any more. The screen has been read again.";
    case PROBLEM.FORBIDDEN:
      return "You do not have access to do this. Ask IT if you need it.";
    case PROBLEM.REAUTH_REQUIRED:
      return "Not done: your password was not confirmed.";
    default:
      return null;
  }
}

/** The words for a refused limit change proposal (POST /billing/approval-limit-changes). */
export function limitChangeRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.APPROVAL_LIMIT_CHANGE_PENDING:
      return "A change for this role and kind is already waiting for the medical superintendent. Wait for the decision, or withdraw it from My requests.";
    case PROBLEM.APPROVAL_LIMIT_UNCHANGED:
      return `${LIMIT_CHANGE_PROBLEM_TEXT.SAME_LIMIT}. Enter a different limit.`;
    case PROBLEM.NOT_FOUND:
      return "There is no such role. Check the role code.";
    default:
      return common(err) ?? describeError(err).message;
  }
}

/** The words for a refused settings change (PUT /billing/settings). */
export function settingsRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.CONFLICT) return "The setting was changed on another screen just now. It has been read again: check it, then save again.";
  return common(err) ?? describeError(err).message;
}

/** The words for a refused concession write (propose or withdraw). */
export function concessionRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.CONCESSION_NOT_ALLOWED: {
      const reason = err.problem?.reason ?? err.reason;
      const base = `${CONCESSION_REFUSAL_TEXT[reason] ?? "A concession cannot be proposed now"}.`;
      const max = err.problem?.maxPaise;
      return Number.isSafeInteger(max) && max > 0 && (reason === "MORE_THAN_OWED" || reason === "MORE_THAN_PATIENT_PART") ? `${base} The most is ${formatRupees(max)}.` : base;
    }
    case PROBLEM.CONCESSION_PENDING:
      return "A concession for this admission is already waiting for approval. Wait for the decision, or withdraw it first.";
    case PROBLEM.CONFLICT:
      return "This changed on another screen just now (it may be decided). It has been read again.";
    default:
      return common(err) ?? describeError(err).message;
  }
}

/**
 * Kind-level outcome words for a decision refused above the decider's limit (403 above_approval_limit): wired into the three limited kinds
 * (billing.discount, billing.ip_concession, billing.claim_close) in app/approval-kinds.js. Approve and reject are both refused above the limit.
 */
export const LIMIT_OUTCOME_WORDS = Object.freeze({
  [PROBLEM.ABOVE_APPROVAL_LIMIT]: (problem) => {
    const limit = Number.isSafeInteger(problem?.limitPaise) ? problem.limitPaise : null;
    const amount = Number.isSafeInteger(problem?.amountPaise) ? problem.amountPaise : null;
    const figures = limit !== null && amount !== null ? ` This request is for ${formatRupees(amount)}; your limit is ${formatRupees(limit)}.` : "";
    return { message: `This is above your approval limit, so you can neither approve nor reject it. The medical superintendent decides.${figures}`, offerReject: false };
  },
});
