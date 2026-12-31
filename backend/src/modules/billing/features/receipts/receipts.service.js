// Receipts (spec slice 3, decisions S8 and S9). The amount is the server's:
// the visit's cash charges above zero that no receipt has paid. The client
// only states the amount its screen showed (expectedAmountPaise); any
// difference is 409 amount_changed with the amount now due, and nothing is
// written. Each charge is paid by one receipt (receipt_allocation.charge_id
// UNIQUE). Receipt numbers are gap-free per financial year (April-March, the
// app clock's hospital date): RC-2627-000001.
//
// For opd (through billing's index.js), in the payment's transaction, after
// opd has locked the visit FOR UPDATE and checked its state:
//   const { receiptId } = await collectFee(tx, { userId, visit: { id, patientId }, payment, today });
// Lock order inside: the cashier's session FOR SHARE, then the receipt
// counter (held to commit; opd takes the token counter after it).
import { financialYearLabel } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { sessionForPayment } from "../cashier-sessions/cashier-sessions.service.js";
import { lateFeeOfVisit, unpaidCashCharges, unpaidCashChargesOfSources } from "../charges/charges.service.js";
import * as repo from "./receipts.repo.js";

/** The counter series of receipt numbers; the period is the financial year label ("2627"). */
export const RECEIPT_SERIES = "billing.receipt";

/** RC-<financial year>-<number, at least six digits>. */
export const receiptNumber = (label, n) => `RC-${label}-${String(n).padStart(6, "0")}`;

/** 409 discount_pending when any of these charges has a discount awaiting approval (the cashier waits, or it is withdrawn). */
function assertNoPendingDiscount(charges) {
  const pending = charges.find((c) => c.discount?.status === "PENDING");
  if (pending) {
    throw new HttpProblem(409, PROBLEM.DISCOUNT_PENDING, "A discount on this line awaits approval: wait for it, or ask billing to withdraw it", {
      discountId: pending.discount.id,
    });
  }
}

/**
 * Takes the visit's fee in the acting user's open session of `today`: writes
 * the receipt and its allocations, each for the charge's payable amount (its amount less its approved discount).
 * Returns { receiptId, amountPaise }. When every charge's payable is 0 (a discount covers it all) there is
 * nothing to take: no session is needed, no receipt is made, and { receiptId: null, amountPaise: 0 } comes back
 * (opd then issues the token as usual). Throws 409 discount_pending { discountId }, no_open_session,
 * session_stale { sessionId, businessDate } or amount_changed { amountPaise }. The database (receipt_guard,
 * receipt_allocation_guard) checks the session's day, the visit's state, the payable and the number against the
 * counter again.
 */
export async function collectFee(tx, { userId, visit, payment, today }) {
  const charges = await unpaidCashCharges(tx, visit.id);
  if (charges.length === 0) throw new Error("collectFee: the visit has no unpaid cash charge"); // opd checked REGISTERED
  assertNoPendingDiscount(charges);
  const amountPaise = charges.reduce((sum, c) => sum + c.payablePaise, 0);
  if (amountPaise !== payment.expectedAmountPaise) {
    throw new HttpProblem(409, PROBLEM.AMOUNT_CHANGED, "The amount due is not the one on your screen; check it and collect again", { amountPaise });
  }
  if (amountPaise === 0) return { receiptId: null, amountPaise: 0 };
  const session = await sessionForPayment(tx, userId, today);
  const label = financialYearLabel(today);
  const n = await nextInSeries(tx, { series: RECEIPT_SERIES, period: label });
  const receiptId = await repo.insertReceipt(tx, {
    receiptNo: receiptNumber(label, n),
    cashierSessionId: session.id,
    patientId: visit.patientId,
    encounterId: visit.id,
    amountPaise,
    mode: payment.mode,
    reference: payment.reference,
  });
  await repo.insertAllocations(tx, receiptId, charges.filter((c) => c.payablePaise > 0));
  return { receiptId, amountPaise };
}

/**
 * Takes payment for the given order items (slice 5) in the acting user's open
 * session of `today`, after opd has locked the visit FOR UPDATE and checked
 * that each item is ORDERED, belongs to the visit and has an unpaid cash
 * charge above zero. One receipt, one allocation per charge. Returns
 * { receiptId, amountPaise }. 409 no_open_session, session_stale,
 * amount_changed { amountPaise }. Lock order as collectFee. The database
 * (receipt_guard, receipt_allocation_guard) checks the visit's state, the item
 * and the amounts again. `withLateFee` (slice 10b) adds the visit's late-priced consultation fee (a charge exception
 * priced after the visit left REGISTERED) to the same receipt; opd checked it is there.
 */
export async function collectCharges(tx, { userId, visit, sourceType, sourceIds, payment, today, withLateFee = false }) {
  const charges = await unpaidCashChargesOfSources(tx, visit.id, sourceType, sourceIds);
  if (charges.length !== sourceIds.length) {
    throw new Error("collectCharges: a named item has no unpaid cash charge"); // opd checked each item under the visit's lock
  }
  if (withLateFee) {
    const fee = await lateFeeOfVisit(tx, visit.id);
    if (!fee) throw new Error("collectCharges: the visit has no late-priced fee to collect"); // opd checked it under the visit's lock
    charges.push(fee);
  }
  if (charges.length === 0) throw new Error("collectCharges: nothing to collect");
  assertNoPendingDiscount(charges);
  if (charges.some((c) => c.payablePaise === 0)) {
    throw new Error("collectCharges: a named item has nothing payable"); // opd refuses an item a discount covers
  }
  const session = await sessionForPayment(tx, userId, today);
  const amountPaise = charges.reduce((sum, c) => sum + c.payablePaise, 0);
  if (amountPaise !== payment.expectedAmountPaise) {
    throw new HttpProblem(409, PROBLEM.AMOUNT_CHANGED, "The amount due is not the one on your screen; check it and collect again", { amountPaise });
  }
  const label = financialYearLabel(today);
  const n = await nextInSeries(tx, { series: RECEIPT_SERIES, period: label });
  const receiptId = await repo.insertReceipt(tx, {
    receiptNo: receiptNumber(label, n),
    cashierSessionId: session.id,
    patientId: visit.patientId,
    encounterId: visit.id,
    amountPaise,
    mode: payment.mode,
    reference: payment.reference,
  });
  await repo.insertAllocations(tx, receiptId, charges);
  return { receiptId, amountPaise };
}

/** The visit's latest consultation-fee receipt id, or null (already_paid answers with it). */
export const latestReceiptOfVisit = (db, encounterId) => repo.latestReceiptOfVisit(db, encounterId);

/** A receipt view, inside the caller's transaction (no access log: the caller logs). */
export const receiptView = (db, id) => repo.receiptView(db, id);
/** Inserts a receipt row (the deposit feature's way in: the receipt guard does the checking). */
export const insertReceipt = (tx, row) => repo.insertReceipt(tx, row);

/**
 * GET /billing/receipts/:id: the receipt, logged as opened; 404 when there is none, or when it is of a kind the caller may not read
 * (a charges receipt needs billing.payment.collect, a deposit receipt billing.deposit.collect or billing.deposit.read; `mayRead` says which).
 */
export async function getReceipt({ prisma, ctx, id, mayRead }) {
  return withTx(prisma, ctx, async (tx) => {
    const receipt = await repo.receiptView(tx, id);
    if (!receipt || !mayRead(receipt.kind)) throw problems.notFound();
    await recordAccess(tx, "receipt", receipt.id);
    return receipt;
  });
}
