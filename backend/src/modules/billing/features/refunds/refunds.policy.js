// Refund rules (spec slice 10, M4, M5, M8), pure.
import { PROBLEM } from "@his/shared/problems";
import { formatPaise } from "@his/shared/money";
import { fromDbPaise } from "#platform/db/money.js";
import { HttpProblem, problems } from "#platform/http/problem.js";

const SUMMARY_NAME = 80;
/** The reason the refund of the deposit left over at discharge carries (slice 24): the server gives it, a person never picks it. */
export const DISCHARGE_EXCESS_REASON = "DISCHARGE_EXCESS";
const NOT_REFUNDABLE = "Only a paid test, or the paid fee of a visit closed as not seen, is refunded";

/** The refund of a paid cash line costs exactly what the receipt paid for it: never typed. */
export const refundAmount = (charge) => charge.paidPaise;

/**
 * The problem that stops a refund of `charge` (billing's chargeFacts), or null: already refunded
 * (409 already_refunded { refundId, status }), or not refundable (409 not_refundable): not a cash fee or test, not
 * paid, already reversed, a test no longer ordered, or the fee of a visit that was not closed as not seen.
 */
export function proposalProblem(charge) {
  if (charge.refund) {
    return new HttpProblem(409, PROBLEM.ALREADY_REFUNDED, "This line already has a refund", { refundId: charge.refund.id, status: charge.refund.status });
  }
  const refundable =
    charge.cash &&
    charge.entryType === "CHARGE" &&
    charge.receiptId !== null &&
    charge.paidPaise > 0 &&
    !charge.reversed &&
    ((charge.kind === "ORDER" && charge.itemStatus === "ORDERED") || (charge.kind === "CONSULTATION" && charge.visitStatus === "NOT_SEEN"));
  return refundable ? null : new HttpProblem(409, PROBLEM.NOT_REFUNDABLE, NOT_REFUNDABLE);
}

/**
 * The problem that stops the refund of deposit receipt `receipt` (refunds.repo depositReceiptFacts), or null: the admission is not
 * CANCELLED (409 deposit_not_allowed: the excess at discharge is refunded with the final bill, later), or the receipt has a live refund.
 */
export function depositProposalProblem(receipt, live) {
  if (receipt.admissionStatus !== "CANCELLED") {
    return new HttpProblem(409, PROBLEM.DEPOSIT_NOT_ALLOWED, "A deposit is refunded only when the admission was cancelled", { status: receipt.admissionStatus });
  }
  if (live) return new HttpProblem(409, PROBLEM.ALREADY_REFUNDED, "This deposit already has a refund", { refundId: live.id, status: live.status });
  return null;
}

/** The reason's field errors for a proposal: unknown or inactive reason, or a note the reason needs; null when fine. */
export function reasonProblem(reason, note) {
  if (!reason || !reason.active || reason.code === DISCHARGE_EXCESS_REASON) return problems.validation([{ field: "reasonCode", message: "Choose a reason" }]);
  if (reason.noteRequired && note === null) return problems.validation([{ field: "note", message: `Add a note when the reason is ${reason.name}` }]);
  return null;
}

/**
 * Why approving cannot go ahead now (the charge changed after the proposal), as a problem, or null. `refund` is the
 * locked row { receiptId, amountPaise }.
 */
export function applyProblem(charge, refund) {
  if (charge.reversed) return new HttpProblem(409, PROBLEM.INVALID_STATE, "The line was cancelled after this refund was proposed: reject it", { reason: "reversed" });
  if (charge.receiptId !== refund.receiptId || charge.paidPaise !== refund.amountPaise) return new HttpProblem(409, PROBLEM.NOT_REFUNDABLE, NOT_REFUNDABLE);
  if (charge.kind === "ORDER" && charge.itemStatus !== "ORDERED") return new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "The test was cancelled after this refund was proposed: reject it");
  if (charge.kind === "CONSULTATION" && charge.visitStatus !== "NOT_SEEN") return new HttpProblem(409, PROBLEM.NOT_REFUNDABLE, NOT_REFUNDABLE);
  return null;
}

/** The approval summary: no patient, no number of 10 digits. */
export const summariseRefund = ({ amountPaise, chargeName, reasonName }) =>
  `Refund of ₹${formatPaise(amountPaise)} for ${chargeName.slice(0, SUMMARY_NAME)} (${reasonName})`;

/** The reason the cancelled test records (cancel_reason: 3 to 200 characters). */
export const itemCancelReason = (reasonName) => `Refunded: ${reasonName}`.slice(0, 200);

/** RF-<financial year label>-<number, at least six digits>. */
export const refundNumber = (label, n) => `RF-${label}-${String(n).padStart(6, "0")}`;

const asKind = (sourceType) => (sourceType === "OPD_ORDER_ITEM" ? "ORDER" : "CONSULTATION");

/** A row of refunds.repo as the API shows it (Refund in shared/src/contracts/billing.js). */
export const toRefund = (r, userId = null) => ({
  id: r.id,
  version: r.version,
  status: r.status,
  amountPaise: fromDbPaise(r.amount),
  reason: { code: r.reasonCode, name: r.reasonName },
  note: r.note,
  createdAt: r.createdAt.toISOString(),
  proposedBy: { displayName: r.proposedByName },
  mine: userId !== null && r.proposedById === userId,
  approvalRequestId: r.approvalRequestId ?? null,
  finalBillId: r.finalBillId ?? null, // slice 24: the deposit left over at discharge is bound to the final bill
  // Slice 25: the receipt the refund draws on (a deposit or a settlement receipt) and who it is paid to (after a death, a named relative).
  receiptId: r.receiptId,
  receiptKind: r.receiptKind,
  payee: r.payeeName ? { name: r.payeeName, relation: r.payeeRelation } : null,
  // A refund of a whole deposit receipt (slice 16) has no charge: kind "DEPOSIT", charge null, depositReceipt set.
  kind: r.chargeId === null ? "DEPOSIT" : "CHARGE",
  charge: r.chargeId === null ? null : { id: r.chargeId, name: r.chargeName, kind: asKind(r.sourceType) },
  depositReceipt: r.chargeId === null ? { id: r.receiptId, number: r.receiptNo, admissionNo: r.admissionNo ?? null } : null,
  receipt: { id: r.receiptId, receiptNo: r.receiptNo },
  patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
  visit: { id: r.visitId, visitNo: r.visitNo, serviceDate: r.serviceDate },
  refundNo: r.refundNo ?? null,
  mode: r.mode ?? null,
  reference: r.reference ?? null,
  paidAt: r.paidAt ? r.paidAt.toISOString() : null,
  paidBy: r.paidByName ? { displayName: r.paidByName } : null,
  counterName: r.counterName ?? null,
});
