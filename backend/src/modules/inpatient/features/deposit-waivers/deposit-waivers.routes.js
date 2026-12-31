// POST /inpatient/admissions/:id/deposit-waivers (inpatient.deposit_waiver.propose, hospital-wide, Idempotency-Key): the admission desk asks
// for the shortfall of a cash admission to be waived. -> 201 { admission: AdmissionDetail, approvalId }. The billing head decides in Approvals.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { admissionIdParams, depositWaiverRequest } from "@his/shared/contracts/inpatient";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf } from "../../internal/common.js";
import { proposeWaiver, WAIVER_SCOPE } from "./deposit-waivers.service.js";

export function depositWaiversRoutes({ prisma, now, approvals }) {
  const propose = requirePermission("inpatient.deposit_waiver.propose", { hospitalWide: true });
  const withPath = (req, res, next) => {
    res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(WAIVER_SCOPE, { id: req.params.id, ...req.body }) });
    next();
  };
  return express
    .Router()
    .post("/admissions/:id/deposit-waivers", propose, validate({ params: admissionIdParams, body: depositWaiverRequest }), requireIdempotencyKey(WAIVER_SCOPE), withPath, async (req, res) => {
      const at = now();
      const out = await proposeWaiver({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, id: req.params.id, body: req.body, caller: callerOf(req), now: at, today: hospitalDate(at) });
      req.log.info({ action: "deposit-waiver-asked", admissionId: req.params.id, approvalRequestId: out.approvalId, replayed: out.replayed }, "deposit waiver asked for");
      if (out.approvalId) res.setHeader("Location", `/api/v1/approvals/${out.approvalId}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ admission: out.admission, approvalId: out.approvalId });
    });
}
