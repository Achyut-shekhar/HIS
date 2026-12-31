// The doctors' queues (spec slice 3, section 4): the signed-in doctor's own
// queue in token order with the waiting time (app clock), calling in and
// finishing (only the visit's own doctor: anyone else gets 404; only on the
// visit's own day), a doctor whose role is granted for one unit, and every
// doctor's counts for the front office.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { Browser, createTestContext, createUnit, loginAs, resetRateLimits } from "#test/helpers.js";
import { createPatient, doctorIn, opdWorld, postVisit, recordOutcome, signVisitNote, visitBody } from "#test/opd-fixtures.js";

let ctx;
let w;

beforeAll(async () => {
  // The clock moves on in these tests: logins last the whole file.
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
});

afterAll(() => ctx.close());

beforeEach(() => resetRateLimits(ctx.prisma));

const MINUTE = 60_000;

/** A visit that gets its token at once (a panel visit) for `doctor`. */
async function waitingVisit(doctor = w.doctor) {
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, { doctorStaffId: doctor.staffId, payer: { kind: "PANEL", priceListId: w.panel.id, reference: "Q1" } }));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.visit;
}

const step = (browser, visit, name, version = visit.version) => browser.post(`/api/v1/opd/visits/${visit.id}/${name}`, { version });

describe("the doctor's queue", () => {
  it("lists today's waiting patients in token order with their waiting minutes, then in consultation, then finished", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    const a = await waitingVisit(doctor);
    ctx.clock.advance(4 * MINUTE);
    const b = await waitingVisit(doctor);
    const c = await waitingVisit(doctor);
    ctx.clock.advance(3 * MINUTE + 30_000);
    expect([a.token.no, b.token.no, c.token.no]).toEqual([1, 2, 3]);

    let res = await doctor.browser.get("/api/v1/opd/queue/mine");
    expect(res.status).toBe(200);
    expect(res.body.serviceDate).toBe(hospitalDate(ctx.clock.now()));
    expect(res.body.visits.map((v) => [v.token.no, v.status])).toEqual([
      [1, "WAITING"],
      [2, "WAITING"],
      [3, "WAITING"],
    ]);
    // Waiting minutes run from the token time (stamped by the database) to the app clock.
    const minutes = (v) => Math.max(0, Math.floor((ctx.clock.now().getTime() - Date.parse(v.token.issuedAt)) / MINUTE));
    expect(res.body.visits.map((v) => v.waitingMinutes)).toEqual(res.body.visits.map(minutes));
    expect(res.body.visits[0].waitingMinutes).toBeGreaterThanOrEqual(6);
    expect(res.body.visits[0]).toEqual({
      id: a.id,
      visitNo: a.visitNo,
      version: 0,
      status: "WAITING",
      visitType: "NEW",
      token: a.token,
      patient: a.patient,
      service: a.service,
      times: { calledAt: null, completedAt: null },
      waitingMinutes: minutes(res.body.visits[0]),
      vitalsFlagged: false,
      vitalsNoRange: false,
      serviceDate: hospitalDate(ctx.clock.now()),
      carriedOver: false,
      dayState: "OPEN",
      appointment: null,
    });

    const called = await step(doctor.browser, a, "call");
    expect(called.status).toBe(200);
    expect(called.body.visit).toMatchObject({ status: "IN_CONSULTATION", version: 1, times: { calledAt: expect.any(String) } });
    // Finishing without a signed consultation note is refused (409 note_not_signed, C8).
    expect((await step(doctor.browser, called.body.visit, "finish")).body).toMatchObject({ code: "note_not_signed" });
    await signVisitNote(doctor.browser, called.body.visit);
    // ... nor without the visit's outcome (409 outcome_required, slice 7).
    expect((await step(doctor.browser, called.body.visit, "finish")).body).toMatchObject({ code: "outcome_required" });
    await recordOutcome(doctor.browser, called.body.visit);
    const finished = await step(doctor.browser, called.body.visit, "finish");
    expect(finished.status).toBe(200);
    expect(finished.body.visit).toMatchObject({ status: "COMPLETED", version: 2, times: { completedAt: expect.any(String) } });
    await step(doctor.browser, b, "call");

    res = await doctor.browser.get("/api/v1/opd/queue/mine");
    expect(res.body.visits.map((v) => [v.id, v.status, v.waitingMinutes])).toEqual([
      [c.id, "WAITING", minutes(res.body.visits[0])],
      [b.id, "IN_CONSULTATION", null],
      [a.id, "COMPLETED", null],
    ]);
  });

  it("another doctor calling in or finishing my patient gets 404, and nothing changes", async () => {
    const visit = await waitingVisit();
    const other = await doctorIn(ctx, w.department.id);
    expect((await step(other.browser, visit, "call")).status).toBe(404);
    expect((await step(w.doctor.browser, visit, "call")).status).toBe(200);
    expect((await step(other.browser, { ...visit, version: 1 }, "finish")).status).toBe(404);
    expect((await other.browser.get("/api/v1/opd/queue/mine")).body.visits.map((v) => v.id)).not.toContain(visit.id);
  });

  it("a step out of order is 409 invalid_state; a stale version 409 conflict; a guessed id 404", async () => {
    const visit = await waitingVisit();
    expect((await step(w.doctor.browser, visit, "finish")).body).toMatchObject({ code: "invalid_state", status: "WAITING" });
    expect((await step(w.doctor.browser, visit, "call", 4)).body.code).toBe("conflict");
    expect((await step(w.doctor.browser, visit, "call")).status).toBe(200);
    expect((await step(w.doctor.browser, visit, "call", 1)).body).toMatchObject({ code: "invalid_state", status: "IN_CONSULTATION" });
    const patient = await createPatient(ctx.prisma);
    const registered = (await postVisit(w.frontOffice.browser, patient.id, visitBody(w))).body.visit;
    expect((await step(w.doctor.browser, registered, "call")).body).toMatchObject({ code: "invalid_state", status: "REGISTERED" });
    expect((await w.doctor.browser.post(`/api/v1/opd/visits/${randomUUID()}/call`, { version: 0 })).status).toBe(404);
  });

  it("a doctor whose role is granted for one unit works their own queue: lists it, calls in, finishes", async () => {
    const unit = await createUnit(ctx.prisma);
    const doctor = await doctorIn(ctx, w.department.id, { unitId: unit.id });
    const grants = await ctx.prisma.userRole.findMany({ where: { userId: doctor.userId, revokedAt: null }, select: { unitId: true } });
    expect(grants).toEqual([{ unitId: unit.id }]); // only for the unit
    const visit = await waitingVisit(doctor);
    const mine = await doctor.browser.get("/api/v1/opd/queue/mine");
    expect(mine.status).toBe(200);
    expect(mine.body.visits.map((v) => v.id)).toEqual([visit.id]);
    expect((await step(doctor.browser, visit, "call")).status).toBe(200);
    await signVisitNote(doctor.browser, visit, { recorderBrowser: w.doctor.browser });
    await recordOutcome(doctor.browser, visit);
    expect((await step(doctor.browser, { ...visit, version: 1 }, "finish")).status).toBe(200);
    // Still only their own visits: another doctor's is a 404; every doctor's counts need the grant hospital-wide.
    expect((await step(doctor.browser, await waitingVisit(), "call")).status).toBe(404);
    expect((await doctor.browser.get("/api/v1/opd/queues")).status).toBe(403);
  });

  it("a visit of an earlier day cannot be called in (409 visit_day_ended), but once called in and signed it can be finished on a later day (C8)", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    const waiting = await waitingVisit(doctor);
    const called = await waitingVisit(doctor);
    expect((await step(doctor.browser, called, "call")).status).toBe(200);
    await signVisitNote(doctor.browser, called);
    await recordOutcome(doctor.browser, called);
    ctx.clock.advance(24 * 3600 * 1000);
    try {
      const browser = new Browser(ctx.app); // yesterday's login has expired: the doctor logs in on the new day
      expect((await browser.login(doctor.username, doctor.password)).status).toBe(200);
      expect((await step(browser, waiting, "call")).body).toMatchObject({ code: "visit_day_ended", status: "WAITING" });
      expect((await step(browser, { ...called, version: 1 }, "finish")).status).toBe(200);
    } finally {
      ctx.clock.advance(-24 * 3600 * 1000);
    }
  });

  it("after midnight a visit still in consultation stays in My queue, marked carried over, ahead of today's waiting ones (finding 9)", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    const old = await waitingVisit(doctor);
    expect((await step(doctor.browser, old, "call")).status).toBe(200);
    ctx.clock.advance(24 * 3600 * 1000);
    try {
      const browser = new Browser(ctx.app);
      expect((await browser.login(doctor.username, doctor.password)).status).toBe(200);
      const fo = await loginAs(ctx, { roles: ["front_office"] }); // the day-old front-office login has expired too
      const patient = await createPatient(ctx.prisma);
      const made = await postVisit(fo.browser, patient.id, visitBody(w, { doctorStaffId: doctor.staffId, payer: { kind: "PANEL", priceListId: w.panel.id, reference: "Q2" } }));
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const fresh = made.body.visit;
      const res = await browser.get("/api/v1/opd/queue/mine");
      expect(res.status).toBe(200);
      const today = hospitalDate(ctx.clock.now());
      const items = res.body.visits.map((v) => ({ id: v.id, status: v.status, carriedOver: v.carriedOver, serviceDate: v.serviceDate }));
      expect(items).toEqual([
        { id: fresh.id, status: "WAITING", carriedOver: false, serviceDate: today },
        { id: old.id, status: "IN_CONSULTATION", carriedOver: true, serviceDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
      ]);
      expect(items[1].serviceDate < today).toBe(true);
    } finally {
      ctx.clock.advance(-24 * 3600 * 1000);
    }
  });

  it("front office, the cashier and a user without a staff doctor role get 403", async () => {
    const visit = await waitingVisit();
    for (const browser of [w.frontOffice.browser, w.cashier.browser, w.billing.browser]) {
      expect((await step(browser, visit, "call")).status).toBe(403);
      expect((await browser.get("/api/v1/opd/queue/mine")).status).toBe(403);
    }
  });
});

describe("GET /opd/queues", () => {
  it("per doctor: waiting, in consultation, finished and the longest current wait; no patient data", async () => {
    const doctor = await doctorIn(ctx, w.department.id);
    const a = await waitingVisit(doctor);
    ctx.clock.advance(10 * MINUTE);
    const b = await waitingVisit(doctor);
    const c = await waitingVisit(doctor);
    ctx.clock.advance(2 * MINUTE);
    await step(doctor.browser, a, "call");
    await signVisitNote(doctor.browser, a);
    await recordOutcome(doctor.browser, a);
    await step(doctor.browser, { ...a, version: 1 }, "finish");
    await step(doctor.browser, b, "call");
    const res = await w.frontOffice.browser.get("/api/v1/opd/queues");
    expect(res.status).toBe(200);
    const row = res.body.doctors.find((d) => d.doctor.staffId === doctor.staffId);
    expect(row).toEqual({
      doctor: { staffId: doctor.staffId, fullName: expect.any(String) },
      department: { id: w.department.id, name: w.department.name },
      waiting: 1,
      inConsultation: 1,
      completed: 1,
      longestWaitMinutes: expect.any(Number),
      appointmentsBooked: 0,
      appointmentsCheckedIn: 0,
    });
    // The longest wait: the earliest token still waiting (c's, stamped by the database), to the app clock.
    expect(row.longestWaitMinutes).toBe(Math.max(0, Math.floor((ctx.clock.now().getTime() - Date.parse(c.token.issuedAt)) / MINUTE)));
    expect(row.longestWaitMinutes).toBeGreaterThanOrEqual(10);
    expect(JSON.stringify(res.body)).not.toMatch(/uhid|fullName":"(?!Dr )/);
    const idle = await doctorIn(ctx, w.department.id);
    expect(res.body.doctors.some((d) => d.doctor.staffId === idle.staffId)).toBe(false);
  });

  it("the doctor and the cashier get 403", async () => {
    expect((await w.doctor.browser.get("/api/v1/opd/queues")).status).toBe(403);
    expect((await w.cashier.browser.get("/api/v1/opd/queues")).status).toBe(403);
    const fo = await loginAs(ctx, { roles: ["front_office"] });
    expect((await fo.browser.get("/api/v1/opd/queues")).status).toBe(200);
  });
});
