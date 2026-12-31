// Doctors' schedules (slice 18, spec A3, A8): who may read and change them, the doctor's eligibility, overlapping sessions,
// ending a session, unavailability, the impact count and idempotent replays. The database's own refusals (HIS26, the
// exclusion constraint) are tried in SQL in opd-appointments-db.test.js.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apptContext, bookBody, dayOffset, postBook, postSession, sessionBody, weeklySessions } from "#test/appointments-fixtures.js";
import { createOpdDepartment, createPatient, doctorIn } from "#test/opd-fixtures.js";
import { createService } from "#test/helpers.js";
import { isoWeekday } from "@his/shared/appointment-rules";

let ctx;
let w;
let coordinator;
let today;

beforeAll(async () => {
  ({ ctx, w, coordinator, today } = await apptContext());
});
afterAll(() => ctx.close());

const post = (path, body, key) => coordinator.browser.post(`/api/v1/opd/schedules${path}`, body, key ? { "Idempotency-Key": key } : {});

describe("adding a session", () => {
  it("is done by the coordinator and answers the session with its slot count", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    const res = await postSession(coordinator.browser, sessionBody(w, { doctorStaffId: doctor.staffId, validFrom: today, weekday: 3, start: "09:00", end: "13:00", slotMinutes: 20, perSlot: 2 }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.session).toMatchObject({
      doctor: { staffId: doctor.staffId },
      department: { id: w.department.id, name: w.department.name },
      weekday: 3,
      start: "09:00",
      end: "13:00",
      slotMinutes: 20,
      perSlot: 2,
      slotCount: 12,
      validFrom: today,
      validTo: null,
      version: 0,
    });
    expect(res.headers.location).toContain("/api/v1/opd/schedules");
  });

  it("is refused for the front office, a doctor and an unauthenticated caller; the front office and a doctor may read", async () => {
    const body = sessionBody(w, { validFrom: today, weekday: 6 });
    expect((await postSession(w.frontOffice.browser, body)).status).toBe(403);
    expect((await postSession(w.doctor.browser, body)).status).toBe(403);
    expect((await w.frontOffice.browser.get("/api/v1/opd/schedules")).status).toBe(200);
    expect((await w.doctor.browser.get("/api/v1/opd/schedules")).status).toBe(200);
    expect((await coordinator.browser.get(`/api/v1/opd/schedules?doctorStaffId=${w.doctor.staffId}`)).status).toBe(200);
  });

  it("refuses a doctor who cannot take OPD visits in the department (409 doctor_not_eligible), and a start in the past (422)", async () => {
    const otherDept = await createOpdDepartment(ctx.prisma);
    await createService(ctx.prisma, { category: "CONSULTATION", departmentId: otherDept.id, name: "Other consultation" });
    const stranger = await doctorIn(ctx, otherDept.id);
    const res = await postSession(coordinator.browser, sessionBody(w, { doctorStaffId: stranger.staffId, validFrom: today }));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "doctor_not_eligible", reason: "NOT_IN_DEPARTMENT" });
    const past = await postSession(coordinator.browser, sessionBody(w, { validFrom: dayOffset(today, -1) }));
    expect(past.status).toBe(422);
    expect(past.body.errors.map((e) => e.field)).toContain("validFrom");
  });

  it("refuses an overlapping session of the same doctor on the same weekday (409 session_overlap) but takes one that only touches", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    const mk = (over) => postSession(coordinator.browser, sessionBody(w, { doctorStaffId: doctor.staffId, validFrom: today, weekday: 2, ...over }));
    expect((await mk({ start: "09:00", end: "11:00" })).status).toBe(201);
    const clash = await mk({ start: "10:30", end: "12:00" });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("session_overlap");
    expect((await mk({ start: "11:00", end: "12:00" })).status).toBe(201); // touching is not overlapping
    expect((await mk({ start: "09:00", end: "10:00", weekday: 4 })).status).toBe(201); // another weekday
  });

  it("replays the same key without a second session, and refuses the key with another body", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    const key = randomUUID();
    const body = sessionBody(w, { doctorStaffId: doctor.staffId, validFrom: today, weekday: 5 });
    const first = await postSession(coordinator.browser, body, key);
    const again = await postSession(coordinator.browser, body, key);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.session.id).toBe(first.body.session.id);
    const listed = await coordinator.browser.get(`/api/v1/opd/schedules?doctorStaffId=${doctor.staffId}`);
    expect(listed.body.sessions).toHaveLength(1);
    expect((await postSession(coordinator.browser, { ...body, perSlot: 3 }, key)).status).toBe(422);
  });

  it("rejects hostile bodies (no end after start, a slot that does not divide, unknown keys)", async () => {
    for (const bad of [{ end: "08:00" }, { slotMinutes: 7 }, { perSlot: 11 }, { price: 1 }, { weekday: 8 }]) {
      const res = await postSession(coordinator.browser, sessionBody(w, { validFrom: today, ...bad }));
      expect(res.status, JSON.stringify(bad)).toBe(422);
    }
  });
});

describe("ending a session", () => {
  it("sets its last day, once, and refuses a stale version, an ended session and a date before yesterday", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    const added = await postSession(coordinator.browser, sessionBody(w, { doctorStaffId: doctor.staffId, validFrom: today, weekday: 1 }));
    const s = added.body.session;
    expect((await post(`/sessions/${s.id}/end`, { lastDate: dayOffset(today, -2), version: s.version })).status).toBe(422);
    const stale = await post(`/sessions/${s.id}/end`, { lastDate: dayOffset(today, 10), version: 7 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("schedule_stale");
    const ended = await post(`/sessions/${s.id}/end`, { lastDate: dayOffset(today, 10), version: s.version });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    expect(ended.body.session).toMatchObject({ validTo: dayOffset(today, 10), version: 1 });
    expect(ended.body.affected).toBe(0);
    const twice = await post(`/sessions/${s.id}/end`, { lastDate: dayOffset(today, 5), version: 1 });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("schedule_stale");
    expect((await post(`/sessions/${randomUUID()}/end`, { lastDate: today, version: 0 })).status).toBe(404);
    expect((await w.frontOffice.browser.post(`/api/v1/opd/schedules/sessions/${s.id}/end`, { lastDate: today, version: 1 })).status).toBe(403);
  });
});

describe("unavailability and the impact count", () => {
  let doctor;
  let date;
  beforeAll(async () => {
    doctor = await doctorIn(ctx, w.department.id);
    await weeklySessions(coordinator.browser, w, today, { doctor });
    date = dayOffset(today, 3);
  });
  const book = (slotStart) => postBook(w.frontOffice.browser, bookBody(w, date, slotStart, { doctorStaffId: doctor.staffId, patientId: undefined, caller: { name: "Ramesh Kumar", phone: "9876543210" } }));

  it("counts the booked appointments a whole-day absence or a part-day block would leave to rebook, and never cancels them", async () => {
    const a = await book("09:00");
    const b = await book("11:30");
    expect([a.status, b.status], JSON.stringify([a.body, b.body])).toEqual([201, 201]);
    const part = { kind: "UNAVAILABLE", doctorStaffId: doctor.staffId, date, from: "09:00", to: "10:00" };
    expect((await post("/impact", part)).body).toEqual({ affected: 1 });
    expect((await post("/impact", { ...part, from: undefined, to: undefined })).body).toEqual({ affected: 2 });
    expect((await post("/impact", { ...part, from: "13:00", to: "14:00" })).body).toEqual({ affected: 0 }); // touches no slot
    const added = await post("/unavailable", { doctorStaffId: doctor.staffId, date, reason: "Conference" }, randomUUID());
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(added.body.affected).toBe(2);
    expect(added.body.unavailable).toMatchObject({ date, from: null, to: null, reason: "Conference", withdrawnAt: null, version: 0 });
    // Nothing is cancelled by it.
    expect((await coordinator.browser.get(`/api/v1/opd/appointments/${a.body.appointment.id}`)).body.appointment.status).toBe("BOOKED");
    // The slots are gone: a new booking is refused.
    const refused = await book("10:00");
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("slot_not_available");
    // Withdrawing it restores them; once only.
    const withdrawn = await post(`/unavailable/${added.body.unavailable.id}/withdraw`, { version: 0 });
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.unavailable.withdrawnAt).not.toBeNull();
    const twice = await post(`/unavailable/${added.body.unavailable.id}/withdraw`, { version: 1 });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("schedule_stale");
    expect((await book("10:00")).status).toBe(201);
  });

  it("answers the impact of ending a session and writes nothing", async () => {
    const listed = await coordinator.browser.get(`/api/v1/opd/schedules?doctorStaffId=${doctor.staffId}`);
    const weekday = isoWeekday(date);
    const session = listed.body.sessions.find((s) => s.weekday === weekday);
    // Ending it the day before `date` leaves that day's booked appointments (09:00 and 11:30 and 10:00) without a slot.
    const res = await post("/impact", { kind: "END_SESSION", sessionId: session.id, lastDate: dayOffset(date, -1) });
    expect(res.status).toBe(200);
    expect(res.body.affected).toBeGreaterThanOrEqual(2);
    const after = await coordinator.browser.get(`/api/v1/opd/schedules?doctorStaffId=${doctor.staffId}`);
    expect(after.body.sessions.find((s) => s.id === session.id).validTo).toBeNull();
    expect((await post("/impact", { kind: "END_SESSION", sessionId: randomUUID(), lastDate: today })).status).toBe(404);
  });

  it("refuses an unavailability in the past (422) and an unknown doctor (422), and lists those in force", async () => {
    expect((await post("/unavailable", { doctorStaffId: doctor.staffId, date: dayOffset(today, -1), reason: "Leave" }, randomUUID())).status).toBe(422);
    expect((await post("/unavailable", { doctorStaffId: randomUUID(), date: today, reason: "Leave" }, randomUUID())).status).toBe(422);
    const added = await post("/unavailable", { doctorStaffId: doctor.staffId, date: dayOffset(today, 8), from: "14:00", to: "17:00", reason: "Clinic away" }, randomUUID());
    expect(added.status).toBe(201);
    const listed = await w.frontOffice.browser.get(`/api/v1/opd/schedules?doctorStaffId=${doctor.staffId}`);
    expect(listed.body.unavailable.map((u) => u.id)).toContain(added.body.unavailable.id);
    expect(JSON.stringify(listed.body)).not.toContain("phone");
  });
});

void createPatient;
