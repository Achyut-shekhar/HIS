// OPD dispensing (spec slice 8, section 4). Logged: ids, codes and counts, never names or amounts.
//   GET  /pharmacy/prescriptions/:id/dispense-plan   pharmacy.dispense
//   POST /pharmacy/prescriptions/:id/dispenses       pharmacy.dispense (Idempotency-Key)
//   GET  /pharmacy/dispenses?status=                 pharmacy.dispense
//   GET  /pharmacy/dispenses/:id                     pharmacy.dispense or billing.payment.collect
//   POST /pharmacy/dispenses/:id/hand-over           pharmacy.dispense
//   POST /pharmacy/dispenses/:id/cancel              pharmacy.dispense
//   GET  /pharmacy/medicine-dues                     billing.payment.collect
//   POST /pharmacy/dispenses/:id/payment             billing.payment.collect (Idempotency-Key)
// Every grant is hospital-wide.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { emptyRequest } from "@his/shared/contracts/common";
import {
  cancelDispenseRequest,
  dispenseIdParams,
  dispenseRequest,
  dispensesQuery,
  handOverRequest,
  medicinePaymentRequest,
  prescriptionIdParams,
} from "@his/shared/contracts/pharmacy";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import {
  cancelDispense,
  createDispense,
  DISPENSE_SCOPE,
  getDispense,
  getDispensePlan,
  handOver,
  listDispenses,
  listDues,
  MEDICINE_PAYMENT_SCOPE,
  payDispense,
} from "./dispensing.service.js";

/** The route guard for "either of these hospital-wide permissions". */
const anyHospitalWide = (...codes) => {
  for (const code of codes) requirePermission(code); // an unknown code throws when the router is built
  return (req, res, next) => {
    if (!codes.some((code) => req.auth?.permissions?.get(code)?.all === true)) throw problems.forbidden();
    next();
  };
};

/** The record a creating POST is about is in its path, so it joins the key's fingerprint. */
const withPathInFingerprint = (scope) => (req, res, next) => {
  const idem = res.locals.idempotency;
  res.locals.idempotency = Object.freeze({ ...idem, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};

export function dispensingRoutes({ prisma, now }) {
  const dispense = requirePermission("pharmacy.dispense", { hospitalWide: true });
  const collect = requirePermission("billing.payment.collect", { hospitalWide: true });
  const readDispense = anyHospitalWide("pharmacy.dispense", "billing.payment.collect");
  const today = () => hospitalDate(now());

  return express
    .Router()
    .get("/prescriptions/:id/dispense-plan", dispense, validate({ params: prescriptionIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getDispensePlan({ prisma, ctx: requestContext(req, res), id: req.params.id, today: today() }));
    })
    .post(
      "/prescriptions/:id/dispenses",
      dispense,
      validate({ params: prescriptionIdParams, body: dispenseRequest }),
      requireIdempotencyKey(DISPENSE_SCOPE),
      withPathInFingerprint(DISPENSE_SCOPE),
      async (req, res) => {
        const out = await createDispense({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body, today: today() });
        req.log.info({ action: "pharmacy-dispense-prepared", dispenseId: out.dispense.id, lines: out.dispense.lines.length, bounces: out.dispense.bounces.length, replayed: out.replayed }, "Dispense prepared");
        res.setHeader("Location", `/api/v1/pharmacy/dispenses/${out.dispense.id}`);
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ dispense: out.dispense });
      },
    )
    .get("/dispenses", dispense, validate({ query: dispensesQuery }), async (req, res) => {
      res.json(await listDispenses(prisma, { status: res.locals.query.status }));
    })
    .get("/dispenses/:id", readDispense, validate({ params: dispenseIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getDispense({ prisma, ctx: requestContext(req, res), id: req.params.id, today: today() }));
    })
    .post("/dispenses/:id/hand-over", dispense, validate({ params: dispenseIdParams, body: handOverRequest }), async (req, res) => {
      const out = await handOver({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, today: today() });
      req.log.info({ action: "pharmacy-dispense-handed-over", dispenseId: out.dispense.id }, "Dispense handed over");
      res.json(out);
    })
    .post("/dispenses/:id/cancel", dispense, validate({ params: dispenseIdParams, body: cancelDispenseRequest }), async (req, res) => {
      const out = await cancelDispense({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, today: today() });
      req.log.info({ action: "pharmacy-dispense-cancelled", dispenseId: out.dispense.id }, "Dispense cancelled");
      res.json(out);
    })
    .get("/medicine-dues", collect, validate({ query: emptyRequest }), async (_req, res) => {
      res.json(await listDues(prisma));
    })
    .post(
      "/dispenses/:id/payment",
      collect,
      validate({ params: dispenseIdParams, body: medicinePaymentRequest }),
      requireIdempotencyKey(MEDICINE_PAYMENT_SCOPE),
      withPathInFingerprint(MEDICINE_PAYMENT_SCOPE),
      async (req, res) => {
        const out = await payDispense({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body, today: today() });
        req.log.info({ action: "pharmacy-medicines-paid", dispenseId: req.params.id, receiptId: out.receipt.id, mode: out.receipt.mode, replayed: out.replayed }, "Medicines paid");
        res.setHeader("Location", `/api/v1/billing/receipts/${out.receipt.id}`);
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ receipt: out.receipt });
      },
    );
}
