// E-prescriptions (spec slice 6, section 4). Logged: ids, codes and the action,
// never names, doses or reasons.
//   POST /opd/visits/:id/prescriptions/check  opd.prescription.write  the three checks, saves nothing
//   POST /opd/visits/:id/prescriptions        opd.prescription.write  sign and send (Idempotency-Key)
//   GET  /opd/visits/:id/prescriptions        opd.prescription.read   the visit's prescriptions (an access row)
//   POST /opd/prescriptions/:id/cancel        opd.prescription.write  cancel a signed one of the doctor's own visit
//   GET  /opd/prescriptions/today             opd.prescription.read   today's signed prescriptions
// opd.prescription.write is accepted for any scope (the visit's own doctor is
// the real gate: anyone else's visit is a 404); reading is hospital-wide.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { opdNoQuery } from "@his/shared/contracts/opd";
import {
  cancelPrescriptionRequest,
  checkPrescriptionRequest,
  prescriptionIdParams,
  signPrescriptionRequest,
  visitIdParams,
} from "@his/shared/contracts/prescriptions";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { cancelPrescription, checkPrescription, getPrescriptions, listToday, SIGN_PRESCRIPTION_SCOPE, signPrescription } from "./prescriptions.service.js";

/** The visit a creating POST is about is in its path, so it joins the key's fingerprint (as orders.routes does). */
const withPathInFingerprint = (scope) => (req, res, next) => {
  const idem = res.locals.idempotency;
  res.locals.idempotency = Object.freeze({ ...idem, requestHash: fingerprint(scope, { visitId: req.params.id, ...req.body }) });
  next();
};

export function prescriptionsRoutes({ prisma, now }) {
  const write = requirePermission("opd.prescription.write");
  const read = requirePermission("opd.prescription.read", { hospitalWide: true });
  const today = () => hospitalDate(now());

  return express
    .Router()
    .get("/prescriptions/today", read, async (req, res) => {
      res.json(await listToday(prisma, { today: today() }));
    })
    .post("/visits/:id/prescriptions/check", write, validate({ params: visitIdParams, body: checkPrescriptionRequest }), async (req, res) => {
      res.json(await checkPrescription({ prisma, ctx: requestContext(req, res), visitId: req.params.id, staffId: req.auth.staffId, body: req.body, today: today() }));
    })
    .get("/visits/:id/prescriptions", read, validate({ params: visitIdParams, query: opdNoQuery }), async (req, res) => {
      res.json(await getPrescriptions({ prisma, ctx: requestContext(req, res), visitId: req.params.id }));
    })
    .post(
      "/visits/:id/prescriptions",
      write,
      validate({ params: visitIdParams, body: signPrescriptionRequest }),
      requireIdempotencyKey(SIGN_PRESCRIPTION_SCOPE),
      withPathInFingerprint(SIGN_PRESCRIPTION_SCOPE),
      async (req, res) => {
        const out = await signPrescription({
          prisma,
          ctx: requestContext(req, res),
          idem: res.locals.idempotency,
          visitId: req.params.id,
          staffId: req.auth.staffId,
          body: req.body,
          today: today(),
        });
        req.log.info({ action: "opd-prescription-signed", visitId: req.params.id, prescriptionId: out.prescription.id, lines: out.prescription.lines.length, replayed: out.replayed }, "OPD prescription signed");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ prescription: out.prescription });
      },
    )
    .post("/prescriptions/:id/cancel", write, validate({ params: prescriptionIdParams, body: cancelPrescriptionRequest }), async (req, res) => {
      const out = await cancelPrescription({ prisma, ctx: requestContext(req, res), id: req.params.id, staffId: req.auth.staffId, body: req.body });
      req.log.info({ action: "opd-prescription-cancelled", prescriptionId: req.params.id }, "OPD prescription cancelled");
      res.json(out);
    });
}
