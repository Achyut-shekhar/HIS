// What the inpatient bill screens say: the refusals of its writes, in plain words. A code without words here falls back to the
// billing words (cashier session, idempotency, forbidden) and then to the generic message.
import { GATE_PASS_REFUSAL_TEXT } from "@his/shared/contracts/discharge";
import { REFUND_PAYEE_REQUIRED_TEXT } from "@his/shared/contracts/stay-ends";
import { PROBLEM } from "@his/shared/problems";
import { formatRupees } from "../../../shared/Money.jsx";
import { adjustmentRefusalText, depositRefusalText } from "../words.js";

export const IP_BILL_WORDS = Object.freeze({
  [PROBLEM.FINAL_BILL_BLOCKED]: "The final bill cannot be made yet:",
  [PROBLEM.GATE_PASS_BLOCKED]: "The gate pass cannot be issued yet:",
  [PROBLEM.BILL_NOT_CURRENT]: "Charges were posted after this final bill, so it is no longer current. Make the final bill again.",
  [PROBLEM.FINAL_BILL_EXISTS]: "A current final bill exists already. The screen has been read again.",
  [PROBLEM.SETTLEMENT_NOT_ALLOWED]: "A settlement cannot be taken now: there is no current final bill, nothing is due, or the gate pass is issued.",
  [PROBLEM.NO_CREDIT_TO_REFUND]: "There is no money left to refund on this final bill, or the refund is requested already.",
  [PROBLEM.DISCHARGE_CREDIT_EXISTS]: "A discharge credit is proposed or approved for this final bill already.",
  [PROBLEM.REFUND_PAYEE_REQUIRED]: `${REFUND_PAYEE_REQUIRED_TEXT}.`,
  [PROBLEM.NOTHING_DUE]: "Nothing is due on this final bill, so no credit is needed.",
  [PROBLEM.GATE_PASS_EXISTS]: "A gate pass is issued already, so this can no longer change.",
  [PROBLEM.ADMISSION_NOT_IN_WARD]: "The patient is not in the ward (not received yet, cancelled, or the stay has ended), so this cannot be done.",
  [PROBLEM.CONFLICT]: "This was changed on another screen just now. It has been read again: check it, then try again.",
  [PROBLEM.NOT_FOUND]: "This admission or bill is not there any more.",
  [PROBLEM.CREDIT_NOT_MATCHING_CASE]: "This admission has an insurance claim. Propose Payer will pay from the Insurance claim card above, once the patient's part is collected.",
});

/** The words for a refused inpatient-bill write or read. */
export function ipBillRefusalText(err) {
  if (!err) return null;
  if (err.code === PROBLEM.SETTLEMENT_EXCEEDS_DUE) {
    const due = err.problem?.duePaise;
    return Number.isSafeInteger(due) && due >= 0 ? `The amount is more than the amount due (${formatRupees(due)}).` : "The amount is more than the amount due.";
  }
  if (err.code === PROBLEM.SETTLEMENT_NOT_ALLOWED && (err.problem?.reason ?? err.reason) === "CREDIT_LIVE") {
    return "A discharge credit is proposed or approved for this final bill. Take the settlement only after the credit is rejected, or let the credit cover what is due.";
  }
  if (err.code === PROBLEM.GATE_PASS_MISMATCH) return GATE_PASS_REFUSAL_TEXT[err.problem?.reason ?? err.reason] ?? "This gate pass cannot be used.";
  return IP_BILL_WORDS[err.code] ?? depositRefusalText(err) ?? adjustmentRefusalText(err);
}

/** The reasons a blocked problem carries (final_bill_blocked, gate_pass_blocked): [{ code, text }]. */
export function blockedReasons(err) {
  const list = err?.problem?.reasons;
  return Array.isArray(list) ? list.filter((r) => r && typeof r.text === "string") : [];
}

export const BILL_LINE_KIND_WORDS = Object.freeze({ CHARGE: "", REVERSAL: "Reversal", CREDIT: "Medicine return credit" });
export const REFUND_ROW_STATUS_WORDS = Object.freeze({ PENDING: "Waiting for approval", APPROVED: "Approved, to be paid", PAID: "Paid", REJECTED: "Rejected", WITHDRAWN: "Withdrawn" });
export const refundRowStatusWords = (s) => REFUND_ROW_STATUS_WORDS[s] ?? "Unknown";
