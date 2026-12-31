// Request schemas for the appointments slice (Front office step 1): doctor
// schedules, booking, rescheduling, cancelling, reminder calls, check-in and the
// lists. Every object is strict: an unknown key (price, status, token, seat,
// patient phone on a registered booking...) is a 422. Messages never repeat the
// typed value. Dates are YYYY-MM-DD, times "HH:MM" hospital local; nothing here
// carries a price (check-in prices the consultation from the tariff).
//
// Answers (the API builds each in one place):
//
// Person fields: patient { id, uhid, fullName } | null, caller { name } | null (never a phone outside reminders and search).
//
// Appointment view ({ appointment } from GET /opd/appointments/:id, and 201 from book,
// reschedule (the new one), 200 from cancel, reminder, check-in):
//   { id, appointmentNo, status, version, date, slotStart, slotEnd, seat,
//     doctor: { staffId, fullName }, department: { id, name },
//     patient: { id, uhid, fullName, sex, ageText } | null, caller: { name } | null,
//     source, sourceVisitNo: string | null, referral: { id } | null,
//     dayState: APPOINTMENT_DAY_STATES, toRebook: boolean,
//     reminder: { outcome, remindedAt, remindedBy: { fullName } } | null,
//     cancel: { kind, reason, cancelledAt, cancelledBy: { fullName } } | null,
//     rescheduledFrom: { id, appointmentNo } | null, rescheduledTo: { id, appointmentNo } | null,
//     visit: { id, visitNo, token: { no, issuedAt } | null } | null,
//     createdAt, createdBy: { fullName } }
//   The booking answer adds `phoneMatches: [{ id, uhid, fullName }]`: registered patients whose phone
//   matches an unregistered caller's (a warning, empty otherwise). Check-in's answer is { appointment, visit }.
//
// Day grid (GET /opd/appointments/day): { date, slots: [{ doctor: { staffId, fullName },
//   department: { id, name }, start, end, capacity, bookable: boolean (false once its end has passed),
//   seats: [{ seat, appointmentId, appointmentNo, status, source, patient: { id, uhid, fullName } | null,
//   caller: { name } | null, dayState, toRebook, reminderOutcome: string | null }] }] }
//   Slots sorted by doctor name then start; only taken seats are listed (free = capacity - seats.length
//   on a bookable slot). Rows of CANCELLED appointments are not seats. No phone numbers.
//
// Search (POST /opd/appointments/search): { appointments: [ AppointmentRow ] } with
//   AppointmentRow = { id, appointmentNo, status, date, slotStart, doctor, department, patient | null,
//   caller: { name, phone } | null, patientPhone: string | null, source, dayState, toRebook }.
//   Phones only here and in reminders.
//
// Reminders (GET /opd/appointments/reminders): { date, appointments: [{ id, appointmentNo, version,
//   slotStart, doctor, department, patientName, uhid: string | null, phone, reminder: { outcome,
//   remindedAt } | null }] } of BOOKED appointments, by slot time.
//
// To rebook (GET /opd/appointments/to-rebook): { appointments: [AppointmentRow without phones] },
//   oldest date first.
//
// Mine (GET /opd/appointments/mine): { from, to, appointments: [{ id, appointmentNo, date, slotStart,
//   status, source, patient: { id, uhid, fullName } | null, caller: { name } | null, dayState }] },
//   no phone, the caller's own only.
//
// Schedules (GET /opd/schedules): { sessions: [{ id, doctor: { staffId, fullName }, department: { id, name },
//   weekday, start, end, slotMinutes, perSlot, slotCount, validFrom, validTo: string | null, version }],
//   unavailable: [{ id, doctor, date, from: string | null, to: string | null, reason, version, withdrawnAt: null }] }
//   Sessions in force or future (validTo null or >= today); unavailability in force and dated today or later.
//
// Impact (POST /opd/schedules/impact): { affected: number } booked appointments the change would leave to rebook.
//
// Patient page card (GET /opd/patients/:patientId/appointments): { appointments: [AppointmentRow without phones] },
//   upcoming and the last 90 days.
import { z } from "zod";
import {
  APPOINTMENT_SOURCES,
  CANCEL_REASON_KINDS,
  MAX_PER_SLOT,
  MAX_SLOT_MINUTES,
  MINE_MAX_DAYS,
  MIN_PER_SLOT,
  MIN_SLOT_MINUTES,
  REMINDER_OUTCOMES,
  isTime,
  parseTime,
  sessionShapeProblem,
} from "../appointment-rules.js";
import { daysBetween, isDateOnly } from "../dates.js";
import { createVisitRequest } from "./opd.js";
import { mobileNumber, personName } from "./patients.js";
import { hold, listCursor, requiredText, rowVersion, searchText, uuid } from "./common.js";

export * from "../appointment-rules.js";

const DATE_MESSAGE = "Enter a real date";
const TIME_MESSAGE = "Enter a time as HH:MM, for example 09:30";
export const apptDate = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
export const apptTime = z.string({ error: TIME_MESSAGE }).refine(isTime, hold(TIME_MESSAGE));

const id = (what) => uuid(`Not a valid ${what} id`);

export const appointmentIdParams = z.object({ id: id("appointment") }).strict();
export const sessionIdParams = z.object({ id: id("session") }).strict();
export const unavailableIdParams = z.object({ id: id("unavailability") }).strict();

/** A caller not yet registered: name and an Indian mobile number, nothing else. */
export const appointmentCaller = z
  .object({
    name: personName.refine((s) => s.length <= 80, hold("Use at most 80 characters")),
    phone: mobileNumber,
  })
  .strict();

const slotPlace = {
  doctorStaffId: id("doctor"),
  departmentId: id("department"),
  date: apptDate,
  slotStart: apptTime,
};

const sourceLinks = {
  sourceEncounterId: id("visit").nullish(),
  referralId: id("referral").nullish(),
};

/** POST /opd/appointments: a registered patient (patientId) or an unregistered caller, never both. */
export const bookAppointmentRequest = z
  .object({
    ...slotPlace,
    patientId: id("patient").optional(),
    caller: appointmentCaller.optional(),
    source: z.enum(APPOINTMENT_SOURCES, { error: "Choose how it was booked" }),
    ...sourceLinks,
  })
  .strict()
  .superRefine((v, ctx) => {
    if ((v.patientId === undefined) === (v.caller === undefined)) {
      ctx.addIssue({ code: "custom", path: ["patientId"], message: "Choose a patient or enter the caller's name and phone" });
    }
    if (v.source === "FOLLOW_UP" && !v.sourceEncounterId) ctx.addIssue({ code: "custom", path: ["sourceEncounterId"], message: "Say which visit asked for the follow-up" });
    if (v.source === "REFERRAL" && !v.referralId) ctx.addIssue({ code: "custom", path: ["referralId"], message: "Say which referral this is for" });
    if (v.source !== "FOLLOW_UP" && v.sourceEncounterId) ctx.addIssue({ code: "custom", path: ["sourceEncounterId"], message: "Only a follow-up booking names a visit" });
    if (v.source !== "REFERRAL" && v.referralId) ctx.addIssue({ code: "custom", path: ["referralId"], message: "Only a referral booking names a referral" });
    if ((v.source === "FOLLOW_UP" || v.source === "REFERRAL") && v.patientId === undefined) {
      ctx.addIssue({ code: "custom", path: ["patientId"], message: "A follow-up or referral booking needs the registered patient" });
    }
  });

/** POST /opd/appointments/:id/reschedule: a BOOKED appointment moves to a new slot (doctor may change). */
export const rescheduleAppointmentRequest = z
  .object({
    date: apptDate,
    slotStart: apptTime,
    doctorStaffId: id("doctor").optional(),
    reason: requiredText(200, 3, "Say why it is moved"),
    version: rowVersion,
  })
  .strict();

/** POST /opd/appointments/:id/cancel */
export const cancelAppointmentRequest = z
  .object({
    reasonKind: z.enum(CANCEL_REASON_KINDS.filter((k) => k !== "RESCHEDULED"), { error: "Choose why it is cancelled" }),
    reason: requiredText(200, 3, "Say why it is cancelled"),
    version: rowVersion,
  })
  .strict();

/** POST /opd/appointments/:id/reminder */
export const reminderRequest = z
  .object({ outcome: z.enum(REMINDER_OUTCOMES, { error: "Choose what happened on the call" }), version: rowVersion })
  .strict();

/** POST /opd/appointments/:id/check-in: the visit fields of a new visit, minus the doctor and department the appointment holds. */
export const checkInRequest = createVisitRequest
  .omit({ departmentId: true, doctorStaffId: true, referralId: true })
  .extend({ patientId: id("patient").optional(), version: rowVersion })
  .strict();

/** GET /opd/appointments/day?date=&departmentId=&doctorStaffId= (a department or a doctor is required). */
export const appointmentDayQuery = z
  .object({ date: apptDate, departmentId: id("department").optional(), doctorStaffId: id("doctor").optional() })
  .strict()
  .refine((v) => v.departmentId !== undefined || v.doctorStaffId !== undefined, { message: "Choose a department or a doctor", path: ["departmentId"] });

/** POST /opd/appointments/search: an appointment number (8 digits plus check digit), a UHID, or a phone. */
export const appointmentSearchRequest = z
  .object({ q: searchText, cursor: listCursor.optional() })
  .strict();

/** GET /opd/appointments/reminders?date= (default tomorrow). */
export const remindersQuery = z.object({ date: apptDate.optional() }).strict();

/** GET /opd/appointments/mine?from=&to= : at most MINE_MAX_DAYS days, from <= to. */
export const mineQuery = z
  .object({ from: apptDate.optional(), to: apptDate.optional() })
  .strict()
  .superRefine((v, ctx) => {
    if (v.from === undefined || v.to === undefined) return;
    const span = daysBetween(v.from, v.to);
    if (span < 0) ctx.addIssue({ code: "custom", path: ["to"], message: "The last date cannot be before the first" });
    else if (span + 1 > MINE_MAX_DAYS) ctx.addIssue({ code: "custom", path: ["to"], message: `Choose at most ${MINE_MAX_DAYS} days` });
  });

/** GET /opd/schedules?departmentId=&doctorStaffId= */
export const schedulesQuery = z.object({ departmentId: id("department").optional(), doctorStaffId: id("doctor").optional() }).strict();

const weekday = z.int({ error: "Choose a weekday" }).min(1, "Choose a weekday").max(7, "Choose a weekday"); // 1 Monday .. 7 Sunday

const SHAPE_MESSAGES = {
  TIME: TIME_MESSAGE,
  END_BEFORE_START: "The session must end after it starts",
  SLOT_LENGTH: `A slot is ${MIN_SLOT_MINUTES} to ${MAX_SLOT_MINUTES} minutes long`,
  SLOT_NOT_DIVIDING: "The slot length must divide the session exactly",
  PER_SLOT: `Allow ${MIN_PER_SLOT} to ${MAX_PER_SLOT} patients per slot`,
};
const SHAPE_PATHS = { TIME: "start", END_BEFORE_START: "end", SLOT_LENGTH: "slotMinutes", SLOT_NOT_DIVIDING: "slotMinutes", PER_SLOT: "perSlot" };

/** POST /opd/schedules/sessions */
export const addSessionRequest = z
  .object({
    doctorStaffId: id("doctor"),
    departmentId: id("department"),
    weekday,
    start: apptTime,
    end: apptTime,
    slotMinutes: z.int({ error: SHAPE_MESSAGES.SLOT_LENGTH }),
    perSlot: z.int({ error: SHAPE_MESSAGES.PER_SLOT }),
    validFrom: apptDate,
  })
  .strict()
  .superRefine((v, ctx) => {
    const problem = sessionShapeProblem(v);
    if (problem) ctx.addIssue({ code: "custom", path: [SHAPE_PATHS[problem]], message: SHAPE_MESSAGES[problem] });
  });

/** POST /opd/schedules/sessions/:id/end: the last date the session applies. */
export const endSessionRequest = z.object({ lastDate: apptDate, version: rowVersion }).strict();

const unavailableShape = {
  doctorStaffId: id("doctor"),
  date: apptDate,
  from: apptTime.nullish(),
  to: apptTime.nullish(),
};
function unavailableWindow(v, ctx) {
  if ((v.from === null || v.from === undefined) !== (v.to === null || v.to === undefined)) {
    ctx.addIssue({ code: "custom", path: ["to"], message: "Give both times, or neither for the whole day" });
  } else if (typeof v.from === "string" && parseTime(v.to) <= parseTime(v.from)) {
    ctx.addIssue({ code: "custom", path: ["to"], message: "The end must be after the start" });
  }
}

/** POST /opd/schedules/unavailable (from and to both absent = the whole day). */
export const addUnavailableRequest = z
  .object({ ...unavailableShape, reason: requiredText(200, 3, "Say why the doctor is not available") })
  .strict()
  .superRefine(unavailableWindow);

/** POST /opd/schedules/unavailable/:id/withdraw */
export const withdrawUnavailableRequest = z.object({ version: rowVersion }).strict();

/** POST /opd/schedules/impact: a dry run for an unavailability, or for ending a session. */
export const impactRequest = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("UNAVAILABLE"), ...unavailableShape }).strict().superRefine(unavailableWindow),
    z.object({ kind: z.literal("END_SESSION"), sessionId: id("session"), lastDate: apptDate }).strict(),
  ],
  { error: "Choose what to check" },
);

