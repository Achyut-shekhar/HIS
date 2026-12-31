// Appointments (slice 18, spec A5-A9). Grants are hospital-wide, except opd.appointment.mine (any scope: the
// service narrows to the signed-in doctor's own staff record, which is the real gate). Logged: ids, codes and the
// action, never a name, a phone or a reason. Searches are POSTs: nothing about a patient is in a URL.
//   POST /opd/appointments                    opd.appointment.book (Idempotency-Key)   { appointment, phoneMatches }
//   POST /opd/appointments/search             opd.appointment.read   { appointments, nextCursor }
//   GET  /opd/appointments/day?date=&departmentId=&doctorStaffId=   opd.appointment.read
//   GET  /opd/appointments/reminders?date=    opd.appointment.book
//   GET  /opd/appointments/to-rebook          opd.appointment.read
//   GET  /opd/appointments/mine?from=&to=     opd.appointment.mine
//   GET  /opd/appointments/:id                opd.appointment.read
//   POST /opd/appointments/:id/reschedule     opd.appointment.book (Idempotency-Key)
//   POST /opd/appointments/:id/cancel         opd.appointment.cancel
//   POST /opd/appointments/:id/reminder       opd.appointment.book
//   POST /opd/appointments/:id/check-in       opd.appointment.checkin and opd.visit.create (Idempotency-Key)  { appointment, visit }
//   GET  /opd/patients/:patientId/appointments  opd.appointment.read (the patient's page card)
import express from "express";
import { addDays, hospitalDate } from "@his/shared/dates";
import {
  appointmentDayQuery,
  appointmentIdParams,
  appointmentSearchRequest,
  bookAppointmentRequest,
  cancelAppointmentRequest,
  checkInRequest,
  mineQuery,
  reminderRequest,
  remindersQuery,
  rescheduleAppointmentRequest,
} from "@his/shared/contracts/appointments";
import { opdNoQuery, patientVisitsParams } from "@his/shared/contracts/opd";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { seesAmounts } from "../../internal/visit-view.js";
import {
  BOOK_SCOPE,
  bookAppointment,
  cancelAppointmentOf,
  CHECKIN_SCOPE,
  checkIn,
  dayGrid,
  getAppointment,
  mineList,
  patientAppointments,
  recordReminderOf,
  reminderList,
  RESCHEDULE_SCOPE,
  rescheduleAppointment,
  searchAppointments,
  toRebookList,
} from "./appointments.service.js";

/** The appointment a creating POST is about is in its path, so it joins the key's fingerprint (as the visits routes do). */
const withPathInFingerprint = (scope) => (req, res, next) => {
  const idem = res.locals.idempotency;
  res.locals.idempotency = Object.freeze({ ...idem, requestHash: fingerprint(scope, { appointmentId: req.params.id, ...req.body }) });
  next();
};

export function appointmentsRoutes({ prisma, now, lookupLimit }) {
  const hospitalWide = { hospitalWide: true };
  const read = requirePermission("opd.appointment.read", hospitalWide);
  const book = requirePermission("opd.appointment.book", hospitalWide);
  const cancel = requirePermission("opd.appointment.cancel", hospitalWide);
  const checkin = requirePermission("opd.appointment.checkin", hospitalWide);
  const createVisit = requirePermission("opd.visit.create", hospitalWide);
  const mine = requirePermission("opd.appointment.mine");
  const today = () => hospitalDate(now());
  const answer = (req, res, out, action) => {
    req.log.info({ action, appointmentId: out.appointment.id, status: out.appointment.status, replayed: out.replayed }, "appointment");
    res.setHeader("Location", `/api/v1/opd/appointments/${out.appointment.id}`);
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
  };

  return express
    .Router()
    .post("/appointments", book, validate({ body: bookAppointmentRequest }), requireIdempotencyKey(BOOK_SCOPE), async (req, res) => {
      const at = now();
      const out = await bookAppointment({
        prisma,
        ctx: requestContext(req, res),
        idem: res.locals.idempotency,
        body: req.body,
        now: at,
        today: hospitalDate(at),
        mayReadPatients: req.auth.permissions.get("patients.patient.read")?.all === true,
      });
      answer(req, res, out, "opd-appointment-booked");
      res.status(out.status).json({ appointment: out.appointment, phoneMatches: out.phoneMatches });
    })
    .post("/appointments/search", read, validate({ body: appointmentSearchRequest }), lookupLimit.middleware, async (req, res) => {
      const ctx = requestContext(req, res);
      const out = await searchAppointments({ prisma, ctx, body: req.body, today: today() });
      // Every search is a number lookup (appointment number, UHID or mobile): a first page that finds nothing costs extra, as a
      // patient search by number does, so guessing numbers here runs into the limit as fast as it does there.
      if (out.appointments.length === 0 && req.body.cursor === undefined) await lookupLimit.penalise(ctx);
      req.log.info({ action: "opd-appointment-search", results: out.appointments.length }, "appointments searched");
      res.json(out);
    })
    .get("/appointments/day", read, validate({ query: appointmentDayQuery }), async (req, res) => {
      const q = res.locals.query;
      const at = now();
      res.json(await dayGrid(prisma, { date: q.date, departmentId: q.departmentId ?? null, doctorStaffId: q.doctorStaffId ?? null, today: hospitalDate(at), now: at }));
    })
    .get("/appointments/reminders", book, validate({ query: remindersQuery }), async (req, res) => {
      const t = today();
      res.json(await reminderList(prisma, { date: res.locals.query.date ?? addDays(t, 1), today: t }));
    })
    .get("/appointments/to-rebook", read, validate({ query: opdNoQuery }), async (req, res) => {
      res.json(await toRebookList(prisma, { today: today() }));
    })
    .get("/appointments/mine", mine, validate({ query: mineQuery }), async (req, res) => {
      const q = res.locals.query;
      res.json(await mineList(prisma, { staffId: req.auth.staffId ?? null, from: q.from, to: q.to, today: today() }));
    })
    .get("/appointments/:id", read, validate({ params: appointmentIdParams, query: opdNoQuery }), async (req, res) => {
      res.json({ appointment: await getAppointment({ prisma, ctx: requestContext(req, res), id: req.params.id, today: today() }) });
    })
    .post(
      "/appointments/:id/reschedule",
      book,
      validate({ params: appointmentIdParams, body: rescheduleAppointmentRequest }),
      requireIdempotencyKey(RESCHEDULE_SCOPE),
      withPathInFingerprint(RESCHEDULE_SCOPE),
      async (req, res) => {
        const at = now();
        const out = await rescheduleAppointment({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body, now: at, today: hospitalDate(at) });
        answer(req, res, out, "opd-appointment-rescheduled");
        res.status(out.status).json({ appointment: out.appointment, phoneMatches: [] });
      },
    )
    .post("/appointments/:id/cancel", cancel, validate({ params: appointmentIdParams, body: cancelAppointmentRequest }), async (req, res) => {
      const appointment = await cancelAppointmentOf({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, today: today() });
      req.log.info({ action: "opd-appointment-cancelled", appointmentId: appointment.id, kind: appointment.cancel?.kind }, "appointment cancelled");
      res.json({ appointment });
    })
    .post("/appointments/:id/reminder", book, validate({ params: appointmentIdParams, body: reminderRequest }), async (req, res) => {
      const appointment = await recordReminderOf({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, today: today() });
      req.log.info({ action: "opd-appointment-reminder", appointmentId: appointment.id, outcome: appointment.reminder?.outcome }, "reminder call recorded");
      res.json({ appointment });
    })
    .post(
      "/appointments/:id/check-in",
      checkin,
      createVisit,
      validate({ params: appointmentIdParams, body: checkInRequest }),
      requireIdempotencyKey(CHECKIN_SCOPE),
      withPathInFingerprint(CHECKIN_SCOPE),
      async (req, res) => {
        const at = now();
        const out = await checkIn({
          prisma,
          ctx: requestContext(req, res),
          idem: res.locals.idempotency,
          id: req.params.id,
          body: req.body,
          now: at,
          today: hospitalDate(at),
          withAmount: seesAmounts(req.auth),
        });
        answer(req, res, out, "opd-appointment-checked-in");
        res.status(out.status).json({ appointment: out.appointment, visit: out.visit });
      },
    )
    .get("/patients/:patientId/appointments", read, validate({ params: patientVisitsParams, query: opdNoQuery }), async (req, res) => {
      res.json(await patientAppointments({ prisma, ctx: requestContext(req, res), patientId: req.params.patientId, today: today() }));
    });
}
