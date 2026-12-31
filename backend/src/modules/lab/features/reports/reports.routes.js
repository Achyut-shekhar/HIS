// What clinicians read (spec slice 11, API). Logged: ids, never names or values.
//   GET /lab/visits/:encounterId/results     lab.report.read (values) or lab.status.read (words only)
//   GET /lab/tests/:orderItemId/report       lab.report.read
// Grants are hospital-wide, except the ICU doctor's: held for a unit, it reads the visits of the admissions in that unit (ipd_doctor_may), else 404.
// Front office and cashiers hold neither and get 403.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { emptyRequest } from "@his/shared/contracts/common";
import { labEncounterParams, labOrderItemParams, reportQuery } from "@his/shared/contracts/lab";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { holdsAny } from "../../internal/lab-common.js";
import { asUuid, unitDoctorReader } from "../../internal/unit-reader.js";
import { getReport } from "../results/results.service.js";
import { getVisitResults } from "./reports.service.js";

export function reportsRoutes({ prisma, now }) {
  requirePermission("lab.report.read"); // an unknown code throws when the router is built
  // A doctor holding the read permission for a unit only (the ICU doctor) reads the visits of the admissions in their unit (F4); hospital-wide holders as before.
  const readReport = unitDoctorReader({
    prisma,
    code: "lab.report.read",
    encounterOf: async (db, params) => (await db.$queryRaw`SELECT encounter_id::text AS id FROM clinical_order_item WHERE id = ${asUuid(params.orderItemId)}::uuid`)[0]?.id ?? null,
  });
  const seeStatus = unitDoctorReader({
    prisma,
    code: "lab.report.read",
    alsoPass: ["lab.status.read"],
    encounterOf: async (db, params) => (await db.$queryRaw`SELECT id::text AS id FROM encounter WHERE id = ${asUuid(params.encounterId)}::uuid`)[0]?.id ?? null,
  });
  const today = () => hospitalDate(now());
  return express
    .Router()
    .get("/visits/:encounterId/results", seeStatus, validate({ params: labEncounterParams, query: emptyRequest }), async (req, res) => {
      res.json(
        await getVisitResults({
          prisma,
          ctx: requestContext(req, res),
          encounterId: req.params.encounterId,
          staffId: req.auth.staffId ?? null,
          full: holdsAny(req.auth, "lab.report.read") || req.unitDoctor === true,
          today: today(),
          now: now(),
        }),
      );
    })
    .get("/tests/:orderItemId/report", readReport, validate({ params: labOrderItemParams, query: reportQuery }), async (req, res) => {
      res.json(await getReport({ prisma, ctx: requestContext(req, res), orderItemId: req.params.orderItemId, versionNo: res.locals.query?.version, today: today() }));
    });
}
