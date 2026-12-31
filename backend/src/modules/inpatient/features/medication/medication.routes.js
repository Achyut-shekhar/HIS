// Medicine orders (slice 20, M4, M10). Paths under /api/v1/inpatient. No prices in or out; ids only in logs, never a patient's name.
//   GET  /admissions/:id/medications?from=&to=            inpatient.chart.read          orders with checks, status, supply and dose slots (logged as an access)
//   POST /admissions/:id/medication-orders/check          inpatient.medication.order    the checks of an order, nothing saved
//   POST /admissions/:id/medication-orders                inpatient.medication.order    save an order (Idempotency-Key) -> 201 { order }
//   POST /medication-orders/:id/stop                      inpatient.medication.order    { version, reason } -> { order }
//   POST /medication-orders/:id/change                    inpatient.medication.order    (Idempotency-Key) { version, ...order } -> 201 { order, stopped }
//   POST /medication-orders/:id/administrations           inpatient.medication.administer (Idempotency-Key) chart a dose -> 201 { administration, order }
//   POST /medication-administrations/:id/entered-in-error inpatient.medication.administer { version, reason } -> { administration }
//   GET  /wards/:unitId/medicines-due                     inpatient.ward.care + inpatient.chart.read   due and overdue doses of the ward
//   GET  /wards/:unitId/missed-doses                      inpatient.ward.care + inpatient.chart.read   doses missed in the last two shifts, not closed
//   GET  /medication-times                                inpatient.chart.read          the dose times of each frequency, the due window, the shifts
import express from "express";
import {
  administerMedicationRequest,
  admissionIdParams,
  changeMedicationOrderRequest,
  checkMedicationOrderRequest,
  medicationAdministrationIdParams,
  medicationEnteredInErrorRequest,
  medicationOrderIdParams,
  medicationsQuery,
  placeMedicationOrderRequest,
  stopMedicationOrderRequest,
  unitIdParams,
} from "@his/shared/contracts/medication";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf } from "../../internal/common.js";
import { CARE, requireChartRead } from "../../internal/ward-care.js";
import * as admin from "./administration.service.js";
import * as lists from "./medication-lists.service.js";
import * as svc from "./medication.service.js";

const withPath = (scope, key = "id") => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params[key], ...req.body }) });
  next();
};

export function medicationRoutes({ prisma, now, opd }) {
  const read = requireChartRead();
  const order = requirePermission(CARE.MEDICATION_ORDER);
  const administer = requirePermission(CARE.ADMINISTER);
  const ward = requirePermission("inpatient.ward.care");
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  return express
    .Router()
    .get("/admissions/:id/medications", read, validate({ params: admissionIdParams, query: medicationsQuery }), async (req, res) => {
      res.json(await svc.getMedications({ ...base(req, res), id: req.params.id, query: res.locals.query }));
    })
    .get("/medication-times", read, async (req, res) => {
      res.json(await svc.medicationTimes({ prisma, ctx: requestContext(req, res) }));
    })
    .post("/admissions/:id/medication-orders/check", order, validate({ params: admissionIdParams, body: checkMedicationOrderRequest }), async (req, res) => {
      res.json(await svc.checkOrder({ ...base(req, res), id: req.params.id, body: req.body }));
    })
    .post("/admissions/:id/medication-orders", order, validate({ params: admissionIdParams, body: placeMedicationOrderRequest }), requireIdempotencyKey(svc.PLACE_MEDICATION_ORDER_SCOPE), withPath(svc.PLACE_MEDICATION_ORDER_SCOPE), async (req, res) => {
      const out = await svc.placeOrder({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body, opd });
      req.log.info({ action: "medication-ordered", admissionId: req.params.id, orderId: out.order.id, frequency: out.order.frequency, replayed: out.replayed }, "Medicine ordered");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ order: out.order });
    })
    .post("/medication-orders/:id/stop", order, validate({ params: medicationOrderIdParams, body: stopMedicationOrderRequest }), async (req, res) => {
      const out = await svc.stopOrder({ ...base(req, res), orderId: req.params.id, body: req.body });
      req.log.info({ action: "medication-stopped", orderId: req.params.id }, "Medicine order stopped");
      res.json(out);
    })
    .post("/medication-orders/:id/change", order, validate({ params: medicationOrderIdParams, body: changeMedicationOrderRequest }), requireIdempotencyKey(svc.CHANGE_MEDICATION_ORDER_SCOPE), withPath(svc.CHANGE_MEDICATION_ORDER_SCOPE), async (req, res) => {
      const out = await svc.changeOrder({ ...base(req, res), idem: res.locals.idempotency, orderId: req.params.id, body: req.body, opd });
      req.log.info({ action: "medication-changed", orderId: out.order.id, stoppedOrderId: req.params.id, replayed: out.replayed }, "Medicine order changed");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ order: out.order, stopped: out.stopped });
    })
    .post("/medication-orders/:id/administrations", administer, validate({ params: medicationOrderIdParams, body: administerMedicationRequest }), requireIdempotencyKey(admin.ADMINISTER_SCOPE), withPath(admin.ADMINISTER_SCOPE), async (req, res) => {
      const out = await admin.administer({ ...base(req, res), idem: res.locals.idempotency, orderId: req.params.id, body: req.body });
      req.log.info({ action: "dose-charted", orderId: req.params.id, administrationId: out.administration.id, outcome: out.administration.outcome, replayed: out.replayed }, "Dose charted");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ administration: out.administration, order: out.order });
    })
    .post("/medication-administrations/:id/entered-in-error", administer, validate({ params: medicationAdministrationIdParams, body: medicationEnteredInErrorRequest }), async (req, res) => {
      const out = await admin.enterInError({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "dose-entered-in-error", administrationId: req.params.id }, "Dose record entered in error");
      res.json(out);
    })
    .get("/wards/:unitId/medicines-due", ward, validate({ params: unitIdParams }), async (req, res) => {
      res.json(await lists.medicinesDue({ ...base(req, res), unitId: req.params.unitId }));
    })
    .get("/wards/:unitId/missed-doses", ward, validate({ params: unitIdParams }), async (req, res) => {
      res.json(await lists.missedDoses({ ...base(req, res), unitId: req.params.unitId }));
    });
}
