// The radiographer's steps (spec slice 12, API). Logged: ids and codes, never names.
//   POST /radiology/today/search                    radiology.study.perform
//   POST /radiology/studies/:bookingId/check-in     radiology.study.perform
//   POST /radiology/studies/:bookingId/consent      radiology.study.perform
//   POST /radiology/studies/:bookingId/start        radiology.study.perform
//   POST /radiology/studies/:bookingId/finish       radiology.study.perform
// Every grant is hospital-wide.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { checkInRequest, consentRequest, finishRequest, startRequest, studyBookingParams, todaySearchRequest } from "@his/shared/contracts/radiology";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { checkIn, finishStudy, recordConsent, searchToday, startStudy } from "./studies.service.js";

export function studiesRoutes({ prisma, now }) {
  const perform = requirePermission("radiology.study.perform", { hospitalWide: true });
  const today = () => hospitalDate(now());
  const step = (path, schema, action, run) =>
    [path, perform, validate({ params: studyBookingParams, body: schema }), async (req, res) => {
      const out = await run({ prisma, ctx: requestContext(req, res), id: req.params.bookingId, body: req.body, now: now(), today: today() });
      req.log.info({ action, bookingId: req.params.bookingId }, "Study step");
      res.json(out);
    }];
  return express
    .Router()
    .post("/today/search", perform, validate({ body: todaySearchRequest }), async (req, res) => {
      res.json(await searchToday({ prisma, machineId: req.body.machineId, cursor: req.body.cursor, now: now(), today: today() }));
    })
    .post(...step("/studies/:bookingId/check-in", checkInRequest, "radiology-checked-in", checkIn))
    .post(...step("/studies/:bookingId/consent", consentRequest, "radiology-consent-recorded", recordConsent))
    .post(...step("/studies/:bookingId/start", startRequest, "radiology-study-started", startStudy))
    .post(...step("/studies/:bookingId/finish", finishRequest, "radiology-study-finished", finishStudy));
}
