// Regression tests for the findings of the slice 18 (appointments) probes and alignment check. Each describe names its finding:
//   AP-A (and F1)  the coordinator and the medical superintendent read the department and doctor lists their screens use
//   AP-F           the to-rebook list when 3000 or more appointments are booked ahead
//   AP-B           the coordinator, who may book, can find a registered patient
//   AP-E           a merge of two records booked with one doctor on one date lists the clash
//   AP-C           check-in that links a patient already booked with the doctor that day
//   APV-1/APV-2    the merge clash counts only BOOKED appointments; check-in over an already checked-in one gives visit_exists
//   AP-G           a booking racing an unavailability of its slot
//   AP-H           the demo seed's history step never leaves the guard triggers off
//   AP-I           a search by appointment number is logged as a lookup
//   AP-D           the day grid does not offer a slot past the booking horizon
//   F10            the follow-ups and referrals lists carry their appointment (one batched query)
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { apptContext, bookBody, checkInBody, dayOffset, postBook, weeklySessions } from "#test/appointments-fixtures.js";
import { consultVisit, createPatient, doctorIn, openSession, recordOutcome, signVisitNote } from "#test/opd-fixtures.js";
import { loginAs, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { plantAppointmentHistory } from "../src/modules/opd/seed/demo-appointments.js";

let ctx;
let w;
let coordinator;
let today;
let fo;

beforeAll(async () => {
  ({ ctx, w, coordinator, today } = await apptContext());
  fo = w.frontOffice.browser;
  await weeklySessions(coordinator.browser, w, today);
});
afterAll(() => ctx.close());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe("AP-A: the department and doctor lists of the schedule and appointment screens", () => {
  it("the OPD coordinator and the medical superintendent can read them (no prices)", async () => {
    const ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
    for (const who of [coordinator.browser, ms.browser]) {
      const list = await who.get("/api/v1/opd/departments");
      expect(list.status, JSON.stringify(list.body)).toBe(200);
      const options = await who.get(`/api/v1/opd/departments/${w.department.id}/options`);
      expect(options.status, JSON.stringify(options.body)).toBe(200);
      expect(options.body.doctors.map((d) => d.staffId)).toContain(w.doctor.staffId);
      expect(JSON.stringify(options.body)).not.toMatch(/paise/i);
    }
  });
});

describe("AP-F: the to-rebook list when many appointments are booked ahead", () => {
  it("lists a booked appointment an unavailability leaves to rebook even when 3000 booked appointments come before it", async () => {
    // Another doctor of the department with 10 places a slot (160 a day), and 3000 booked callers over the next 19 days.
    const other = await doctorIn(ctx, w.department.id);
    await weeklySessions(coordinator.browser, w, today, { doctor: other, perSlot: 10 });
    const filled = await ownerExec(
      `INSERT INTO opd_appointment (appointment_no, doctor_staff_id, department_id, session_id, date, slot_start, slot_capacity, seat,
                                    contact_name, contact_phone, source)
       SELECT (810000000 + row_number() OVER ())::text, s.doctor_staff_id, s.department_id, s.id, d.date,
              time '09:00' + k * interval '15 minutes', s.per_slot, seat, 'Ramesh Bisht', '9876500000', 'PHONE'
         FROM generate_series(1, 19) AS g(i)
         CROSS JOIN LATERAL (SELECT $2::date + g.i AS date) AS d
         JOIN opd_schedule_session s ON s.doctor_staff_id = $1::uuid AND s.weekday = extract(isodow FROM d.date) AND s.valid_to IS NULL
         CROSS JOIN generate_series(0, 15) AS k
         CROSS JOIN generate_series(1, 10) AS seat
        LIMIT 3000`,
      [other.staffId, today],
    );
    expect(filled.rowCount).toBe(3000);
    try {
      const later = dayOffset(today, 25);
      const p = await createPatient(ctx.prisma);
      const booked = await postBook(fo, bookBody(w, later, "09:00", { patientId: p.id }));
      expect(booked.status, JSON.stringify(booked.body)).toBe(201);
      const off = await coordinator.browser.post(
        "/api/v1/opd/schedules/unavailable",
        { doctorStaffId: w.doctor.staffId, date: later, reason: "Away at a medical camp" },
        { "Idempotency-Key": randomUUID() },
      );
      expect(off.status, JSON.stringify(off.body)).toBe(201);
      expect(off.body.affected).toBe(1);
      expect((await fo.get(`/api/v1/opd/appointments/${booked.body.appointment.id}`)).body.appointment.toRebook).toBe(true);
      const list = await fo.get("/api/v1/opd/appointments/to-rebook");
      expect(list.status).toBe(200);
      expect(list.body.appointments.map((a) => a.id)).toContain(booked.body.appointment.id);
    } finally {
      // Other files on this worker read the to-rebook list too: the filler rows are cancelled again.
      await ownerExec(
        `UPDATE opd_appointment SET status = 'CANCELLED', cancel_kind = 'BOOKED_IN_ERROR', cancel_reason = 'Filler rows of a test', version = version + 1
          WHERE doctor_staff_id = $1::uuid AND status = 'BOOKED'`,
        [other.staffId],
      );
    }
  }, 120_000);
});

describe("AP-B: the coordinator books a registered patient", () => {
  it("can find the registered patient the booking dialog asks for", async () => {
    const p = await createPatient(ctx.prisma);
    const found = await coordinator.browser.post("/api/v1/patients/search", { by: "uhid", uhid: p.uhid });
    expect(found.status, JSON.stringify(found.body)).toBe(200);
  });
});

describe("AP-E: a merge of two records booked with one doctor on one date", () => {
  it("the merge preview lists the clash (spec A4: listed before the merge, as the other one-per-day rules are)", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const date = dayOffset(today, 2);
    expect((await postBook(fo, bookBody(w, date, "12:00", { patientId: a.id }))).status).toBe(201);
    expect((await postBook(fo, bookBody(w, date, "12:15", { patientId: b.id }))).status).toBe(201);
    const preview = await fo.post("/api/v1/patients/merge-preview", { survivorId: a.id, mergedId: b.id });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const found = preview.body.preview.clashes.find((c) => c.code === "SAME_DOCTOR_SAME_DAY_APPOINTMENT");
    expect(found).toMatchObject({ blocking: true, detail: { date, dayCount: 1 } });
  });
});

describe("AP-C: check-in links a patient who already has an appointment with the doctor that day", () => {
  it("answers appointment_exists naming the other appointment, not a bare duplicate", async () => {
    const p = await createPatient(ctx.prisma);
    const own = await postBook(fo, bookBody(w, today, "11:00", { patientId: p.id }));
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    const call = await postBook(fo, bookBody(w, today, "11:15", { source: "PHONE", caller: { name: "Kamla Negi", phone: "9876501234" } }));
    expect(call.status, JSON.stringify(call.body)).toBe(201);
    const res = await fo.post(
      `/api/v1/opd/appointments/${call.body.appointment.id}/check-in`,
      checkInBody(w, call.body.appointment, { patientId: p.id }),
      { "Idempotency-Key": randomUUID() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.code).toBe("appointment_exists");
    expect(res.body.appointmentId).toBe(own.body.appointment.id);
    expect((await fo.get(`/api/v1/opd/appointments/${call.body.appointment.id}`)).body.appointment.status).toBe("BOOKED");
  });
});

describe("AP-G: a booking racing an unavailability of its slot", () => {
  it("either refuses the booking or counts it in the unavailability's affected appointments", async () => {
    const date = dayOffset(today, 3);
    const p = await createPatient(ctx.prisma);
    // An open owner transaction holds the slot's first seat, so the booking (which has already read the schedule) waits on the seat index.
    const owner = await ownerClient();
    let booking;
    let unavailable;
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      const held = await owner.query(
        `INSERT INTO opd_appointment (appointment_no, doctor_staff_id, department_id, session_id, date, slot_start, slot_capacity, seat,
                                      contact_name, contact_phone, source)
         SELECT '720000001', s.doctor_staff_id, s.department_id, s.id, $2::date, time '09:30', s.per_slot, 1, 'Gopal Rana', '9876500001', 'PHONE'
           FROM opd_schedule_session s
          WHERE s.doctor_staff_id = $1::uuid AND s.weekday = extract(isodow FROM $2::date) AND s.valid_to IS NULL`,
        [w.doctor.staffId, date],
      );
      expect(held.rowCount).toBe(1);
      booking = postBook(fo, bookBody(w, date, "09:30", { patientId: p.id }));
      await sleep(600);
      unavailable = coordinator.browser.post(
        "/api/v1/opd/schedules/unavailable",
        { doctorStaffId: w.doctor.staffId, date, reason: "Called to a court hearing" },
        { "Idempotency-Key": randomUUID() },
      );
      await sleep(600);
    } finally {
      await owner.query("ROLLBACK");
      await owner.end();
    }
    const [b, u] = await Promise.all([booking, unavailable]);
    expect(u.status, JSON.stringify(u.body)).toBe(201);
    expect({ booked: b.status, affected: u.body.affected }).not.toEqual({ booked: 201, affected: 0 });
  });
});

describe("AP-H: the demo seed's history step and the guard triggers", () => {
  it("never leaves the session and appointment guards switched off when the step stops after its commit", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    const realQuery = pg.Client.prototype.query;
    // The connection is lost where the step used to switch the guards on again (a crash, a network cut, a killed process).
    const spy = vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (text, ...rest) {
      if (typeof text === "string" && /ENABLE TRIGGER/.test(text)) return Promise.reject(new Error("Connection terminated unexpectedly"));
      return realQuery.call(this, text, ...rest);
    });
    try {
      await plantAppointmentHistory({
        url: testDb().ownerUrl,
        cut: dayOffset(today, -1),
        coordinatorUserId: coordinator.user.id,
        clerkUserId: w.frontOffice.user.id,
        doctor: { staffId: doctor.staffId, departmentId: w.department.id },
      }).catch(() => {});
    } finally {
      spy.mockRestore();
    }
    const { rows } = await ownerExec(
      "SELECT tgname, tgenabled FROM pg_trigger WHERE tgname IN ('opd_schedule_session_guard', 'opd_appointment_guard') ORDER BY tgname",
    );
    try {
      expect(rows.map((r) => [r.tgname, r.tgenabled])).toEqual([
        ["opd_appointment_guard", "O"],
        ["opd_schedule_session_guard", "O"],
      ]);
    } finally {
      await ownerExec("ALTER TABLE opd_schedule_session ENABLE TRIGGER opd_schedule_session_guard");
      await ownerExec("ALTER TABLE opd_appointment ENABLE TRIGGER opd_appointment_guard");
    }
  });
});

describe("AP-I: a search by appointment number", () => {
  it("is logged as a lookup, like a search by UHID or phone: it answers the patient's name, UHID and phone", async () => {
    const mobile = "98765" + String(Math.floor(Math.random() * 1e5)).padStart(5, "0");
    const p = await createPatient(ctx.prisma, { mobile });
    const booked = await postBook(fo, bookBody(w, dayOffset(today, 4), "10:30", { patientId: p.id }));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const res = await fo.post("/api/v1/opd/appointments/search", { q: booked.body.appointment.appointmentNo });
    expect(res.status).toBe(200);
    expect(res.body.appointments[0]).toMatchObject({ id: booked.body.appointment.id, patient: { uhid: p.uhid }, patientPhone: mobile });
    const { rows } = await ownerExec("SELECT detail FROM security_event WHERE user_id = $1::uuid AND kind = 'record_lookup'", [w.frontOffice.user.id]);
    expect(rows.filter((r) => r.detail.subject === "opd_appointment" && r.detail.ids.includes(booked.body.appointment.id))).toHaveLength(1);
    expect(rows.some((r) => r.detail.mode === "appointment_no")).toBe(true);
  });
});

describe("AP-D: the day grid beyond the booking horizon", () => {
  it("does not offer a slot past the 30-day horizon as bookable (booking it is refused outside_horizon)", async () => {
    const far = dayOffset(today, 31);
    const grid = await fo.get(`/api/v1/opd/appointments/day?date=${far}&doctorStaffId=${w.doctor.staffId}`);
    expect(grid.status).toBe(200);
    expect(grid.body.slots.length).toBeGreaterThan(0);
    const p = await createPatient(ctx.prisma);
    const book = await postBook(fo, bookBody(w, far, grid.body.slots[0].start, { patientId: p.id }));
    expect(book.body.code).toBe("outside_horizon");
    expect(grid.body.slots.filter((s) => s.bookable)).toEqual([]);
  });
});

describe("F10: the follow-ups and referrals lists carry their appointment", () => {
  it("shows the booked appointment of one follow-up and null for another, from one batched read", async () => {
    const date = dayOffset(today, 7);
    expect((await openSession(w.cashier.browser)).status).toBe(201);
    const made = [];
    for (let i = 0; i < 2; i++) {
      const { visit, patient: p } = await consultVisit(ctx, w);
      await signVisitNote(w.doctor.browser, visit);
      await recordOutcome(w.doctor.browser, visit, { kind: "FOLLOW_UP", followUpDate: date });
      const current = await w.doctor.browser.get(`/api/v1/opd/visits/${visit.id}`);
      expect((await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/finish`, { version: current.body.visit.version })).status).toBe(200);
      made.push({ visit, p });
    }
    const booked = await postBook(fo, bookBody(w, date, "10:00", { patientId: made[0].p.id, source: "FOLLOW_UP", sourceEncounterId: made[0].visit.id }));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const list = await fo.get(`/api/v1/opd/follow-ups?date=${date}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const row = (m) => list.body.followUps.find((f) => f.visitId === m.visit.id);
    expect(row(made[0]).appointment).toEqual({ id: booked.body.appointment.id, date, slotStart: "10:00" });
    expect(row(made[1]).appointment).toBeNull();
  });
});

describe("APV-1: the appointment merge clash lists only appointments that can still be cancelled", () => {
  it("does not block a merge over two CHECKED_IN appointments (final, cannot be cancelled)", async () => {
    const [s, m] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const a1 = await postBook(fo, bookBody(w, today, "12:00", { patientId: s.id }));
    const a2 = await postBook(fo, bookBody(w, today, "12:15", { patientId: m.id }));
    expect([a1.status, a2.status]).toEqual([201, 201]);
    const checkIn = (a) => fo.post(`/api/v1/opd/appointments/${a.id}/check-in`, checkInBody(w, a), { "Idempotency-Key": randomUUID() });
    const c1 = await checkIn(a1.body.appointment);
    expect(c1.status, JSON.stringify(c1.body)).toBe(201);
    const cancelled = await fo.post(`/api/v1/opd/visits/${c1.body.visit.id}/cancel`, { reason: "Opened on the wrong record", version: c1.body.visit.version });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    const c2 = await checkIn(a2.body.appointment);
    expect(c2.status, JSON.stringify(c2.body)).toBe(201);
    for (const a of [c1.body.appointment, c2.body.appointment]) {
      const res = await fo.post(`/api/v1/opd/appointments/${a.id}/cancel`, { reasonKind: "BOOKED_IN_ERROR", reason: "Duplicate record", version: a.version });
      expect(res.status).toBe(409);
    }
    const preview = await fo.post("/api/v1/patients/merge-preview", { survivorId: s.id, mergedId: m.id });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const codes = preview.body.preview.clashes.filter((c) => c.blocking).map((c) => c.code);
    expect(codes).not.toContain("SAME_DOCTOR_SAME_DAY_VISIT");
    expect(codes).not.toContain("SAME_DOCTOR_SAME_DAY_APPOINTMENT");
  });
});

describe("APV-2: check-in of a caller's appointment for a patient already checked in with the doctor", () => {
  it("answers 409 visit_exists with the visit, not appointment_exists", async () => {
    const p = await createPatient(ctx.prisma);
    const own = await postBook(fo, bookBody(w, today, "12:30", { patientId: p.id }));
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    const first = await fo.post(`/api/v1/opd/appointments/${own.body.appointment.id}/check-in`, checkInBody(w, own.body.appointment), { "Idempotency-Key": randomUUID() });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const call = await postBook(fo, bookBody(w, today, "12:45", { source: "PHONE", caller: { name: "Kamla Negi", phone: "9876501234" } }));
    expect(call.status, JSON.stringify(call.body)).toBe(201);
    const res = await fo.post(`/api/v1/opd/appointments/${call.body.appointment.id}/check-in`, checkInBody(w, call.body.appointment, { patientId: p.id }), { "Idempotency-Key": randomUUID() });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect({ code: res.body.code, visitId: res.body.visitId }).toEqual({ code: "visit_exists", visitId: first.body.visit.id });
    expect((await fo.get(`/api/v1/opd/appointments/${call.body.appointment.id}`)).body.appointment.status).toBe("BOOKED");
  });
});
