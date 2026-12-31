// The lab test setup (slice 13). Logged: the route, the op and ids; never a name, a note or a payload.
//   POST /lab/masters/tests/search        lab.master.read
//   GET  /lab/masters/tests/:serviceId    lab.master.read
//   POST /lab/masters/changes/check       lab.master.propose and .read: validates, saves nothing
//   POST /lab/masters/changes             lab.master.propose and .read (Idempotency-Key): a pending approval request
// Every grant is hospital-wide. The decision, withdrawing and the inbox are the platform's /approvals routes.
import express from "express";
import { emptyRequest } from "@his/shared/contracts/common";
import { LAB_TEST_SETUP_CHANGE, labSetupChangeRequest, serviceIdParams, setupSearchRequest } from "@his/shared/contracts/masters";
import { hospitalDate } from "@his/shared/dates";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { checkMasterChange, proposeMasterChange } from "#platform/masters/master-change.js";
import { LAB_MASTER_LOCK, prepareSetupChange } from "./setup-change.kind.js";
import { getTest, searchTests } from "./setup.service.js";

export const LAB_SETUP_CHANGE_SCOPE = "lab.test_setup_change";

export function setupRoutes({ prisma, now, approvals }) {
  const read = requirePermission("lab.master.read", { hospitalWide: true });
  const propose = [requirePermission("lab.master.propose", { hospitalWide: true }), read, validate({ body: labSetupChangeRequest })];
  return express
    .Router()
    .post("/masters/tests/search", read, validate({ body: setupSearchRequest }), async (req, res) => {
      res.json(await searchTests(prisma, req.body));
    })
    .get("/masters/tests/:serviceId", read, validate({ params: serviceIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getTest(prisma, req.params.serviceId));
    })
    .post("/masters/changes/check", ...propose, async (req, res) => {
      res.json(await checkMasterChange({ prisma, ctx: requestContext(req, res), body: req.body, today: hospitalDate(now()), prepare: prepareSetupChange }));
    })
    .post("/masters/changes", ...propose, requireIdempotencyKey(LAB_SETUP_CHANGE_SCOPE), async (req, res) => {
      const out = await proposeMasterChange({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        approvals,
        kind: LAB_TEST_SETUP_CHANGE,
        lockName: LAB_MASTER_LOCK,
        body: req.body,
        today: hospitalDate(now()),
        prepare: prepareSetupChange,
      });
      req.log?.info({ approvalRequestId: out.requestId, op: req.body.change.op, replayed: out.replayed }, "lab setup change proposed");
      res.setHeader("Location", `/api/v1/approvals/${out.requestId}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ requestId: out.requestId, status: out.requestStatus });
    });
}
