// The billing.refund approval kind (spec slice 10, M5, M9). The billing executive's proposal is a billing_refund row
// (PENDING); the billing head approves or rejects it in Approvals (a second person; approving needs a re-authentication
// within 5 minutes).
//
// apply runs in the approving transaction (the engine has already set the request APPROVED, which the guard
// billing_refund_guard reads), after the visit is locked FOR UPDATE (as a payment does), and re-checks the charge:
// still paid by the same receipt for the same amount, unreversed, a test still ordered, a fee still of a visit closed as
// not seen. Then PENDING -> APPROVED, the test is cancelled (an ordered test) and the charge reversed, all in one
// transaction (the deferred trigger billing_refund_applied checks it at commit). A rejection or a withdrawal has no
// apply: onDecided moves the refund's status. Paying is the cashier's, later.
import { HttpProblem } from "#platform/http/problem.js";
import { PROBLEM } from "@his/shared/problems";
import { chargeFacts, lockVisitOf } from "../../internal/charge-money.js";
import { reverseCharge } from "../charges/charges.service.js";
import { applyProblem, itemCancelReason, toRefund } from "./refunds.policy.js";
import * as repo from "./refunds.repo.js";
import { REFUND_KIND, REFUND_LOCK } from "./refunds.service.js";

async function loadRow(db, id) {
  const row = await repo.findRow(db, id);
  if (!row) throw new Error("billing.refund: no such refund"); // refunds are never deleted: a bug
  return row;
}

/** What the approver signs: the immutable facts of the proposal (plain JSON). */
async function payload(db, id) {
  const row = await loadRow(db, id);
  const refund = toRefund(row);
  return { chargeId: row.chargeId, receiptId: row.receiptId, amountPaise: refund.amountPaise, reasonCode: row.reasonCode, note: row.note ?? null, ...(row.finalBillId ? { finalBillId: row.finalBillId } : {}) };
}

/** The detail GET /approvals/:id shows: the refund, and why it cannot be applied now (while PENDING). */
async function describe(db, request) {
  const row = await loadRow(db, request.subjectId);
  const stale = request.status === "PENDING" ? (await repo.staleOf(db, [row.id])).get(row.id) ?? null : null;
  const refund = toRefund(row);
  if (row.finalBillId) refund.finalBill = await repo.finalBillNumber(db, row.finalBillId);
  return { refund, stale };
}

/** For lists: blockedBy "charge_changed" when the line was cancelled or reversed after the proposal. */
async function annotate(db, requests) {
  const stale = await repo.staleOf(db, requests.map((r) => r.subjectId));
  return new Map(requests.map((r) => [r.id, { blockedBy: stale.has(r.subjectId) ? "charge_changed" : null }]));
}

/** Approves the refund. Returns { refundId, amountPaise }. */
async function apply(tx, request) {
  const encounterId = await repo.encounterOf(tx, request.subjectId);
  if (!encounterId) throw new Error("billing.refund: no such refund"); // a bug
  await lockVisitOf(tx, encounterId);
  const refund = await repo.lockRefund(tx, request.subjectId);
  if (!refund) throw new Error("billing.refund: no such refund");
  if (refund.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This refund has already been decided", { status: refund.status });
  if (refund.chargeId === null) {
    // The refund of a whole deposit receipt (slice 16): nothing is reversed; the admission must still be cancelled and the amount the receipt's.
    const deposit = refund.finalBillId !== null ? await repo.refundableReceiptFacts(tx, refund.receiptId) : await repo.depositReceiptFacts(tx, refund.receiptId);
    if (refund.finalBillId !== null) {
      // The credit left over at the end of the stay (slices 24 and 25): a part of a deposit or settlement receipt, on the current final bill, for a patient still in the ward or just gone.
      const bill = await repo.finalBillState(tx, refund.finalBillId);
      if (!deposit || (deposit.admissionStatus !== "IN_WARD" && deposit.admissionStatus !== "ENDED") || refund.amountPaise > deposit.amountPaise) {
        throw new HttpProblem(409, PROBLEM.NOT_REFUNDABLE, "This refund is not of the deposit left over after the final bill");
      }
      if (!bill || bill.status !== "LIVE" || bill.current !== true) {
        throw new HttpProblem(409, PROBLEM.BILL_NOT_CURRENT, "The final bill is no longer current: reject this refund and request it again");
      }
    } else if (!deposit || deposit.admissionStatus !== "CANCELLED" || deposit.amountPaise !== refund.amountPaise) {
      throw new HttpProblem(409, PROBLEM.NOT_REFUNDABLE, "Only the whole deposit of a cancelled admission is refunded");
    }
    if (refund.finalBillId !== null) {
      // After a death the refund is paid to a named relative; a refund requested while the patient was alive has none (slice 25, E8).
      const [noPayee] = await tx.$queryRaw`
        SELECT 1 FROM billing_refund f JOIN receipt r ON r.id = f.receipt_id JOIN admission a ON a.encounter_id = r.encounter_id
          JOIN ip_end_record e ON e.admission_id = a.id AND e.kind = 'DEATH' AND e.status IN ('RECORDED', 'ENDED')
         WHERE f.id = ${refund.id}::uuid AND f.payee_name IS NULL`;
      if (noPayee) throw new HttpProblem(409, PROBLEM.REFUND_PAYEE_REQUIRED, "After a death the refund is paid to a named relative: reject this refund and request it again with the payee");
    }
    if ((await repo.setStatus(tx, { id: refund.id, status: "APPROVED" })) !== 1) throw new Error("billing.refund: the locked refund did not change");
    return { refundId: refund.id, amountPaise: refund.amountPaise };
  }
  const charge = await chargeFacts(tx, refund.chargeId);
  const problem = applyProblem(charge, refund);
  if (problem) throw problem;
  if ((await repo.setStatus(tx, { id: refund.id, status: "APPROVED" })) !== 1) throw new Error("billing.refund: the locked refund did not change");
  if (charge.kind === "ORDER") {
    const reason = await repo.reasonByCode(tx, refund.reasonCode);
    if ((await repo.cancelItem(tx, { itemId: charge.sourceId, reason: itemCancelReason(reason.name) })) !== 1) {
      throw new Error("billing.refund: the ordered test was not cancelled"); // checked ORDERED under the visit's lock: a bug
    }
  }
  if (!(await reverseCharge(tx, { sourceType: charge.sourceType, sourceId: charge.sourceId }))) throw new Error("billing.refund: the charge was not reversed");
  return { refundId: refund.id, amountPaise: refund.amountPaise };
}

/** A rejection or a withdrawal: the refund follows the request (the guard checks they agree). */
async function onDecided(tx, request, { action }) {
  const changed = await repo.setStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" });
  if (changed !== 1) throw new Error("billing.refund: the decided refund was not pending"); // the request was pending: a bug
}

/** The kind createBillingModule registers. */
export const refundKind = Object.freeze({
  kind: REFUND_KIND,
  title: "Refund",
  approvePermission: "billing.refund.approve",
  readPermission: "billing.refund.read",
  lockName: REFUND_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
