// The insurance desk, under /api/v1/billing (shapes and exact paths in shared/src/contracts/insurance.js): the case list and page, eligibility, the steps, the close,
// Payer will pay from a case, the pre-authorisation form, and the reports and rules. Searches are POSTs; no patient data, policy number or ID is in a URL or a log.
// Logged: ids, kinds and codes only, never an amount, a reference, a policy number or a note.
import express from "express";
import {
  admissionIdParams,
  caseEventRequest,
  caseIdParams,
  caseSearchRequest,
  closeClaimRequest,
  deductionsQuery,
  eligibilityRequest,
  payerCreditFromCaseRequest,
  payerRuleRequest,
  priceListIdParams,
} from "@his/shared/contracts/insurance";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { proposeCreditFromCase } from "../ip-bill/ip-settlement.service.js";
import { proposalAnswer } from "../../internal/proposal.js";
import { CLOSE_SCOPE, STEP_SCOPE, closeClaim, getCase, insuranceBlock, preauthForm, recordStep, saveEligibility, searchCases } from "./cases.service.js";
import { deductionReasons, deductions, outstanding, payerRules, setPayerRule } from "./reports.service.js";

const CASE_CREDIT_SCOPE = "billing.insurance_payer_credit";
/** The case a write is about is in its path, so it joins the key's fingerprint. */
const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { caseId: req.params.id, ...req.body }) });
  next();
};
const callerOf = (req) => ({ permissions: req.auth.permissions, staffId: req.auth.staffId ?? null });
const holdsAny = (...codes) => (req, _res, next) => {
  if (!codes.some((c) => req.auth?.permissions?.get(c)?.all === true)) throw problems.forbidden();
  next();
};

export function insuranceRoutes({ prisma, now, approvals }) {
  const read = requirePermission("billing.insurance.read", { hospitalWide: true });
  const write = requirePermission("billing.insurance.write", { hospitalWide: true });
  const rules = requirePermission("billing.insurance.rules", { hospitalWide: true });
  const creditPropose = requirePermission("billing.discharge_credit.propose", { hospitalWide: true });
  return express
    .Router()
    .post("/insurance/cases/search", read, validate({ body: caseSearchRequest }), async (req, res) => {
      res.json(await searchCases({ prisma, body: req.body, now: now() }));
    })
    .get("/insurance/cases/:id", read, validate({ params: caseIdParams }), async (req, res) => {
      res.json(await getCase({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, now: now() }));
    })
    .get("/admissions/:admissionId/insurance", read, validate({ params: admissionIdParams }), async (req, res) => {
      res.json({ insurance: await insuranceBlock(prisma, { admissionId: req.params.admissionId, now: now() }) });
    })
    .put("/insurance/cases/:id/eligibility", write, validate({ params: caseIdParams, body: eligibilityRequest }), async (req, res) => {
      const out = await saveEligibility({ prisma, ctx: requestContext(req, res), caller: callerOf(req), id: req.params.id, body: req.body, now: now() });
      req.log?.info({ action: "insurance-eligibility-saved", caseId: req.params.id }, "insurance eligibility saved");
      res.json(out);
    })
    .post("/insurance/cases/:id/events", write, validate({ params: caseIdParams, body: caseEventRequest }), requireIdempotencyKey(STEP_SCOPE), withPathInFingerprint(STEP_SCOPE), async (req, res) => {
      const out = await recordStep({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, id: req.params.id, body: req.body, now: now() });
      req.log?.info({ action: "insurance-step-recorded", caseId: req.params.id, kind: req.body.kind, replayed: out.replayed }, "insurance step recorded");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ case: out.case });
    })
    .post(
      "/insurance/cases/:id/close",
      holdsAny("billing.insurance.write", "billing.claim.close.propose"),
      validate({ params: caseIdParams, body: closeClaimRequest }),
      requireIdempotencyKey(CLOSE_SCOPE),
      withPathInFingerprint(CLOSE_SCOPE),
      async (req, res) => {
        const out = await closeClaim({ prisma, ctx: requestContext(req, res), caller: callerOf(req), idem: res.locals.idempotency, approvals, id: req.params.id, body: req.body, now: now() });
        req.log?.info({ action: out.status === 201 ? "insurance-writeoff-proposed" : "insurance-claim-closed", caseId: req.params.id, replayed: out.replayed }, "insurance claim close");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        if (out.status === 201) {
          res.setHeader("Location", `/api/v1/approvals/${out.approvalRequestId}`);
          res.status(201).json(await proposalAnswer({ prisma, approvals, auth: req.auth, approvalRequestId: out.approvalRequestId, now: now() }));
        } else {
          res.status(200).json({ case: out.case });
        }
      },
    )
    .post("/insurance/cases/:id/payer-credit", creditPropose, validate({ params: caseIdParams, body: payerCreditFromCaseRequest }), requireIdempotencyKey(CASE_CREDIT_SCOPE), withPathInFingerprint(CASE_CREDIT_SCOPE), async (req, res) => {
      const out = await proposeCreditFromCase({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, caseId: req.params.id, body: req.body });
      req.log?.info({ action: "insurance-payer-credit-proposed", caseId: req.params.id, creditId: out.credit.id, approvalRequestId: out.credit.approvalRequestId, replayed: out.replayed }, "payer credit proposed from a case");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      const c = out.credit;
      const approvalRequest = c.approvalRequestId ? await approvals.getSummary(prisma, actorFromAuth(req.auth), c.approvalRequestId, { today: hospitalDate(now()) }) : null;
      res.status(out.status).json({
        credit: { approvalRequestId: c.approvalRequestId, status: c.status, amountPaise: c.amountPaise, reason: c.reason, payerReference: c.payerReference, note: c.note, finalBill: { id: c.finalBill.id, number: c.finalBill.number } },
        approvalRequest,
      });
    })
    .get("/insurance/cases/:id/preauth-form", read, validate({ params: caseIdParams }), async (req, res) => {
      res.json(await preauthForm({ prisma, ctx: requestContext(req, res), id: req.params.id, now: now() }));
    })
    .get("/insurance/outstanding", read, async (_req, res) => {
      res.json(await outstanding({ prisma, now: now() }));
    })
    .get("/insurance/deductions", read, validate({ query: deductionsQuery }), async (req, res) => {
      res.json(await deductions({ prisma, month: res.locals.query.month }));
    })
    .get("/insurance/deduction-reasons", read, async (_req, res) => {
      res.json(await deductionReasons({ prisma }));
    })
    .get("/insurance/payer-rules", read, async (req, res) => {
      res.json(await payerRules({ prisma, caller: callerOf(req) }));
    })
    .put("/insurance/payer-rules/:priceListId", rules, validate({ params: priceListIdParams, body: payerRuleRequest }), async (req, res) => {
      const out = await setPayerRule({ prisma, ctx: requestContext(req, res), priceListId: req.params.priceListId, body: req.body });
      req.log?.info({ action: "insurance-payer-rule-set", priceListId: req.params.priceListId }, "claim upload days set");
      res.json(out);
    });
}
