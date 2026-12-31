// Reports and what clinicians read (spec slice 12, API). Logged: ids and codes, never names or report text.
//   POST /radiology/reporting/search                       radiology.report.write
//   GET  /radiology/studies/:bookingId/report-draft        radiology.report.write
//   PUT  /radiology/studies/:bookingId/report-draft        radiology.report.write
//   POST /radiology/studies/:bookingId/release             radiology.report.write (Idempotency-Key)
//   POST /radiology/studies/:bookingId/amend               radiology.report.write (Idempotency-Key)
//   GET  /radiology/studies/:bookingId/report?version=     radiology.report.read
//   GET  /radiology/visits/:encounterId/imaging            radiology.report.read (reports) or radiology.status.read (words only)
// Grants are hospital-wide, except the ICU doctor's read: held for a unit, it reads the studies and visits of the admissions in that unit (ipd_doctor_may), else 404.
// Front office and cashiers hold none of them and get 403.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { emptyRequest } from "@his/shared/contracts/common";
import { amendRequest, imagingEncounterParams, releaseRequest, reportingSearchRequest, reportQuery, saveDraftRequest, studyBookingParams } from "@his/shared/contracts/radiology";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { holdsAny } from "../../internal/radiology-common.js";
import { asUuid, unitDoctorReader } from "../../internal/unit-reader.js";
import { AMEND_SCOPE, RELEASE_SCOPE, amend, getDraft, getReport, getVisitImaging, release, saveDraft, searchReporting } from "./reporting.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { bookingId: req.params.bookingId, ...req.body }) });
  next();
};

export function reportingRoutes({ prisma, config, now }) {
  const write = requirePermission("radiology.report.write", { hospitalWide: true });
  requirePermission("radiology.report.read"); // an unknown code throws when the router is built
  // A doctor holding the read permission for a unit only (the ICU doctor) reads the studies of the admissions in their unit (F4); hospital-wide holders as before.
  const read = unitDoctorReader({
    prisma,
    code: "radiology.report.read",
    encounterOf: async (db, params) => (await db.$queryRaw`SELECT encounter_id::text AS id FROM rad_booking WHERE id = ${asUuid(params.bookingId)}::uuid`)[0]?.id ?? null,
  });
  const seeStatus = unitDoctorReader({
    prisma,
    code: "radiology.report.read",
    alsoPass: ["radiology.status.read"],
    encounterOf: async (db, params) => (await db.$queryRaw`SELECT id::text AS id FROM encounter WHERE id = ${asUuid(params.encounterId)}::uuid`)[0]?.id ?? null,
  });
  const today = () => hospitalDate(now());
  const pacsTemplate = config?.PACS_VIEWER_URL_TEMPLATE ?? null;
  return express
    .Router()
    .post("/reporting/search", write, validate({ body: reportingSearchRequest }), async (req, res) => {
      res.json(await searchReporting({ prisma, tab: req.body.tab, cursor: req.body.cursor, today: today() }));
    })
    .get("/studies/:bookingId/report-draft", write, validate({ params: studyBookingParams, query: emptyRequest }), async (req, res) => {
      res.json(await getDraft({ prisma, ctx: requestContext(req, res), id: req.params.bookingId, today: today() }));
    })
    .put("/studies/:bookingId/report-draft", write, validate({ params: studyBookingParams, body: saveDraftRequest }), async (req, res) => {
      const out = await saveDraft({ prisma, ctx: requestContext(req, res), id: req.params.bookingId, body: req.body, now: now(), today: today() });
      req.log.info({ action: "radiology-draft-saved", bookingId: req.params.bookingId }, "Report draft saved");
      res.json(out);
    })
    .post(
      "/studies/:bookingId/release",
      write,
      validate({ params: studyBookingParams, body: releaseRequest }),
      requireIdempotencyKey(RELEASE_SCOPE),
      withPathInFingerprint(RELEASE_SCOPE),
      async (req, res) => {
        const out = await release({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, id: req.params.bookingId, body: req.body, now: now(), today: today() });
        req.log.info({ action: "radiology-report-released", bookingId: req.params.bookingId, versionNo: out.report.versionNo, critical: out.critical !== null, replayed: out.replayed }, "Report released");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ draft: out.draft, report: out.report, critical: out.critical });
      },
    )
    .post(
      "/studies/:bookingId/amend",
      write,
      validate({ params: studyBookingParams, body: amendRequest }),
      requireIdempotencyKey(AMEND_SCOPE),
      withPathInFingerprint(AMEND_SCOPE),
      async (req, res) => {
        const out = await amend({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, id: req.params.bookingId, body: req.body, now: now(), today: today() });
        req.log.info({ action: "radiology-report-amended", bookingId: req.params.bookingId, versionNo: out.report.versionNo, replayed: out.replayed }, "Report amended");
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ draft: out.draft, report: out.report, critical: out.critical });
      },
    )
    .get("/studies/:bookingId/report", read, validate({ params: studyBookingParams, query: reportQuery }), async (req, res) => {
      res.json(await getReport({ prisma, ctx: requestContext(req, res), id: req.params.bookingId, versionNo: res.locals.query?.version, today: today() }));
    })
    .get("/visits/:encounterId/imaging", seeStatus, validate({ params: imagingEncounterParams, query: emptyRequest }), async (req, res) => {
      res.json(
        await getVisitImaging({
          prisma,
          ctx: requestContext(req, res),
          encounterId: req.params.encounterId,
          staffId: req.auth.staffId ?? null,
          full: holdsAny(req.auth, "radiology.report.read") || req.unitDoctor === true,
          pacsTemplate,
          now: now(),
          today: today(),
        }),
      );
    });
}
