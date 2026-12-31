// The medical record API under /api/v1/records (the exact list is the header of shared/src/contracts/records.js): the work list, the record, receiving the file, the
// manual tick, accepting an item as missing, the coding, closing, and the ICD-10 and procedure searches. No patient data in a URL or a log: ids are uuids, queries carry
// ids, enums and dates only.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { acceptMissingRequest, admissionIdParams, chartListQuery, closeChartRequest, codeSearchQuery, codingRequest, manualItemsRequest, receiveFileRequest, reopenProposalRequest } from "@his/shared/contracts/records";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import * as svc from "./charts.service.js";
import { CLOSE, CODE, READ, REOPEN_PROPOSE, callerOf } from "./charts.scope.js";

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { admissionId: req.params.admissionId, ...req.body }) });
  next();
};

export function chartsRoutes({ prisma, now, approvals }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const hospitalWide = (code) => requirePermission(code, { hospitalWide: true });
  return express
    .Router()
    .get("/charts", hospitalWide(READ), validate({ query: chartListQuery }), async (req, res) => {
      res.json(await svc.listCharts({ prisma, query: res.locals.query, now: now() }));
    })
    .get("/charts/:admissionId", hospitalWide(READ), validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await svc.getChart({ ...base(req, res), admissionId: req.params.admissionId }));
    })
    .post("/charts/:admissionId/receive", hospitalWide(CODE), validate({ params: admissionIdParams, body: receiveFileRequest }), async (req, res) => {
      const out = await svc.receiveFile({ ...base(req, res), admissionId: req.params.admissionId, body: req.body });
      req.log.info({ action: "record-file-received", admissionId: req.params.admissionId }, "Record file received");
      res.json(out);
    })
    .put("/charts/:admissionId/manual-items", hospitalWide(CODE), validate({ params: admissionIdParams, body: manualItemsRequest }), async (req, res) => {
      const out = await svc.tickManual({ ...base(req, res), admissionId: req.params.admissionId, body: req.body });
      req.log.info({ action: "record-manual-items", admissionId: req.params.admissionId }, "Record manual items saved");
      res.json(out);
    })
    .post(
      "/charts/:admissionId/exceptions",
      hospitalWide(CODE),
      validate({ params: admissionIdParams, body: acceptMissingRequest }),
      requireIdempotencyKey(svc.ACCEPT_SCOPE),
      withPath(svc.ACCEPT_SCOPE),
      async (req, res) => {
        const out = await svc.acceptMissing({ ...base(req, res), idem: res.locals.idempotency, admissionId: req.params.admissionId, body: req.body });
        req.log.info({ action: "record-item-accepted-missing", admissionId: req.params.admissionId, itemId: req.body.itemId, replayed: out.replayed }, "Record item accepted as missing");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ chart: out.chart });
      },
    )
    .put("/charts/:admissionId/coding", hospitalWide(CODE), validate({ params: admissionIdParams, body: codingRequest }), async (req, res) => {
      const out = await svc.saveCoding({ ...base(req, res), admissionId: req.params.admissionId, body: req.body });
      req.log.info({ action: "record-coding-saved", admissionId: req.params.admissionId }, "Record coding saved");
      res.json(out);
    })
    .post("/charts/:admissionId/close", hospitalWide(CLOSE), validate({ params: admissionIdParams, body: closeChartRequest }), async (req, res) => {
      const out = await svc.closeChart({ ...base(req, res), admissionId: req.params.admissionId, body: req.body });
      req.log.info({ action: "record-closed", admissionId: req.params.admissionId, closureNo: out.chart.chart.closureNo }, "Medical record closed");
      res.json(out);
    })
    .post(
      "/charts/:admissionId/reopen",
      hospitalWide(REOPEN_PROPOSE),
      validate({ params: admissionIdParams, body: reopenProposalRequest }),
      requireIdempotencyKey(svc.REOPEN_SCOPE),
      withPath(svc.REOPEN_SCOPE),
      async (req, res) => {
        const out = await svc.proposeReopen({ ...base(req, res), idem: res.locals.idempotency, admissionId: req.params.admissionId, body: req.body, approvals });
        req.log.info({ action: "record-reopen-proposed", admissionId: req.params.admissionId, approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "Record reopening proposed");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        const approvalRequest = await approvals.getSummary(prisma, actorFromAuth(req.auth), out.approvalRequestId, { today: hospitalDate(now()) });
        res.status(out.status).json({ approvalRequest });
      },
    )
    .get("/icd10-codes", hospitalWide(CODE), validate({ query: codeSearchQuery }), async (req, res) => {
      res.json(await svc.searchIcd10(prisma, res.locals.query.q));
    })
    .get("/procedure-codes", hospitalWide(CODE), validate({ query: codeSearchQuery }), async (req, res) => {
      res.json(await svc.searchProcedures(prisma, res.locals.query.q));
    });
}
