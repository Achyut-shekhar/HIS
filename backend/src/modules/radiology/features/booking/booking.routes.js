// Booking (spec slice 12, API). Logged: ids and codes, never names.
//   POST /radiology/to-book/search                 radiology.booking.manage
//   POST /radiology/calendar                       radiology.calendar.read
//   POST /radiology/bookings                       radiology.booking.manage (Idempotency-Key)
//   POST /radiology/bookings/:id/reschedule        radiology.booking.manage
//   POST /radiology/bookings/:id/cancel            radiology.booking.manage
//   POST /radiology/bookings/:id/no-show           radiology.booking.manage
//   GET  /radiology/bookings/:id/slip              radiology.booking.manage
// Every grant is hospital-wide.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { emptyRequest } from "@his/shared/contracts/common";
import { bookingIdParams, bookRequest, calendarRequest, cancelBookingRequest, noShowRequest, rescheduleRequest, toBookSearchRequest } from "@his/shared/contracts/radiology";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { BOOK_SCOPE, book, cancel, getCalendar, getSlip, noShow, reschedule, searchToBook } from "./booking.service.js";

export function bookingRoutes({ prisma, now }) {
  const manage = requirePermission("radiology.booking.manage", { hospitalWide: true });
  const calendar = requirePermission("radiology.calendar.read", { hospitalWide: true });
  const today = () => hospitalDate(now());
  return express
    .Router()
    .post("/to-book/search", manage, validate({ body: toBookSearchRequest }), async (req, res) => {
      res.json(await searchToBook({ prisma, cursor: req.body.cursor, now: now(), today: today() }));
    })
    .post("/calendar", calendar, validate({ body: calendarRequest }), async (req, res) => {
      res.json(await getCalendar({ prisma, date: req.body.date, machineIds: req.body.machineIds, now: now(), today: today() }));
    })
    .post("/bookings", manage, validate({ body: bookRequest }), requireIdempotencyKey(BOOK_SCOPE), async (req, res) => {
      const out = await book({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body, now: now(), today: today() });
      req.log.info({ action: "radiology-booked", bookingId: out.booking.id, machineId: out.booking.machine.id, replayed: out.replayed }, "Study booked");
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ booking: out.booking, slip: out.slip });
    })
    .post("/bookings/:id/reschedule", manage, validate({ params: bookingIdParams, body: rescheduleRequest }), async (req, res) => {
      const out = await reschedule({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, now: now(), today: today() });
      req.log.info({ action: "radiology-rescheduled", bookingId: req.params.id }, "Booking moved");
      res.json(out);
    })
    .post("/bookings/:id/cancel", manage, validate({ params: bookingIdParams, body: cancelBookingRequest }), async (req, res) => {
      const out = await cancel({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, today: today() });
      req.log.info({ action: "radiology-booking-cancelled", bookingId: req.params.id }, "Booking cancelled");
      res.json(out);
    })
    .post("/bookings/:id/no-show", manage, validate({ params: bookingIdParams, body: noShowRequest }), async (req, res) => {
      const out = await noShow({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, now: now(), today: today() });
      req.log.info({ action: "radiology-no-show", bookingId: req.params.id }, "Booking marked as not come");
      res.json(out);
    })
    .get("/bookings/:id/slip", manage, validate({ params: bookingIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getSlip({ prisma, ctx: requestContext(req, res), id: req.params.id, now: now(), today: today() }));
    });
}
