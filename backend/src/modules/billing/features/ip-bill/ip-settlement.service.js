// Settlement, the refund of the deposit left over and the discharge credit (slice 24, D7, workflows Discharge 5 and Billing 7). Each is bound to the
// admission's CURRENT final bill the screen showed (a bill that is not current, or replaced, is refused). Amounts are the server's: the settlement
// receipt is the one amount a person types (at most the amount due), the refund is the credit at the time split across the deposit receipts, the discharge
// credit is the amount due.
//
// Lock order (every writer): the Idempotency-Key, the cashier's session FOR SHARE (settlement), the admission FOR UPDATE, its encounter FOR UPDATE, the live
// final bill FOR UPDATE, then the counter last (the receipt counter). Two settlements, or a settlement and a new final bill, never run together.
import { financialYearLabel, hospitalDate } from "@his/shared/dates";
import { refundableCreditPaise, settlementPosition, splitRefundAcrossReceipts } from "@his/shared/discharge-rules";
import { refundPayeeRequired } from "@his/shared/stay-end-rules";
import { PROBLEM } from "@his/shared/problems";
import { formatPaise } from "@his/shared/money";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { creditFromCaseProblem } from "@his/shared/insurance-rules";
import { sessionForPayment } from "../cashier-sessions/cashier-sessions.service.js";
import * as insRepo from "../insurance/cases.service.js";
import { RECEIPT_SERIES, insertReceipt, receiptNumber, receiptView } from "../receipts/receipts.service.js";
import { REFUND_KIND, depositExcessRefundIn, refundAnswer } from "../refunds/refunds.service.js";
import * as repo from "./ip-bill.repo.js";

export const SETTLEMENT_SCOPE = "billing.settlement_collect";
export const REFUND_REQUEST_SCOPE = "billing.ip_refund_request";
export const CREDIT_SCOPE = "billing.discharge_credit_propose";
export const DISCHARGE_CREDIT_KIND = "billing.discharge_credit";
export const DISCHARGE_CREDIT_LOCK = "billing.discharge_credit";
const LOCK_TIMEOUT = "3s";

const notInWard = (adm) => new HttpProblem(409, PROBLEM.ADMISSION_NOT_IN_WARD, "This is done only while the patient is in the ward", { status: adm.status });

/**
 * The locked admission, its live final bill and the money, for the three writers: 404 no admission, 409 admission_not_in_ward (not in the ward, and not ended by LAMA,
 * death, referral or absconding: slice 25), 409 bill_not_current
 * (no live final bill, or it is not current), 409 conflict (`finalBillId` is not the live final bill), 409 settlement_not_allowed { reason: GATE_PASS_ISSUED }.
 */
async function lockedFinal(tx, { admissionId, finalBillId, refuseAfterGatePass = true }) {
  const adm = await repo.lockAdmission(tx, admissionId);
  if (!adm) throw problems.notFound();
  if (!adm.billable) throw notInWard(adm);
  const live = await repo.lockLiveFinal(tx, adm.id);
  if (!live) throw new HttpProblem(409, PROBLEM.BILL_NOT_CURRENT, "There is no final bill yet: make it first");
  if (live.id !== finalBillId) throw problems.conflict();
  if (!live.current) throw new HttpProblem(409, PROBLEM.BILL_NOT_CURRENT, "Charges were posted after this final bill: make it again", { billId: live.id });
  if (refuseAfterGatePass && (await repo.gatePassIssued(tx, adm.id))) {
    throw new HttpProblem(409, PROBLEM.SETTLEMENT_NOT_ALLOWED, "The gate pass is already issued", { reason: "GATE_PASS_ISSUED" });
  }
  const money = await repo.moneyRow(tx, adm.id, adm.encounterId);
  return { adm, live, money };
}

// ---- Settlement
/**
 * POST /billing/admissions/:id/settlement -> { status: 201, replayed, receiptId }. 409 settlement_not_allowed (no amount due, the gate pass issued),
 * settlement_exceeds_due { duePaise }, bill_not_current, no_open_session, session_stale.
 */
export async function collectSettlement({ prisma, ctx, idem, admissionId, body, now }) {
  const today = hospitalDate(now);
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const session = await sessionForPayment(tx, ctx.userId, today);
      const { adm, live, money } = await lockedFinal(tx, { admissionId, finalBillId: body.finalBillId });
      if (await repo.liveCreditOfBill(tx, live.id)) {
        throw new HttpProblem(409, PROBLEM.SETTLEMENT_NOT_ALLOWED, "A discharge credit is proposed or approved for this final bill: withdraw it first", { reason: "CREDIT_LIVE" });
      }
      const { duePaise } = settlementPosition(money.balancePaise);
      if (duePaise === 0) throw new HttpProblem(409, PROBLEM.SETTLEMENT_NOT_ALLOWED, "Nothing is due on this final bill", { reason: "NOTHING_DUE" });
      if (body.amountPaise > duePaise) throw new HttpProblem(409, PROBLEM.SETTLEMENT_EXCEEDS_DUE, "The amount is more than the amount due", { duePaise });
      const label = financialYearLabel(today);
      const n = await nextInSeries(tx, { series: RECEIPT_SERIES, period: label }); // the counter last
      const receiptId = await insertReceipt(tx, {
        receiptNo: receiptNumber(label, n),
        cashierSessionId: session.id,
        patientId: adm.patientId,
        encounterId: adm.encounterId,
        kind: "SETTLEMENT",
        amountPaise: body.amountPaise,
        mode: body.mode,
        reference: body.reference,
      });
      return { status: 201, resourceId: receiptId };
    });
  });
  const receipt = await receiptView(prisma, out.resourceId);
  return { status: out.status, replayed: out.replayed, receipt };
}

// ---- The refund of the deposit left over
const refundSummary = (amountPaise) => `Refund of ₹${formatPaise(amountPaise)} for the deposit left over at discharge`;

/**
 * POST /billing/admissions/:id/bill/refund-request -> { status: 201, replayed, refundIds, approvalRequestIds }: one refund row (and one approval request) per
 * receipt used: the deposit receipts first, oldest first, then the settlement receipts, oldest first (SE20), each part up to its receipt's room. The amount is the whole
 * credit at the time (the credit less refunds already requested and unpaid), never typed. After a death the payee's name and relation are required.
 * 409 no_credit_to_refund, bill_not_current, settlement_not_allowed { reason: GATE_PASS_ISSUED }; 422 refund_payee_required.
 */
export async function requestRefund({ prisma, ctx, idem, approvals, admissionId, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const { adm, live, money } = await lockedFinal(tx, { admissionId, finalBillId: body.finalBillId });
      if (refundPayeeRequired(adm.recordKind) && body.payeeName === null) {
        throw new HttpProblem(422, PROBLEM.REFUND_PAYEE_REQUIRED, "After a death the refund is paid to a named relative: enter the payee's name and relation");
      }
      const credit = refundableCreditPaise(money.balancePaise, money.depositRefundsRequestedUnpaidPaise);
      if (credit === 0) throw new HttpProblem(409, PROBLEM.NO_CREDIT_TO_REFUND, "The final bill leaves no deposit to refund, or it is requested already");
      // The whole credit is requested, split across the deposit receipts and then the settlement receipts (SE20). The credit is never above the receipts' room
      // (balance = receipts - refunds paid - net charges); if the two ever disagree nothing is written.
      const receipts = await repo.refundableReceipts(tx, adm.encounterId);
      let parts;
      try {
        parts = splitRefundAcrossReceipts(receipts, credit);
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        throw new HttpProblem(409, PROBLEM.NO_CREDIT_TO_REFUND, "The receipts cannot cover this refund");
      }
      const payee = body.payeeName === null ? { payeeName: null, payeeRelation: null } : { payeeName: body.payeeName, payeeRelation: body.payeeRelation };
      const ids = [];
      for (const part of parts) {
        const id = await depositExcessRefundIn(tx, { receiptId: part.receiptId, amountPaise: part.amountPaise, note: body.note, finalBillId: live.id, ...payee });
        await approvals.requestApproval(tx, { kind: REFUND_KIND, subjectId: id, summary: refundSummary(part.amountPaise) });
        ids.push(id);
      }
      return { status: 201, resourceId: ids[0], ids };
    });
  });
  if (!out.replayed) return { status: out.status, replayed: false, refundIds: out.ids };
  const first = await refundAnswer(prisma, out.resourceId, null);
  if (!first || !first.finalBillId) throw new Error("requestRefund: a recorded refund cannot be read back"); // never deleted: a bug
  const all = await prisma.$queryRaw`
    SELECT f.id::text AS id, f.created_at FROM billing_refund f
     WHERE f.final_bill_id = ${first.finalBillId}::uuid AND f.created_at = (SELECT x.created_at FROM billing_refund x WHERE x.id = ${out.resourceId}::uuid)
     ORDER BY (SELECT (r.kind::text = 'SETTLEMENT') FROM receipt r WHERE r.id = f.receipt_id), (SELECT r.created_at FROM receipt r WHERE r.id = f.receipt_id), f.id`;
  return { status: out.status, replayed: true, refundIds: all.map((r) => r.id) };
}

// ---- The discharge credit
/** The text the approver sees in the inbox: no patient, no number of 10 digits. */
const creditSummary = (amountPaise, reason) => `Discharge credit of ₹${formatPaise(amountPaise)} (${reason === "PAYER_WILL_PAY" ? "payer will pay" : "dues accepted"})`;

/**
 * POST /billing/admissions/:id/bill/discharge-credit -> { status: 201, replayed, creditId }. 409 nothing_due, discharge_credit_exists { approvalRequestId },
 * bill_not_current; 422 validation_failed (Payer will pay is for a panel admission), settlement_not_allowed { reason: GATE_PASS_ISSUED }.
 */
export async function proposeCredit({ prisma, ctx, idem, approvals, admissionId, body }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const { adm, live, money } = await lockedFinal(tx, { admissionId, finalBillId: body.finalBillId });
      const { duePaise } = settlementPosition(money.balancePaise);
      if (duePaise === 0) throw new HttpProblem(409, PROBLEM.NOTHING_DUE, "The final bill leaves no amount due, so no credit is needed");
      const existing = await repo.liveCreditOfBill(tx, live.id);
      if (existing) throw new HttpProblem(409, PROBLEM.DISCHARGE_CREDIT_EXISTS, "A discharge credit is already proposed or approved for this final bill", { approvalRequestId: existing.approvalRequestId });
      if (body.reason === "PAYER_WILL_PAY" && adm.payerType === "CASH") {
        throw problems.validation([{ field: "reason", message: "Payer will pay is for a panel admission: choose Dues accepted" }]);
      }
      if (body.reason === "PAYER_WILL_PAY") {
        // An insured admission (a live insurance case) takes Payer will pay only from its case (BI12): the payer's part is the final approval's, never typed.
        const live = await insRepo.liveCaseOfAdmission(tx, adm.id);
        if (live) {
          const [c] = await tx.$queryRaw`SELECT final_approved_paise::text AS a FROM ins_case WHERE id = ${live.id}::uuid`;
          const payerPartPaise = c?.a ? Math.min(Number(c.a), duePaise) : 0;
          throw new HttpProblem(409, PROBLEM.CREDIT_NOT_MATCHING_CASE, "This admission has an insurance case: propose Payer will pay from the case", { payerPartPaise, duePaise });
        }
      }
      const id = await repo.insertCredit(tx, {
        admissionId: adm.id,
        patientId: adm.patientId,
        finalBillId: live.id,
        amountPaise: duePaise,
        reason: body.reason,
        payerReference: body.payerReference,
        note: body.note,
      });
      await approvals.requestApproval(tx, { kind: DISCHARGE_CREDIT_KIND, subjectId: id, summary: creditSummary(duePaise, body.reason) });
      return { status: 201, resourceId: id };
    });
  });
  const credit = await repo.creditById(prisma, out.resourceId);
  return { status: out.status, replayed: out.replayed, credit };
}

// ---- Payer will pay from an insurance case (slice 27, E4.4, BI12)
/**
 * POST /billing/insurance/cases/:id/payer-credit -> { status: 201, replayed, credit }. The amount, the reason and the payer's reference are the case's: the final approval
 * received on the case gives the payer's part min(approved, due), and the credit is for the whole amount due, so it is allowed only once the patient's part was collected
 * (settlement first; a settlement is refused while a credit is live). 404 no such case; 409 case_step_not_allowed (the case is not at FINAL_APPROVED), nothing_due,
 * discharge_credit_exists, bill_not_current, credit_not_matching_case { payerPartPaise, duePaise }.
 */
export async function proposeCreditFromCase({ prisma, ctx, idem, approvals, caseId, body }) {
  const admissionId = await insRepo.admissionOfCase(prisma, caseId);
  if (!admissionId) throw problems.notFound();
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      await repo.lockAdmission(tx, admissionId); // the admission, its encounter, then the case, then the bill rows
      const c = await insRepo.lockCase(tx, caseId);
      if (!c) throw problems.notFound();
      const { adm, live, money } = await lockedFinal(tx, { admissionId, finalBillId: body.finalBillId });
      if (c.status !== "FINAL_APPROVED") {
        throw new HttpProblem(409, PROBLEM.CASE_STEP_NOT_ALLOWED, "The payer's final approval is not recorded on this case", { status: c.status, allowed: [] });
      }
      const { duePaise } = settlementPosition(money.balancePaise);
      if (duePaise === 0) throw new HttpProblem(409, PROBLEM.NOTHING_DUE, "The final bill leaves no amount due, so no credit is needed");
      const existing = await repo.liveCreditOfBill(tx, live.id);
      if (existing) throw new HttpProblem(409, PROBLEM.DISCHARGE_CREDIT_EXISTS, "A discharge credit is already proposed or approved for this final bill", { approvalRequestId: existing.approvalRequestId });
      const payerPartPaise = Math.min(c.finalApprovedPaise, duePaise);
      if (creditFromCaseProblem({ creditPaise: duePaise, duePaise, payerPartPaise }) !== null) {
        throw new HttpProblem(409, PROBLEM.CREDIT_NOT_MATCHING_CASE, "The amount still due is more than the payer's part: collect the patient's part first", { payerPartPaise, duePaise });
      }
      const id = await repo.insertCredit(tx, {
        admissionId: adm.id,
        patientId: adm.patientId,
        finalBillId: live.id,
        amountPaise: duePaise,
        reason: "PAYER_WILL_PAY",
        payerReference: c.finalReference,
        note: body.note,
        caseId: c.id,
        finalApprovalReference: c.finalReference,
      });
      await approvals.requestApproval(tx, { kind: DISCHARGE_CREDIT_KIND, subjectId: id, summary: creditSummary(duePaise, "PAYER_WILL_PAY") });
      return { status: 201, resourceId: id };
    });
  });
  const credit = await repo.creditById(prisma, out.resourceId);
  return { status: out.status, replayed: out.replayed, credit };
}
