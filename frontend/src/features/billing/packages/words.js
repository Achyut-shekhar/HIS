// What the packages and payer screens say: the refusals of their writes in plain words, and the labels of what a package holds.
// A code without words here falls back to the generic message. Plain text only: no patient data.
import { PACKAGE_ATTACH_REFUSAL_TEXT, PAYER_CHANGE_REFUSAL_TEXT } from "@his/shared/package-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

const reasonOf = (err) => err?.problem?.reason ?? err?.reason;

/** A line to show after a refused proposal; the same words for the approval codes everywhere. */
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
    default:
      return null;
  }
}

/** The words for a refused payer change proposal (POST .../payer-change). */
export function payerChangeRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.PAYER_CHANGE_NOT_ALLOWED) return `${PAYER_CHANGE_REFUSAL_TEXT[reasonOf(err)] ?? "The payer cannot change now"}.`;
  if (err.code === PROBLEM.PAYER_CHANGE_PENDING) return "A payer change for this admission is already waiting for the billing head. Withdraw it from My requests, or wait for the decision.";
  return common(err) ?? describeError(err).message;
}

/** The words for a refused attach or remove proposal. */
export function packageProposalRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.PACKAGE_NOT_PRICED:
      return "The payer has no price for this package on the admission date. A package price for that payer has to be approved first. Cash prices are not used for packages.";
    case PROBLEM.PACKAGE_PENDING:
      return "A package change for this admission is already waiting for the billing head. Wait for the decision, or withdraw it from My requests.";
    case PROBLEM.PACKAGE_NOT_ALLOWED:
      return `${PACKAGE_ATTACH_REFUSAL_TEXT[reasonOf(err)] ?? "The package cannot change now"}.`;
    default:
      return common(err) ?? describeError(err).message;
  }
}

/** The words for a refused package master change proposal (a new package, version, price or deactivation). */
export function packageChangeRefusalText(err) {
  if (!err) return null;
  switch (err.code) {
    case PROBLEM.PACKAGE_CODE_EXISTS:
      return "That package code is already in use. Choose another code.";
    case PROBLEM.PACKAGE_PENDING:
      return "A change to this package is already waiting for the billing head. Wait for the decision, or withdraw it from My requests.";
    default:
      return common(err) ?? describeError(err).message;
  }
}

/** What a sent proposal means (it is decided in the Approvals inbox). */
export const PROPOSAL_SENT_TEXT = "Nothing changes until it is approved.";
