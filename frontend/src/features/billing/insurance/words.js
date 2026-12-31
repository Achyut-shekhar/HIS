// What the insurance screens say about a refused write or read, in plain words. A code without words falls back to the billing words and then
// to the generic message. Nothing here shows a policy number or an ID.
import { STEP_TIME_PROBLEM_TEXT } from "@his/shared/insurance-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { formatRupees } from "../../../shared/Money.jsx";
import { EVENT_KIND_LABELS } from "@his/shared/insurance-rules";
import { ipBillRefusalText } from "../ip-bill/words.js";

const rupeesOf = (n) => (Number.isSafeInteger(n) && n >= 0 ? formatRupees(n) : null);

export const INSURANCE_WORDS = Object.freeze({
  [PROBLEM.CASE_CLOSED]: "This claim is closed or cancelled, so nothing more is recorded.",
  [PROBLEM.CONSENT_MISSING]: "The patient's consent to share records with the payer is not recorded. Save it under Eligibility first.",
  [PROBLEM.MEDICO_LEGAL_RELEASE_REQUIRED]: "This is a medico-legal stay. Documents go to the payer only with a release approved by the medical superintendent for the insurer. Ask medical records to request it in Releases.",
  [PROBLEM.RELEASE_NEEDS_MS]: "Only the medical superintendent may decide this release.",
  [PROBLEM.BILL_NOT_CURRENT]: "The final bill is not current. Make the final bill again, then record this step.",
  [PROBLEM.CLAIM_CLOSE_PENDING]: "A close with a write-off already waits for the billing head.",
  [PROBLEM.DISCHARGE_CREDIT_EXISTS]: "A discharge credit is proposed or approved for this final bill already.",
  [PROBLEM.CONFLICT]: "This claim was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.NOT_FOUND]: "This claim is not there any more.",
  [PROBLEM.FORBIDDEN]: "You do not have access to this. Ask IT if you need it.",
});

/** The words for a refused insurance write or read (null for no error). */
export function insuranceWords(err) {
  if (!err) return null;
  const p = err.problem ?? {};
  switch (err.code) {
    case PROBLEM.CASE_STEP_NOT_ALLOWED:
      return Array.isArray(p.allowed) && p.allowed.length > 0
        ? `That step does not follow the claim's status now. Allowed: ${p.allowed.map((k) => EVENT_KIND_LABELS[k] ?? k).join(", ")}. The screen has been read again.`
        : "That step does not follow the claim's status now. The screen has been read again.";
    case PROBLEM.CASE_STEP_TIME_INVALID:
      return STEP_TIME_PROBLEM_TEXT[p.reason] ?? "The time of the step is not allowed. Enter a time in the last 7 days, not in the future, and not before the admission.";
    case PROBLEM.PAYMENT_ABOVE_CREDIT: {
      const out = rupeesOf(p.outstandingPaise);
      return out ? `Payments and deductions cannot be more than the credit. Only ${out} is outstanding.` : "Payments and deductions cannot be more than the credit.";
    }
    case PROBLEM.CLAIM_NOT_CLOSABLE: {
      const out = rupeesOf(p.outstandingPaise);
      return out ? `This claim cannot be closed like this. ${out} is outstanding: propose the write-off of exactly that amount.` : "This claim cannot be closed like this.";
    }
    case PROBLEM.CREDIT_NOT_MATCHING_CASE: {
      const part = rupeesOf(p.payerPartPaise);
      const due = rupeesOf(p.duePaise);
      return part && due
        ? `The credit must equal both the payer's part (${part}) and the amount still due (${due}). Collect the patient's part first as a settlement, then propose again.`
        : "The credit must equal both the payer's part and the amount still due. Collect the patient's part first as a settlement.";
    }
    default:
      return INSURANCE_WORDS[err.code] ?? ipBillRefusalText(err) ?? describeError(err).message;
  }
}

export const STATUS_COLORS = Object.freeze({
  ELIGIBILITY: "gray",
  PREAUTH_SENT: "blue",
  QUERY: "orange",
  APPROVED: "green",
  DENIED: "red",
  ENHANCEMENT_SENT: "blue",
  FINAL_SENT: "blue",
  FINAL_APPROVED: "green",
  CLAIM_SUBMITTED: "indigo",
  SETTLED: "teal",
  CLOSED: "gray",
  CANCELLED: "gray",
});
export const WARNING_FLAGS = Object.freeze(["PREAUTH_LATE", "ENHANCEMENT_NEEDED", "UPLOAD_OVERDUE", "QUERY_OPEN", "DENIED"]);
