// Transfers (spec AD9), under /api/v1/inpatient. Logged: ids and codes only.
//   POST /admissions/:id/transfers   inpatient.transfer.request (Idempotency-Key)   a doctor of the admission's department
//   POST /transfers/search           admission desk, ward care (own units) or the requesting doctor's department
//   POST /transfers/:id/hold         inpatient.admission.manage    POST /transfers/:id/release   manage
//   POST /transfers/:id/receive      inpatient.ward.care (the held bed's unit)
//   POST /transfers/:id/cancel       inpatient.transfer.request or manage
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { admissionIdParams, cancelTransferRequest, holdTransferBedRequest, receiveTransferRequest, releaseTransferBedRequest, requestTransferRequest, transferIdParams, transferSearchRequest } from "@his/shared/contracts/inpatient";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import * as svc from "./transfers.service.js";

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function transfersRoutes({ prisma, now }) {
  const request = requirePermission("inpatient.transfer.request", { hospitalWide: true });
  const manage = requirePermission("inpatient.admission.manage", { hospitalWide: true });
  const ward = requirePermission("inpatient.ward.care");
  const search = requireAnyPermission("inpatient.admission.manage", "inpatient.ward.care", "inpatient.transfer.request");
  const cancel = requireAnyPermission("inpatient.transfer.request", "inpatient.admission.manage");
  const args = (req, res) => {
    const at = now();
    return { prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, caller: callerOf(req), now: at, today: hospitalDate(at) };
  };
  return express
    .Router()
    .post("/transfers/search", search, validate({ body: transferSearchRequest }), async (req, res) => {
      const at = now();
      res.json(await svc.searchTransfers({ prisma, caller: callerOf(req), body: req.body, now: at, today: hospitalDate(at) }));
    })
    .post("/admissions/:id/transfers", request, validate({ params: admissionIdParams, body: requestTransferRequest }), requireIdempotencyKey(svc.REQUEST_SCOPE), withPath(svc.REQUEST_SCOPE), async (req, res) => {
      const { id, ...rest } = args(req, res);
      const out = await svc.requestTransfer({ ...rest, idem: res.locals.idempotency, admissionId: id });
      req.log.info({ action: "transfer-requested", admissionId: id, transferId: out.transfer.id, replayed: out.replayed }, "Transfer requested");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ transfer: out.transfer });
    })
    .post("/transfers/:id/hold", manage, validate({ params: transferIdParams, body: holdTransferBedRequest }), async (req, res) => {
      const out = await svc.holdBed(args(req, res));
      req.log.info({ action: "transfer-bed-held", transferId: req.params.id }, "Transfer bed held");
      res.json(out);
    })
    .post("/transfers/:id/release", manage, validate({ params: transferIdParams, body: releaseTransferBedRequest }), async (req, res) => {
      const out = await svc.releaseHold(args(req, res));
      req.log.info({ action: "transfer-bed-released", transferId: req.params.id }, "Transfer bed released");
      res.json(out);
    })
    .post("/transfers/:id/receive", ward, validate({ params: transferIdParams, body: receiveTransferRequest }), async (req, res) => {
      const out = await svc.receiveTransfer(args(req, res));
      req.log.info({ action: "transfer-received", transferId: req.params.id }, "Transfer received");
      res.json(out);
    })
    .post("/transfers/:id/cancel", cancel, validate({ params: transferIdParams, body: cancelTransferRequest }), async (req, res) => {
      const out = await svc.cancelTransfer(args(req, res));
      req.log.info({ action: "transfer-cancelled", transferId: req.params.id }, "Transfer cancelled");
      res.json(out);
    });
}
