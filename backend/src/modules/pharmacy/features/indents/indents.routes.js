// Indents, issues and transfers (slice 29, E6 and E7), under /api/v1/pharmacy. Exact paths and shapes: shared/src/contracts/stores.js (header). Logged: ids and numbers; never a note or a name.
//   GET /indent-units                       indent.create (unit grant)       POST /indents/usual-use, POST /indents (IK), POST /indents/:id/cancel   indent.create (unit grant)
//   GET /indents, GET /indents/:id          indent.read (unit grant) or issue (hospital-wide)
//   GET /indents/:id/issue-plan, POST /indents/:id/issues (IK)   issue (hospital-wide)
//   GET /issues, GET /issues/:id            indent.read (unit grant) or issue (hospital-wide)        POST /issues/:id/acknowledge   indent.create (unit grant)
//   GET /transfers, GET /transfers/:id, POST /transfers/:id/receive (IK)   count.do (the receiving store's unit)
import express from "express";
import {
  acknowledgeIssueRequest,
  cancelIndentRequest,
  indentIdParams,
  indentsQuery,
  issueIdParams,
  issueRequest,
  issuesQuery,
  raiseIndentRequest,
  receiveTransferRequest,
  transferIdParams,
  transfersQuery,
  usualUseRequest,
} from "@his/shared/contracts/stores";
import { emptyRequest } from "@his/shared/contracts/common";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { adjustmentSummaries } from "../counts/adjustments.service.js";
import * as adjustments from "../../internal/adjustments.js";
import { requireAny } from "../store-setup/store-setup.routes.js";
import { cancelIndent, getIndent, indentUnits, INDENT_SCOPE, issuePlan, listIndents, raiseIndent, usualUseOf } from "./indents.service.js";
import { acknowledgeIssue, getIssue, getTransfer, ISSUE_SCOPE, listIssues, listTransfers, makeIssue, receiveTransfer, TRANSFER_RECEIVE_SCOPE } from "./issues.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function indentsRoutes({ prisma, now, approvals }) {
  const today = () => hospitalDate(now());
  const idempotentHeaders = (res, out) => {
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
  };
  return express
    .Router()
    .get("/indent-units", requirePermission("pharmacy.indent.create"), validate({ query: emptyRequest }), async (req, res) => {
      res.json(await indentUnits({ prisma, caller: req.auth }));
    })
    .post("/indents/usual-use", requirePermission("pharmacy.indent.create"), validate({ body: usualUseRequest }), async (req, res) => {
      res.json(await usualUseOf({ prisma, caller: req.auth, body: req.body }));
    })
    .post("/indents", requirePermission("pharmacy.indent.create"), validate({ body: raiseIndentRequest }), requireIdempotencyKey(INDENT_SCOPE), async (req, res) => {
      const out = await raiseIndent({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, caller: req.auth, body: req.body, today: today() });
      req.log?.info({ action: "pharmacy-indent-raised", indentId: out.indentId, replayed: out.replayed }, "Indent raised");
      idempotentHeaders(res, out);
      res.setHeader("Location", `/api/v1/pharmacy/indents/${out.indentId}`);
      res.status(out.status).json(await getIndent({ prisma, caller: req.auth, id: out.indentId }));
    })
    .get("/indents", requireAny("pharmacy.indent.read", "pharmacy.issue"), validate({ query: indentsQuery }), async (req, res) => {
      res.json(await listIndents({ prisma, caller: req.auth, query: res.locals.query }));
    })
    .get("/indents/:id", requireAny("pharmacy.indent.read", "pharmacy.issue"), validate({ params: indentIdParams }), async (req, res) => {
      res.json(await getIndent({ prisma, caller: req.auth, id: req.params.id }));
    })
    .post("/indents/:id/cancel", requirePermission("pharmacy.indent.create"), validate({ params: indentIdParams, body: cancelIndentRequest }), async (req, res) => {
      const out = await cancelIndent({ prisma, ctx: requestContext(req, res), caller: req.auth, id: req.params.id, body: req.body });
      req.log?.info({ action: "pharmacy-indent-cancelled", indentId: req.params.id }, "Indent cancelled");
      res.json(out);
    })
    .get("/indents/:id/issue-plan", requirePermission("pharmacy.issue", { hospitalWide: true }), validate({ params: indentIdParams }), async (req, res) => {
      res.json(await issuePlan({ prisma, caller: req.auth, id: req.params.id, now }));
    })
    .post(
      "/indents/:id/issues",
      requirePermission("pharmacy.issue", { hospitalWide: true }),
      validate({ params: indentIdParams, body: issueRequest }),
      requireIdempotencyKey(ISSUE_SCOPE),
      withPathInFingerprint(ISSUE_SCOPE),
      async (req, res) => {
        const out = await makeIssue({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, indentId: req.params.id, body: req.body, today: today() });
        req.log?.info({ action: "pharmacy-issue-made", indentId: req.params.id, issueId: out.issueId, replayed: out.replayed }, "Issue made");
        idempotentHeaders(res, out);
        const indent = (await getIndent({ prisma, caller: req.auth, id: req.params.id })).indent;
        const issue = out.issueId ? (await getIssue({ prisma, caller: req.auth, id: out.issueId })).issue : null;
        if (issue) res.setHeader("Location", `/api/v1/pharmacy/issues/${out.issueId}`);
        res.status(out.status).json({ issue, indent });
      },
    )
    .get("/issues", requireAny("pharmacy.indent.read", "pharmacy.issue"), validate({ query: issuesQuery }), async (req, res) => {
      res.json(await listIssues({ prisma, caller: req.auth, query: res.locals.query }));
    })
    .get("/issues/:id", requireAny("pharmacy.indent.read", "pharmacy.issue"), validate({ params: issueIdParams }), async (req, res) => {
      res.json(await getIssue({ prisma, caller: req.auth, id: req.params.id }));
    })
    .post("/issues/:id/acknowledge", requirePermission("pharmacy.indent.create"), validate({ params: issueIdParams, body: acknowledgeIssueRequest }), async (req, res) => {
      const out = await acknowledgeIssue({ prisma, ctx: requestContext(req, res), caller: req.auth, id: req.params.id, body: req.body });
      req.log?.info({ action: "pharmacy-issue-acknowledged", issueId: req.params.id }, "Issue acknowledged");
      res.json(out);
    })
    .get("/transfers", requirePermission("pharmacy.count.do"), validate({ query: transfersQuery }), async (req, res) => {
      res.json(await listTransfers({ prisma, caller: req.auth, query: res.locals.query }));
    })
    .get("/transfers/:id", requirePermission("pharmacy.count.do"), validate({ params: transferIdParams }), async (req, res) => {
      res.json(await getTransfer({ prisma, caller: req.auth, id: req.params.id }));
    })
    .post(
      "/transfers/:id/receive",
      requirePermission("pharmacy.count.do"),
      validate({ params: transferIdParams, body: receiveTransferRequest }),
      requireIdempotencyKey(TRANSFER_RECEIVE_SCOPE),
      withPathInFingerprint(TRANSFER_RECEIVE_SCOPE),
      async (req, res) => {
        const out = await receiveTransfer({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, approvals, caller: req.auth, id: req.params.id, body: req.body, today: today() });
        req.log?.info({ action: "pharmacy-transfer-received", issueId: req.params.id, replayed: out.replayed }, "Transfer received");
        idempotentHeaders(res, out);
        const transfer = (await getTransfer({ prisma, caller: req.auth, id: req.params.id })).transfer;
        const row = await adjustments.adjustmentOfIssue(prisma, req.params.id);
        const adjustment = row ? (await adjustmentSummaries(prisma, req.auth, [row]))[0] : null;
        const approvalRequest = row?.approvalRequestId ? await approvals.getSummary(prisma, actorFromAuth(req.auth), row.approvalRequestId, { today: today() }) : null;
        if (approvalRequest) res.setHeader("Location", `/api/v1/approvals/${row.approvalRequestId}`);
        res.json({ transfer, adjustment, approvalRequest });
      },
    );
}
