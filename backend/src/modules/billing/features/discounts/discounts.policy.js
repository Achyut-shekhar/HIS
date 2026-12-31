// Discount rules (spec slice 10, M1, M2, M6), pure: whether a charge may be discounted, the discount as the API
// shows it, and the approval summary.
import { PROBLEM } from "@his/shared/problems";
import { formatPaise } from "@his/shared/money";
import { fromDbPaise } from "#platform/db/money.js";
import { HttpProblem, problems } from "#platform/http/problem.js";

/** At most this many characters of a service name go into an approval summary (which holds 200 in all). */
const SUMMARY_NAME = 80;

/**
 * The problem that stops a discount of `amountPaise` on `charge` (billing's chargeFacts), or null. First failure wins:
 * a panel's or a medicine's charge (422 on chargeId), a reversed or paid charge, a cancelled test, a live discount,
 * an amount above the charge.
 */
export function proposalProblem(charge, { amountPaise }) {
  if (!charge.cash || charge.entryType !== "CHARGE" || charge.kind === "MEDICINE") {
    return problems.validation([{ field: "chargeId", message: "A discount is given only on the cash fee of a visit or on a test" }]);
  }
  if (charge.encounterType === "IPD") {
    return problems.validation([{ field: "chargeId", message: "A discount is not given on an inpatient's charge" }]);
  }
  if (charge.reversed) {
    return new HttpProblem(409, PROBLEM.INVALID_STATE, "This line is cancelled, so it cannot be discounted", { reason: "reversed" });
  }
  if (charge.receiptId !== null) {
    return new HttpProblem(409, PROBLEM.ALREADY_PAID, "This line is already paid: a discount is given before payment", { receiptId: charge.receiptId });
  }
  if (charge.kind === "ORDER" && charge.itemStatus !== "ORDERED") {
    return new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "This test is cancelled, so it cannot be discounted");
  }
  if (charge.discount?.status === "PENDING") {
    return new HttpProblem(409, PROBLEM.DISCOUNT_PENDING, "A discount on this line already awaits approval", { discountId: charge.discount.id });
  }
  if (charge.discount?.status === "APPROVED") {
    return new HttpProblem(409, PROBLEM.INVALID_STATE, "This line already has an approved discount", { reason: "discount_approved" });
  }
  if (amountPaise > charge.amountPaise) {
    return new HttpProblem(422, PROBLEM.DISCOUNT_TOO_LARGE, "A discount is at most the line's amount", { chargeAmountPaise: charge.amountPaise });
  }
  return null;
}

/** The reason's field errors for a proposal: unknown or inactive reason, or a note the reason needs; null when fine. */
export function reasonProblem(reason, note) {
  if (!reason || !reason.active) return problems.validation([{ field: "reasonCode", message: "Choose a reason" }]);
  if (reason.noteRequired && note === null) return problems.validation([{ field: "note", message: `Add a note when the reason is ${reason.name}` }]);
  return null;
}

const asKind = (sourceType) => (sourceType === "OPD_ORDER_ITEM" ? "ORDER" : "CONSULTATION");

/** The approval summary: no patient, no number of 10 digits. */
export const summariseDiscount = ({ amountPaise, chargeName, reasonName }) =>
  `Discount of \u20B9${formatPaise(amountPaise)} on ${chargeName.slice(0, SUMMARY_NAME)} (${reasonName})`;

/** A row of discounts.repo as the API shows it (Discount in shared/src/contracts/billing.js). */
/** `userId`: who is looking, so `mine` says whether they proposed it (only the proposer can withdraw). */
export const toDiscount = (r, userId = null) => ({
  id: r.id,
  version: r.version,
  status: r.status,
  amountPaise: fromDbPaise(r.amount),
  reason: { code: r.reasonCode, name: r.reasonName },
  note: r.note,
  createdAt: r.createdAt.toISOString(),
  proposedBy: { displayName: r.proposedByName },
  mine: userId !== null && r.proposedById === userId,
  decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
  decidedBy: r.decidedByName ? { displayName: r.decidedByName } : null,
  approvalRequestId: r.approvalRequestId ?? null,
  charge: { id: r.chargeId, name: r.chargeName, kind: asKind(r.sourceType), amountPaise: fromDbPaise(r.chargeAmount) },
  patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
  visit: { id: r.visitId, visitNo: r.visitNo, serviceDate: r.serviceDate },
});

/**
 * Why an approval cannot apply now (the charge changed after the proposal), or null: "paid" (a receipt paid it),
 * "reversed" (the visit was cancelled, or the test), "cancelled" (the test was cancelled).
 */
export function staleReason(charge) {
  if (charge.reversed) return "reversed";
  if (charge.receiptId !== null) return "paid";
  if (charge.kind === "ORDER" && charge.itemStatus !== "ORDERED") return "cancelled";
  return null;
}

/** The 409 for a stale reason, as the approval of a discount (or a refund proposal) answers it. */
export function staleProblem(reason, charge, what = "discount") {
  if (reason === "paid") return new HttpProblem(409, PROBLEM.ALREADY_PAID, `The line was paid after this ${what} was proposed: reject it`, { receiptId: charge.receiptId });
  if (reason === "cancelled") return new HttpProblem(409, PROBLEM.ITEM_CANCELLED, `The test was cancelled after this ${what} was proposed: reject it`);
  return new HttpProblem(409, PROBLEM.INVALID_STATE, `The line was cancelled after this ${what} was proposed: reject it`, { reason: "reversed" });
}
