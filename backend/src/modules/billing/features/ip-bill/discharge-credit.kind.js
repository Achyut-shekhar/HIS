// The billing.discharge_credit approval kind (slice 24, D7, DC4 and DC15). The billing desk's proposal is an ip_discharge_credit row (PENDING) for the
// amount due on the admission's current final bill; the billing head or the medical superintendent approves or rejects it in Approvals (a second person:
// the database refuses maker = checker, and approving needs a re-authentication within 5 minutes). It stands in for the insurer's final approval until the
// insurance slice.
//
// apply runs in the approving transaction (the engine has already set the request APPROVED, which the guard ip_discharge_credit_guard reads), after the
// admission and its encounter are locked FOR UPDATE (as a settlement and a new final bill lock them), and re-checks that the credit is still bound to the
// LIVE final bill and that bill is current. Otherwise 409 and the decision rolls back (the request stays PENDING; the approver rejects it). A superseded
// bill voids the credit: it no longer counts, and the screen says Void. A rejection or a withdrawal has no apply: onDecided moves the credit's status.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import * as repo from "./ip-bill.repo.js";
import { DISCHARGE_CREDIT_KIND, DISCHARGE_CREDIT_LOCK } from "./ip-settlement.service.js";

async function loadCredit(db, id) {
  const credit = await repo.creditById(db, id);
  if (!credit) throw new Error("billing.discharge_credit: no such credit"); // credits are never deleted: a bug
  return credit;
}

/** What the approver signs: the immutable facts of the proposal (plain JSON). */
async function payload(db, id) {
  const c = await loadCredit(db, id);
  return { finalBillId: c.finalBillId, amountPaise: c.amountPaise, reason: c.reason, payerReference: c.payerReference, note: c.note };
}

/** The detail GET /approvals/:id shows: the patient, IP number, payer, bill number, amount, reason and the reference or note. `stale` says why it cannot be approved now. */
async function describe(db, request) {
  const c = await loadCredit(db, request.subjectId);
  const stale = request.status === "PENDING" ? staleReason(c) : null;
  const context = await repo.creditContext(db, c.id);
  return {
    credit: {
      ...context,
      id: c.id,
      status: c.finalBill.status === "SUPERSEDED" && (c.status === "PENDING" || c.status === "APPROVED") ? "VOID" : c.status,
      amountPaise: c.amountPaise,
      reason: c.reason,
      payerReference: c.payerReference,
      note: c.note,
      finalBill: { id: c.finalBill.id, number: c.finalBill.number, current: c.finalBill.current },
      proposedBy: c.proposedBy,
    },
    stale,
  };
}

/** Why the credit cannot be approved now: "bill_superseded" or "bill_not_current", or null. */
const staleReason = (c) => (c.finalBill.status !== "LIVE" ? "bill_superseded" : c.finalBill.current !== true ? "bill_not_current" : null);

/** For lists: blockedBy "bill_changed" once the final bill was made again or charges were posted after it. */
async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const c = await repo.creditById(db, r.subjectId);
    out.set(r.id, { blockedBy: c && staleReason(c) ? "bill_changed" : null });
  }
  return out;
}

/** Approves the credit: re-checks the bill under the admission's lock, then PENDING -> APPROVED. Returns { creditId, amountPaise }. */
async function apply(tx, request) {
  const admissionId = await repo.admissionOfCredit(tx, request.subjectId);
  if (!admissionId) throw new Error("billing.discharge_credit: no such credit"); // a bug
  const adm = await repo.lockAdmission(tx, admissionId); // the admission, then its encounter, before the credit row
  const credit = await repo.lockCredit(tx, request.subjectId);
  if (!credit) throw new Error("billing.discharge_credit: no such credit");
  if (credit.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This discharge credit has already been decided", { status: credit.status });
  const live = await repo.lockLiveFinal(tx, adm.id);
  if (!adm.billable || !live || live.id !== credit.finalBillId || !live.current) {
    throw new HttpProblem(409, PROBLEM.BILL_NOT_CURRENT, "The final bill was made again or charges were posted after it: reject this credit and propose it again");
  }
  const money = await repo.moneyRow(tx, adm.id, adm.encounterId);
  if (money.balancePaise + credit.amountPaise !== 0) {
    throw new HttpProblem(409, PROBLEM.BILL_NOT_CURRENT, "The amount due changed after this credit was proposed: reject it and propose it again");
  }
  if ((await repo.setCreditStatus(tx, { id: credit.id, status: "APPROVED" })) !== 1) throw new Error("billing.discharge_credit: the locked credit did not change");
  return { creditId: credit.id, amountPaise: credit.amountPaise };
}

/** A rejection or a withdrawal: the credit follows the request (the guard checks they agree). */
async function onDecided(tx, request, { action }) {
  const changed = await repo.setCreditStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" });
  if (changed !== 1) throw new Error("billing.discharge_credit: the decided credit was not pending"); // the request was pending: a bug
}

/** The kind createBillingModule registers. */
export const dischargeCreditKind = Object.freeze({
  kind: DISCHARGE_CREDIT_KIND,
  title: "Discharge credit",
  approvePermission: "billing.discharge_credit.approve",
  readPermission: "billing.ip_bill.read",
  lockName: DISCHARGE_CREDIT_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
