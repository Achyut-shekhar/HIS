// The billing.discount approval kind (spec slice 10, M9). The billing executive's proposal is a billing_discount row
// (PENDING); the billing head approves or rejects it in Approvals (a second person: the database refuses maker =
// checker, and approving needs a re-authentication within 5 minutes).
//
// apply runs in the approving transaction (the engine has already set the request APPROVED, which the guard
// billing_discount_guard reads), after the visit is locked FOR UPDATE (as a payment does), and re-checks the charge:
// still unpaid, unreversed and, for a test, still ordered. Otherwise 409 and the decision rolls back (the request stays
// PENDING; the approver rejects it). A rejection or a withdrawal has no apply: onDecided moves the discount's status.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { chargeFacts, lockVisitOf } from "../../internal/charge-money.js";
import { aboveYourLimitMarks, checkLimit, withinLimitFor } from "../../internal/limits.js";
import { staleProblem, staleReason, toDiscount } from "./discounts.policy.js";
import * as repo from "./discounts.repo.js";
import { DISCOUNT_KIND, DISCOUNT_LOCK } from "./discounts.service.js";

async function loadRow(db, id) {
  const row = await repo.findRow(db, id);
  if (!row) throw new Error("billing.discount: no such discount"); // discounts are never deleted: a bug
  return row;
}

/** What the approver signs: the immutable facts of the proposal (plain JSON). */
async function payload(db, id) {
  const row = await loadRow(db, id);
  return { chargeId: row.chargeId, amountPaise: toDiscount(row).amountPaise, chargeAmountPaise: toDiscount(row).charge.amountPaise, reasonCode: row.reasonCode, note: row.note ?? null };
}

/** The detail GET /approvals/:id shows: the discount, the payable it leaves, and why it cannot be applied now (while PENDING). */
async function describe(db, request) {
  const row = await loadRow(db, request.subjectId);
  const discount = toDiscount(row);
  const charge = await chargeFacts(db, row.chargeId);
  return {
    discount,
    payablePaise: discount.charge.amountPaise - discount.amountPaise,
    stale: request.status === "PENDING" ? staleReason(charge) : null,
  };
}

const amountOf = async (db, r) => toDiscount(await loadRow(db, r.subjectId)).amountPaise;

/** For lists: blockedBy "charge_changed" when the line was paid, cancelled or reversed after the proposal; else "above_your_limit" for a viewer whose DISCOUNT limit is below it (slice 28). */
async function annotate(db, requests, { actor } = {}) {
  const stale = await repo.staleOf(db, requests.map((r) => r.subjectId));
  const above = await aboveYourLimitMarks(db, actor, LIMIT_SCOPE, requests, (r) => amountOf(db, r));
  return new Map(requests.map((r) => [r.id, { blockedBy: stale.has(r.subjectId) ? "charge_changed" : (above.get(r.id) ?? null) }]));
}

const LIMIT_SCOPE = "DISCOUNT";

/** Approve and reject both need the discount within the decider's limit (BL7). */
async function checkDecider(tx, request, actor) {
  await checkLimit(tx, actor.userId, LIMIT_SCOPE, await amountOf(tx, request));
}

/** Map<requestId, boolean>: false above the actor's limit (the decide buttons are hidden). */
function canDecideFor(db, requests, actor) {
  return withinLimitFor(db, actor.userId, LIMIT_SCOPE, requests, (r) => amountOf(db, r));
}

/** Approves the discount: re-checks the charge under the visit's lock, then PENDING -> APPROVED. Returns { discountId, payablePaise }. */
async function apply(tx, request) {
  const encounterId = await repo.encounterOf(tx, request.subjectId);
  if (!encounterId) throw new Error("billing.discount: no such discount"); // a bug
  await lockVisitOf(tx, encounterId); // before the discount row: the allocation guard locks it after the visit
  const d = await repo.lockDiscount(tx, request.subjectId);
  if (!d) throw new Error("billing.discount: no such discount");
  if (d.status !== "PENDING") throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This discount has already been decided", { status: d.status });
  const charge = await chargeFacts(tx, d.chargeId);
  const stale = staleReason(charge);
  if (stale) throw staleProblem(stale, charge);
  if ((await repo.setStatus(tx, { id: d.id, status: "APPROVED" })) !== 1) throw new Error("billing.discount: the locked discount did not change");
  return { discountId: d.id, payablePaise: charge.amountPaise - d.amountPaise };
}

/** A rejection or a withdrawal: the discount follows the request (the guard checks they agree). */
async function onDecided(tx, request, { action }) {
  const changed = await repo.setStatus(tx, { id: request.subjectId, status: action === "reject" ? "REJECTED" : "WITHDRAWN" });
  if (changed !== 1) throw new Error("billing.discount: the decided discount was not pending"); // the request was pending: a bug
}

/** The kind createBillingModule registers. */
export const discountKind = Object.freeze({
  kind: DISCOUNT_KIND,
  title: "Discount",
  approvePermission: "billing.discount.approve",
  readPermission: "billing.discount.read",
  lockName: DISCOUNT_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  checkDecider,
  canDecideFor,
  apply,
  onDecided,
});
