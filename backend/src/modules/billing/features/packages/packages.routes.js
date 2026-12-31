// The package master, under /api/v1/billing (shapes and exact paths in shared/src/contracts/packages.js):
//   GET  /packages?status=      billing.package.read              the packages
//   GET  /packages/:id          billing.package.read              one package with versions, inclusions and prices
//   POST /package-changes       billing.package.change.propose (IK)  propose a change -> 201 ProposalAnswer
// Logged: ids and codes only.
import express from "express";
import { packageChangeRequest, packageIdParams, packageListQuery } from "@his/shared/contracts/packages";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { proposalAnswer } from "../../internal/proposal.js";
import { PACKAGE_CHANGE_SCOPE, getPackage, listPackages, proposePackageChange } from "./packages.service.js";

export function packagesRoutes({ prisma, now, approvals }) {
  const read = requirePermission("billing.package.read", { hospitalWide: true });
  const propose = requirePermission("billing.package.change.propose", { hospitalWide: true });
  return express
    .Router()
    .get("/packages", read, validate({ query: packageListQuery }), async (_req, res) => {
      res.json(await listPackages({ prisma, query: res.locals.query, now: now() }));
    })
    .get("/packages/:id", read, validate({ params: packageIdParams }), async (req, res) => {
      res.json(await getPackage({ prisma, caller: req.auth, id: req.params.id, now: now() }));
    })
    .post("/package-changes", propose, validate({ body: packageChangeRequest }), requireIdempotencyKey(PACKAGE_CHANGE_SCOPE), async (req, res) => {
      const out = await proposePackageChange({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, body: req.body, now: now() });
      req.log?.info({ action: "package-change-proposed", op: req.body.op, changeId: out.changeId, approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "package change proposed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.setHeader("Location", `/api/v1/approvals/${out.approvalRequestId}`);
      res.status(out.status).json(await proposalAnswer({ prisma, approvals, auth: req.auth, approvalRequestId: out.approvalRequestId, now: now() }));
    });
}
