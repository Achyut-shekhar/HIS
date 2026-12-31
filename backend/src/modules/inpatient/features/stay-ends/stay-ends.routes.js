// The other ways a stay ends, the first part (slice 25): LAMA, referral out, absconding, withdraw, "Patient left", the acknowledgement and the prints.
// Paths under /api/v1/inpatient (the exact list is the header of shared/src/contracts/stay-ends.js); no patient data in a URL or a log.
import express from "express";
import {
  acknowledgeAbscondingRequest,
  admissionIdParams,
  endDepartureRequest,
  endRecordIdParams,
  recordAbscondingRequest,
  recordLamaRequest,
  recordReferralRequest,
  stayEndsQuery,
  withdrawEndRequest,
} from "@his/shared/contracts/stay-ends";
import { staffNameQuery } from "@his/shared/contracts/common";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import { DISCHARGE } from "../discharge/discharge.scope.js";
import { END } from "./stay-end.scope.js";
import * as svc from "./stay-ends.service.js";
import { listStayEnds } from "./stay-ends-list.service.js";
import * as repo from "./stay-end.repo.js";

const STAFF_LIMIT = 500;

const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function stayEndsRoutes({ prisma, now, opd }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const created = (action, req, res, out) => {
    req.log.info({ action, admissionId: req.params.id, endRecordId: out.endRecord.id, replayed: out.replayed }, "End recorded");
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json({ endRecord: out.endRecord });
  };
  return express
    .Router()
    .get("/stay-end-staff", requireAnyPermission(END.LAMA, END.RELEASE, END.ABSCOND), validate({ query: staffNameQuery }), async (req, res) => {
      res.json({ staff: await repo.servingStaffList(prisma, STAFF_LIMIT, res.locals.query.q ?? null) });
    })
    .get("/stay-ends", requireAnyPermission(END.READ), validate({ query: stayEndsQuery }), async (req, res) => {
      res.json(await listStayEnds({ ...base(req, res), query: res.locals.query }));
    })
    .get("/admissions/:id/end-record", requireAnyPermission(DISCHARGE.READ, END.READ), validate({ params: admissionIdParams }), async (req, res) => {
      res.json(await svc.getAdmissionEndRecord({ ...base(req, res), id: req.params.id }));
    })
    .get("/end-records/:id", requireAnyPermission(DISCHARGE.READ, END.READ), validate({ params: endRecordIdParams }), async (req, res) => {
      res.json(await svc.getEndRecord({ ...base(req, res), id: req.params.id }));
    })
    .post("/admissions/:id/lama", requirePermission(END.LAMA), validate({ params: admissionIdParams, body: recordLamaRequest }), requireIdempotencyKey(svc.LAMA_SCOPE), withPath(svc.LAMA_SCOPE), async (req, res) => {
      created("lama-recorded", req, res, await svc.recordLama({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body }));
    })
    .post("/admissions/:id/referral-out", requirePermission(END.REFERRAL), validate({ params: admissionIdParams, body: recordReferralRequest }), requireIdempotencyKey(svc.REFERRAL_SCOPE), withPath(svc.REFERRAL_SCOPE), async (req, res) => {
      created("referral-recorded", req, res, await svc.recordReferral({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body }));
    })
    .post("/admissions/:id/absconding", requirePermission(END.ABSCOND), validate({ params: admissionIdParams, body: recordAbscondingRequest }), requireIdempotencyKey(svc.ABSCOND_SCOPE), withPath(svc.ABSCOND_SCOPE), async (req, res) => {
      created("absconding-recorded", req, res, await svc.recordAbsconding({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body, opd }));
    })
    .post("/end-records/:id/withdraw", requireAnyPermission(END.LAMA, END.REFERRAL), validate({ params: endRecordIdParams, body: withdrawEndRequest }), async (req, res) => {
      const out = await svc.withdrawEnd({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "end-withdrawn", endRecordId: req.params.id }, "End withdrawn");
      res.json(out);
    })
    .post("/end-records/:id/departure", requirePermission(END.DEPARTURE), validate({ params: endRecordIdParams, body: endDepartureRequest }), async (req, res) => {
      const out = await svc.recordEndDeparture({ ...base(req, res), id: req.params.id, body: req.body, opd });
      req.log.info({ action: "end-patient-left", endRecordId: req.params.id }, "Patient left after the end was recorded");
      res.json(out);
    })
    .post("/end-records/:id/ms-acknowledge", requirePermission(END.ACKNOWLEDGE), validate({ params: endRecordIdParams, body: acknowledgeAbscondingRequest }), async (req, res) => {
      const out = await svc.acknowledgeAbsconding({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "absconding-acknowledged", endRecordId: req.params.id }, "Absconding acknowledged");
      res.json(out);
    })
    .get("/end-records/:id/lama-form/print", requireAnyPermission(END.LAMA, END.READ), validate({ params: endRecordIdParams }), async (req, res) => {
      res.json(await svc.printLamaForm({ ...base(req, res), id: req.params.id }));
    })
    .get("/end-records/:id/referral-letter/print", requireAnyPermission(END.REFERRAL, END.READ), validate({ params: endRecordIdParams }), async (req, res) => {
      res.json(await svc.printReferralLetter({ ...base(req, res), id: req.params.id }));
    });
}
