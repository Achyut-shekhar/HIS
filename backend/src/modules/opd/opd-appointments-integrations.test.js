// Appointments in the rest of OPD (slice 18, spec A9): the visit view, my queue and the OPD queues, the
// follow-ups and referrals lists, and the patient page card. No phone number appears in any of them.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apptContext, bookBody, checkInBody, dayOffset, postBook, weeklySessions } from "#test/appointments-fixtures.js";
import { ownerExec } from "#test/helpers.js";
import { consultVisit, createOpdDepartment, createPatient, doctorIn, openSession, postVisit, recordOutcome, signVisitNote, visitBody } from "#test/opd-fixtures.js";

let ctx;
let w;
let coordinator;
let today;
let fo;

beforeAll(async () => {
  ({ ctx, w, coordinator, today } = await apptContext());
  fo = w.frontOffice.browser;
  await weeklySessions(coordinator.browser, w, today);
  expect((await openSession(w.cashier.browser)).status).toBe(201);
});
afterAll(() => ctx.close());

const API = "/api/v1/opd";
const checkIn = (appointment, over) => fo.post(`${API}/appointments/${appointment.id}/check-in`, checkInBody(w, appointment, over), { "Idempotency-Key": randomUUID() });
const MOBILE = /phone|mobile|caller/i; // no phone or caller field anywhere in these answers

describe("a visit checked in from an appointment", () => {
  it("carries the appointment in the visit view, my queue and the queues summary; a walk-in carries null", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    await weeklySessions(coordinator.browser, w, today, { doctor });
    const p = await createPatient(ctx.prisma);
    const booked = await postBook(fo, bookBody(w, today, "11:00", { doctorStaffId: doctor.staffId, patientId: p.id }));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    // Booked, not yet checked in: the summary lists the doctor with a booked appointment and no visits.
    let queues = await fo.get(`${API}/queues`);
    let row = queues.body.doctors.find((d) => d.doctor.staffId === doctor.staffId);
    expect(row).toMatchObject({ waiting: 0, inConsultation: 0, completed: 0, longestWaitMinutes: null, appointmentsBooked: 1, appointmentsCheckedIn: 0 });

    const res = await checkIn(booked.body.appointment, { version: booked.body.appointment.version });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const visit = res.body.visit;
    expect(visit.appointment).toEqual({ id: booked.body.appointment.id, appointmentNo: booked.body.appointment.appointmentNo, slotStart: "11:00" });
    expect((await fo.get(`${API}/visits/${visit.id}`)).body.visit.appointment).toEqual(visit.appointment);

    queues = await fo.get(`${API}/queues`);
    row = queues.body.doctors.find((d) => d.doctor.staffId === doctor.staffId);
    expect(row).toMatchObject({ waiting: 1, appointmentsBooked: 0, appointmentsCheckedIn: 1 });
    expect(JSON.stringify(queues.body)).not.toMatch(MOBILE);

    const mine = await doctor.browser.get(`${API}/queue/mine`);
    expect(mine.body.visits).toHaveLength(1);
    expect(mine.body.visits[0].appointment).toEqual({ slotStart: "11:00" });
    expect(JSON.stringify(mine.body)).not.toMatch(MOBILE);

    // A walk-in of another doctor has no appointment.
    const other = await createPatient(ctx.prisma);
    const walk = await postVisit(fo, other.id, visitBody(w, { payer: { kind: "PANEL", priceListId: w.panel.id, reference: "Q1" } }));
    expect(walk.status).toBe(201);
    expect(walk.body.visit.appointment).toBeNull();
  });
});

describe("the follow-ups list", () => {
  it("shows the department and doctor ids and the live appointment of the family with that doctor on or after the date", async () => {
    const { visit, patient: p } = await consultVisit(ctx, w);
    await signVisitNote(w.doctor.browser, visit);
    const date = dayOffset(today, 5);
    await recordOutcome(w.doctor.browser, visit, { kind: "FOLLOW_UP", followUpDate: date });
    const v = await w.doctor.browser.get(`${API}/visits/${visit.id}`);
    expect((await w.doctor.browser.post(`${API}/visits/${visit.id}/finish`, { version: v.body.visit.version })).status).toBe(200);
    const find = async () => (await fo.get(`${API}/follow-ups?date=${date}`)).body.followUps.find((f) => f.visitId === visit.id);
    let row = await find();
    expect(row).toMatchObject({ department: { id: w.department.id }, doctor: { staffId: w.doctor.staffId }, patient: { id: p.id }, appointment: null });
    const booked = await postBook(fo, bookBody(w, dayOffset(today, 6), "10:00", { patientId: p.id, source: "FOLLOW_UP", sourceEncounterId: visit.id }));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    row = await find();
    expect(row.appointment).toEqual({ id: booked.body.appointment.id, date: dayOffset(today, 6), slotStart: "10:00" });
    // Cancelled: no longer shown.
    const cancel = await fo.post(`${API}/appointments/${booked.body.appointment.id}/cancel`, { reasonKind: "PATIENT_ASKED", reason: "Asked to cancel", version: booked.body.appointment.version });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect((await find()).appointment).toBeNull();
  });
});

describe("the referrals list", () => {
  it("shows the live appointment made from the referral", async () => {
    const cardiology = await createOpdDepartment(ctx.prisma);
    const cardiologist = await doctorIn(ctx, cardiology.id);
    await weeklySessions(coordinator.browser, w, today, { doctor: cardiologist, department: cardiology });
    const { visit, patient: p } = await consultVisit(ctx, w);
    await signVisitNote(w.doctor.browser, visit);
    const outcome = await recordOutcome(w.doctor.browser, visit, { kind: "REFERRAL", referral: { departmentId: cardiology.id, doctorStaffId: cardiologist.staffId, reason: "Palpitations" } });
    const v = await w.doctor.browser.get(`${API}/visits/${visit.id}`);
    expect((await w.doctor.browser.post(`${API}/visits/${visit.id}/finish`, { version: v.body.visit.version })).status).toBe(200);
    const find = async () => (await fo.get(`${API}/referrals`)).body.referrals.find((r) => r.id === outcome.referral.id);
    expect((await find()).appointment).toBeNull();
    const booked = await postBook(fo, bookBody(w, dayOffset(today, 2), "09:15", { doctorStaffId: cardiologist.staffId, departmentId: cardiology.id, patientId: p.id, source: "REFERRAL", referralId: outcome.referral.id }));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    expect((await find()).appointment).toEqual({ id: booked.body.appointment.id, date: dayOffset(today, 2), slotStart: "09:15" });
  });
});

describe("the patient's appointments", () => {
  it("lists upcoming and recent appointments of the patient, logs opening the patient, and refuses a role without the read permission", async () => {
    const p = await createPatient(ctx.prisma);
    const a = await postBook(fo, bookBody(w, dayOffset(today, 3), "09:45", { patientId: p.id }));
    expect(a.status).toBe(201);
    const res = await fo.get(`${API}/patients/${p.id}/appointments`);
    expect(res.status).toBe(200);
    expect(res.body.appointments.map((x) => x.id)).toEqual([a.body.appointment.id]);
    const log = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE row_id = $1 AND action = 'ACCESS'", [p.id]);
    expect(log.rows[0].n).toBeGreaterThan(0);
    expect((await w.cashier.browser.get(`${API}/patients/${p.id}/appointments`)).status).toBe(403);
    expect((await fo.get(`${API}/patients/${randomUUID()}/appointments`)).status).toBe(404);
  });
});
