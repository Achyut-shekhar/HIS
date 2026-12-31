// /api/v1/opd vitals routes (Phase 1 slice 4, C2/C3/C9).
import express from "express";
import { recordVitalsRequest, visitIdParams, vitalsIdParams, vitalsInErrorRequest } from "@his/shared/contracts/clinical";
import { hospitalDate } from "@his/shared/dates";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { getVisitVitals, RECORD_VITALS_SCOPE, recordVitals, vitalsEnteredInError, vitalsWorklist } from "./vitals.service.js";

export function vitalsRoutes({ prisma, now }) {
  const router = express.Router();

  router.get("/vitals/worklist", requirePermission("opd.vitals.record", { hospitalWide: true }), async (req, res) => {
    res.json(await vitalsWorklist(prisma, { today: hospitalDate(now()) }));
  });

  router.get(
    "/visits/:id/vitals",
    requirePermission("opd.vitals.read", { hospitalWide: true }),
    validate({ params: visitIdParams }),
    async (req, res) => {
      res.json(await getVisitVitals({ prisma, ctx: requestContext(req, res), visitId: req.params.id, today: hospitalDate(now()) }));
    },
  );

  router.post(
    "/visits/:id/vitals",
    requirePermission("opd.vitals.record", { hospitalWide: true }),
    validate({ params: visitIdParams, body: recordVitalsRequest }),
    requireIdempotencyKey(RECORD_VITALS_SCOPE),
    async (req, res) => {
      const out = await recordVitals({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        visitId: req.params.id,
        body: req.body,
        today: hospitalDate(now()),
      });
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ vitals: out.vitals });
    },
  );

  router.post(
    "/vitals/:id/entered-in-error",
    requirePermission("opd.vitals.record", { hospitalWide: true }),
    validate({ params: vitalsIdParams, body: vitalsInErrorRequest }),
    async (req, res) => {
      const vitals = await vitalsEnteredInError({ prisma, ctx: requestContext(req, res), vitalsId: req.params.id, body: req.body });
      res.json({ vitals });
    },
  );

  return router;
}
