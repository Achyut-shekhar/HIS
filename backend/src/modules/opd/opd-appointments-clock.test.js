// The hospital day edge for appointments (slice 18, spec A12): the hospital date comes from the app clock in Asia/Kolkata,
// so 18:29:59 UTC on a day is still that day (23:59:59 IST) and 18:30:00 UTC is already the next one. A slot of the day that has
// ended is no longer offered; a booked appointment of the next day is "today" at once and can be checked in. The dates are years
// ahead, used by no other test; the database's hospital date moves with the app clock (movableDbToday).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { createClock, createTestContext, loginAs } from "#test/helpers.js";
import { movableDbToday } from "#test/db-today.js";
import { bookBody, checkInBody, postBook, weeklySessions } from "#test/appointments-fixtures.js";
import { createPatient, opdWorld } from "#test/opd-fixtures.js";

const DAY = "2031-06-10";
const NEXT = "2031-06-11";
let ctx;
let w;
let coordinator;
let dbToday;

async function clockAt(iso) {
  ctx.clock.set(iso);
  await dbToday.set(hospitalDate(new Date(iso)));
}

beforeAll(async () => {
  dbToday = await movableDbToday(); // before the context: its connections never see the original
  ctx = await createTestContext({ clock: createClock(Date.now()), config: { ACCESS_TOKEN_TTL_SEC: 30 * 86_400, SESSION_IDLE_SEC: 30 * 86_400, SESSION_MAX_SEC: 30 * 86_400 } });
  w = await opdWorld(ctx); // the prices are effective from the real day
  await clockAt(`${DAY}T04:30:00Z`); // 10:00 IST, years ahead: logins made now last the file
  w.frontOffice = await loginAs(ctx, { roles: ["front_office"] });
  coordinator = await loginAs(ctx, { roles: ["opd_coordinator"] });
  await weeklySessions(coordinator.browser, w, DAY);
});

afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

describe("the hospital day edge", () => {
  it("is still the same day at 18:29:59 UTC and the next one at 18:30:00 UTC", async () => {
    const fo = w.frontOffice.browser;
    await clockAt(`${DAY}T18:29:59Z`);
    const late = await postBook(fo, bookBody(w, DAY, "12:45", { patientId: (await createPatient(ctx.prisma)).id }));
    expect(late.status).toBe(409); // 23:59:59 IST: the 12:45 slot ended long ago
    expect(late.body.code).toBe("slot_not_available");
    const patient = await createPatient(ctx.prisma);
    const booked = await postBook(fo, bookBody(w, NEXT, "09:00", { patientId: patient.id }));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    expect(booked.body.appointment.dayState).toBe("UPCOMING");
    const early = await fo.post(`/api/v1/opd/appointments/${booked.body.appointment.id}/check-in`, checkInBody(w, booked.body.appointment), { "Idempotency-Key": crypto.randomUUID() });
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("appointment_not_today");

    await clockAt(`${DAY}T18:30:00Z`); // midnight IST: it is the next day
    const view = await fo.get(`/api/v1/opd/appointments/${booked.body.appointment.id}`);
    expect(view.body.appointment.dayState).toBe("TODAY");
    const past = await postBook(fo, bookBody(w, DAY, "09:00", { patientId: (await createPatient(ctx.prisma)).id }));
    expect(past.status).toBe(422);
    expect(past.body.code).toBe("outside_horizon"); // the day before today
    const ok = await fo.post(`/api/v1/opd/appointments/${booked.body.appointment.id}/check-in`, checkInBody(w, view.body.appointment), { "Idempotency-Key": crypto.randomUUID() });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.visit.serviceDate).toBe(NEXT);
    expect(ok.body.visit.token.no).toBe(1);
  });

  it("shows a booked appointment of a finished day as DID_NOT_COME, never checked in, but reschedulable", async () => {
    const fo = w.frontOffice.browser;
    await clockAt(`${NEXT}T05:00:00Z`);
    const patient = await createPatient(ctx.prisma);
    const booked = await postBook(fo, bookBody(w, NEXT, "12:30", { patientId: patient.id }));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    await clockAt("2031-06-12T00:30:00Z"); // the next IST day
    const view = (await fo.get(`/api/v1/opd/appointments/${booked.body.appointment.id}`)).body.appointment;
    expect(view).toMatchObject({ status: "BOOKED", dayState: "DID_NOT_COME" });
    const refused = await fo.post(`/api/v1/opd/appointments/${view.id}/check-in`, checkInBody(w, view), { "Idempotency-Key": crypto.randomUUID() });
    expect(refused.body.code).toBe("appointment_not_today");
    const moved = await fo.post(`/api/v1/opd/appointments/${view.id}/reschedule`, { date: "2031-06-13", slotStart: "09:30", reason: "Patient rang next day", version: view.version }, { "Idempotency-Key": crypto.randomUUID() });
    expect(moved.status, JSON.stringify(moved.body)).toBe(201);
  });
});
