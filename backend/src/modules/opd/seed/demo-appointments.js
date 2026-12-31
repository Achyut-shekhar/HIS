// Demo appointments for his_dev (slice 18, spec A11). Only the demo seed (demo-seed.js) calls this, after the OPD coordinator's
// login, the three doctors' visits and the outcomes exist. Everything goes through the real services as the real people: the OPD
// coordinator (Savita Rawal) keeps the doctors' weekly sessions and unavailability and cancels; the front office (Kavita Rawat) books,
// calls to remind and checks in; the doctor consults. The booking calls are made "as of 06:00 today", so the seed works at any hour
// (a slot whose end has passed cannot be booked, and the seed may run late in the day).
//
// Sessions (every weekday of a doctor has one, so any day the seed runs has slots; Sunday is a shorter clinic):
//   Dr Anil Joshi       Mon-Sat 09:00-13:00, 15 minutes, 1 place; Sunday 10:00-12:00
//   Dr Priya Semwal     the same mornings, and Mon-Sat evenings 16:00-19:00, 20 minutes, 1 place
//   Dr Rajesh Nautiyal  Mon-Sat 09:00-13:00 and Sunday 10:00-12:00, 20 minutes, 2 places per slot
// Appointments (dates relative to today, T):
//   today      Anil: two booked at the counter or by phone, an unregistered caller booked by phone, one checked in (visit and token);
//              Priya: one checked in, one booked; Rajesh: the last free place of a 2-place slot (full after it)
//   tomorrow   Anil: four for reminder calls (one reached, one no answer, two not called) and a follow-up booked from an outcome;
//              Priya: one cancelled (the patient asked); Rajesh: one from an open referral (to Orthopaedics, made here)
//   T+2        Anil: a rescheduled pair (the first RESCHEDULED, the second booked); Priya has an afternoon unavailability
//   T+3        Rajesh has two booked and then a whole-day unavailability: both are left to rebook
// Yesterday's rows (a checked-in appointment, one that was not kept, and the sessions that ended and were replaced) cannot be made
// through the app (booking in the past is refused), so they are planted as the database owner, with the guards of those tables off for
// that one transaction (plantAppointmentHistory); without the owner connection they are skipped and the result says so.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { addDays, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { issueRandomNumber } from "#platform/numbering/index.js";
import { bookAppointment, cancelAppointmentOf, checkIn, recordReminderOf, rescheduleAppointment } from "../features/appointments/appointments.service.js";
import { addSession, addUnavailable } from "../features/schedules/schedules.service.js";
import { putOutcome } from "../features/outcome/outcome.service.js";
import { demoClinic } from "./demo-clinic.js";

const BOOK = "opd.appointment_book";
const RESCHEDULE = "opd.appointment_reschedule";
const CHECKIN = "opd.appointment_checkin";
const SESSION = "opd.schedule_session";
const UNAVAILABLE = "opd.schedule_unavailable";
const PATIENTS_NEEDED = 16;
const CALLER = Object.freeze({ name: "Prakash Bisht", phone: "9412345678" });
const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

/** The weekly grids: [{ weekday, start, end }] Monday to Saturday in the morning, Sunday a shorter clinic. */
const mornings = () => [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "09:00", end: "13:00" })).concat([{ weekday: 7, start: "10:00", end: "12:00" }]);
const evenings = () => [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "16:00", end: "19:00" }));

/** Seeds the sessions and appointments. Returns { skipped: true } when they exist, else { skipped: false, sessions, appointments, history }. */
export async function seedDemoAppointments(prisma, { now = () => new Date(), env = {} } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const bookNow = new Date(`${today}T06:00:00+05:30`);
  const [{ n: openSessions }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM opd_schedule_session WHERE ended_at IS NULL`;
  const first = openSessions === 0;

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const coordinator = await userOf("savita.rawal");
  const clerk = await userOf("kavita.rawat");
  const staffOf = async (employeeNo) => {
    const s = await prisma.staff.findUnique({ where: { employeeNo }, select: { id: true } });
    if (!s) throw new Error(`The demo staff ${employeeNo} is missing: run the demo seed from the start`);
    return s.id;
  };
  const departmentOf = async (code) => (await prisma.department.findUniqueOrThrow({ where: { code }, select: { id: true } })).id;
  const medicine = await departmentOf("MEDICINE");
  const ortho = await departmentOf("ORTHOPAEDICS");
  const anil = await staffOf("EMP-1003");
  const priya = await staffOf("EMP-1012");
  const rajesh = await staffOf("EMP-1013");

  const result = { skipped: false, sessions: 0, appointments: {}, history: null };
  if (first) {
    // 1. The weekly sessions (the coordinator).
    const add = async (doctorStaffId, departmentId, grid, slotMinutes, perSlot) => {
      for (const g of grid) {
        const body = { doctorStaffId, departmentId, weekday: g.weekday, start: g.start, end: g.end, slotMinutes, perSlot, validFrom: today };
        await addSession({ prisma, ctx: coordinator, idem: idem(SESSION, body), body, now: at, today });
        result.sessions += 1;
      }
    };
    await add(anil, medicine, mornings(), 15, 1);
    await add(priya, medicine, mornings(), 15, 1);
    await add(priya, medicine, evenings(), 20, 1);
    await add(rajesh, ortho, mornings(), 20, 2);

    // 2. The people. Patients with no visit today and no appointment; the referral patient is consulted below.
    const patients = await prisma.$queryRaw`
      SELECT p.id::text AS id FROM patient p
       WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND p.birth_date <= (${today}::date - interval '18 years')
         AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
         AND NOT EXISTS (SELECT 1 FROM opd_appointment a WHERE a.patient_id = p.id)
       ORDER BY p.uhid DESC LIMIT ${PATIENTS_NEEDED}`;
    if (patients.length < PATIENTS_NEEDED) throw new Error("seedDemoAppointments: the demo patients must be seeded first");
    const ids = patients.map((p) => p.id);
    const [pA, pB, pC, pD, pE, pF, pG, pR, p1, p2, p3, p4, p5, p6, p7, p8] = ids;

    const clinic = await demoClinic(prisma, { now });
    const panel = await prisma.priceList.findUniqueOrThrow({ where: { code: "CORP-RAJPUR" }, select: { id: true } });
    const consultation = await prisma.billableService.findUniqueOrThrow({ where: { code: "CONS-GEN" }, select: { id: true } });
    const book = async (who, body) => {
      const full = { source: "COUNTER", ...body, departmentId: body.departmentId ?? (body.doctorStaffId === rajesh ? ortho : medicine) };
      const out = await bookAppointment({ prisma, ctx: who, idem: idem(BOOK, full), body: full, now: bookNow, today, mayReadPatients: false });
      return out.appointment;
    };
    const at1 = addDays(today, 1);
    const at2 = addDays(today, 2);
    const at3 = addDays(today, 3);
    const checkInOf = async (appointment, patientId) => {
      const body = { patientId, serviceId: consultation.id, visitType: "NEW", payer: { kind: "PANEL", priceListId: panel.id, reference: "RJP-EMP-0021" }, version: appointment.version };
      const out = await checkIn({ prisma, ctx: clerk, idem: idem(CHECKIN, { id: appointment.id, ...body }), id: appointment.id, body, now: at, today, withAmount: false });
      return out.visit;
    };

    // 3. Today.
    await book(clerk, { doctorStaffId: anil, date: today, slotStart: "10:00", patientId: pA });
    await book(clerk, { doctorStaffId: anil, date: today, slotStart: "10:15", patientId: pB, source: "PHONE" });
    await book(clerk, { doctorStaffId: anil, date: today, slotStart: "10:30", caller: CALLER, source: "PHONE" });
    const aC = await book(clerk, { doctorStaffId: anil, date: today, slotStart: "10:45", patientId: pC });
    const visitC = await checkInOf(aC, pC);
    const aD = await book(clerk, { doctorStaffId: priya, date: today, slotStart: "10:00", patientId: pD });
    const visitD = await checkInOf(aD, pD);
    await book(clerk, { doctorStaffId: priya, date: today, slotStart: "10:15", patientId: pE });
    await book(clerk, { doctorStaffId: rajesh, date: today, slotStart: "10:00", patientId: pF });
    await book(clerk, { doctorStaffId: rajesh, date: today, slotStart: "10:00", patientId: pG }); // the last free place: the slot is full now
    result.appointments.today = 8;
    result.appointments.checkedInVisits = [visitC.visitNo, visitD.visitNo];

    // 4. Tomorrow: reminder calls, a follow-up, a cancelled one, a referral.
    const remind = async (appointment, outcome) => recordReminderOf({ prisma, ctx: clerk, id: appointment.id, body: { outcome, version: appointment.version }, today });
    const r1 = await book(clerk, { doctorStaffId: anil, date: at1, slotStart: "10:00", patientId: p1 });
    await book(clerk, { doctorStaffId: anil, date: at1, slotStart: "10:15", patientId: p2 });
    await book(clerk, { doctorStaffId: anil, date: at1, slotStart: "10:30", patientId: p3 });
    await book(clerk, { doctorStaffId: anil, date: at1, slotStart: "10:45", patientId: p4, source: "PHONE" });
    const r2 = await book(clerk, { doctorStaffId: anil, date: at1, slotStart: "11:15", caller: { name: "Hemlata Joshi", phone: "9760123456" }, source: "PHONE" });
    await remind(r1, "REACHED");
    await remind(r2, "NO_ANSWER");
    const followUp = (await prisma.$queryRaw`
      SELECT o.encounter_id::text AS "encounterId", e.patient_id::text AS "patientId"
        FROM visit_outcome o JOIN encounter e ON e.id = o.encounter_id
       WHERE o.kind = 'FOLLOW_UP' AND o.follow_up_date = ${at1}::date AND e.doctor_staff_id = ${anil}::uuid AND e.status = 'COMPLETED'
       ORDER BY e.visit_no LIMIT 1`)[0];
    if (followUp) {
      await book(clerk, { doctorStaffId: anil, date: at1, slotStart: "11:00", patientId: followUp.patientId, source: "FOLLOW_UP", sourceEncounterId: followUp.encounterId });
    }
    const cancelled = await book(clerk, { doctorStaffId: priya, date: at1, slotStart: "10:00", patientId: p5 });
    await cancelAppointmentOf({ prisma, ctx: coordinator, id: cancelled.id, body: { reasonKind: "PATIENT_ASKED", reason: "Patient asked to cancel: travelling that day", version: cancelled.version }, today });
    // A referral to Orthopaedics (Dr Rajesh Nautiyal) from a finished Medicine visit, then the appointment made from it.
    const visitR = await clinic.consult("anil", pR, { panel: { code: "CORP-RAJPUR", reference: "RJP-EMP-0022" } });
    const doctor = clinic.doctors.anil;
    await putOutcome({
      prisma,
      ctx: doctor.ctx,
      visitId: visitR.id,
      staffId: doctor.staffId,
      body: { version: 0, note: null, kind: "REFERRAL", referral: { departmentId: ortho, doctorStaffId: rajesh, reason: "Knee pain on walking: orthopaedic opinion" } },
      now: at,
    });
    await clinic.conclude("anil", visitR);
    const referral = (await prisma.$queryRaw`SELECT id::text AS id FROM opd_referral WHERE from_encounter_id = ${visitR.id}::uuid`)[0];
    await book(clerk, { doctorStaffId: rajesh, date: at1, slotStart: "11:00", patientId: pR, source: "REFERRAL", referralId: referral.id });
    result.appointments.tomorrow = 5 + (followUp ? 1 : 0) + 2;

    // 5. T+2: a rescheduled pair. An afternoon block for Dr Semwal.
    const moved = await book(clerk, { doctorStaffId: anil, date: at2, slotStart: "10:00", patientId: p6 });
    const body = { date: at2, slotStart: "10:30", reason: "Patient asked for a later time", version: moved.version };
    await rescheduleAppointment({ prisma, ctx: clerk, idem: idem(RESCHEDULE, { id: moved.id, ...body }), id: moved.id, body, now: bookNow, today });
    const block = { doctorStaffId: priya, date: at2, from: "16:00", to: "18:00", reason: "Doctor at a training session in the afternoon" };
    await addUnavailable({ prisma, ctx: coordinator, idem: idem(UNAVAILABLE, block), body: block, today });

    // 6. T+3: two booked, then the doctor's whole day is blocked: both are left to rebook.
    await book(clerk, { doctorStaffId: rajesh, date: at3, slotStart: "10:00", patientId: p7 });
    await book(clerk, { doctorStaffId: rajesh, date: at3, slotStart: "10:20", patientId: p8 });
    const whole = { doctorStaffId: rajesh, date: at3, reason: "Doctor away at a conference for the whole day" };
    const added = await addUnavailable({ prisma, ctx: coordinator, idem: idem(UNAVAILABLE, whole), body: whole, today });
    result.appointments.toRebook = added.affected;
  } else {
    result.skipped = true;
  }

  // 7. Yesterday and the sessions that were replaced (the database owner).
  result.history = await seedHistory(prisma, { env, coordinator, clerk, anil, medicine });
  if (!first && result.history.skipped) return { skipped: true, history: result.history };
  return result;
}

/** The yesterday cases: needs the owner connection; { skipped: true, reason? } or { skipped: false, sessions, appointments }. */
async function seedHistory(prisma, { env, coordinator, clerk, anil, medicine }) {
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM opd_schedule_session WHERE ended_at IS NOT NULL`;
  if (n > 0) return { skipped: true };
  const url = env.MIGRATION_DATABASE_URL;
  if (!url) return { skipped: true, reason: "NO_OWNER_CONNECTION" };
  // The day before Dr Joshi's current sessions began: yesterday when the seed runs the day it is made.
  const [{ from }] = await prisma.$queryRaw`SELECT min(valid_from)::text AS "from" FROM opd_schedule_session WHERE doctor_staff_id = ${anil}::uuid AND ended_at IS NULL`;
  if (!from) return { skipped: true, reason: "NO_SESSIONS" };
  const cut = addDays(from, -1);
  const patients = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND NOT EXISTS (SELECT 1 FROM opd_appointment a WHERE a.patient_id = p.id)
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date >= ${cut}::date)
     ORDER BY p.uhid LIMIT 1`;
  // The first visit Dr Joshi has on that day (left open from yesterday by the demo seed), for the checked-in appointment.
  const visit = (await prisma.$queryRaw`
    SELECT e.id::text AS "encounterId", e.patient_id::text AS "patientId" FROM encounter e
     WHERE e.doctor_staff_id = ${anil}::uuid AND e.service_date = ${cut}::date AND e.type = 'OPD' AND e.status <> 'CANCELLED'
       AND NOT EXISTS (SELECT 1 FROM opd_appointment a WHERE a.encounter_id = e.id)
     ORDER BY e.visit_no LIMIT 1`)[0];
  return plantAppointmentHistory({
    url,
    cut,
    coordinatorUserId: coordinator.userId,
    clerkUserId: clerk.userId,
    doctor: { staffId: anil, departmentId: medicine },
    checkedIn: visit ? { patientId: visit.patientId, encounterId: visit.encounterId } : null,
    didNotCome: patients[0] ? { patientId: patients[0].id } : null,
  });
}

/**
 * Plants the past, as the database owner in one transaction with the guards of the session and appointment tables off (they are
 * switched on again inside it, before the commit): for the doctor, a session that ended a week before `cut` (30-minute slots), replaced by one up to
 * `cut` (15-minute slots); on `cut` (yesterday) a checked-in appointment of a visit and one nobody came for. Returns
 * { skipped: false, sessions, appointments }.
 */
export async function plantAppointmentHistory({ url, cut, coordinatorUserId, clerkUserId, doctor, checkedIn = null, didNotCome = null }) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  const triggers = [["opd_schedule_session", "opd_schedule_session_guard"], ["opd_appointment", "opd_appointment_guard"]];
  const actAs = (userId) => owner.query("SELECT set_config('app.user_id', $1, true)", [userId ?? SYSTEM_USER_ID]);
  try {
    await owner.query("BEGIN");
    await actAs(coordinatorUserId);
    for (const [table, trigger] of triggers) await owner.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    const grid = (weekday) => (weekday === 7 ? ["10:00", "12:00"] : ["09:00", "13:00"]);
    const sessionOf = new Map();
    let sessions = 0;
    for (const [validFrom, validTo, minutes, endedDaysAgo] of [
      [addDays(cut, -90), addDays(cut, -8), 30, 7],
      [addDays(cut, -7), cut, 15, 1],
    ]) {
      for (let weekday = 1; weekday <= 7; weekday++) {
        const [start, end] = grid(weekday);
        const { rows } = await owner.query(
          `INSERT INTO opd_schedule_session (doctor_staff_id, department_id, weekday, start_time, end_time, slot_minutes, per_slot, valid_from, valid_to, ended_at, ended_by_id)
           VALUES ($1, $2, $3, $4, $5, $6, 1, $7::date, $8::date, now() - ($9::text || ' days')::interval, $10) RETURNING id::text AS id`,
          [doctor.staffId, doctor.departmentId, weekday, start, end, minutes, validFrom, validTo, String(endedDaysAgo), coordinatorUserId],
        );
        sessions += 1;
        if (validTo === cut) sessionOf.set(weekday, rows[0].id);
      }
    }
    const [{ weekday }] = (await owner.query("SELECT extract(isodow FROM $1::date)::int AS weekday", [cut])).rows;
    const sessionId = sessionOf.get(weekday);
    const slots = weekday === 7 ? ["10:30", "10:45"] : ["09:30", "09:45"];
    let appointments = 0;
    const plant = async ([slotStart, source, patientId, encounterId]) => {
      await actAs(clerkUserId);
      const taken = async (v) => (await owner.query("SELECT 1 FROM opd_appointment WHERE appointment_no = $1", [v])).rowCount > 0;
      const no = await issueRandomNumber({ digits: 8, isTaken: taken });
      await owner.query(
        `INSERT INTO opd_appointment (appointment_no, doctor_staff_id, department_id, session_id, date, slot_start, slot_capacity, seat, patient_id, source, status, encounter_id)
         VALUES ($1, $2, $3, $4, $5::date, $6, 1, 1, $7, $8::opd_appointment_source, $9::opd_appointment_status, $10)`,
        [no, doctor.staffId, doctor.departmentId, sessionId, cut, slotStart, patientId, source, encounterId ? "CHECKED_IN" : "BOOKED", encounterId],
      );
      appointments += 1;
    };
    if (checkedIn) await plant([slots[0], "COUNTER", checkedIn.patientId, checkedIn.encounterId]);
    if (didNotCome) await plant([slots[1], "PHONE", didNotCome.patientId, null]);
    // Switched on again inside the transaction: the guards are never off where another session can see it.
    for (const [table, trigger] of triggers) await owner.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    await owner.query("COMMIT");
    return { skipped: false, sessions, appointments, date: cut };
  } catch (err) {
    await owner.query("ROLLBACK").catch(() => {});
    throw new Error(`Seeding appointment history: ${String(err.message).replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")}`, { cause: err });
  } finally {
    await owner.end();
  }
}
