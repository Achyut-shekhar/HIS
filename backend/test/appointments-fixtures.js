// Appointment fixtures (slice 18): an OPD world on an app clock fixed at 10:00 hospital time today, an OPD coordinator,
// and weekly sessions for the world's doctor on every weekday, so any date has the same slots (09:00-13:00, 15 minutes).
// A slot of today whose end has passed (before 10:15) cannot be booked; 10:15 and later can.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createClock, createTestContext, loginAs } from "./helpers.js";
import { createPatient, opdWorld } from "./opd-fixtures.js";

/** The hospital date of the real clock, and an app clock at 10:00 hospital time that day. */
export function todayClock() {
  const today = hospitalDate(new Date());
  return { today, clock: createClock(new Date(`${today}T10:00:00+05:30`)) };
}

/** A test context with the app clock at 10:00 today (logins last the file), the OPD world and a coordinator. */
export async function apptContext(extra = {}) {
  const { today, clock } = todayClock();
  const ctx = await createTestContext({ clock, config: { ACCESS_TOKEN_TTL_SEC: 7 * 86_400, SESSION_IDLE_SEC: 7 * 86_400, SESSION_MAX_SEC: 7 * 86_400 }, ...extra });
  const w = await opdWorld(ctx);
  const coordinator = await loginAs(ctx, { roles: ["opd_coordinator"] });
  return { ctx, w, coordinator, today };
}

export const dayOffset = (today, n) => addDays(today, n);

/** A body for POST /opd/schedules/sessions on one weekday. */
export const sessionBody = (w, over = {}) => ({
  doctorStaffId: w.doctor.staffId,
  departmentId: w.department.id,
  weekday: 1,
  start: "09:00",
  end: "13:00",
  slotMinutes: 15,
  perSlot: 1,
  validFrom: over.validFrom,
  ...over,
});

/** POST /opd/schedules/sessions as `browser`. */
export const postSession = (browser, body, key = randomUUID()) => browser.post("/api/v1/opd/schedules/sessions", body, { "Idempotency-Key": key });

/** Sessions on all seven weekdays for a doctor (default the world's), from today. Returns the ids. */
export async function weeklySessions(browser, w, today, { doctor = w.doctor, department = w.department, perSlot = 1, start = "09:00", end = "13:00", slotMinutes = 15 } = {}) {
  const ids = [];
  for (let weekday = 1; weekday <= 7; weekday++) {
    const res = await postSession(browser, { doctorStaffId: doctor.staffId, departmentId: department.id, weekday, start, end, slotMinutes, perSlot, validFrom: today });
    if (res.status !== 201) throw new Error(`weeklySessions -> ${res.status} ${JSON.stringify(res.body)}`);
    ids.push(res.body.session.id);
  }
  return ids;
}

/** A body for POST /opd/appointments for a registered patient (or an unregistered caller via `caller`). */
export const bookBody = (w, date, slotStart, over = {}) => ({
  doctorStaffId: w.doctor.staffId,
  departmentId: w.department.id,
  date,
  slotStart,
  source: "COUNTER",
  ...over,
});

/** POST /opd/appointments as `browser` with a fresh key (or `key`). */
export const postBook = (browser, body, key = randomUUID()) => browser.post("/api/v1/opd/appointments", body, { "Idempotency-Key": key });

/** The body of a check-in: a panel visit (it gets its token at once). */
export const checkInBody = (w, appointment, over = {}) => ({
  serviceId: w.services.paid.id,
  visitType: "NEW",
  payer: { kind: "PANEL", priceListId: w.panel.id, reference: "Q1" },
  version: appointment.version,
  ...over,
});

export { createPatient };
