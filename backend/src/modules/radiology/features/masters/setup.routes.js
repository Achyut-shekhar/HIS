// The imaging study setup (slice 13). Logged: the route, the op and ids; never a name, a note or a payload.
//   POST /radiology/masters/studies/search       radiology.master.read
//   GET  /radiology/masters/studies/:serviceId   radiology.master.read
//   POST /radiology/masters/changes/check        radiology.master.propose and .read: validates, saves nothing
//   POST /radiology/masters/changes              radiology.master.propose and .read (Idempotency-Key): a pending approval request
// Every grant is hospital-wide. The decision, withdrawing and the inbox are the platform's /approvals routes.
import express from "express";
import { emptyRequest } from "@his/shared/contracts/common";
import { RADIOLOGY_STUDY_SETUP_CHANGE, radiologySetupChangeRequest, serviceIdParams, setupSearchRequest } from "@his/shared/contracts/masters";
import { hospitalDate } from "@his/shared/dates";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { checkMasterChange, proposeMasterChange } from "#platform/masters/master-change.js";
import { prepareSetupChange, RADIOLOGY_MASTER_LOCK } from "./setup-change.kind.js";
import { getStudy, searchStudies } from "./setup.service.js";

export const RADIOLOGY_SETUP_CHANGE_SCOPE = "radiology.study_setup_change";

export function setupRoutes({ prisma, now, approvals }) {
  const read = requirePermission("radiology.master.read", { hospitalWide: true });
  const propose = [requirePermission("radiology.master.propose", { hospitalWide: true }), read, validate({ body: radiologySetupChangeRequest })];
  return express
    .Router()
    .post("/masters/studies/search", read, validate({ body: setupSearchRequest }), async (req, res) => {
      res.json(await searchStudies(prisma, req.body));
    })
    .get("/masters/studies/:serviceId", read, validate({ params: serviceIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getStudy(prisma, req.params.serviceId));
    })
    .post("/masters/changes/check", ...propose, async (req, res) => {
      res.json(await checkMasterChange({ prisma, ctx: requestContext(req, res), body: req.body, today: hospitalDate(now()), prepare: prepareSetupChange }));
    })
    .post("/masters/changes", ...propose, requireIdempotencyKey(RADIOLOGY_SETUP_CHANGE_SCOPE), async (req, res) => {
      const out = await proposeMasterChange({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        approvals,
        kind: RADIOLOGY_STUDY_SETUP_CHANGE,
        lockName: RADIOLOGY_MASTER_LOCK,
        body: req.body,
        today: hospitalDate(now()),
        prepare: prepareSetupChange,
      });
      req.log?.info({ approvalRequestId: out.requestId, op: req.body.change.op, replayed: out.replayed }, "radiology setup change proposed");
      res.setHeader("Location", `/api/v1/approvals/${out.requestId}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ requestId: out.requestId, status: out.requestStatus });
    });
}
