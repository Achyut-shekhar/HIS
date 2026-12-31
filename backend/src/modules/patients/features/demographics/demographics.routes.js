// One patient's record, by id (a random UUID: never patient data in a URL).
//
// GET /patients/:id: open it (§5.3). Not rate-limited: ids cannot be guessed,
// so this cannot be used to walk the records. A MERGED record is returned as
// it is (200, with mergedInto); the screen sends the user on to the survivor.
//
// PATCH /patients/:id: correct its registration details (§5.4), with a
// reason. Needs update AND read (the answer shows the whole record), both
// hospital-wide. The body's version makes a repeat fail safely, so there is
// no Idempotency-Key.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { patientIdParams, updatePatientRequest } from "@his/shared/contracts/patients";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { editPatient, openPatient } from "./demographics.service.js";

export function demographicsRoutes({ prisma, now }) {
  return express
    .Router()
    .get(
      "/:id",
      requirePermission("patients.patient.read", { hospitalWide: true }),
      validate({ params: patientIdParams }),
      async (req, res) => {
        const mergeReasons = req.auth?.permissions?.get("patients.merge.read")?.all === true;
        const patient = await openPatient({ prisma, ctx: requestContext(req, res), id: req.params.id, mergeReasons });
        if (!patient) throw problems.notFound();
        res.json({ patient });
      },
    )
    .patch(
      "/:id",
      requirePermission("patients.patient.update", { hospitalWide: true }),
      requirePermission("patients.patient.read", { hospitalWide: true }),
      validate({ params: patientIdParams, body: updatePatientRequest }),
      async (req, res) => {
        const today = hospitalDate(now());
        const { patient } = await editPatient({ prisma, ctx: requestContext(req, res), id: req.params.id, request: req.body, today });
        res.json({ patient });
      },
    );
}
