// No caller name or phone in the logs or the URLs (slice 18, §9): the app runs with the production logger settings, its
// lines captured, while the front office books an unregistered caller, searches by phone, opens the reminder list,
// reschedules, cancels and checks in. The captured text must hold none of the typed values, and no URL a query string
// with a person in it.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger } from "../src/logger.js";
import { randomToken, syntheticMobile } from "#modules/patients/seed/synthetic.js";
import { apptContext, bookBody, checkInBody, dayOffset, postBook, weeklySessions } from "./appointments-fixtures.js";
import { createPatient } from "./opd-fixtures.js";

const lines = [];
let ctx;
let w;
let coordinator;
let today;

beforeAll(async () => {
  ({ ctx, w, coordinator, today } = await apptContext({ logger: createLogger({ LOG_LEVEL: "trace" }, { write: (line) => lines.push(JSON.parse(line)) }) }));
  await weeklySessions(coordinator.browser, w, today);
});
afterAll(() => ctx.close());

describe("logs and URLs of the appointment routes", () => {
  it("hold no caller name, phone, patient name or UHID, and no URL carries one", async () => {
    const token = randomToken();
    const callerName = `Savita ${token} Rawat`;
    const phone = syntheticMobile();
    const typedPhone = `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`;
    const patient = await createPatient(ctx.prisma, { mobile: syntheticMobile() });
    const fo = w.frontOffice.browser;
    const tomorrow = dayOffset(today, 1);

    const booked = await postBook(fo, bookBody(w, tomorrow, "09:00", { source: "PHONE", caller: { name: callerName, phone: typedPhone } }));
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const regd = await postBook(fo, bookBody(w, today, "11:00", { patientId: patient.id }));
    expect(regd.status).toBe(201);
    expect((await fo.post("/api/v1/opd/appointments/search", { q: typedPhone })).status).toBe(200);
    expect((await fo.post("/api/v1/opd/appointments/search", { q: patient.uhid })).status).toBe(200);
    expect((await fo.get("/api/v1/opd/appointments/reminders")).status).toBe(200);
    expect((await fo.get(`/api/v1/opd/appointments/day?date=${tomorrow}&doctorStaffId=${w.doctor.staffId}`)).status).toBe(200);
    expect((await fo.get(`/api/v1/opd/appointments/${booked.body.appointment.id}`)).status).toBe(200);
    expect((await fo.post(`/api/v1/opd/appointments/${booked.body.appointment.id}/reminder`, { outcome: "REACHED", version: 0 })).status).toBe(200);
    expect((await fo.post(`/api/v1/opd/appointments/${booked.body.appointment.id}/reschedule`, { date: tomorrow, slotStart: "09:15", reason: `Moved ${token}`, version: 1 }, { "Idempotency-Key": randomUUID() })).status).toBe(201);
    const checked = await fo.post(`/api/v1/opd/appointments/${regd.body.appointment.id}/check-in`, checkInBody(w, regd.body.appointment), { "Idempotency-Key": randomUUID() });
    expect(checked.status, JSON.stringify(checked.body)).toBe(201);
    expect((await fo.post(`/api/v1/opd/appointments/${randomUUID()}/cancel`, { reasonKind: "PATIENT_ASKED", reason: `Gone ${token}`, version: 0 })).status).toBe(404);

    await new Promise((r) => setTimeout(r, 100));
    const text = JSON.stringify(lines);
    for (const secret of [token, callerName, phone, typedPhone, patient.fullName, patient.uhid, patient.mobile]) expect(text, secret).not.toContain(secret);
    const urls = lines.map((l) => l.req?.url).filter((u) => typeof u === "string" && u.includes("/opd/appointments"));
    expect(urls.length).toBeGreaterThan(5);
    for (const url of urls) {
      expect(url).not.toContain(phone);
      expect(url).not.toContain(patient.uhid);
      expect(url).not.toContain(token);
    }
    // Searches are POSTs: no search value is ever in a URL.
    expect(urls.filter((u) => u.includes("search")).every((u) => !u.includes("?"))).toBe(true);
    // The route's own lines carry ids and codes.
    expect(lines.some((l) => l.action === "opd-appointment-booked" && typeof l.appointmentId === "string")).toBe(true);
  });
});
