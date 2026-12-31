// Discounts (spec slice 10, M1, M2, M9): the billing executive proposes a discount on an unpaid cash fee or test; the
// billing head approves it in Approvals (kind billing.discount); the cashier then collects the payable amount.
//
// Lock order: the Idempotency-Key, the visit FOR UPDATE (payments and cancellations of the visit take it too), then
// the discount row. Approving (apply) and the rest of the engine's decision take the kind's lock and the request row
// before the visit, as everywhere in approvals.
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems, uniqueViolationFields } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { chargeFacts, lockVisitOf } from "../../internal/charge-money.js";
import { decodeCursor, encodeCursor } from "../../internal/cursor.js";
import { proposalProblem, reasonProblem, summariseDiscount, toDiscount } from "./discounts.policy.js";
import * as repo from "./discounts.repo.js";

/** The approval kind, the Idempotency-Key scope of the proposal, and the kind's lock. */
export const DISCOUNT_KIND = repo.KIND;
export const DISCOUNT_SCOPE = "billing.discount_propose";
export const DISCOUNT_LOCK = "billing.discount";
/** Rows per page of POST /billing/discounts/search. */
export const DISCOUNTS_PAGE = 50;

const LOCK_TIMEOUT = "3s";

/** GET /billing/discount-reasons: the active reasons. */
export async function discountReasons(db) {
  return { reasons: await repo.activeReasons(db) };
}

/**
 * POST /billing/discounts: { status, resourceId, replayed, discount, approvalRequest }. 404 no charge; 409
 * discount_pending { discountId }, already_paid { receiptId }, item_cancelled, invalid_state { reason }; 422
 * discount_too_large { chargeAmountPaise }, validation_failed (a panel's or a medicine's charge, a bad reason or note).
 */
export async function proposeDiscount({ prisma, ctx, idem, approvals, actor, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const seen = await chargeFacts(tx, body.chargeId);
      if (!seen) throw problems.notFound();
      await lockVisitOf(tx, seen.encounterId);
      const charge = await chargeFacts(tx, body.chargeId); // again, under the visit's lock
      const reason = await repo.reasonByCode(tx, body.reasonCode);
      const problem = reasonProblem(reason, body.note) ?? proposalProblem(charge, body);
      if (problem) throw problem;
      let id;
      try {
        id = await repo.insertDiscount(tx, { chargeId: charge.id, amountPaise: body.amountPaise, reasonCode: body.reasonCode, note: body.note });
      } catch (e) {
        // A twin proposal that slipped past the visit lock: the partial unique index says so.
        if (uniqueViolationFields(e)?.includes("charge_id")) {
          throw new HttpProblem(409, PROBLEM.DISCOUNT_PENDING, "A discount on this line already exists", { discountId: null });
        }
        throw e;
      }
      await approvals.requestApproval(tx, {
        kind: DISCOUNT_KIND,
        subjectId: id,
        summary: summariseDiscount({ amountPaise: body.amountPaise, chargeName: charge.name, reasonName: reason.name }),
      });
      return { status: 201, resourceId: id };
    });
  });
  return { ...out, ...(await discountAnswer({ prisma, approvals, actor, id: out.resourceId, today })) };
}

/** { discount, approvalRequest } of discount `id`. */
async function discountAnswer({ prisma, approvals, actor, id, today }) {
  const row = await repo.findRow(prisma, id);
  if (!row) throw new Error("discountAnswer: a recorded discount cannot be read back"); // never deleted: a bug
  const requestId = row.approvalRequestId;
  return { discount: toDiscount(row, actor.userId), approvalRequest: requestId ? await approvals.getSummary(prisma, actor, requestId, { today }) : null };
}

/**
 * POST /billing/discounts/:id/withdraw: the proposer takes back a PENDING discount (through the approvals engine,
 * which records the withdrawal and calls the kind's onDecided). 404 no discount; 403 not the proposer; 409
 * conflict (stale version), approval_already_decided.
 */
export async function withdrawDiscount({ prisma, approvals, auth, actor, id, body, now, ip, requestId }) {
  const row = await repo.findRow(prisma, id);
  if (!row) throw problems.notFound();
  if (row.status !== "PENDING") {
    throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This discount has already been decided", { status: row.status });
  }
  if (row.version !== body.version) throw problems.conflict();
  await approvals.decide({ prisma, auth, actor, id: row.approvalRequestId, action: "withdraw", note: null, expectedPayloadHash: null, now, ip, requestId });
  const after = await repo.findRow(prisma, id);
  return { discount: toDiscount(after, actor.userId) };
}

/** POST /billing/discounts/search: { discounts, totals: { byReason, count, amountPaise }, nextCursor }. */
export async function searchDiscounts({ prisma, body, userId = null }) {
  let after = null;
  if (body.cursor !== undefined) {
    after = decodeCursor(body.cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const rows = await repo.searchRows(prisma, { from: body.from, to: body.to, after, limit: DISCOUNTS_PAGE + 1 });
  const shown = rows.slice(0, DISCOUNTS_PAGE);
  const byReason = await repo.totalsByReason(prisma, { from: body.from, to: body.to });
  return {
    discounts: shown.map((r) => toDiscount(r, userId)),
    totals: {
      byReason,
      count: byReason.reduce((n, r) => n + r.count, 0),
      amountPaise: byReason.reduce((n, r) => n + r.amountPaise, 0),
    },
    nextCursor: rows.length > DISCOUNTS_PAGE ? encodeCursor(shown.at(-1).createdText, shown.at(-1).id) : null,
  };
}
