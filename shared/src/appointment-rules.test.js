import { describe, expect, it } from "vitest";
import {
  appointmentDayState, appointmentToRebook, compareTimes, defaultVisitType, formatTime, isoWeekday, parseTime,
  sessionShapeProblem, slotBookableAt, slotEndInstant, slotsForDay, withinHorizon,
} from "./appointment-rules.js";
import { hospitalDate } from "./dates.js";

const session = { id: "s1", weekday: 1, start: "09:00", end: "10:00", slotMinutes: 15, perSlot: 2, validFrom: "2026-12-01", validTo: null };

describe("times", () => {
  it("parses only real HH:MM", () => {
    expect(parseTime("09:30")).toBe(570);
    for (const bad of ["9:30", "24:00", "09:60", "09:30:00", "", null, 930]) expect(parseTime(bad)).toBeNull();
    expect(formatTime(570)).toBe("09:30");
    expect(() => formatTime(1440)).toThrow();
    expect(compareTimes("09:00", "09:15")).toBe(-1);
    expect(() => compareTimes("9", "10:00")).toThrow();
  });
  it("ISO weekday: Monday 1, Sunday 7", () => {
    expect(isoWeekday("2026-12-21")).toBe(1);
    expect(isoWeekday("2026-12-27")).toBe(7);
    expect(isoWeekday("2026-12-26")).toBe(6);
    expect(() => isoWeekday("2026-02-30")).toThrow();
  });
});

describe("session shape", () => {
  const ok = { start: "09:00", end: "13:00", slotMinutes: 15, perSlot: 1 };
  it("accepts a good one and names each fault", () => {
    expect(sessionShapeProblem(ok)).toBeNull();
    expect(sessionShapeProblem({ ...ok, start: "09:07x" })).toBe("TIME");
    expect(sessionShapeProblem({ ...ok, end: "09:00" })).toBe("END_BEFORE_START");
    expect(sessionShapeProblem({ ...ok, end: "08:00" })).toBe("END_BEFORE_START");
    expect(sessionShapeProblem({ ...ok, slotMinutes: 4 })).toBe("SLOT_LENGTH");
    expect(sessionShapeProblem({ ...ok, slotMinutes: 61 })).toBe("SLOT_LENGTH");
    expect(sessionShapeProblem({ ...ok, slotMinutes: 7 })).toBe("SLOT_NOT_DIVIDING");
    expect(sessionShapeProblem({ ...ok, perSlot: 0 })).toBe("PER_SLOT");
    expect(sessionShapeProblem({ ...ok, perSlot: 11 })).toBe("PER_SLOT");
  });
});

describe("slotsForDay", () => {
  it("generates slots on the session's weekday only, inside validity", () => {
    const slots = slotsForDay({ sessions: [session], date: "2026-12-21" });
    expect(slots.map((s) => s.start)).toEqual(["09:00", "09:15", "09:30", "09:45"]);
    expect(slots[3].end).toBe("10:00");
    expect(slots[0].capacity).toBe(2);
    expect(slotsForDay({ sessions: [session], date: "2026-12-22" })).toEqual([]);
    expect(slotsForDay({ sessions: [session], date: "2026-11-30" })).toEqual([]);
    expect(slotsForDay({ sessions: [{ ...session, validTo: "2026-12-14" }], date: "2026-12-21" })).toEqual([]);
    expect(slotsForDay({ sessions: [{ ...session, validTo: "2026-12-21" }], date: "2026-12-21" })).toHaveLength(4);
  });
  it("drops slots overlapping an unavailability, whole day or part, never a withdrawn one", () => {
    const d = "2026-12-21";
    expect(slotsForDay({ sessions: [session], unavailable: [{ date: d, from: null, to: null }], date: d })).toEqual([]);
    const part = slotsForDay({ sessions: [session], unavailable: [{ date: d, from: "09:20", to: "09:40" }], date: d });
    expect(part.map((s) => s.start)).toEqual(["09:00", "09:45"]); // 09:15-09:30 and 09:30-09:45 overlap
    const edge = slotsForDay({ sessions: [session], unavailable: [{ date: d, from: "09:15", to: "09:30" }], date: d });
    expect(edge.map((s) => s.start)).toEqual(["09:00", "09:30", "09:45"]); // touching ends do not overlap
    expect(slotsForDay({ sessions: [session], unavailable: [{ date: d, from: null, to: null, withdrawnAt: "x" }], date: d })).toHaveLength(4);
    expect(slotsForDay({ sessions: [session], unavailable: [{ date: "2026-12-28", from: null, to: null }], date: d })).toHaveLength(4);
  });
  it("two sessions of one doctor interleave in order", () => {
    const eve = { ...session, id: "s2", start: "16:00", end: "16:30" };
    expect(slotsForDay({ sessions: [eve, session], date: "2026-12-21" }).map((s) => s.sessionId)).toEqual(["s1", "s1", "s1", "s1", "s2", "s2"]);
  });
});

describe("bookable until the slot's end", () => {
  const end = "10:15";
  it("is bookable after the start and false at the end instant", () => {
    const endAt = slotEndInstant("2026-12-21", end);
    expect(endAt.toISOString()).toBe("2026-12-21T04:45:00.000Z"); // 10:15 IST
    expect(slotBookableAt("2026-12-21", end, new Date(endAt.getTime() - 1000))).toBe(true);
    expect(slotBookableAt("2026-12-21", end, endAt)).toBe(false);
    expect(slotBookableAt("2026-12-21", end, new Date(endAt.getTime() + 1))).toBe(false);
    expect(slotBookableAt("2026-12-22", end, endAt)).toBe(true);
  });
});

describe("hospital date edge", () => {
  it("IST midnight is 18:30 UTC", () => {
    expect(hospitalDate(new Date("2026-12-20T18:29:59Z"))).toBe("2026-12-20");
    expect(hospitalDate(new Date("2026-12-20T18:30:00Z"))).toBe("2026-12-21");
    const today = hospitalDate(new Date("2026-12-20T18:30:00Z"));
    expect(appointmentDayState("2026-12-21", today)).toBe("TODAY");
    expect(appointmentDayState("2026-12-21", hospitalDate(new Date("2026-12-20T18:29:59Z")))).toBe("UPCOMING");
  });
  it("a late-evening slot ends on its own hospital date", () => {
    expect(slotEndInstant("2026-12-21", "23:59").toISOString()).toBe("2026-12-21T18:29:00.000Z");
  });
});

describe("day state, horizon, rebook, visit type", () => {
  it("day state", () => {
    expect(appointmentDayState("2026-12-20", "2026-12-21")).toBe("DID_NOT_COME");
    expect(appointmentDayState("2026-12-22", "2026-12-21")).toBe("UPCOMING");
  });
  it("horizon is today to today + 30", () => {
    expect(withinHorizon("2026-12-21", "2026-12-21")).toBe(true);
    expect(withinHorizon("2027-01-20", "2026-12-21")).toBe(true);
    expect(withinHorizon("2027-01-21", "2026-12-21")).toBe(false);
    expect(withinHorizon("2026-12-20", "2026-12-21")).toBe(false);
    expect(withinHorizon("nope", "2026-12-21")).toBe(false);
  });
  it("to rebook", () => {
    const appt = { status: "BOOKED", date: "2026-12-28", slotStart: "09:15" };
    const ctx = { sessions: [session] };
    expect(appointmentToRebook(appt, ctx, "2026-12-21")).toBe(false);
    expect(appointmentToRebook(appt, { sessions: [{ ...session, validTo: "2026-12-21" }] }, "2026-12-21")).toBe(true);
    expect(appointmentToRebook(appt, { ...ctx, unavailable: [{ date: "2026-12-28", from: "09:00", to: "09:30" }] }, "2026-12-21")).toBe(true);
    expect(appointmentToRebook(appt, { sessions: [] }, "2026-12-21")).toBe(true);
    expect(appointmentToRebook({ ...appt, slotStart: "11:00" }, ctx, "2026-12-21")).toBe(true);
    expect(appointmentToRebook({ ...appt, status: "CANCELLED" }, { sessions: [] }, "2026-12-21")).toBe(false);
    expect(appointmentToRebook({ ...appt, date: "2026-12-20" }, { sessions: [] }, "2026-12-21")).toBe(false);
  });
  it("default visit type", () => {
    expect(defaultVisitType("FOLLOW_UP")).toBe("FOLLOW_UP");
    for (const s of ["PHONE", "COUNTER", "REFERRAL"]) expect(defaultVisitType(s)).toBe("NEW");
  });
});
