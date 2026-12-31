// The inpatient bill, settlement, refund of the deposit left over and discharge credit, under /api/v1/billing (slice 24; shapes and exact paths in
// shared/src/contracts/discharge.js). All hospital-wide permissions.
//   POST /ip-accounts/search                    billing.ip_bill.read          find an admission's bill account (a POST: the rows name patients)
//   GET  /admissions/:id/bill                   billing.ip_bill.read          the account, live from the ledger
//   POST /admissions/:id/bill/interim           billing.ip_bill.make   (IK)  an interim bill
//   POST /admissions/:id/bill/final             billing.ip_bill.make   (IK)  the final bill (readiness check 1)
//   POST /admissions/:id/bill/final/again       billing.ip_bill.make   (IK)  the final bill again (supersedes the live one)
//   GET  /ip-bills/:id                          billing.ip_bill.read          one frozen bill
//   GET  /ip-bills/:id/print                    billing.ip_bill.read          the same, logged as an access
//   POST /admissions/:id/settlement             billing.settlement.collect (IK)  collect the amount due in my open session
//   POST /admissions/:id/bill/refund-request    billing.refund.propose (IK)  request the refund of the deposit left over
//   POST /admissions/:id/bill/discharge-credit  billing.discharge_credit.propose (IK)  propose a discharge credit
// Logged: ids, kinds and codes only, never an amount, a reference or a note.
import express from "express";
import {
  admissionIdParams,
  dischargeCreditRequest,
  ipAccountSearchRequest,
  ipBillIdParams,
  makeFinalBillAgainRequest,
  makeFinalBillRequest,
  makeInterimBillRequest,
  refundRequestRequest,
  settlementRequest,
} from "@his/shared/contracts/discharge";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { refundAnswer } from "../refunds/refunds.service.js";
import { CREDIT_SCOPE, REFUND_REQUEST_SCOPE, SETTLEMENT_SCOPE, collectSettlement, proposeCredit, requestRefund } from "./ip-settlement.service.js";
import { BILL_SCOPE, getAccount, getBill, makeBill, searchAccounts } from "./ip-bill.service.js";

/** The admission a write is about is in its path, so it joins the key's fingerprint (a key reused for another admission is a different request). */
const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { admissionId: req.params.id, ...req.body }) });
  next();
};

export function ipBillRoutes({ prisma, now, approvals, facts = null }) {
  const read = requirePermission("billing.ip_bill.read", { hospitalWide: true });
  const make = requirePermission("billing.ip_bill.make", { hospitalWide: true });
  const settle = requirePermission("billing.settlement.collect", { hospitalWide: true });
  const refund = requirePermission("billing.refund.propose", { hospitalWide: true });
  const credit = requirePermission("billing.discharge_credit.propose", { hospitalWide: true });

  const made = async (req, res, kind, again = null) => {
    const ctx = requestContext(req, res);
    const out = await makeBill({ prisma, ctx, idem: res.locals.idempotency, admissionId: req.params.id, kind, again, now: now(), facts });
    req.log?.info({ action: "ip-bill-made", billId: out.billId, kind, again: again !== null, replayed: out.replayed }, "inpatient bill made");
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.setHeader("Location", `/api/v1/billing/ip-bills/${out.billId}`);
    res.status(out.status).json(await getBill({ prisma, ctx, id: out.billId, now: now() }));
  };

  return express
    .Router()
    .post("/ip-accounts/search", read, validate({ body: ipAccountSearchRequest }), async (req, res) => {
      res.json(await searchAccounts({ prisma, body: req.body }));
    })
    .get("/admissions/:id/bill", read, validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await getAccount({ prisma, caller: req.auth, ctx: requestContext(req, res), id: req.params.id, now: now(), facts }));
    })
    .post("/admissions/:id/bill/interim", make, validate({ params: admissionIdParams, body: makeInterimBillRequest }), requireIdempotencyKey(`${BILL_SCOPE}_interim`), withPathInFingerprint(`${BILL_SCOPE}_interim`), (req, res) =>
      made(req, res, "INTERIM"),
    )
    .post("/admissions/:id/bill/final", make, validate({ params: admissionIdParams, body: makeFinalBillRequest }), requireIdempotencyKey(`${BILL_SCOPE}_final`), withPathInFingerprint(`${BILL_SCOPE}_final`), (req, res) =>
      made(req, res, "FINAL"),
    )
    .post("/admissions/:id/bill/final/again", make, validate({ params: admissionIdParams, body: makeFinalBillAgainRequest }), requireIdempotencyKey(`${BILL_SCOPE}_final_again`), withPathInFingerprint(`${BILL_SCOPE}_final_again`), (req, res) =>
      made(req, res, "FINAL", req.body),
    )
    .get("/ip-bills/:id", read, validate({ params: ipBillIdParams }), async (req, res) => {
      res.json(await getBill({ prisma, ctx: requestContext(req, res), id: req.params.id, now: now() }));
    })
    .get("/ip-bills/:id/print", read, validate({ params: ipBillIdParams }), async (req, res) => {
      res.json(await getBill({ prisma, ctx: requestContext(req, res), caller: req.auth, id: req.params.id, now: now(), print: true }));
    })
    .post("/admissions/:id/settlement", settle, validate({ params: admissionIdParams, body: settlementRequest }), requireIdempotencyKey(SETTLEMENT_SCOPE), withPathInFingerprint(SETTLEMENT_SCOPE), async (req, res) => {
      const ctx = requestContext(req, res);
      const out = await collectSettlement({ prisma, ctx, idem: res.locals.idempotency, admissionId: req.params.id, body: req.body, now: now() });
      req.log?.info({ action: "settlement-collected", receiptId: out.receipt.id, admissionId: req.params.id, mode: out.receipt.mode, replayed: out.replayed }, "settlement collected");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.setHeader("Location", `/api/v1/billing/receipts/${out.receipt.id}`);
      const { account } = await getAccount({ prisma, caller: req.auth, id: req.params.id, now: now(), facts });
      res.status(out.status).json({ receipt: { ...out.receipt, admissionId: req.params.id, finalBill: { id: req.body.finalBillId, number: account.finalBill?.number ?? null } }, account });
    })
    .post("/admissions/:id/bill/refund-request", refund, validate({ params: admissionIdParams, body: refundRequestRequest }), requireIdempotencyKey(REFUND_REQUEST_SCOPE), withPathInFingerprint(REFUND_REQUEST_SCOPE), async (req, res) => {
      const out = await requestRefund({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, admissionId: req.params.id, body: req.body });
      req.log?.info({ action: "ip-refund-requested", refunds: out.refundIds.length, admissionId: req.params.id, replayed: out.replayed }, "deposit refund requested");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      const refunds = [];
      const approvalRequests = [];
      const actor = actorFromAuth(req.auth);
      for (const id of out.refundIds) {
        const refundOut = await refundAnswer(prisma, id, req.auth.userId);
        refunds.push(refundOut);
        approvalRequests.push(await approvals.getSummary(prisma, actor, refundOut.approvalRequestId, { today: hospitalDate(now()) }));
      }
      res.status(out.status).json({ refunds, approvalRequests });
    })
    .post("/admissions/:id/bill/discharge-credit", credit, validate({ params: admissionIdParams, body: dischargeCreditRequest }), requireIdempotencyKey(CREDIT_SCOPE), withPathInFingerprint(CREDIT_SCOPE), async (req, res) => {
      const out = await proposeCredit({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, admissionId: req.params.id, body: req.body });
      req.log?.info({ action: "discharge-credit-proposed", creditId: out.credit.id, approvalRequestId: out.credit.approvalRequestId, replayed: out.replayed }, "discharge credit proposed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      const c = out.credit;
      const approvalRequest = c.approvalRequestId ? await approvals.getSummary(prisma, actorFromAuth(req.auth), c.approvalRequestId, { today: hospitalDate(now()) }) : null;
      res.status(out.status).json({
        credit: { approvalRequestId: c.approvalRequestId, status: c.status, amountPaise: c.amountPaise, reason: c.reason, payerReference: c.payerReference, note: c.note, finalBill: { id: c.finalBill.id, number: c.finalBill.number } },
        approvalRequest,
      });
    });
}
