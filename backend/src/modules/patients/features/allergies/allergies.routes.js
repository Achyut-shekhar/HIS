// /api/v1/patients/:id/allergies routes (Phase 1 slice 4, C4/C9).
import express from "express";
import { addAllergyRequest, allergiesQuery, allergyInErrorRequest, allergyParams, noKnownAllergiesRequest, patientIdParams } from "@his/shared/contracts/patients";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { ADD_ALLERGY_SCOPE, addAllergy, getAllergies, markAllergyInError, recordNoneKnown } from "./allergies.service.js";

export function allergiesRoutes({ prisma }) {
  const router = express.Router();

  router.get(
    "/:id/allergies",
    // Any scope (slice 23): an ICU doctor holds it per unit and reads the list only of a patient whose current bed is in their unit (a 404 otherwise).
    requirePermission("patients.allergy.read"),
    validate({ params: patientIdParams, query: allergiesQuery }),
    async (req, res) => {
      const scope = res.locals.scope;
      const view = await getAllergies({
        prisma,
        ctx: requestContext(req, res),
        patientId: req.params.id,
        visitId: req.query.visitId ?? null,
        inUnits: scope?.all === true ? null : [...(scope?.units ?? [])],
      });
      res.json(view);
    },
  );

  router.post(
    "/:id/allergies",
    requirePermission("patients.allergy.record", { hospitalWide: true }),
    validate({ params: patientIdParams, body: addAllergyRequest }),
    requireIdempotencyKey(ADD_ALLERGY_SCOPE),
    async (req, res) => {
      const out = await addAllergy({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, patientId: req.params.id, body: req.body });
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ allergies: out.allergies });
    },
  );

  router.post(
    "/:id/allergies/:allergyId/entered-in-error",
    requirePermission("patients.allergy.record", { hospitalWide: true }),
    validate({ params: allergyParams, body: allergyInErrorRequest }),
    async (req, res) => {
      const allergies = await markAllergyInError({
        prisma,
        ctx: requestContext(req, res),
        patientId: req.params.id,
        allergyId: req.params.allergyId,
        body: req.body,
      });
      res.json({ allergies });
    },
  );

  router.post(
    "/:id/allergies/none-known",
    requirePermission("patients.allergy.record", { hospitalWide: true }),
    validate({ params: patientIdParams, body: noKnownAllergiesRequest }),
    async (req, res) => {
      const allergies = await recordNoneKnown({ prisma, ctx: requestContext(req, res), patientId: req.params.id, body: req.body });
      res.json({ allergies });
    },
  );

  return router;
}
