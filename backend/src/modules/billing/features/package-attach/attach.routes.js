// A package on an admission, under /api/v1/billing (shapes and exact paths in shared/src/contracts/packages.js):
//   GET  /admissions/:admissionId/package          billing.package.read             the admission's package with limits used, and a pending proposal
//   POST /admissions/:admissionId/package          billing.package.attach.propose (IK)  propose attaching a package -> 201 ProposalAnswer
//   POST /admissions/:admissionId/package/remove   billing.package.attach.propose (IK)  propose removing it -> 201 ProposalAnswer
// Logged: ids only.
import express from "express";
import { admissionIdParams, attachPackageRequest, removePackageRequest } from "@his/shared/contracts/packages";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { proposalAnswer } from "../../internal/proposal.js";
import { PACKAGE_ATTACH_SCOPE, PACKAGE_REMOVE_SCOPE, getAdmissionPackage, proposeAttach, proposeRemove } from "./attach.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { admissionId: req.params.admissionId, ...req.body }) });
  next();
};

export function attachRoutes({ prisma, now, approvals }) {
  const read = requirePermission("billing.package.read", { hospitalWide: true });
  const propose = requirePermission("billing.package.attach.propose", { hospitalWide: true });
  const answer = async (req, res, out, action) => {
    req.log?.info({ action, changeId: out.changeId, approvalRequestId: out.approvalRequestId, admissionId: req.params.admissionId, replayed: out.replayed }, "package proposal made");
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.setHeader("Location", `/api/v1/approvals/${out.approvalRequestId}`);
    res.status(out.status).json(await proposalAnswer({ prisma, approvals, auth: req.auth, approvalRequestId: out.approvalRequestId, now: now() }));
  };
  return express
    .Router()
    .get("/admissions/:admissionId/package", read, validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await getAdmissionPackage({ prisma, admissionId: req.params.admissionId }));
    })
    .post("/admissions/:admissionId/package", propose, validate({ params: admissionIdParams, body: attachPackageRequest }), requireIdempotencyKey(PACKAGE_ATTACH_SCOPE), withPathInFingerprint(PACKAGE_ATTACH_SCOPE), async (req, res) => {
      await answer(req, res, await proposeAttach({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, admissionId: req.params.admissionId, body: req.body }), "package-attach-proposed");
    })
    .post("/admissions/:admissionId/package/remove", propose, validate({ params: admissionIdParams, body: removePackageRequest }), requireIdempotencyKey(PACKAGE_REMOVE_SCOPE), withPathInFingerprint(PACKAGE_REMOVE_SCOPE), async (req, res) => {
      await answer(req, res, await proposeRemove({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, admissionId: req.params.admissionId, body: req.body }), "package-remove-proposed");
    });
}
