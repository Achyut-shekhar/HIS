// Appointments (slice 18, spec A4-A9, A12): booking and its refusals, the slot limit under concurrency, rescheduling,
// cancelling, reminder calls, check-in (one visit, one token, one fee; idempotent), did not come and to rebook, the
// lists, the doctor's own appointments, and who may do what. The database's own refusals (HIS26) are tried in SQL
// in opd-appointments-db.test.js; the logs are checked in appointments-logs.test.js.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apptContext, bookBody, checkInBody, dayOffset, postBook, weeklySessions } from "#test/appointments-fixtures.js";
import { consultVisit, createOpdDepartment, createPatient, doctorIn, openSession, postVisit, recordOutcome, signVisitNote, visitBody } from "#test/opd-fixtures.js";
import { Browser, createService, loginAs, ownerExec } from "#test/helpers.js";

let ctx;
let w;
let coordinator;
let today;
let tomorrow;
let fo; // the front office browser

beforeAll(async () => {
  ({ ctx, w, coordinator, today } = await apptContext());
  tomorrow = dayOffset(today, 1);
  fo = w.frontOffice.browser;
  await weeklySessions(coordinator.browser, w, today);
});
afterAll(() => ctx.close());

const patient = (over) => createPatient(ctx.prisma, over);
const mobileOf = (prefix) => prefix + String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
/** Books a registered patient (a new one unless given) at `slotStart` of `date`; { res, patient, appointment }. */
async function bookPatient(date, slotStart, over = {}, who) {
  const p = who ?? (await patient());
  const res = await postBook(over.browser ?? fo, bookBody(w, date, slotStart, { patientId: p.id, ...over.body }));
  return { res, patient: p, appointment: res.body.appointment };
}
const get = (browser, id) => browser.get(`/api/v1/opd/appointments/${id}`);
const visitOf = (browser, id) => browser.get(`/api/v1/opd/visits/${id}`);
const act = (browser, id, name, body, key) => browser.post(`/api/v1/opd/appointments/${id}/${name}`, body, key ? { "Idempotency-Key": key } : {});

describe("booking", () => {
  it("books a registered patient and answers the view, with a number and a seat", async () => {
    const { res, patient: p } = await bookPatient(tomorrow, "09:30");
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers.location).toBe(`/api/v1/opd/appointments/${res.body.appointment.id}`);
    expect(res.body.phoneMatches).toEqual([]);
    expect(res.body.appointment).toMatchObject({
      status: "BOOKED",
      version: 0,
      date: tomorrow,
      slotStart: "09:30",
      slotEnd: "09:45",
      seat: 1,
      doctor: { staffId: w.doctor.staffId },
      department: { id: w.department.id },
      patient: { id: p.id, uhid: p.uhid },
      caller: null,
      source: "COUNTER",
      sourceVisitNo: null,
      referral: null,
      dayState: "UPCOMING",
      toRebook: false,
      reminder: null,
      cancel: null,
      visit: null,
    });
    expect(res.body.appointment.appointmentNo).toMatch(/^[1-9]\d{8}$/);
    expect(JSON.stringify(res.body)).not.toMatch(/"phone"|price|amount/i);
  });

  it("books an unregistered caller by phone, shows the name but no phone, and warns of registered patients with that phone", async () => {
    const mobile = mobileOf("98");
    const known = await patient({ mobile });
    const res = await postBook(fo, bookBody(w, tomorrow, "10:00", { source: "PHONE", caller: { name: "Meena Rawat", phone: `+91 ${mobile.slice(0, 5)} ${mobile.slice(5)}` } }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.appointment).toMatchObject({ patient: null, caller: { name: "Meena Rawat" }, source: "PHONE" });
    expect(JSON.stringify(res.body.appointment)).not.toContain(mobile);
    expect(res.body.phoneMatches).toEqual([{ id: known.id, uhid: known.uhid, fullName: known.fullName }]);
    // The coordinator may book too and (decision AP-B) holds patients.patient.read, so it sees the matches as well.
    const second = await postBook(coordinator.browser, bookBody(w, tomorrow, "10:15", { source: "PHONE", caller: { name: "Meena Rawat", phone: mobile } }));
    expect(second.status).toBe(201);
    expect(second.body.phoneMatches).toEqual([{ id: known.id, uhid: known.uhid, fullName: known.fullName }]);
  });

  it("refuses a full slot, a slot that is not offered, a slot over today, and a date outside the horizon", async () => {
    expect((await bookPatient(tomorrow, "11:00")).res.status).toBe(201);
    const full = await bookPatient(tomorrow, "11:00");
    expect(full.res.status).toBe(409);
    expect(full.res.body.code).toBe("slot_full");
    expect((await bookPatient(tomorrow, "11:07")).res.body.code).toBe("slot_not_available"); // not on the grid
    expect((await bookPatient(today, "09:45")).res.body.code).toBe("slot_not_available"); // ended at 10:00 on the app clock
    expect((await bookPatient(today, "10:00")).res.status).toBe(201); // ringing at 10:00 for the 10:00 slot: until its end
    const far = await bookPatient(dayOffset(today, 31), "10:00");
    expect(far.res.status).toBe(422);
    expect(far.res.body.code).toBe("outside_horizon");
    expect((await bookPatient(dayOffset(today, 30), "10:00")).res.status).toBe(201); // the last day
    expect((await bookPatient(dayOffset(today, -1), "10:00")).res.body.code).toBe("outside_horizon");
  });

  it("refuses a second live appointment of the patient with the doctor that day but takes another day, or the same day once cancelled", async () => {
    const first = await bookPatient(tomorrow, "12:00");
    const again = await bookPatient(tomorrow, "12:15", {}, first.patient);
    expect(again.res.status).toBe(409);
    expect(again.res.body).toMatchObject({ code: "appointment_exists", appointmentId: first.appointment.id });
    expect((await bookPatient(dayOffset(today, 2), "12:15", {}, first.patient)).res.status).toBe(201);
    expect((await act(fo, first.appointment.id, "cancel", { reasonKind: "PATIENT_ASKED", reason: "Will come later", version: 0 })).status).toBe(200);
    expect((await bookPatient(tomorrow, "12:15", {}, first.patient)).res.status).toBe(201);
  });

  it("refuses a merged patient with the record to use, an unknown patient, and an unknown doctor", async () => {
    const survivor = await patient();
    const merged = await patient();
    await ownerExec("ALTER TABLE patient DISABLE TRIGGER USER");
    try {
      await ownerExec("UPDATE patient SET status = 'MERGED', merged_into_id = $1 WHERE id = $2", [survivor.id, merged.id]);
    } finally {
      await ownerExec("ALTER TABLE patient ENABLE TRIGGER USER");
    }
    const res = await postBook(fo, bookBody(w, tomorrow, "12:30", { patientId: merged.id }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("patient_merged");
    expect((await postBook(fo, bookBody(w, tomorrow, "12:30", { patientId: randomUUID() }))).status).toBe(404);
    const noOne = await postBook(fo, bookBody(w, tomorrow, "12:30", { doctorStaffId: randomUUID(), patientId: survivor.id }));
    expect([409, 422]).toContain(noOne.status);
  });

  it("is idempotent: the same key replays the same appointment once, another body under the key is refused", async () => {
    const p = await patient();
    const key = randomUUID();
    const body = bookBody(w, tomorrow, "12:45", { patientId: p.id });
    const first = await postBook(fo, body, key);
    const again = await postBook(fo, body, key);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.appointment.id).toBe(first.body.appointment.id);
    expect((await postBook(fo, { ...body, slotStart: "12:30" }, key)).status).toBe(422);
    const seats = await ctx.prisma.$queryRaw`SELECT count(*)::int AS n FROM opd_appointment WHERE patient_id = ${p.id}::uuid`;
    expect(seats[0].n).toBe(1);
  });

  it("takes a follow-up or referral booking only with a valid link", async () => {
    const p = await patient();
    const bad = await postBook(fo, bookBody(w, tomorrow, "09:00", { patientId: p.id, source: "FOLLOW_UP", sourceEncounterId: randomUUID() }));
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e) => e.field)).toContain("sourceEncounterId");
    expect((await postBook(fo, bookBody(w, tomorrow, "09:00", { patientId: p.id, source: "FOLLOW_UP" }))).status).toBe(422);
    expect((await postBook(fo, bookBody(w, tomorrow, "09:00", { patientId: p.id, source: "REFERRAL", referralId: randomUUID() }))).status).toBe(422);
  });
});

describe("the slot limit under concurrency", () => {
  it("20 simultaneous bookings of a slot with 2 places give exactly 2", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    await weeklySessions(coordinator.browser, w, today, { doctor, perSlot: 2 });
    const date = dayOffset(today, 4);
    const patients = await Promise.all(Array.from({ length: 20 }, () => patient()));
    const results = await Promise.all(patients.map((p) => postBook(fo, bookBody(w, date, "09:00", { doctorStaffId: doctor.staffId, patientId: p.id }))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    for (const r of results) if (r.status !== 201) expect([409, 503]).toContain(r.status);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.code === "slot_full")).toBe(true);
    const rows = await ctx.prisma.$queryRaw`
      SELECT seat::int AS seat FROM opd_appointment WHERE doctor_staff_id = ${doctor.staffId}::uuid AND date = ${date}::date AND slot_start = '09:00' AND status <> 'CANCELLED' ORDER BY seat`;
    expect(rows.map((r) => r.seat)).toEqual([1, 2]);
  });
});

describe("cancelling and reminder calls", () => {
  it("cancels with a reason kind, frees the place, and refuses a second cancel, a stale version, and the wrong permission", async () => {
    const { appointment } = await bookPatient(tomorrow, "09:15");
    expect((await act(fo, appointment.id, "cancel", { reasonKind: "RESCHEDULED", reason: "Moved", version: 0 })).status).toBe(422); // only a reschedule sets it
    const stale = await act(fo, appointment.id, "cancel", { reasonKind: "PATIENT_ASKED", reason: "Not needed", version: 5 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("appointment_state_changed");
    expect((await act(w.doctor.browser, appointment.id, "cancel", { reasonKind: "PATIENT_ASKED", reason: "Not needed", version: 0 })).status).toBe(403);
    const done = await act(fo, appointment.id, "cancel", { reasonKind: "PATIENT_ASKED", reason: "Not needed", version: 0 });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.appointment).toMatchObject({ status: "CANCELLED", version: 1, cancel: { kind: "PATIENT_ASKED", reason: "Not needed" } });
    expect((await act(fo, appointment.id, "cancel", { reasonKind: "PATIENT_ASKED", reason: "Again", version: 1 })).body.code).toBe("appointment_state_changed");
    expect((await bookPatient(tomorrow, "09:15")).res.status).toBe(201); // the place is free again
    expect((await act(fo, randomUUID(), "cancel", { reasonKind: "PATIENT_ASKED", reason: "Whatever", version: 0 })).status).toBe(404);
  });

  it("records a reminder call (a later call overwrites) only while BOOKED", async () => {
    const { appointment } = await bookPatient(dayOffset(today, 2), "09:00");
    const one = await act(fo, appointment.id, "reminder", { outcome: "NO_ANSWER", version: 0 });
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(one.body.appointment.reminder).toMatchObject({ outcome: "NO_ANSWER" });
    expect(one.body.appointment.reminder.remindedBy.fullName).toBeTruthy();
    const two = await act(fo, appointment.id, "reminder", { outcome: "REACHED", version: 1 });
    expect(two.body.appointment.reminder.outcome).toBe("REACHED");
    await act(fo, appointment.id, "cancel", { reasonKind: "PATIENT_ASKED", reason: "Not needed", version: 2 });
    expect((await act(fo, appointment.id, "reminder", { outcome: "REACHED", version: 3 })).body.code).toBe("appointment_state_changed");
  });

  it("lists tomorrow's booked appointments with the phone to call (the patient's, or the caller's); the doctor may not", async () => {
    const mobile = mobileOf("97");
    const reg = await patient({ mobile });
    const callerPhone = mobileOf("96");
    const doctor = await doctorIn(ctx, w.department.id);
    await weeklySessions(coordinator.browser, w, today, { doctor });
    const a = await postBook(fo, bookBody(w, tomorrow, "09:00", { doctorStaffId: doctor.staffId, patientId: reg.id }));
    const b = await postBook(fo, bookBody(w, tomorrow, "09:15", { doctorStaffId: doctor.staffId, source: "PHONE", caller: { name: "Dinesh Pant", phone: callerPhone } }));
    const res = await fo.get("/api/v1/opd/appointments/reminders");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.date).toBe(tomorrow);
    const mine = res.body.appointments.filter((x) => x.doctor.staffId === doctor.staffId);
    expect(mine.map((x) => [x.id, x.phone, x.patientName, x.uhid])).toEqual([
      [a.body.appointment.id, mobile, reg.fullName, reg.uhid],
      [b.body.appointment.id, callerPhone, "Dinesh Pant", null],
    ]);
    expect((await w.doctor.browser.get("/api/v1/opd/appointments/reminders")).status).toBe(403);
    expect((await fo.get(`/api/v1/opd/appointments/reminders?date=${dayOffset(today, 40)}`)).status).toBe(422);
  });
});

describe("rescheduling", () => {
  it("cancels the old one as RESCHEDULED and books the new one in one transaction, linked both ways", async () => {
    const { appointment, patient: p } = await bookPatient(tomorrow, "09:00");
    const res = await act(fo, appointment.id, "reschedule", { date: dayOffset(today, 2), slotStart: "10:30", reason: "Patient called", version: 0 }, randomUUID());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const made = res.body.appointment;
    expect(made).toMatchObject({ status: "BOOKED", date: dayOffset(today, 2), slotStart: "10:30", patient: { id: p.id }, rescheduledFrom: { id: appointment.id, appointmentNo: appointment.appointmentNo } });
    expect((await get(fo, appointment.id)).body.appointment).toMatchObject({ status: "CANCELLED", cancel: { kind: "RESCHEDULED", reason: "Patient called" }, rescheduledTo: { id: made.id } });
  });

  it("leaves the old appointment BOOKED when the new slot is full, and refuses the same slot and a stale version", async () => {
    expect((await bookPatient(tomorrow, "09:45")).res.status).toBe(201);
    const { appointment } = await bookPatient(tomorrow, "10:45");
    const full = await act(fo, appointment.id, "reschedule", { date: tomorrow, slotStart: "09:45", reason: "Earlier please", version: 0 }, randomUUID());
    expect(full.status).toBe(409);
    expect(full.body.code).toBe("slot_full");
    expect((await get(fo, appointment.id)).body.appointment).toMatchObject({ status: "BOOKED", version: 0, rescheduledTo: null });
    expect((await act(fo, appointment.id, "reschedule", { date: tomorrow, slotStart: "10:45", reason: "Same slot", version: 0 }, randomUUID())).status).toBe(422);
    expect((await act(fo, appointment.id, "reschedule", { date: tomorrow, slotStart: "11:15", reason: "Later", version: 3 }, randomUUID())).body.code).toBe("appointment_state_changed");
  });

  it("moves to another doctor, and a booked appointment of a past day (did not come) may be rescheduled", async () => {
    const other = await doctorIn(ctx, w.department.id);
    await weeklySessions(coordinator.browser, w, today, { doctor: other });
    const { appointment } = await bookPatient(tomorrow, "12:00");
    const res = await act(fo, appointment.id, "reschedule", { date: tomorrow, slotStart: "12:00", doctorStaffId: other.staffId, reason: "Doctor changed", version: 0 }, randomUUID());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.appointment.doctor.staffId).toBe(other.staffId);
    // Planted as the owner: the guard forbids booking the past.
    const past = await bookPatient(tomorrow, "11:45");
    await ownerExec("ALTER TABLE opd_appointment DISABLE TRIGGER opd_appointment_guard");
    try {
      await ownerExec("UPDATE opd_appointment SET date = $1 WHERE id = $2", [dayOffset(today, -1), past.appointment.id]);
    } finally {
      await ownerExec("ALTER TABLE opd_appointment ENABLE TRIGGER opd_appointment_guard");
    }
    const view = (await get(fo, past.appointment.id)).body.appointment;
    expect(view).toMatchObject({ status: "BOOKED", dayState: "DID_NOT_COME" });
    expect((await act(fo, past.appointment.id, "check-in", checkInBody(w, view), randomUUID())).body.code).toBe("appointment_not_today");
    expect((await act(fo, past.appointment.id, "reminder", { outcome: "REACHED", version: view.version })).status).toBe(409);
    const moved = await act(fo, past.appointment.id, "reschedule", { date: tomorrow, slotStart: "11:45", reason: "Called next day", version: view.version }, randomUUID());
    expect(moved.status, JSON.stringify(moved.body)).toBe(201);
    expect((await get(fo, past.appointment.id)).body.appointment.status).toBe("CANCELLED");
  });
});

describe("check-in", () => {
  it("makes exactly one visit, one token and one fee from today's appointment, and replays under the same key", async () => {
    const { appointment, patient: p } = await bookPatient(today, "11:00");
    expect(appointment.dayState).toBe("TODAY");
    const key = randomUUID();
    const body = checkInBody(w, appointment);
    const res = await act(fo, appointment.id, "check-in", body, key);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.visit).toMatchObject({ status: "WAITING", visitType: "NEW", patient: { id: p.id }, doctor: { staffId: w.doctor.staffId }, department: { id: w.department.id }, token: { no: expect.any(Number) } });
    expect(res.body.appointment).toMatchObject({ status: "CHECKED_IN", version: 1, visit: { id: res.body.visit.id, visitNo: res.body.visit.visitNo, token: { no: res.body.visit.token.no } } });
    const again = await act(fo, appointment.id, "check-in", body, key);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.visit.id).toBe(res.body.visit.id);
    const counts = await ctx.prisma.$queryRaw`
      SELECT (SELECT count(*)::int FROM encounter WHERE patient_id = ${p.id}::uuid) AS visits,
             (SELECT count(*)::int FROM charge WHERE patient_id = ${p.id}::uuid) AS charges`;
    expect(counts[0]).toEqual({ visits: 1, charges: 1 });
    const second = await act(fo, appointment.id, "check-in", { ...body, version: 1 }, randomUUID());
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("appointment_state_changed");
    expect((await w.doctor.browser.get("/api/v1/opd/queue/mine")).body.visits.map((v) => v.id)).toContain(res.body.visit.id);
  });

  it("needs the patient when the appointment has none, and links the patient named at check-in", async () => {
    const booked = await postBook(fo, bookBody(w, today, "11:15", { source: "PHONE", caller: { name: "Pushpa Negi", phone: "9812345678" } }));
    expect(booked.status).toBe(201);
    const a = booked.body.appointment;
    const missing = await act(fo, a.id, "check-in", checkInBody(w, a), randomUUID());
    expect(missing.status).toBe(422);
    expect(missing.body.errors.map((e) => e.field)).toContain("patientId");
    const p = await patient();
    const ok = await act(fo, a.id, "check-in", checkInBody(w, a, { patientId: p.id }), randomUUID());
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.appointment).toMatchObject({ status: "CHECKED_IN", patient: { id: p.id } });
    // A registered appointment may name only its own patient.
    const mine = await bookPatient(today, "11:30");
    expect((await act(fo, mine.appointment.id, "check-in", checkInBody(w, mine.appointment, { patientId: p.id }), randomUUID())).status).toBe(422);
  });

  it("is refused on another day, when cancelled, and with a stale version", async () => {
    const future = await bookPatient(tomorrow, "11:30");
    const early = await act(fo, future.appointment.id, "check-in", checkInBody(w, future.appointment), randomUUID());
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("appointment_not_today");
    const c = await bookPatient(today, "12:00");
    await act(fo, c.appointment.id, "cancel", { reasonKind: "PATIENT_ASKED", reason: "Not coming", version: 0 });
    expect((await act(fo, c.appointment.id, "check-in", checkInBody(w, c.appointment, { version: 1 }), randomUUID())).body.code).toBe("appointment_state_changed");
    const d = await bookPatient(today, "12:15");
    expect((await act(fo, d.appointment.id, "check-in", checkInBody(w, d.appointment, { version: 9 }), randomUUID())).body.code).toBe("appointment_state_changed");
  });

  it("refuses with visit_exists when the patient already has a visit with the doctor today, and the appointment stays BOOKED", async () => {
    const { appointment, patient: p } = await bookPatient(today, "12:30");
    const walkIn = await postVisit(fo, p.id, visitBody(w, { payer: { kind: "PANEL", priceListId: w.panel.id, reference: "Q2" } }));
    expect(walkIn.status).toBe(201);
    const res = await act(fo, appointment.id, "check-in", checkInBody(w, appointment), randomUUID());
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "visit_exists", visitId: walkIn.body.visit.id });
    expect((await get(fo, appointment.id)).body.appointment).toMatchObject({ status: "BOOKED", version: 0, visit: null });
    const count = await ctx.prisma.$queryRaw`SELECT count(*)::int AS n FROM encounter WHERE patient_id = ${p.id}::uuid`;
    expect(count[0].n).toBe(1);
  });

  it("needs both the check-in and the visit permission, and takes no doctor or department from the caller", async () => {
    const { appointment } = await bookPatient(today, "12:45");
    expect((await act(coordinator.browser, appointment.id, "check-in", checkInBody(w, appointment), randomUUID())).status).toBe(403);
    expect((await act(fo, appointment.id, "check-in", { ...checkInBody(w, appointment), departmentId: w.department.id }, randomUUID())).status).toBe(422);
  });
});

describe("did not come, to rebook, the day grid and the lists", () => {
  let doctor;
  let date;
  let a1;
  let a2;
  beforeAll(async () => {
    doctor = await doctorIn(ctx, w.department.id);
    await weeklySessions(coordinator.browser, w, today, { doctor });
    date = dayOffset(today, 5);
    a1 = (await postBook(fo, bookBody(w, date, "09:00", { doctorStaffId: doctor.staffId, patientId: (await patient()).id }))).body.appointment;
    a2 = (await postBook(fo, bookBody(w, date, "09:15", { doctorStaffId: doctor.staffId, source: "PHONE", caller: { name: "Hari Bisht", phone: "9899988776" } }))).body.appointment;
  });

  it("shows a slot grid with the taken seats, names and no phones", async () => {
    const res = await fo.get(`/api/v1/opd/appointments/day?date=${date}&doctorStaffId=${doctor.staffId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.date).toBe(date);
    expect(res.body.slots).toHaveLength(16);
    const nine = res.body.slots.find((s) => s.start === "09:00");
    expect(nine).toMatchObject({ end: "09:15", capacity: 1, bookable: true, doctor: { staffId: doctor.staffId } });
    expect(nine.seats).toEqual([expect.objectContaining({ seat: 1, appointmentId: a1.id, status: "BOOKED", source: "COUNTER", dayState: "UPCOMING", toRebook: false, reminderOutcome: null })]);
    expect(res.body.slots.find((s) => s.start === "09:15").seats[0]).toMatchObject({ patient: null, caller: { name: "Hari Bisht" } });
    expect(JSON.stringify(res.body)).not.toContain("9899988776");
    const byDept = await fo.get(`/api/v1/opd/appointments/day?date=${date}&departmentId=${w.department.id}`);
    expect(byDept.status).toBe(200);
    expect(byDept.body.slots.some((s) => s.doctor.staffId === doctor.staffId)).toBe(true);
    expect((await fo.get(`/api/v1/opd/appointments/day?date=${date}`)).status).toBe(422);
  });

  it("lists as to rebook the booked appointments an unavailability leaves without a slot, oldest date first, until they are moved or cancelled", async () => {
    const before = await fo.get("/api/v1/opd/appointments/to-rebook");
    expect(before.body.appointments.some((x) => x.id === a1.id)).toBe(false);
    const added = await coordinator.browser.post("/api/v1/opd/schedules/unavailable", { doctorStaffId: doctor.staffId, date, from: "09:00", to: "09:30", reason: "Surgery list" }, { "Idempotency-Key": randomUUID() });
    expect(added.body.affected).toBe(2);
    const res = await fo.get("/api/v1/opd/appointments/to-rebook");
    expect(res.status).toBe(200);
    const ids = res.body.appointments.map((x) => x.id);
    expect(ids).toContain(a1.id);
    expect(ids).toContain(a2.id);
    expect(res.body.appointments.find((x) => x.id === a1.id)).toMatchObject({ toRebook: true, status: "BOOKED", dayState: "UPCOMING" });
    const dates = res.body.appointments.map((x) => x.date);
    expect(dates).toEqual([...dates].sort());
    expect((await get(fo, a1.id)).body.appointment.toRebook).toBe(true);
    const grid = await fo.get(`/api/v1/opd/appointments/day?date=${date}&doctorStaffId=${doctor.staffId}`);
    expect(grid.body.slots.find((s) => s.start === "09:00")).toMatchObject({ bookable: false, seats: [expect.objectContaining({ toRebook: true })] });
    expect((await act(fo, a1.id, "reschedule", { date, slotStart: "10:00", reason: "Doctor away", version: 0 }, randomUUID())).status).toBe(201);
    expect((await act(fo, a2.id, "cancel", { reasonKind: "DOCTOR_UNAVAILABLE", reason: "Doctor away", version: 0 })).status).toBe(200);
    const after = (await fo.get("/api/v1/opd/appointments/to-rebook")).body.appointments.map((x) => x.id);
    expect(after).not.toContain(a1.id);
    expect(after).not.toContain(a2.id);
  });

  it("searches by appointment number, UHID and phone (POST), shows phones only there, and refuses nonsense", async () => {
    const mobile = mobileOf("95");
    const p = await patient({ mobile });
    const booked = await bookPatient(dayOffset(today, 6), "11:00", {}, p);
    const caller = await postBook(fo, bookBody(w, dayOffset(today, 6), "11:15", { source: "PHONE", caller: { name: "Leela Joshi", phone: mobile } }));
    const search = (q) => fo.post("/api/v1/opd/appointments/search", { q });
    const byNo = await search(booked.appointment.appointmentNo);
    expect(byNo.status, JSON.stringify(byNo.body)).toBe(200);
    expect(byNo.body.appointments.map((x) => x.id)).toEqual([booked.appointment.id]);
    expect(byNo.body.appointments[0]).toMatchObject({ patientPhone: mobile, patient: { uhid: p.uhid } });
    expect((await search(p.uhid)).body.appointments.map((x) => x.id)).toEqual([booked.appointment.id]);
    const byPhone = await search(`+91 ${mobile}`);
    expect(byPhone.body.appointments.map((x) => x.id).sort()).toEqual([booked.appointment.id, caller.body.appointment.id].sort());
    expect(byPhone.body.appointments.find((x) => x.id === caller.body.appointment.id).caller).toEqual({ name: "Leela Joshi", phone: mobile });
    expect((await search("hello there")).status).toBe(422);
    expect((await w.doctor.browser.post("/api/v1/opd/appointments/search", { q: mobile })).status).toBe(403);
    expect((await search("100000009")).body.appointments).toEqual([]);
  });

  it("opens one appointment (404 for an unknown id) and lists a patient's appointments for their page", async () => {
    expect((await get(fo, randomUUID())).status).toBe(404);
    const p = await patient();
    const b = await bookPatient(dayOffset(today, 7), "09:15", {}, p);
    const card = await fo.get(`/api/v1/opd/patients/${p.id}/appointments`);
    expect(card.status).toBe(200);
    expect(card.body.appointments.map((x) => x.id)).toEqual([b.appointment.id]);
    expect((await get(w.doctor.browser, b.appointment.id)).status).toBe(403);
  });
});

describe("from a follow-up outcome and from a referral", () => {
  let cardiology;
  let cardiologist;
  let cardioService;
  beforeAll(async () => {
    cardiology = await createOpdDepartment(ctx.prisma);
    cardioService = await createService(ctx.prisma, { category: "CONSULTATION", departmentId: cardiology.id, name: "Cardiology consultation" });
    cardiologist = await doctorIn(ctx, cardiology.id);
    await weeklySessions(coordinator.browser, w, today, { doctor: cardiologist, department: cardiology });
    expect((await openSession(w.cashier.browser)).status).toBe(201);
  });

  it("books a follow-up for the visit that asked for it, once, and shows that visit's number", async () => {
    const { visit, patient: p } = await consultVisit(ctx, w);
    await signVisitNote(w.doctor.browser, visit);
    await recordOutcome(w.doctor.browser, visit, { kind: "FOLLOW_UP", followUpDate: dayOffset(today, 7) });
    // Not finished yet: the follow-up is not asked for until the visit is finished.
    const early = await postBook(fo, bookBody(w, dayOffset(today, 7), "09:00", { patientId: p.id, source: "FOLLOW_UP", sourceEncounterId: visit.id }));
    expect(early.status).toBe(422);
    const current = await visitOf(w.doctor.browser, visit.id);
    const finished = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/finish`, { version: current.body.visit.version });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    const res = await postBook(fo, bookBody(w, dayOffset(today, 7), "09:00", { patientId: p.id, source: "FOLLOW_UP", sourceEncounterId: visit.id }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.appointment).toMatchObject({ source: "FOLLOW_UP", sourceVisitNo: visit.visitNo });
    const again = await postBook(fo, bookBody(w, dayOffset(today, 8), "09:00", { patientId: p.id, source: "FOLLOW_UP", sourceEncounterId: visit.id }));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "appointment_exists", appointmentId: res.body.appointment.id });
    // Another patient cannot use that visit.
    const other = await patient();
    expect((await postBook(fo, bookBody(w, dayOffset(today, 9), "09:00", { patientId: other.id, source: "FOLLOW_UP", sourceEncounterId: visit.id }))).status).toBe(422);
  });

  it("books a referral for the referred department, and the check-in marks the referral visited", async () => {
    const { visit, patient: p } = await consultVisit(ctx, w);
    await signVisitNote(w.doctor.browser, visit);
    const outcome = await recordOutcome(w.doctor.browser, visit, { kind: "REFERRAL", referral: { departmentId: cardiology.id, doctorStaffId: cardiologist.staffId, reason: "Chest pain on exertion" } });
    const current = await visitOf(w.doctor.browser, visit.id);
    expect((await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/finish`, { version: current.body.visit.version })).status).toBe(200);
    const referralId = outcome.referral.id;
    const wrongDept = await postBook(fo, bookBody(w, today, "11:45", { patientId: p.id, source: "REFERRAL", referralId }));
    expect(wrongDept.status).toBe(422); // the referral is to cardiology
    const made = await postBook(fo, bookBody(w, today, "11:45", { doctorStaffId: cardiologist.staffId, departmentId: cardiology.id, patientId: p.id, source: "REFERRAL", referralId }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.appointment).toMatchObject({ source: "REFERRAL", referral: { id: referralId } });
    const check = await act(fo, made.body.appointment.id, "check-in", { ...checkInBody(w, made.body.appointment), serviceId: cardioService.id }, randomUUID());
    expect(check.status, JSON.stringify(check.body)).toBe(201);
    const row = await ctx.prisma.$queryRaw`SELECT status::text AS status FROM opd_referral WHERE id = ${referralId}::uuid`;
    expect(row[0].status).toBe("VISITED");
    expect(check.body.visit.department.id).toBe(cardiology.id);
  });
});

describe("a doctor's own appointments", () => {
  it("returns only the signed-in doctor's, without phones, and nothing to other roles", async () => {
    const mine = await doctorIn(ctx, w.department.id);
    const other = await doctorIn(ctx, w.department.id);
    await weeklySessions(coordinator.browser, w, today, { doctor: mine });
    await weeklySessions(coordinator.browser, w, today, { doctor: other });
    const date = dayOffset(today, 2);
    const a = await postBook(fo, bookBody(w, date, "09:00", { doctorStaffId: mine.staffId, patientId: (await patient()).id }));
    const b = await postBook(fo, bookBody(w, date, "09:00", { doctorStaffId: other.staffId, source: "PHONE", caller: { name: "Bimla Devi", phone: "9811111111" } }));
    const res = await mine.browser.get("/api/v1/opd/appointments/mine");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.from).toBe(today);
    expect(res.body.to).toBe(dayOffset(today, 6));
    expect(res.body.appointments.map((x) => x.id)).toEqual([a.body.appointment.id]);
    expect(res.body.appointments[0]).toMatchObject({ date, slotStart: "09:00", status: "BOOKED", source: "COUNTER", dayState: "UPCOMING" });
    const theirs = await other.browser.get(`/api/v1/opd/appointments/mine?from=${date}&to=${date}`);
    expect(theirs.body.appointments.map((x) => x.id)).toEqual([b.body.appointment.id]);
    expect(JSON.stringify(theirs.body)).not.toContain("9811111111");
    expect((await mine.browser.get(`/api/v1/opd/appointments/mine?from=${today}&to=${dayOffset(today, 40)}`)).status).toBe(422);
    expect((await fo.get("/api/v1/opd/appointments/mine")).status).toBe(403);
    const nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
    expect((await nurse.browser.get("/api/v1/opd/appointments/mine")).status).toBe(403);
  });
});

describe("who may do what", () => {
  it("lets the coordinator read, book and cancel; the medical superintendent read only", async () => {
    const ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const { appointment } = await bookPatient(dayOffset(today, 3), "09:00", { browser: coordinator.browser });
    expect(appointment.status).toBe("BOOKED");
    expect((await get(ms.browser, appointment.id)).status).toBe(200);
    expect((await ms.browser.get("/api/v1/opd/schedules")).status).toBe(200);
    expect((await postBook(ms.browser, bookBody(w, dayOffset(today, 3), "09:15", { patientId: (await patient()).id }))).status).toBe(403);
    expect((await act(coordinator.browser, appointment.id, "cancel", { reasonKind: "BOOKED_IN_ERROR", reason: "Typed wrongly", version: 0 })).status).toBe(200);
    expect((await ms.browser.post("/api/v1/opd/schedules/impact", { kind: "UNAVAILABLE", doctorStaffId: w.doctor.staffId, date: today })).status).toBe(403);
  });

  it("answers 401 without a login", async () => {
    expect((await new Browser(ctx.app).get(`/api/v1/opd/appointments/${randomUUID()}`)).status).toBe(401);
  });
});
