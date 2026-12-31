// The OPD fee at the cashier (spec slice 3, decisions S6-S8): today's fees
// due, and taking one. The payment route lives here, in opd, and billing
// writes the receipt (collectFee), so the visit, the receipt and the token
// are one transaction:
//
//   the Idempotency-Key -> the visit FOR UPDATE (two cashiers paying it at
//   once: the second waits, then finds it paid) -> the cashier's own OPEN
//   session FOR SHARE -> the receipt counter -> the token counter.
//
// The amount is the server's (the visit's unpaid cash charges); the cashier's
// expectedAmountPaise only has to match it.
import { PROBLEM } from "@his/shared/problems";
import { collectFee, feesOfVisits, latestReceiptOfVisit, receiptView } from "#modules/billing/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { loadVisitView, patientOf } from "../../internal/visit-view.js";
import * as repo from "./visits.repo.js";
import { nextToken, OPD_LOCK_TIMEOUT, refuseEmergency } from "./visits.service.js";

/** The Idempotency-Key scope of POST /opd/visits/:id/payment. */
export const PAYMENT_SCOPE = "opd.visit_payment";
/** The most fees due GET /opd/dues lists. */
export const MAX_DUES = 500;

/** GET /opd/dues: today's REGISTERED cash visits with the amount due, oldest first. A work list: no per-row access log. */
export async function listDues(prisma, today) {
  const rows = await repo.registeredCashVisits(prisma, today, MAX_DUES);
  const fees = await feesOfVisits(prisma, rows.map((r) => r.id));
  return {
    serviceDate: today,
    dues: rows.map((r) => ({
      visitId: r.id,
      visitNo: r.visitNo,
      version: r.version,
      createdAt: r.createdAt.toISOString(),
      patient: patientOf(r, today),
      department: { id: r.departmentId, name: r.departmentName },
      doctor: { staffId: r.doctorStaffId, fullName: r.doctorName },
      service: { id: r.serviceId, name: r.serviceName },
      amountPaise: fees.get(r.id)?.status === "DUE" ? fees.get(r.id).amountPaise : 0,
      // Slice 10a: the fee charge and what is payable after an approved discount (amountPaise is that payable, 0 when a
      // discount covers it all), with the live discount and refund of the line.
      chargeId: fees.get(r.id)?.chargeId ?? null,
      payablePaise: fees.get(r.id)?.payablePaise ?? 0,
      discount: fees.get(r.id)?.discount ?? null,
      refund: fees.get(r.id)?.refund ?? null,
    })),
  };
}

/**
 * POST /opd/visits/:id/payment: { replayed, status, receipt, visit }. receipt is null when an approved discount
 * covers the whole fee (expectedAmountPaise 0): nothing is taken, no receipt is made, and the token is issued as usual.
 * 404 no visit; 409 discount_pending { discountId } (a discount on the fee awaits approval); 409 already_paid { receiptId }, invalid_state { status },
 * no_open_session, session_stale { sessionId, businessDate } (the cashier's
 * open session is of an earlier day), amount_changed { amountPaise }.
 */
export async function payVisit({ prisma, ctx, idem, visitId, body, today, withAmount }) {
  return withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${OPD_LOCK_TIMEOUT}, true)`;
    const out = await idempotent(tx, idem, async () => {
      const v = await repo.lockVisit(tx, visitId);
      if (!v) throw problems.notFound();
      refuseEmergency(v); // an emergency consultation is collected with the orders (POST /opd/visits/:id/order-payment, includeFee)
      if (v.status !== "REGISTERED") {
        const receiptId = await latestReceiptOfVisit(tx, v.id);
        if (receiptId) throw new HttpProblem(409, PROBLEM.ALREADY_PAID, "This visit's fee is already paid", { receiptId });
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This visit has no fee to collect", { status: v.status });
      }
      if (v.serviceDate !== today) {
        throw new HttpProblem(409, PROBLEM.VISIT_DAY_ENDED, "This visit's day has ended: front office closes it as not seen, and the patient starts a new visit today", { status: v.status });
      }
      const { receiptId } = await collectFee(tx, {
        userId: ctx.userId,
        visit: { id: v.id, patientId: v.patientId },
        payment: { mode: body.mode, reference: body.reference, expectedAmountPaise: body.expectedAmountPaise },
        today,
      });
      const tokenNo = await nextToken(tx, v.doctorStaffId, v.serviceDate);
      const changed = await repo.moveVisit(tx, { id: v.id, version: v.version, status: "WAITING", tokenNo });
      if (changed !== 1) throw new Error("payVisit: the locked visit did not change");
      // With nothing payable there is no receipt: the visit is the created record.
      return { status: 201, resourceId: receiptId ?? v.id };
    });
    const receipt = await receiptView(tx, out.resourceId); // null when resourceId is a visit (nothing was payable)
    if (receipt && out.replayed) await recordAccess(tx, "receipt", receipt.id);
    const visit = await loadVisitView(tx, receipt ? receipt.visit.id : out.resourceId, { today, withAmount });
    return { replayed: out.replayed, status: out.status, receipt, visit };
  });
}
