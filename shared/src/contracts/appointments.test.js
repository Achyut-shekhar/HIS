import { describe, expect, it } from "vitest";
import * as c from "./appointments.js";

const U = "6f1c2f1e-5b0a-4c53-9a58-0f2f4a1b2c3d";
const U2 = "7f1c2f1e-5b0a-4c53-9a58-0f2f4a1b2c3e";
const ok = (s, v) => expect(s.safeParse(v).success, JSON.stringify(v)).toBe(true);
const bad = (s, v) => expect(s.safeParse(v).success, JSON.stringify(v)).toBe(false);

const book = { doctorStaffId: U, departmentId: U2, date: "2026-12-21", slotStart: "09:15", patientId: U, source: "PHONE" };
describe("bookAppointmentRequest", () => {
  it("accepts a patient or a caller", () => {
    ok(c.bookAppointmentRequest, book);
    const { patientId: _p, ...rest } = book;
    ok(c.bookAppointmentRequest, { ...rest, caller: { name: "Meena Rawat", phone: "+91 98765 43210" } });
    expect(c.bookAppointmentRequest.parse({ ...rest, caller: { name: "Meena Rawat", phone: "09876543210" } }).caller.phone).toBe("9876543210");
    ok(c.bookAppointmentRequest, { ...book, source: "FOLLOW_UP", sourceEncounterId: U2 });
    ok(c.bookAppointmentRequest, { ...book, source: "REFERRAL", referralId: U2 });
  });
  it("refuses hostile values", () => {
    const { patientId: _p, ...rest } = book;
    bad(c.bookAppointmentRequest, rest); // neither
    bad(c.bookAppointmentRequest, { ...book, caller: { name: "Meena Rawat", phone: "9876543210" } }); // both
    bad(c.bookAppointmentRequest, { ...rest, caller: { name: "Meena Rawat", phone: "12345" } });
    bad(c.bookAppointmentRequest, { ...rest, caller: { name: "M", phone: "9876543210" } });
    bad(c.bookAppointmentRequest, { ...rest, caller: { name: "Meena Rawat", phone: "9876543210", extra: 1 } });
    bad(c.bookAppointmentRequest, { ...rest, caller: { name: "Meena Rawat", phone: "9876543210" }, source: "FOLLOW_UP", sourceEncounterId: U });
    bad(c.bookAppointmentRequest, { ...book, source: "FOLLOW_UP" });
    bad(c.bookAppointmentRequest, { ...book, source: "REFERRAL" });
    bad(c.bookAppointmentRequest, { ...book, referralId: U2 });
    bad(c.bookAppointmentRequest, { ...book, sourceEncounterId: U2 });
    bad(c.bookAppointmentRequest, { ...book, source: "ONLINE" });
    for (const slotStart of ["9:15", "24:00", "09:15:00", "09-15", "", 915]) bad(c.bookAppointmentRequest, { ...book, slotStart });
    for (const date of ["2026-02-30", "21-12-2026", "", null]) bad(c.bookAppointmentRequest, { ...book, date });
    for (const k of ["price", "amountPaise", "status", "seat", "token", "version"]) bad(c.bookAppointmentRequest, { ...book, [k]: 1 });
    bad(c.bookAppointmentRequest, { ...book, doctorStaffId: "not-a-uuid" });
    bad(c.bookAppointmentRequest, "x");
    bad(c.bookAppointmentRequest, null);
  });
});

describe("reschedule, cancel, reminder, check-in", () => {
  it("reschedule", () => {
    ok(c.rescheduleAppointmentRequest, { date: "2026-12-22", slotStart: "10:00", reason: "Patient asked", version: 0 });
    ok(c.rescheduleAppointmentRequest, { date: "2026-12-22", slotStart: "10:00", reason: "Patient asked", version: 3, doctorStaffId: U });
    bad(c.rescheduleAppointmentRequest, { date: "2026-12-22", slotStart: "10:00", reason: "ab", version: 0 });
    bad(c.rescheduleAppointmentRequest, { date: "2026-12-22", slotStart: "10:00", reason: "Patient asked" });
    bad(c.rescheduleAppointmentRequest, { date: "2026-12-22", slotStart: "10:00", reason: "Patient asked", version: -1 });
    bad(c.rescheduleAppointmentRequest, { date: "2026-12-22", slotStart: "10:00", reason: "Patient asked", version: 0, patientId: U });
  });
  it("cancel takes the three manual reason kinds, never RESCHEDULED", () => {
    for (const reasonKind of ["PATIENT_ASKED", "DOCTOR_UNAVAILABLE", "BOOKED_IN_ERROR"]) ok(c.cancelAppointmentRequest, { reasonKind, reason: "Said so", version: 1 });
    bad(c.cancelAppointmentRequest, { reasonKind: "RESCHEDULED", reason: "Said so", version: 1 });
    bad(c.cancelAppointmentRequest, { reasonKind: "PATIENT_ASKED", reason: "  ", version: 1 });
    bad(c.cancelAppointmentRequest, { reasonKind: "PATIENT_ASKED", reason: "x".repeat(201), version: 1 });
    bad(c.cancelAppointmentRequest, { reason: "Said so", version: 1 });
  });
  it("reminder", () => {
    for (const outcome of c.REMINDER_OUTCOMES) ok(c.reminderRequest, { outcome, version: 2 });
    bad(c.reminderRequest, { outcome: "SENT", version: 2 });
    bad(c.reminderRequest, { outcome: "REACHED" });
  });
  it("check-in has no doctor, department or price", () => {
    const base = { serviceId: U, visitType: "NEW", payer: { kind: "CASH" }, version: 0 };
    ok(c.checkInRequest, base);
    ok(c.checkInRequest, { ...base, patientId: U2 });
    ok(c.checkInRequest, { ...base, payer: { kind: "PANEL", priceListId: U, reference: "POL-1" } });
    for (const k of ["doctorStaffId", "departmentId", "referralId", "amountPaise", "tokenNo"]) bad(c.checkInRequest, { ...base, [k]: U });
    bad(c.checkInRequest, { ...base, visitType: "OTHER" });
    bad(c.checkInRequest, { serviceId: U, visitType: "NEW", payer: { kind: "CASH" } });
  });
});

describe("queries", () => {
  it("day needs a department or a doctor", () => {
    ok(c.appointmentDayQuery, { date: "2026-12-21", departmentId: U });
    ok(c.appointmentDayQuery, { date: "2026-12-21", doctorStaffId: U });
    bad(c.appointmentDayQuery, { date: "2026-12-21" });
    bad(c.appointmentDayQuery, { departmentId: U });
    bad(c.appointmentDayQuery, { date: "2026-12-21", departmentId: U, extra: 1 });
  });
  it("search is a POST body of 2..60 clean characters", () => {
    ok(c.appointmentSearchRequest, { q: "98765 43210" });
    bad(c.appointmentSearchRequest, { q: "a" });
    bad(c.appointmentSearchRequest, { q: "x".repeat(61) });
    bad(c.appointmentSearchRequest, { q: "ab\u202Ecd" });
    bad(c.appointmentSearchRequest, { q: "abcd", phone: "9" });
  });
  it("reminders and mine", () => {
    ok(c.remindersQuery, {});
    ok(c.remindersQuery, { date: "2026-12-22" });
    bad(c.remindersQuery, { date: "tomorrow" });
    ok(c.mineQuery, {});
    ok(c.mineQuery, { from: "2026-12-01", to: "2026-12-31" }); // 31 days
    bad(c.mineQuery, { from: "2026-12-01", to: "2027-01-01" }); // 32 days
    bad(c.mineQuery, { from: "2026-12-05", to: "2026-12-04" });
    bad(c.mineQuery, { from: "2026-12-05", to: "2026-12-05", extra: 1 });
  });
  it("schedules query", () => {
    ok(c.schedulesQuery, {});
    ok(c.schedulesQuery, { departmentId: U, doctorStaffId: U2 });
    bad(c.schedulesQuery, { departmentId: "x" });
  });
});

const sess = { doctorStaffId: U, departmentId: U2, weekday: 1, start: "09:00", end: "13:00", slotMinutes: 15, perSlot: 1, validFrom: "2026-12-21" };
describe("schedule requests", () => {
  it("add session: weekday 1..7, times on the grid, lengths", () => {
    ok(c.addSessionRequest, sess);
    ok(c.addSessionRequest, { ...sess, weekday: 7, perSlot: 10, slotMinutes: 60, end: "10:00" });
    ok(c.addSessionRequest, { ...sess, slotMinutes: 5, perSlot: 1 });
    for (const weekday of [0, 8, -1, 1.5, "1"]) bad(c.addSessionRequest, { ...sess, weekday });
    bad(c.addSessionRequest, { ...sess, start: "9:00" });
    bad(c.addSessionRequest, { ...sess, end: "09:00" });
    bad(c.addSessionRequest, { ...sess, end: "08:00" });
    bad(c.addSessionRequest, { ...sess, slotMinutes: 7 }); // 240 / 7
    bad(c.addSessionRequest, { ...sess, slotMinutes: 4 });
    bad(c.addSessionRequest, { ...sess, slotMinutes: 61 });
    bad(c.addSessionRequest, { ...sess, perSlot: 0 });
    bad(c.addSessionRequest, { ...sess, perSlot: 11 });
    bad(c.addSessionRequest, { ...sess, validFrom: "2026-13-01" });
    bad(c.addSessionRequest, { ...sess, validTo: "2027-01-01" });
    bad(c.addSessionRequest, { ...sess, slotMinutes: "15" });
  });
  it("end session", () => {
    ok(c.endSessionRequest, { lastDate: "2026-12-31", version: 0 });
    bad(c.endSessionRequest, { lastDate: "2026-12-31" });
    bad(c.endSessionRequest, { lastDate: "31/12/2026", version: 0 });
  });
  it("unavailable: whole day, a window, or refused", () => {
    const u = { doctorStaffId: U, date: "2026-12-22", reason: "Conference" };
    ok(c.addUnavailableRequest, u);
    ok(c.addUnavailableRequest, { ...u, from: null, to: null });
    ok(c.addUnavailableRequest, { ...u, from: "13:00", to: "17:00" });
    bad(c.addUnavailableRequest, { ...u, from: "13:00" });
    bad(c.addUnavailableRequest, { ...u, to: "13:00" });
    bad(c.addUnavailableRequest, { ...u, from: "13:00", to: "13:00" });
    bad(c.addUnavailableRequest, { ...u, from: "14:00", to: "13:00" });
    bad(c.addUnavailableRequest, { ...u, reason: "no" });
    bad(c.addUnavailableRequest, { ...u, reason: "x".repeat(201) });
    bad(c.addUnavailableRequest, { ...u, withdrawnAt: "now" });
    ok(c.withdrawUnavailableRequest, { version: 0 });
    bad(c.withdrawUnavailableRequest, {});
  });
  it("impact", () => {
    ok(c.impactRequest, { kind: "UNAVAILABLE", doctorStaffId: U, date: "2026-12-22" });
    ok(c.impactRequest, { kind: "UNAVAILABLE", doctorStaffId: U, date: "2026-12-22", from: "09:00", to: "10:00" });
    ok(c.impactRequest, { kind: "END_SESSION", sessionId: U, lastDate: "2026-12-31" });
    bad(c.impactRequest, { kind: "UNAVAILABLE", doctorStaffId: U, date: "2026-12-22", from: "10:00", to: "09:00" });
    bad(c.impactRequest, { kind: "END_SESSION", sessionId: U });
    bad(c.impactRequest, { kind: "OTHER" });
    bad(c.impactRequest, { sessionId: U, lastDate: "2026-12-31" });
  });
  it("params are uuids", () => {
    ok(c.appointmentIdParams, { id: U });
    bad(c.appointmentIdParams, { id: "1" });
    bad(c.sessionIdParams, { id: U, x: 1 });
    bad(c.unavailableIdParams, {});
  });
});
