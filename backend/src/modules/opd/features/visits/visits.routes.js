// OPD visits and their fee (spec slice 3, section 4). Grants are hospital-wide
// in this slice (S12: no OPD units yet). Logged: ids, codes and the action,
// never names, amounts or references.
//   GET  /opd/departments                    opd.visit.create, or opd.outcome.write, opd.schedule.manage, opd.appointment.read (no prices)
//   GET  /opd/departments/:id/options        (the same)
//   GET  /opd/patients/:patientId/visits     opd.visit.read
//   POST /opd/patients/:patientId/visits     opd.visit.create (Idempotency-Key)
//   GET  /opd/visits/:id                     opd.visit.read
//   POST /opd/visits/:id/cancel              opd.visit.cancel (REGISTERED, or WAITING with no receipt)
//   GET  /opd/visits/left-open?cursor=       opd.queue.read (earlier days' REGISTERED / WAITING / IN_CONSULTATION visits)
//   POST /opd/visits/:id/not-seen            opd.visit.close (an earlier day's REGISTERED or WAITING visit)
//   GET  /opd/dues                           billing.payment.collect
//   POST /opd/visits/:id/payment             billing.payment.collect (Idempotency-Key)
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import {
  cancelVisitRequest,
  createVisitRequest,
  departmentIdParams,
  leftOpenQuery,
  notSeenRequest,
  opdNoQuery,
  patientVisitsParams,
  visitIdParams,
  visitPaymentRequest,
} from "@his/shared/contracts/opd";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { seesAmounts } from "../../internal/visit-view.js";
import { listDues, PAYMENT_SCOPE, payVisit } from "./payment.service.js";
import { cancelVisit, closeNotSeen, CREATE_VISIT_SCOPE, createVisit, departmentOptions, getVisit, listDepartments, listLeftOpen, patientVisits } from "./visits.service.js";

/**
 * The record a creating POST is about is in its path, so it joins the key's
 * fingerprint: the same key and body for another patient (or visit) is a
 * different request (422), never a replay of the first.
 */
const withPathInFingerprint = (scope, pathOf) => (req, res, next) => {
  const idem = res.locals.idempotency;
  res.locals.idempotency = Object.freeze({ ...idem, requestHash: fingerprint(scope, { ...pathOf(req.params), ...req.body }) });
  next();
};

export function visitsRoutes({ prisma, now }) {
  const hospitalWide = { hospitalWide: true };
  const read = requirePermission("opd.visit.read", hospitalWide);
  const create = requirePermission("opd.visit.create", hospitalWide);
  // The department and doctor lists (no prices) also serve the doctor's Outcome panel (slice 7).
  // Also the readers of the schedule and appointment screens (the coordinator, the superintendent, the front desk): the lists carry no prices.
  const LIST_READERS = ["opd.outcome.write", "opd.schedule.manage", "opd.appointment.read"];
  const createOrOutcome = (req, res, next) => (LIST_READERS.some((c) => req.auth?.permissions?.has(c)) ? next() : create(req, res, next));
  const cancel = requirePermission("opd.visit.cancel", hospitalWide);
  const close = requirePermission("opd.visit.close", hospitalWide);
  const queueRead = requirePermission("opd.queue.read", hospitalWide);
  const collect = requirePermission("billing.payment.collect", hospitalWide);
  const today = () => hospitalDate(now());

  return express
    .Router()
    .get("/departments", createOrOutcome, validate({ query: opdNoQuery }), async (req, res) => {
      res.json(await listDepartments(prisma));
    })
    .get("/departments/:id/options", createOrOutcome, validate({ params: departmentIdParams, query: opdNoQuery }), async (req, res) => {
      res.json(await departmentOptions(prisma, req.params.id, now()));
    })
    .get("/patients/:patientId/visits", read, validate({ params: patientVisitsParams, query: opdNoQuery }), async (req, res) => {
      res.json(await patientVisits({ prisma, ctx: requestContext(req, res), patientId: req.params.patientId, today: today() }));
    })
    .post(
      "/patients/:patientId/visits",
      create,
      validate({ params: patientVisitsParams, body: createVisitRequest }),
      requireIdempotencyKey(CREATE_VISIT_SCOPE),
      withPathInFingerprint(CREATE_VISIT_SCOPE, (params) => ({ patientId: params.patientId })),
      async (req, res) => {
        const at = now();
        const out = await createVisit({
          prisma,
          ctx: requestContext(req, res),
          idem: res.locals.idempotency,
          patientId: req.params.patientId,
          body: req.body,
          now: at,
          today: hospitalDate(at),
          withAmount: seesAmounts(req.auth),
        });
        req.log.info({ action: "opd-visit-created", visitId: out.visit.id, status: out.visit.status, replayed: out.replayed }, "OPD visit started");
        res.setHeader("Location", `/api/v1/opd/visits/${out.visit.id}`);
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ visit: out.visit });
      },
    )
    .get("/visits/left-open", queueRead, validate({ query: leftOpenQuery }), async (req, res) => {
      res.json(await listLeftOpen(prisma, { today: today(), cursor: req.query.cursor }));
    })
    .get("/visits/:id", read, validate({ params: visitIdParams, query: opdNoQuery }), async (req, res) => {
      const visit = await getVisit({ prisma, ctx: requestContext(req, res), id: req.params.id, today: today(), withAmount: seesAmounts(req.auth) });
      res.json({ visit });
    })
    .post("/visits/:id/cancel", cancel, validate({ params: visitIdParams, body: cancelVisitRequest }), async (req, res) => {
      const visit = await cancelVisit({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, today: today(), withAmount: seesAmounts(req.auth) });
      req.log.info({ action: "opd-visit-cancelled", visitId: visit.id }, "OPD visit cancelled");
      res.json({ visit });
    })
    .post("/visits/:id/not-seen", close, validate({ params: visitIdParams, body: notSeenRequest }), async (req, res) => {
      const visit = await closeNotSeen({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, today: today(), withAmount: seesAmounts(req.auth) });
      req.log.info({ action: "opd-visit-not-seen", visitId: visit.id }, "OPD visit closed as not seen");
      res.json({ visit });
    })
    .get("/dues", collect, validate({ query: opdNoQuery }), async (req, res) => {
      res.json(await listDues(prisma, today()));
    })
    .post(
      "/visits/:id/payment",
      collect,
      validate({ params: visitIdParams, body: visitPaymentRequest }),
      requireIdempotencyKey(PAYMENT_SCOPE),
      withPathInFingerprint(PAYMENT_SCOPE, (params) => ({ visitId: params.id })),
      async (req, res) => {
        const out = await payVisit({
          prisma,
          ctx: requestContext(req, res),
          idem: res.locals.idempotency,
          visitId: req.params.id,
          body: req.body,
          today: today(),
          withAmount: seesAmounts(req.auth),
        });
        req.log.info({ action: "opd-fee-collected", visitId: out.visit.id, receiptId: out.receipt?.id ?? null, mode: out.receipt?.mode ?? null, replayed: out.replayed }, "OPD fee collected");
        if (out.receipt) res.setHeader("Location", `/api/v1/billing/receipts/${out.receipt.id}`);
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ receipt: out.receipt, visit: out.visit });
      },
    );
}
