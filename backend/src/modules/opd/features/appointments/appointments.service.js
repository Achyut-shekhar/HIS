// Appointments (slice 18, spec A4-A7, A9): booking by phone or at the counter, rescheduling, cancelling,
// reminder calls, check-in (which makes the OPD visit through the visits feature's own creation path), and the
// lists. The slot limit is enforced by the database (a partial unique index on a doctor's slot seats) and
// the service picks the lowest free seat under a named lock per doctor and date, so a full slot is
// answered 409 slot_full and the index is only the backstop.
//
// Lock order (every creating request): the Idempotency-Key, then named locks sorted by name (the doctor-and-
// date locks of a booking or reschedule; the visit lock opd.visit:<patient> of a check-in), then row locks (the
// appointment, the referral), then the token counter (inside createVisitIn). Check-in takes no doctor-and-date
// lock: it takes no new seat.
//
// Dates: the app clock's hospital date (Asia/Kolkata). "A slot of today whose start has passed can be booked
// until its end": the instant a slot ends is its date at its end time in hospital time (shared rules).
//
// Eligibility: a doctor is checked now (when booking), not on the appointment's day (that is not knowable: staff
// status, login and registration can all change before it); check-in checks again and is the authority, and
// the to-rebook list is the safety net for a schedule that no longer offers the slot.
import { horizonEnd, SEARCH_BACK_DAYS, slotBookableAt, withinHorizon } from "@his/shared/appointment-rules";
import { addDays } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { loadDoctorFacts } from "#modules/hr/index.js";
import { assertNotDeceased, mergedPatientProblem, patientFamilyIds, patientRootOf } from "#modules/patients/index.js";
import { recordAccess, recordLookup } from "#platform/audit/access-log.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { issueRandomNumber } from "#platform/numbering/index.js";
import { loadVisitView } from "../../internal/visit-view.js";
import { lockReferralForVisit } from "../referrals/referrals.service.js";
import { doctorsWithSessions, offeredSlots, scheduleFacts } from "../schedules/schedules.service.js";
import { visitDoctorProblem } from "../visits/visits.policy.js";
import { createVisitIn, lockTimeout } from "../visits/visits.service.js";
import {
  classifySearch,
  endOf,
  decodeSearchCursor,
  encodeSearchCursor,
  toAppointmentRow,
  toAppointmentView,
  toMineRow,
  toRebookIds,
  toReminderRow,
  toSeat,
} from "./appointments.policy.js";
import * as repo from "./appointments.repo.js";

export const BOOK_SCOPE = "opd.appointment_book";
export const RESCHEDULE_SCOPE = "opd.appointment_reschedule";
export const CHECKIN_SCOPE = "opd.appointment_checkin";
/** CSPRNG digits in an appointment number; a Verhoeff check digit makes 9. */
export const APPOINTMENT_NO_DIGITS = 8;
/** The most rows one page of the search lists. */
export const SEARCH_PAGE = 50;
/** The most booked appointments the to-rebook list looks at. */
export const REBOOK_SCAN_LIMIT = 3000;
/** The most rows the patient's card lists. */
export const PATIENT_CARD_LIMIT = 100;
/** Days of a patient's past appointments the card shows. */
export const PATIENT_CARD_DAYS = 90;
/** Days the doctor's own list shows by default. */
export const MINE_DEFAULT_DAYS = 7;

const stateChanged = (title = "This appointment was changed by someone else: reload it") => new HttpProblem(409, PROBLEM.APPOINTMENT_STATE_CHANGED, title);
const doctorLockName = (doctorStaffId, date) => `opd.appointment:${doctorStaffId.toLowerCase()}:${date}`;

/** The to-rebook flag of each row: Set of ids. One schedule read for the doctors of the BOOKED rows of today or later. */
async function rebookOf(db, rows, today) {
  const candidates = rows.filter((r) => r.status === "BOOKED" && r.date >= today);
  if (candidates.length === 0) return new Set();
  const doctors = [...new Set(candidates.map((r) => r.doctorStaffId))];
  return toRebookIds(candidates, await scheduleFacts(db, { doctorStaffIds: doctors, from: today }), today);
}

/** The appointment view of `id`, or null. */
export async function loadAppointmentView(db, id, { today }) {
  const row = await repo.appointmentById(db, id);
  if (!row) return null;
  return toAppointmentView(row, { today, toRebook: (await rebookOf(db, [row], today)).has(row.id) });
}

/** Where the slot is offered: { slot, facts } or a 409 slot_not_available. A slot of today past its end is not offered. */
async function findSlot(tx, { doctorStaffId, departmentId = null, date, slotStart, now }) {
  const facts = (await scheduleFacts(tx, { doctorStaffIds: [doctorStaffId], from: date })).get(doctorStaffId);
  const slot = offeredSlots(facts, date).find((s) => s.start === slotStart && (departmentId === null || s.departmentId === departmentId));
  if (!slot || !slotBookableAt(date, slot.end, now)) {
    throw new HttpProblem(409, PROBLEM.SLOT_NOT_AVAILABLE, "The doctor has no such slot on that day, or it is over");
  }
  return slot;
}

/** 409 doctor_not_eligible, or 422 for an unknown doctor. */
async function requireEligibleDoctor(tx, { doctorStaffId, departmentId, now }) {
  const [facts] = await loadDoctorFacts(tx, { staffIds: [doctorStaffId], now });
  if (!facts) throw problems.validation([{ field: "doctorStaffId", message: "Choose a doctor of this department" }]);
  const reason = visitDoctorProblem(facts, departmentId, now);
  if (reason !== null) throw new HttpProblem(409, PROBLEM.DOCTOR_NOT_ELIGIBLE, "This doctor cannot take OPD visits in this department now", { reason });
}

/**
 * Books inside the caller's transaction: the checks, the lowest free seat, the number and the row. Takes the
 * doctor-and-date lock itself unless `locked` (a reschedule has already taken both). `p` is { doctorStaffId, departmentId?, date, slotStart,
 * patientId | caller, source, sourceEncounterId?, referralId?, rescheduledFromId? }. Returns the new appointment's id.
 */
async function bookIn(tx, p, { now, today, locked = false }) {
  if (!withinHorizon(p.date, today)) {
    throw new HttpProblem(422, PROBLEM.OUTSIDE_HORIZON, "Appointments can be booked from today up to 30 days ahead", { lastDate: horizonEnd(today) });
  }
  if (!locked) await lockByName(tx, doctorLockName(p.doctorStaffId, p.date));
  // The schedule lock too, so a booking and an unavailability or a session end of the doctor serialise (the impact count then holds).
  await lockByName(tx, `opd.schedule:${p.doctorStaffId}`);
  const slot = await findSlot(tx, { doctorStaffId: p.doctorStaffId, departmentId: p.departmentId ?? null, date: p.date, slotStart: p.slotStart, now });
  await requireEligibleDoctor(tx, { doctorStaffId: p.doctorStaffId, departmentId: slot.departmentId, now });

  let patientId = null;
  if (p.patientId) {
    const patient = await repo.patientStatus(tx, p.patientId);
    if (!patient) throw problems.notFound();
    if (patient.status !== "ACTIVE") throw await mergedPatientProblem(tx, p.patientId);
    await assertNotDeceased(tx, patient.id); // slice 25 (E10): a deceased patient has no new appointment
    patientId = patient.id;
    const existing = await repo.liveOfPatientWithDoctor(tx, { patientId, doctorStaffId: p.doctorStaffId, date: p.date });
    if (existing) throw new HttpProblem(409, PROBLEM.APPOINTMENT_EXISTS, "This patient already has an appointment with this doctor that day", { appointmentId: existing });
  }

  if (p.source === "FOLLOW_UP") {
    const src = await repo.followUpSource(tx, { encounterId: p.sourceEncounterId, patientId });
    if (!src || src.departmentId !== slot.departmentId) {
      throw problems.validation([{ field: "sourceEncounterId", message: "Choose a finished visit of this patient that asked for a follow-up in this department" }]);
    }
  } else if (p.source === "REFERRAL") {
    // The referral is locked here (after the doctor-and-date lock, as a check-in locks it after the appointment): it must be this
    // patient's, to this department, open and written by a finished visit.
    await lockReferralForVisit(tx, { referralId: p.referralId, patientId, departmentId: slot.departmentId });
  }
  if (p.source === "FOLLOW_UP" || p.source === "REFERRAL") {
    const existing = await repo.liveOfSource(tx, { sourceEncounterId: p.sourceEncounterId ?? null, referralId: p.referralId ?? null });
    if (existing) throw new HttpProblem(409, PROBLEM.APPOINTMENT_EXISTS, "This follow-up or referral already has an appointment", { appointmentId: existing });
  }

  const taken = new Set(await repo.takenSeats(tx, { doctorStaffId: p.doctorStaffId, date: p.date, slotStart: p.slotStart }));
  let seat = 1;
  while (taken.has(seat)) seat += 1;
  if (seat > slot.capacity) throw new HttpProblem(409, PROBLEM.SLOT_FULL, "This slot has no free place");

  const appointmentNo = await issueRandomNumber({ digits: APPOINTMENT_NO_DIGITS, isTaken: (v) => repo.appointmentNoTaken(tx, v) });
  return repo.insertAppointment(tx, {
    appointmentNo,
    doctorStaffId: p.doctorStaffId,
    departmentId: slot.departmentId,
    sessionId: slot.sessionId,
    date: p.date,
    slotStart: p.slotStart,
    slotCapacity: slot.capacity,
    seat,
    patientId,
    contactName: patientId ? null : p.caller.name,
    contactPhone: patientId ? null : p.caller.phone,
    source: p.source,
    sourceEncounterId: p.sourceEncounterId ?? null,
    referralId: p.referralId ?? null,
    rescheduledFromId: p.rescheduledFromId ?? null,
  });
}

/**
 * POST /opd/appointments: { replayed, status, appointment, phoneMatches }. `phoneMatches` (registered patients with a caller's
 * phone) only for a user who may read patients, empty otherwise.
 */
export async function bookAppointment({ prisma, ctx, idem, body, now, today, mayReadPatients }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => ({ status: 201, resourceId: await bookIn(tx, body, { now, today }) }));
    if (out.replayed) await recordAccessOf(tx, out.resourceId);
    const appointment = await loadAppointmentView(tx, out.resourceId, { today });
    const phoneMatches = body.caller && mayReadPatients ? await repo.patientsByMobile(tx, body.caller.phone) : [];
    return { replayed: out.replayed, status: out.status, appointment, phoneMatches };
  });
}

/** Logs that the user opened the appointment's patient (when it has one). */
async function recordAccessOf(tx, appointmentId) {
  const row = await repo.appointmentById(tx, appointmentId);
  if (row?.patientId) await recordAccess(tx, "patient", row.patientId);
}

/** The locked appointment, BOOKED and at `version`; else 404 or 409 appointment_state_changed. */
async function lockBooked(tx, id, version) {
  const a = await repo.lockAppointment(tx, id);
  if (!a) throw problems.notFound();
  if (a.status !== "BOOKED" || a.version !== version) throw stateChanged();
  return a;
}

/**
 * POST /opd/appointments/:id/reschedule: the old appointment is cancelled (RESCHEDULED) and the new one booked
 * in one transaction; { replayed, status, appointment, phoneMatches: [] }. A full new slot leaves the old one BOOKED.
 */
export async function rescheduleAppointment({ prisma, ctx, idem, id, body, now, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const head = await repo.appointmentHead(tx, id);
      if (!head) throw problems.notFound();
      const newDoctor = body.doctorStaffId ?? head.doctorStaffId;
      // Both doctor-and-date locks, sorted, then the appointment row: two reschedules into each other's slots cannot wait in a cycle.
      for (const name of [...new Set([doctorLockName(head.doctorStaffId, head.date), doctorLockName(newDoctor, body.date)])].sort()) {
        await lockByName(tx, name);
      }
      // The patient's share lock comes before the appointment row lock, the order a death records in (no deadlock with it).
      if (head.ownPatientId) await assertNotDeceased(tx, (await patientRootOf(tx, head.ownPatientId)).id);
      const old = await lockBooked(tx, id, body.version);
      if (old.doctorStaffId === newDoctor && old.date === body.date && old.slotStart === body.slotStart) {
        throw problems.validation([{ field: "slotStart", message: "Choose a different slot" }]);
      }
      const root = old.ownPatientId ? await patientRootOf(tx, old.ownPatientId) : null;
      if ((await repo.cancelAppointment(tx, { id: old.id, version: old.version, kind: "RESCHEDULED", reason: body.reason })) !== 1) {
        throw new Error("reschedule: the locked appointment did not change");
      }
      const newId = await bookIn(
        tx,
        {
          doctorStaffId: newDoctor,
          date: body.date,
          slotStart: body.slotStart,
          patientId: root?.id,
          caller: old.ownPatientId ? undefined : { name: old.contactName, phone: old.contactPhone },
          source: old.source,
          sourceEncounterId: old.sourceEncounterId,
          referralId: old.referralId,
          rescheduledFromId: old.id,
        },
        { now, today, locked: true },
      );
      return { status: 201, resourceId: newId };
    });
    if (out.replayed) await recordAccessOf(tx, out.resourceId);
    return { replayed: out.replayed, status: out.status, appointment: await loadAppointmentView(tx, out.resourceId, { today }), phoneMatches: [] };
  });
}

/** POST /opd/appointments/:id/cancel: the cancelled appointment's view. 404; 409 appointment_state_changed. */
export async function cancelAppointmentOf({ prisma, ctx, id, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const a = await lockBooked(tx, id, body.version);
    if ((await repo.cancelAppointment(tx, { id: a.id, version: a.version, kind: body.reasonKind, reason: body.reason })) !== 1) {
      throw new Error("cancel: the locked appointment did not change");
    }
    return loadAppointmentView(tx, a.id, { today });
  });
}

/** POST /opd/appointments/:id/reminder: the appointment's view. Only a BOOKED appointment of today or later (409 invalid_state for a past one). */
export async function recordReminderOf({ prisma, ctx, id, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const a = await lockBooked(tx, id, body.version);
    if (a.date < today) throw new HttpProblem(409, PROBLEM.INVALID_STATE, "A reminder call is for today or a later day", { status: a.status });
    if ((await repo.recordReminder(tx, { id: a.id, version: a.version, outcome: body.outcome })) !== 1) throw new Error("reminder: the locked appointment did not change");
    return loadAppointmentView(tx, a.id, { today });
  });
}

/**
 * POST /opd/appointments/:id/check-in: { replayed, status, appointment, visit }. One transaction: the visit (same
 * code, checks, fee and token as a walk-in) and the appointment becoming CHECKED_IN with its link. If the patient
 * already has a visit with the doctor today: 409 visit_exists, and the appointment stays BOOKED.
 */
export async function checkIn({ prisma, ctx, idem, id, body, now, today, withAmount }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      const head = await repo.appointmentHead(tx, id);
      if (!head) throw problems.notFound();
      // The visit is of the appointment's patient (the record that stays after a merge, or a record of its family the screen named), or of
      // the one named now when the appointment had none.
      let patientId;
      if (head.ownPatientId) {
        const family = await patientFamilyIds(tx, head.ownPatientId);
        if (body.patientId !== undefined && !family.includes(body.patientId)) {
          throw problems.validation([{ field: "patientId", message: "This appointment is for another patient" }]);
        }
        patientId = body.patientId ?? (await patientRootOf(tx, head.ownPatientId)).id;
      } else {
        if (body.patientId === undefined) throw problems.validation([{ field: "patientId", message: "Find or register the patient first" }]);
        patientId = body.patientId;
      }
      await lockByName(tx, `opd.visit:${patientId}`);
      await assertNotDeceased(tx, patientId); // before the appointment row lock: the order a death records in
      const a = await repo.lockAppointment(tx, id);
      if (a.status !== "BOOKED" || a.version !== body.version) throw stateChanged();
      if (a.date !== today) {
        throw new HttpProblem(409, PROBLEM.APPOINTMENT_NOT_TODAY, "An appointment is checked in on its own day", { date: a.date });
      }
      if (!a.ownPatientId) {
        const other = await repo.bookedOfPatientWithDoctor(tx, { patientId, doctorStaffId: a.doctorStaffId, date: a.date });
        if (other) throw new HttpProblem(409, PROBLEM.APPOINTMENT_EXISTS, "This patient already has an appointment with this doctor today: check that one in", { appointmentId: other });
      }
      const visit = await createVisitIn(tx, {
        patientId,
        body: {
          departmentId: a.departmentId,
          doctorStaffId: a.doctorStaffId,
          serviceId: body.serviceId,
          visitType: body.visitType,
          payer: body.payer,
          referralId: a.referralId ?? undefined,
        },
        now,
        today,
      });
      if ((await repo.checkInAppointment(tx, { id: a.id, version: a.version, patientId: a.ownPatientId ?? patientId, encounterId: visit.id })) !== 1) {
        throw new Error("check-in: the locked appointment did not change");
      }
      return { status: 201, resourceId: visit.id };
    });
    if (out.replayed) await recordAccess(tx, "encounter", out.resourceId);
    const appointment = await loadAppointmentView(tx, id, { today });
    return { replayed: out.replayed, status: out.status, appointment, visit: await loadVisitView(tx, out.resourceId, { today, withAmount }) };
  });
}

/** GET /opd/appointments/:id: the view, logged as opening its patient; 404 when there is none. */
export async function getAppointment({ prisma, ctx, id, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const view = await loadAppointmentView(tx, id, { today });
    if (!view) throw problems.notFound();
    if (view.patient) await recordAccess(tx, "patient", view.patient.id);
    return view;
  });
}

/**
 * GET /opd/appointments/day: the slot grid of a doctor, or of the doctors of a department, on a date: each offered slot
 * with its taken seats, and any slot that holds appointments but is no longer offered (bookable false, rows to rebook).
 * Cancelled appointments are not seats.
 */
export async function dayGrid(prisma, { date, departmentId = null, doctorStaffId = null, today, now }) {
  let doctorIds;
  if (doctorStaffId) doctorIds = [doctorStaffId];
  else {
    const withAppointments = (await repo.doctorsWithAppointments(prisma, { departmentId, date })).map((r) => r.doctorStaffId);
    doctorIds = [...new Set([...(await doctorsWithSessions(prisma, { from: date, departmentId })), ...withAppointments])];
  }
  if (doctorIds.length === 0) return { date, slots: [] };
  const [facts, appts, names] = await Promise.all([
    scheduleFacts(prisma, { doctorStaffIds: doctorIds, from: date }),
    repo.ofDoctorsOnDate(prisma, { doctorStaffIds: doctorIds, date }),
    repo.staffNames(prisma, doctorIds),
  ]);
  const rebook = await rebookOf(prisma, appts, today);
  const bySlot = new Map();
  for (const a of appts) {
    const key = `${a.doctorStaffId}|${a.slotStart}`;
    if (!bySlot.has(key)) bySlot.set(key, []);
    bySlot.get(key).push(a);
  }
  const seatsOf = (rows) => rows.map((a) => toSeat(a, { today, toRebook: rebook.has(a.id) }));
  const slots = [];
  for (const doctorId of doctorIds) {
    const doctor = { staffId: doctorId, fullName: names.get(doctorId) ?? "" };
    const departmentNames = new Map(facts.get(doctorId).sessions.map((x) => [x.departmentId, x.departmentName]));
    const seen = new Set();
    for (const s of offeredSlots(facts.get(doctorId), date)) {
      if (departmentId !== null && s.departmentId !== departmentId) continue;
      const key = `${doctorId}|${s.start}`;
      seen.add(key);
      slots.push({
        doctor,
        department: { id: s.departmentId, name: departmentNames.get(s.departmentId) ?? "" },
        start: s.start,
        end: s.end,
        capacity: s.capacity,
        bookable: withinHorizon(date, today) && slotBookableAt(date, s.end, now),
        seats: seatsOf(bySlot.get(key) ?? []),
      });
    }
    // A slot no longer offered that still holds appointments (the schedule changed after they were booked).
    for (const [key, rows] of bySlot) {
      if (!key.startsWith(`${doctorId}|`) || seen.has(key)) continue;
      const first = rows[0];
      if (departmentId !== null && first.departmentId !== departmentId) continue;
      slots.push({
        doctor,
        department: { id: first.departmentId, name: first.departmentName },
        start: first.slotStart,
        end: endOf(first.slotStart, first.slotMinutes),
        capacity: first.slotCapacity,
        bookable: false,
        seats: seatsOf(rows),
      });
    }
  }
  slots.sort((a, b) => a.doctor.fullName.localeCompare(b.doctor.fullName) || a.doctor.staffId.localeCompare(b.doctor.staffId) || a.start.localeCompare(b.start));
  return { date, slots };
}

/**
 * POST /opd/appointments/search: { appointments, nextCursor } by appointment number, UHID or phone, from today - 30 days to the
 * horizon, by date and time. A search by UHID or phone is logged as a lookup (ids only, never what was typed).
 */
export async function searchAppointments({ prisma, ctx, body, today }) {
  const what = classifySearch(body.q);
  if (!what) throw problems.validation([{ field: "q", message: "Enter an appointment number, a UHID or a 10-digit mobile number" }]);
  let after = null;
  if (body.cursor !== undefined) {
    after = decodeSearchCursor(body.cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const rows = await repo.search(prisma, { by: what.by, value: what.value, from: addDays(today, -SEARCH_BACK_DAYS), to: horizonEnd(today), after, limit: SEARCH_PAGE + 1 });
  const shown = rows.slice(0, SEARCH_PAGE);
  // Every search is logged, a number search too: it answers the patient's name, UHID and phone.
  const lookupMode = { NUMBER: "appointment_no", UHID: "uhid", PHONE: "mobile" }[what.by] ?? "mobile";
  await recordLookup(prisma, ctx, { subject: "opd_appointment", mode: lookupMode, ids: shown.map((r) => r.id) });
  const rebook = await rebookOf(prisma, shown, today);
  const last = shown.at(-1);
  return {
    appointments: shown.map((r) => toAppointmentRow(r, { today, toRebook: rebook.has(r.id), withPhone: true })),
    nextCursor: rows.length > SEARCH_PAGE ? encodeSearchCursor(last.date, last.slotStart, last.id) : null,
  };
}

/** GET /opd/appointments/reminders?date=: the BOOKED appointments of the date (today to the horizon) with the phone to call. */
export async function reminderList(prisma, { date, today }) {
  if (date < today || date > horizonEnd(today)) {
    throw problems.validation([{ field: "date", message: "Choose a date from today to 30 days ahead" }]);
  }
  const rows = await repo.bookedOnDate(prisma, { date });
  return { date, appointments: rows.map(toReminderRow) };
}

/** GET /opd/appointments/to-rebook: BOOKED appointments of today or later whose slot is no longer offered, oldest date first. */
export async function toRebookList(prisma, { today }) {
  const rows = await repo.bookedFrom(prisma, { from: today, limit: REBOOK_SCAN_LIMIT });
  const rebook = await rebookOf(prisma, rows, today);
  return { appointments: rows.filter((r) => rebook.has(r.id)).map((r) => toAppointmentRow(r, { today, toRebook: true })) };
}

/** GET /opd/appointments/mine: the signed-in doctor's own appointments in [from, to] (default today for 7 days), never anyone else's; no phones. */
export async function mineList(prisma, { staffId, from, to, today }) {
  const first = from ?? today;
  const last = to ?? addDays(first, MINE_DEFAULT_DAYS - 1);
  if (!staffId) return { from: first, to: last, appointments: [] };
  const rows = await repo.ofDoctor(prisma, { doctorStaffId: staffId, from: first, to: last });
  return { from: first, to: last, appointments: rows.map((r) => toMineRow(r, today)) };
}

/** GET /opd/patients/:patientId/appointments: upcoming and the last 90 days of the patient's family; logged as opening the patient. */
export async function patientAppointments({ prisma, ctx, patientId, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const patient = await repo.patientStatus(tx, patientId);
    if (!patient) throw problems.notFound();
    const rows = await repo.ofPatientFamily(tx, { patientId, from: addDays(today, -PATIENT_CARD_DAYS), limit: PATIENT_CARD_LIMIT });
    await recordAccess(tx, "patient", patient.id);
    const rebook = await rebookOf(tx, rows, today);
    return { appointments: rows.map((r) => toAppointmentRow(r, { today, toRebook: rebook.has(r.id) })) };
  });
}

/** For the OPD queues summary (slice 3): per doctor on a date { doctorStaffId, booked, checkedIn }. */
export const appointmentCountsForDay = (db, date) => repo.countsOnDate(db, date);

/** For the follow-ups list: the live appointment of the patient's family with the doctor on or after a date, or null. */
export const liveAppointmentFor = (db, { patientId, doctorStaffId, from }) => repo.liveOfPatientFrom(db, { patientId, doctorStaffId, from });

/** For the follow-ups list, for many at once: [{ patientId, doctorStaffId }] -> an array of { id, date, slotStart } or null, in order. */
export const liveAppointmentsFor = (db, { wanted, from }) => repo.liveOfPatientsFrom(db, { wanted, from });

/** For the referrals list, for many at once: a Map referral id -> { id, date, slotStart }. */
export const liveAppointmentsOfReferrals = (db, referralIds) => repo.liveOfReferrals(db, referralIds);

/** For the referrals list: the live appointment made from a referral, or null. */
export const liveAppointmentOfReferral = (db, referralId) => repo.liveOfReferral(db, referralId);

/**
 * For the death of a patient (slice 25, E10), inside the death's own transaction: every BOOKED appointment of the patient's records from today on is cancelled with the
 * reason "Patient died" (the cancel kind BOOKED_IN_ERROR: the appointment kinds have no "died"). Returns the number cancelled.
 */
export async function cancelFutureAppointmentsOf(tx, { patientId, today }) {
  let n = 0;
  for (const a of await repo.bookedFromLocked(tx, { patientId, from: today })) {
    if ((await repo.cancelAppointment(tx, { id: a.id, version: a.version, kind: "BOOKED_IN_ERROR", reason: "Patient died" })) !== 1) throw new Error("cancelFutureAppointmentsOf: a locked appointment did not change");
    n += 1;
  }
  return n;
}
