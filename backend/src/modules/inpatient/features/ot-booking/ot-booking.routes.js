// OT booking, the pre-anaesthetic check and the procedure consent (slice 22, O3, O4 and the lists of O9). Paths under /api/v1/ot (the shared
// contract header, shared/src/contracts/ot.js, lists them with their shapes). Ids are random UUIDs; no patient data is in a URL or a log.
import express from "express";
import {
  admissionOtParams,
  bookingIdParams,
  cancelBookingRequest,
  consentIdParams,
  createBookingRequest,
  createPacRequest,
  freeSlotsQuery,
  implantSearchRequest,
  procedureConsentRequest,
  rescheduleBookingRequest,
  scheduleQuery,
  voidProcedureConsentRequest,
} from "@his/shared/contracts/ot";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { callerOf, requireAnyPermission } from "../../internal/common.js";
import { requireChartRead } from "../../internal/ward-care.js";
import { OT } from "../../internal/ot-view.js";
import * as booking from "./ot-booking.service.js";

/** A creating POST on a path id: the id is part of what the key stands for. */
const withPath = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { ...req.params, ...req.body }) });
  next();
};

/** `chartCases(tx, bookingIds, { caller, now })` -> Map booking id -> ChartCase: the case feature plugs in here (part 2). */
export function otBookingRoutes({ prisma, now, chartCases = null }) {
  const base = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: callerOf(req), now: now() });
  const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
  const BOOK = requirePermission(OT.BOOK, { hospitalWide: true });
  return express
    .Router()
    .get("/theatres", requireAnyPermission(OT.SCHEDULE, OT.BOOK, OT.PAC, OT.CASE), async (req, res) => {
      res.json(await booking.listTheatres({ prisma, caller: callerOf(req) }));
    })
    .get("/schedule", requirePermission(OT.SCHEDULE), validate({ query: scheduleQuery }), async (req, res) => {
      res.json(await booking.getSchedule({ prisma, caller: callerOf(req), query: res.locals.query, now: now() }));
    })
    .get("/free-slots", BOOK, validate({ query: freeSlotsQuery }), async (req, res) => {
      res.json(await booking.freeSlots({ prisma, query: res.locals.query, now: now() }));
    })
    .get("/pac-queue", requirePermission(OT.PAC, { hospitalWide: true }), async (req, res) => {
      res.json(await booking.pacQueue({ prisma, caller: callerOf(req), now: now() }));
    })
    .get("/admissions/:id/ot", requireChartRead(), validate({ params: admissionOtParams }), async (req, res) => {
      res.json(await booking.chartOt({ ...base(req, res), id: req.params.id, chartCases }));
    })
    .get("/admissions/:id/ot-options", BOOK, validate({ params: admissionOtParams }), async (req, res) => {
      res.json(await booking.bookingOptions({ prisma, caller: callerOf(req), id: req.params.id }));
    })
    .post("/implant-items/search", BOOK, validate({ body: implantSearchRequest }), async (req, res) => {
      res.json(await booking.searchImplants({ prisma, body: req.body }));
    })
    .post("/admissions/:id/ot-bookings", BOOK, validate({ params: admissionOtParams, body: createBookingRequest }), requireIdempotencyKey(booking.CREATE_BOOKING_SCOPE), withPath(booking.CREATE_BOOKING_SCOPE), async (req, res) => {
      const out = await booking.createBooking({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "ot-booked", admissionId: req.params.id, bookingId: out.booking.id, replayed: out.replayed }, "OT booked");
      replay(res, out);
      res.status(out.status).json({ booking: out.booking });
    })
    .get("/bookings/:id", requireAnyPermission(OT.SCHEDULE, "records.chart.read"), validate({ params: bookingIdParams }), async (req, res) => {
      res.json(await booking.getBooking({ ...base(req, res), id: req.params.id }));
    })
    .post("/bookings/:id/reschedule", BOOK, validate({ params: bookingIdParams, body: rescheduleBookingRequest }), async (req, res) => {
      const out = await booking.rescheduleBooking({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "ot-rescheduled", bookingId: req.params.id }, "OT booking rescheduled");
      res.json(out);
    })
    .post("/bookings/:id/cancel", requireAnyPermission(OT.BOOK, OT.CASE), validate({ params: bookingIdParams, body: cancelBookingRequest }), async (req, res) => {
      const out = await booking.cancelBooking({ ...base(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "ot-cancelled", bookingId: req.params.id }, "OT booking cancelled");
      res.json(out);
    })
    .post("/bookings/:id/pac", requirePermission(OT.PAC, { hospitalWide: true }), validate({ params: bookingIdParams, body: createPacRequest }), requireIdempotencyKey(booking.PAC_SCOPE), withPath(booking.PAC_SCOPE), async (req, res) => {
      const out = await booking.recordPac({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "ot-pac-recorded", bookingId: req.params.id, fitness: req.body.fitness, replayed: out.replayed }, "Pre-anaesthetic check recorded");
      replay(res, out);
      res.status(out.status).json({ pac: out.pac, booking: out.booking });
    })
    .post("/bookings/:id/consents", BOOK, validate({ params: bookingIdParams, body: procedureConsentRequest }), requireIdempotencyKey(booking.CONSENT_SCOPE), withPath(booking.CONSENT_SCOPE), async (req, res) => {
      const out = await booking.recordConsent({ ...base(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
      req.log.info({ action: "ot-consent-recorded", bookingId: req.params.id, replayed: out.replayed }, "Procedure consent recorded");
      replay(res, out);
      res.status(out.status).json({ consent: out.consent, booking: out.booking });
    })
    .post("/bookings/:id/consents/:consentId/void", BOOK, validate({ params: consentIdParams, body: voidProcedureConsentRequest }), async (req, res) => {
      const out = await booking.voidConsent({ ...base(req, res), id: req.params.id, consentId: req.params.consentId, body: req.body });
      req.log.info({ action: "ot-consent-voided", bookingId: req.params.id }, "Procedure consent voided");
      res.json(out);
    });
}
