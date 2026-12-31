// The pharmacist's inpatient medicine orders (slice 20, M5, IC4). Paths under /api/v1/pharmacy; every grant is hospital-wide. Logged: ids and
// codes, never a name. The second check of a high-alert medicine is decided in the Approvals inbox (the kind pharmacy.high_alert_check).
//   GET  /medication-orders?tab=verify|second-check|rejected   pharmacy.medication.verify   the rows (patient, ward, bed, allergies, order, checks)
//   POST /medication-orders/:id/verify   { version }           pharmacy.medication.verify   verified, or waiting for the second check -> { order, approvalId }
//   POST /medication-orders/:id/reject   { version, reason }   pharmacy.medication.verify   -> { order }
import express from "express";
import { medicationOrderIdParams, pharmacyMedicationOrdersQuery, rejectMedicationOrderRequest, verifyMedicationOrderRequest } from "@his/shared/contracts/medication";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import * as svc from "./medication-orders.service.js";

export function medicationOrdersRoutes({ prisma, now, approvals }) {
  const verify = requirePermission("pharmacy.medication.verify", { hospitalWide: true });
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), auth: req.auth, now: now() });
  return express
    .Router()
    .get("/medication-orders", verify, validate({ query: pharmacyMedicationOrdersQuery }), async (req, res) => {
      res.json(await svc.listOrders({ ...base(req, res), tab: res.locals.query.tab }));
    })
    .post("/medication-orders/:id/verify", verify, validate({ params: medicationOrderIdParams, body: verifyMedicationOrderRequest }), async (req, res) => {
      const out = await svc.verifyOrder({ ...base(req, res), orderId: req.params.id, body: req.body, approvals });
      req.log.info({ action: "medication-verified", orderId: req.params.id, awaitingSecondCheck: out.approvalId !== null }, "Medicine order verified");
      res.json(out);
    })
    .post("/medication-orders/:id/reject", verify, validate({ params: medicationOrderIdParams, body: rejectMedicationOrderRequest }), async (req, res) => {
      const out = await svc.rejectOrder({ ...base(req, res), orderId: req.params.id, body: req.body });
      req.log.info({ action: "medication-rejected", orderId: req.params.id }, "Medicine order rejected");
      res.json(out);
    });
}
