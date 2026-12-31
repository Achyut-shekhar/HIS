// The stores setup routes of the slice 29 (stores, reorder levels, rate contracts, purchase approval limits, non-formulary use), under /api/v1/pharmacy. Exact paths and shapes:
// shared/src/contracts/stores.js (header). Logged: ids, codes and the action; never a name, a reason or a rate.
//   GET  /store-directory                  any of stock.read, reorder.set, count.do, indent.read, indent.create, issue, purchase.read
//   GET  /store-items?q=&kind=             any of rate_contract.read, purchase.read, indent.create, reorder.set, count.do, non_formulary.request
//   GET  /store-vendors?q=                 any of rate_contract.read, purchase.read
//   GET  /non-formulary/items?q=           non_formulary.request
//   GET  /reorder-levels?storeCode=        any of stock.read, reorder.set          PUT /reorder-levels   reorder.set (hospital-wide)
//   GET  /below-reorder?storeCode=         stock.read
//   GET  /rate-contracts                   rate_contract.read   POST /rate-contracts, POST /rate-contracts/:id/end   rate_contract.propose (IK)
//   GET  /approval-limits                  approval_limit.read  POST /approval-limit-changes   approval_limit.change.propose (IK, recent re-authentication)
//   POST /non-formulary (IK), GET /non-formulary, POST /non-formulary/:id/withdraw   non_formulary.request (the list also: non_formulary.approve)
import express from "express";
import {
  endRateContractRequest,
  nonFormularyIdParams,
  nonFormularyItemsQuery,
  nonFormularyQuery,
  proposePurchaseLimitChangeRequest,
  proposeRateContractRequest,
  rateContractIdParams,
  rateContractsQuery,
  requestNonFormularyRequest,
  setReorderLevelRequest,
  storeItemsQuery,
  storeQuery,
  storeVendorsQuery,
  withdrawNonFormularyRequest,
} from "@his/shared/contracts/stores";
import { emptyRequest } from "@his/shared/contracts/common";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { LIMIT_CHANGE_SCOPE, approvalLimits, proposeLimitChange } from "./limits.service.js";
import { NON_FORMULARY_SCOPE, listUses, requestNonFormulary, withdrawUse, getUse } from "./non-formulary.service.js";
import { RATE_CONTRACT_SCOPE, listRateContracts, proposeContract, proposeEnd } from "./rate-contracts.service.js";
import { belowReorderList, reorderLevels, setReorderLevel } from "./reorder.service.js";
import { nonFormularyItems, storeDirectory, storeItems, storeVendors } from "./stores.service.js";

/** Route guard: the caller holds at least one of the permissions (any scope). */
export function requireAny(...codes) {
  return (req, _res, next) => {
    if (!codes.some((c) => req.auth?.permissions?.get(c))) throw problems.forbidden();
    next();
  };
}

const END_SCOPE = "pharmacy.rate_contract_end";
const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function storeSetupRoutes({ prisma, now, approvals, auth }) {
  const today = () => hospitalDate(now());
  const answer = async (req, res, out) => {
    const approvalRequest = await approvals.getSummary(prisma, actorFromAuth(req.auth), out.approvalRequestId, { today: today() });
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.setHeader("Location", `/api/v1/approvals/${out.approvalRequestId}`);
    return approvalRequest;
  };
  return express
    .Router()
    .get(
      "/store-directory",
      requireAny("pharmacy.stock.read", "pharmacy.reorder.set", "pharmacy.count.do", "pharmacy.indent.read", "pharmacy.indent.create", "pharmacy.issue", "pharmacy.purchase.read"),
      validate({ query: emptyRequest }),
      async (_req, res) => {
        res.json(await storeDirectory(prisma));
      },
    )
    .get(
      "/store-items",
      requireAny("pharmacy.rate_contract.read", "pharmacy.purchase.read", "pharmacy.indent.create", "pharmacy.reorder.set", "pharmacy.count.do", "pharmacy.non_formulary.request"),
      validate({ query: storeItemsQuery }),
      async (_req, res) => {
        res.json(await storeItems(prisma, res.locals.query));
      },
    )
    .get("/store-vendors", requireAny("pharmacy.rate_contract.read", "pharmacy.purchase.read"), validate({ query: storeVendorsQuery }), async (_req, res) => {
      res.json(await storeVendors(prisma, res.locals.query));
    })
    .get("/non-formulary/items", requirePermission("pharmacy.non_formulary.request"), validate({ query: nonFormularyItemsQuery }), async (_req, res) => {
      res.json(await nonFormularyItems(prisma, res.locals.query));
    })
    // ---- Reorder levels and Below reorder level
    .get("/reorder-levels", requireAny("pharmacy.stock.read", "pharmacy.reorder.set"), validate({ query: storeQuery }), async (req, res) => {
      res.json(await reorderLevels({ prisma, caller: req.auth, storeCode: res.locals.query.storeCode }));
    })
    .put("/reorder-levels", requirePermission("pharmacy.reorder.set", { hospitalWide: true }), validate({ body: setReorderLevelRequest }), async (req, res) => {
      const out = await setReorderLevel({ prisma, ctx: requestContext(req, res), body: req.body });
      req.log?.info({ action: "pharmacy-reorder-level-set", storeCode: req.body.storeCode, itemId: req.body.itemId }, "Reorder level set");
      res.json(out);
    })
    .get("/below-reorder", requirePermission("pharmacy.stock.read", { hospitalWide: true }), validate({ query: storeQuery }), async (req, res) => {
      res.json(await belowReorderList({ prisma, caller: req.auth, storeCode: res.locals.query.storeCode, now }));
    })
    // ---- Rate contracts
    .get("/rate-contracts", requirePermission("pharmacy.rate_contract.read", { hospitalWide: true }), validate({ query: rateContractsQuery }), async (req, res) => {
      res.json(await listRateContracts({ prisma, caller: req.auth, query: res.locals.query, now }));
    })
    .post(
      "/rate-contracts",
      requirePermission("pharmacy.rate_contract.propose", { hospitalWide: true }),
      validate({ body: proposeRateContractRequest }),
      requireIdempotencyKey(RATE_CONTRACT_SCOPE),
      async (req, res) => {
        const out = await proposeContract({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, body: req.body });
        req.log?.info({ action: "pharmacy-rate-contract-proposed", approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "Rate contract proposed");
        res.status(out.status).json({ approvalRequest: await answer(req, res, out) });
      },
    )
    .post(
      "/rate-contracts/:id/end",
      requirePermission("pharmacy.rate_contract.propose", { hospitalWide: true }),
      validate({ params: rateContractIdParams, body: endRateContractRequest }),
      requireIdempotencyKey(END_SCOPE),
      withPathInFingerprint(END_SCOPE),
      async (req, res) => {
        const out = await proposeEnd({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, contractId: req.params.id, body: req.body });
        req.log?.info({ action: "pharmacy-rate-contract-end-proposed", approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "Rate contract end proposed");
        res.status(out.status).json({ approvalRequest: await answer(req, res, out) });
      },
    )
    // ---- Approval limits
    .get("/approval-limits", requirePermission("pharmacy.approval_limit.read", { hospitalWide: true }), validate({ query: emptyRequest }), async (req, res) => {
      res.json(await approvalLimits({ prisma, caller: req.auth }));
    })
    .post(
      "/approval-limit-changes",
      requirePermission("pharmacy.approval_limit.change.propose", { hospitalWide: true }),
      validate({ body: proposePurchaseLimitChangeRequest }),
      requireRecentAuth(),
      requireIdempotencyKey(LIMIT_CHANGE_SCOPE),
      async (req, res) => {
        const out = await proposeLimitChange({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, body: req.body, today: today() });
        req.log?.info({ action: "pharmacy-limit-change-proposed", changeId: out.changeId, approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "Purchase limit change proposed");
        res.status(out.status).json({ approvalRequest: await answer(req, res, out) });
      },
    )
    // ---- Non-formulary use
    .post("/non-formulary", requirePermission("pharmacy.non_formulary.request"), validate({ body: requestNonFormularyRequest }), requireIdempotencyKey(NON_FORMULARY_SCOPE), async (req, res) => {
      const ctx = requestContext(req, res);
      const out = await requestNonFormulary({ prisma, ctx, idem: res.locals.idempotency, approvals, caller: req.auth, body: req.body });
      req.log?.info({ action: "pharmacy-non-formulary-requested", useId: out.useId, approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "Non-formulary use requested");
      const use = await getUse({ prisma, ctx, id: out.useId });
      res.status(out.status).json({ use, approvalRequest: await answer(req, res, out) });
    })
    .get("/non-formulary", requireAny("pharmacy.non_formulary.request", "pharmacy.non_formulary.approve"), validate({ query: nonFormularyQuery }), async (req, res) => {
      res.json(await listUses({ prisma, ctx: requestContext(req, res), caller: req.auth, query: res.locals.query }));
    })
    .post(
      "/non-formulary/:id/withdraw",
      requirePermission("pharmacy.non_formulary.request"),
      validate({ params: nonFormularyIdParams, body: withdrawNonFormularyRequest }),
      async (req, res) => {
        const out = await withdrawUse({
          prisma,
          ctx: requestContext(req, res),
          approvals,
          auth,
          actor: actorFromAuth(req.auth),
          id: req.params.id,
          body: req.body,
          now: now(),
          ip: req.ip,
          requestId: res.locals.requestId ?? null,
        });
        req.log?.info({ action: "pharmacy-non-formulary-withdrawn", useId: req.params.id }, "Non-formulary request withdrawn");
        res.json(out);
      },
    );
}
