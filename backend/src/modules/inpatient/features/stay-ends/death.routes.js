// Death (slice 25, E6): the routes under /api/v1/inpatient (the exact list is the header of shared/src/contracts/stay-ends.js). No patient data in a URL or a log.
import express from "express";
import {
  admissionIdParams,
  amendCertificateRequest,
  bodyHandoverRequest,
  bodyLeftRequest,
  deathVoidProposalRequest,
  endRecordIdParams,
  recordDeathRequest,
  registrarReportRequest,
  relativesInformedRequest,
  signCertificateRequest,
} from "@his/shared/contracts/stay-ends";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth } from "#platform/approvals/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import { END } from "./stay-end.scope.js";
import * as svc from "./death.service.js";

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function deathRoutes({ prisma, now, opd, approvals }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const answer = (action, req, res, out, body) => {
    req.log.info({ action, endRecordId: out.endRecord.id, replayed: out.replayed }, "Death step recorded");
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json(body ?? { endRecord: out.endRecord });
  };
  const step = (path, permission, schema, scope, fn, action) => {
    const guard = Array.isArray(permission) ? requireAnyPermission(...permission) : requirePermission(permission);
    return [path, guard, validate({ params: endRecordIdParams, body: schema }), requireIdempotencyKey(scope), withPath(scope), async (req, res) => {
      const out = await fn({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      answer(action, req, res, out, out.end ? { endRecord: out.endRecord, end: out.end, admission: out.admission, bed: out.bed } : null);
    }];
  };
  const router = express.Router();
  router.post("/admissions/:id/death", requirePermission(END.DEATH), validate({ params: admissionIdParams, body: recordDeathRequest }), requireIdempotencyKey(svc.DEATH_SCOPE), withPath(svc.DEATH_SCOPE), async (req, res) => {
    const out = await svc.recordDeath({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body, opd });
    req.log.info({ action: "death-recorded", admissionId: req.params.id, endRecordId: out.endRecord.id, replayed: out.replayed }, "Death recorded");
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json({ endRecord: out.endRecord });
  });
  router.post(...step("/end-records/:id/certificate/sign", END.CERTIFY, signCertificateRequest, svc.CERTIFICATE_SIGN_SCOPE, svc.signCertificate, "certificate-signed"));
  router.post(...step("/end-records/:id/certificate/amend", END.CERTIFY, amendCertificateRequest, svc.CERTIFICATE_AMEND_SCOPE, svc.amendCertificate, "certificate-amended"));
  router.get("/end-records/:id/certificate/print", requireAnyPermission(END.CERTIFY, END.READ), validate({ params: endRecordIdParams }), async (req, res) => {
    res.json(await svc.printCertificate({ ...base(req, res), id: req.params.id }));
  });
  router.post(...step("/end-records/:id/relatives-informed", [END.RELEASE, END.DEATH], relativesInformedRequest, svc.RELATIVES_SCOPE, svc.relativesInformed, "relatives-informed"));
  router.post(...step("/end-records/:id/body-left", END.RELEASE, bodyLeftRequest, svc.BODY_LEFT_SCOPE, svc.bodyLeft, "body-left"));
  router.post(...step("/end-records/:id/body-handover", END.RELEASE, bodyHandoverRequest, svc.BODY_HANDOVER_SCOPE, svc.bodyHandover, "body-handover"));
  router.post(...step("/end-records/:id/registrar-report", END.REGISTRAR, registrarReportRequest, svc.REGISTRAR_SCOPE, svc.registrarReport, "registrar-reported"));
  router.post("/end-records/:id/death-void", requirePermission(END.VOID_PROPOSE), validate({ params: endRecordIdParams, body: deathVoidProposalRequest }), requireIdempotencyKey(svc.DEATH_VOID_SCOPE), withPath(svc.DEATH_VOID_SCOPE), async (req, res) => {
    const out = await svc.proposeDeathVoid({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body, approvals });
    req.log.info({ action: "death-void-proposed", endRecordId: req.params.id, approvalRequestId: out.approvalRequestId, replayed: out.replayed }, "Death void proposed");
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    const approvalRequest = await approvals.getSummary(prisma, actorFromAuth(req.auth), out.approvalRequestId, { today: hospitalDate(now()) });
    res.status(out.status).json({ approvalRequest });
  });
  return router;
}
