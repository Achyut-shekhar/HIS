// Refunds (spec slice 10, M4, M5, M8, M9). The billing executive proposes a refund of a paid test, or of the paid fee
// of a visit closed as not seen; the billing head approves it in Approvals (kind billing.refund), which cancels the test
// and reverses the charge; the cashier then pays it out of their own open session of today (cash, or card or UPI with a
// reference) and prints the voucher. The amount is what the receipt paid for the line, never typed.
//
// Lock order: the Idempotency-Key, the visit FOR UPDATE (proposal), or: the Idempotency-Key, the cashier's session
// FOR SHARE, the refund row, (a final-bill refund: the admission, its encounter), the refund counter last (paying).
import { financialYearLabel } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems, uniqueViolationFields } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { chargeFacts, lockVisitOf } from "../../internal/charge-money.js";
import { decodeCursor, encodeCursor } from "../../internal/cursor.js";
import { sessionForPayment } from "../cashier-sessions/cashier-sessions.service.js";
import { DISCHARGE_EXCESS_REASON, depositProposalProblem, proposalProblem, reasonProblem, refundAmount, refundNumber, summariseRefund, toRefund } from "./refunds.policy.js";
import * as repo from "./refunds.repo.js";

/** The approval kind, the Idempotency-Key scopes, the kind's lock and the counter series of refund numbers. */
export const REFUND_KIND = repo.KIND;
export const REFUND_SCOPE = "billing.refund_propose";
export const REFUND_PAY_SCOPE = "billing.refund_pay";
export const REFUND_LOCK = "billing.refund";
export const REFUND_SERIES = "billing.refund";
/** Rows per page of the refund lists. */
export const REFUNDS_PAGE = 50;

const LOCK_TIMEOUT = "3s";

/** GET /billing/refund-reasons: the active reasons. */
export async function refundReasons(db) {
  return { reasons: await repo.activeReasons(db) };
}

const cursorOf = (cursor) => {
  if (cursor === undefined) return null;
  const after = decodeCursor(cursor);
  if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return after;
};

/**
 * The refund of a whole deposit receipt of a CANCELLED admission (slice 16), inside the proposal's transaction: the admission is read
 * FOR SHARE (a cancel in flight finishes first), the amount is the receipt's, the reason is checked as for any refund. 404 no deposit
 * receipt; 409 deposit_not_allowed (the admission is not cancelled), already_refunded { refundId, status }.
 */
async function proposeDepositRefund(tx, { body, approvals }) {
  const receipt = await repo.depositReceiptFacts(tx, body.depositReceiptId);
  if (!receipt) throw problems.notFound();
  const reason = await repo.reasonByCode(tx, body.reasonCode);
  const problem = reasonProblem(reason, body.note) ?? depositProposalProblem(receipt, await repo.liveDepositRefund(tx, receipt.id));
  if (problem) throw problem;
  let id;
  try {
    id = await repo.insertRefund(tx, { chargeId: null, receiptId: receipt.id, amountPaise: receipt.amountPaise, reasonCode: body.reasonCode, note: body.note });
  } catch (e) {
    // A twin proposal that slipped past the check: the partial unique index says so.
    if (uniqueViolationFields(e)?.includes("receipt_id")) {
      throw new HttpProblem(409, PROBLEM.ALREADY_REFUNDED, "This deposit already has a refund", { refundId: null, status: "PENDING" });
    }
    throw e;
  }
  await approvals.requestApproval(tx, {
    kind: REFUND_KIND,
    subjectId: id,
    summary: summariseRefund({ amountPaise: receipt.amountPaise, chargeName: "Advance deposit", reasonName: reason.name }),
  });
  return { status: 201, resourceId: id };
}

/**
 * POST /billing/refunds: { status, resourceId, replayed, refund, approvalRequest }. 404 no charge; 409
 * already_refunded { refundId, status }, not_refundable; 422 validation_failed (a bad reason or note).
 */
export async function proposeRefund({ prisma, ctx, idem, approvals, actor, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      if (body.depositReceiptId !== undefined) return proposeDepositRefund(tx, { body, approvals });
      const seen = await chargeFacts(tx, body.chargeId);
      if (!seen) throw problems.notFound();
      await lockVisitOf(tx, seen.encounterId);
      const charge = await chargeFacts(tx, body.chargeId); // again, under the visit's lock
      const reason = await repo.reasonByCode(tx, body.reasonCode);
      const problem = reasonProblem(reason, body.note) ?? proposalProblem(charge);
      if (problem) throw problem;
      let id;
      try {
        id = await repo.insertRefund(tx, {
          chargeId: charge.id,
          receiptId: charge.receiptId,
          amountPaise: refundAmount(charge),
          reasonCode: body.reasonCode,
          note: body.note,
        });
      } catch (e) {
        // A twin proposal that slipped past the visit lock: the partial unique index says so.
        if (uniqueViolationFields(e)?.includes("charge_id")) {
          throw new HttpProblem(409, PROBLEM.ALREADY_REFUNDED, "This line already has a refund", { refundId: null, status: "PENDING" });
        }
        throw e;
      }
      await approvals.requestApproval(tx, {
        kind: REFUND_KIND,
        subjectId: id,
        summary: summariseRefund({ amountPaise: refundAmount(charge), chargeName: charge.name, reasonName: reason.name }),
      });
      return { status: 201, resourceId: id };
    });
  });
  const row = await repo.findRow(prisma, out.resourceId);
  if (!row) throw new Error("proposeRefund: a recorded refund cannot be read back"); // never deleted: a bug
  const approvalRequest = row.approvalRequestId ? await approvals.getSummary(prisma, actor, row.approvalRequestId, { today }) : null;
  return { ...out, refund: toRefund(row, actor.userId), approvalRequest };
}

/**
 * POST /billing/refunds/:id/withdraw: the proposer takes back a PENDING refund (through the approvals engine). 404 no
 * refund; 403 not the proposer; 409 conflict (stale version), approval_already_decided.
 */
export async function withdrawRefund({ prisma, approvals, auth, actor, id, body, now, ip, requestId }) {
  const row = await repo.findRow(prisma, id);
  if (!row) throw problems.notFound();
  if (row.status !== "PENDING") {
    throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This refund has already been decided", { status: row.status });
  }
  if (row.version !== body.version) throw problems.conflict();
  await approvals.decide({ prisma, auth, actor, id: row.approvalRequestId, action: "withdraw", note: null, expectedPayloadHash: null, now, ip, requestId });
  return { refund: toRefund(await repo.findRow(prisma, id), actor.userId) };
}

/** GET /billing/refunds/to-pay: { refunds, nextCursor }: the approved refunds nobody has paid, oldest first. */
export async function refundsToPay({ prisma, cursor, userId = null }) {
  const rows = await repo.toPayRows(prisma, { after: cursorOf(cursor), limit: REFUNDS_PAGE + 1 });
  const shown = rows.slice(0, REFUNDS_PAGE);
  return { refunds: shown.map((r) => toRefund(r, userId)), nextCursor: rows.length > REFUNDS_PAGE ? encodeCursor(shown.at(-1).createdText, shown.at(-1).id) : null };
}

/**
 * POST /billing/refunds/:id/pay: { status, resourceId, replayed, refund }. The cashier pays an APPROVED refund out of
 * their own OPEN session of today. 404 no refund; 409 no_open_session, session_stale { sessionId, businessDate },
 * invalid_state { status } (not approved, or paid already), conflict (stale version). The database checks the
 * session, its day and the number against the counter again (billing_refund_guard).
 */
export async function payRefund({ prisma, ctx, idem, id, body, today }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const session = await sessionForPayment(tx, ctx.userId, today);
      const refund = await repo.lockRefund(tx, id);
      if (!refund) throw problems.notFound();
      if (refund.status !== "APPROVED") {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This refund is not waiting to be paid", { status: refund.status });
      }
      if (refund.version !== body.version) throw problems.conflict();
      if (refund.finalBillId) {
        // Charge writers hold the admission, then its encounter: wait for them, so the check below sees their charge.
        const [adm] = await tx.$queryRaw`SELECT a.encounter_id::text AS "encounterId" FROM admission a JOIN ip_bill b ON b.admission_id = a.id WHERE b.id = ${refund.finalBillId}::uuid FOR UPDATE OF a`;
        if (adm) await tx.$queryRaw`SELECT 1 FROM encounter WHERE id = ${adm.encounterId}::uuid FOR UPDATE`;
        const [b]= await tx.$queryRaw`SELECT EXISTS (SELECT 1 FROM ip_bill b WHERE b.id = ${refund.finalBillId}::uuid AND b.status = 'LIVE' AND ip_bill_is_current(b.id)) AS ok`;
        if (b.ok !== true) throw new HttpProblem(409, PROBLEM.BILL_NOT_CURRENT, "Charges were posted after the final bill this refund was approved on", { billId: refund.finalBillId });
        // After a death the refund is paid to a named relative; one approved while the patient was alive has none, so the cashier names them now (slice 25, E8).
        if (!refund.payeeName && body.payeeName === null) {
          const [d] = await tx.$queryRaw`SELECT EXISTS (SELECT 1 FROM ip_bill b JOIN ip_end_record e ON e.admission_id = b.admission_id AND e.kind = 'DEATH' AND e.status IN ('RECORDED', 'ENDED') WHERE b.id = ${refund.finalBillId}::uuid) AS dead`;
          if (d.dead === true) throw new HttpProblem(422, PROBLEM.REFUND_PAYEE_REQUIRED, "After a death the refund is paid to a named relative: enter the payee's name and relation");
        }
      }
      const label = financialYearLabel(today);
      const n = await nextInSeries(tx, { series: REFUND_SERIES, period: label }); // the counter last
      const changed = await repo.markPaid(tx, { id: refund.id, refundNo: refundNumber(label, n), sessionId: session.id, mode: body.mode, reference: body.reference, payeeName: refund.finalBillId ? body.payeeName : null, payeeRelation: refund.finalBillId ? body.payeeRelation : null });
      if (changed !== 1) throw new Error("payRefund: the locked refund did not change");
      return { status: 200, resourceId: refund.id };
    });
  });
  const row = await repo.findRow(prisma, out.resourceId);
  return { ...out, refund: toRefund(row, ctx.userId) };
}

/** GET /billing/refunds/:id: the voucher, logged as an access to the refund; 404 when there is none. */
export async function getRefund({ prisma, ctx, id }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await repo.findRow(tx, id);
    if (!row) throw problems.notFound();
    await recordAccess(tx, "billing_refund", row.id);
    return { refund: toRefund(row, ctx.userId) };
  });
}

/** POST /billing/refunds/search: { refunds, totals: { count, amountPaise }, nextCursor }. */
export async function searchRefunds({ prisma, body, userId = null }) {
  const rows = await repo.searchRows(prisma, { from: body.from, to: body.to, status: body.status, after: cursorOf(body.cursor), limit: REFUNDS_PAGE + 1 });
  const shown = rows.slice(0, REFUNDS_PAGE);
  return {
    refunds: shown.map((r) => toRefund(r, userId)),
    totals: await repo.paidTotals(prisma, { from: body.from, to: body.to }),
    nextCursor: rows.length > REFUNDS_PAGE ? encodeCursor(shown.at(-1).createdText, shown.at(-1).id) : null,
  };
}

// ---- For the inpatient bill (slice 24, 25): the refund of the credit left over at the end of the stay, written one row per deposit or settlement receipt used in the bill's own transaction
// (the approval request is the caller's), and read back as the refund answer.
/** Writes a PENDING refund of part of a deposit receipt, bound to the final bill, with the reason the server gives; its id. The database checks the bill, the amount and the receipt (HIS23). */
export const depositExcessRefundIn = (tx, { receiptId, amountPaise, note, finalBillId, payeeName = null, payeeRelation = null }) =>
  repo.insertRefund(tx, { chargeId: null, receiptId, amountPaise, reasonCode: DISCHARGE_EXCESS_REASON, note, finalBillId, payeeName, payeeRelation });
/** The refund as the API answers it (Refund, with approvalRequestId and finalBillId), or null. */
export async function refundAnswer(db, id, userId) {
  const row = await repo.findRow(db, id);
  return row ? toRefund(row, userId) : null;
}
