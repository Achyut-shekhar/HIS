import { describe, expect, it } from "vitest";
import { bookBody, bookingProblems, bookingWindow, firstFit, machinesFor, reasonProblem, startsAtFrom, timeOf } from "./booking-form.js";

// 2026-12-17 10:00 IST = 04:30Z
const NOW = new Date("2026-12-17T04:30:00.000Z");

describe("startsAtFrom", () => {
  it("turns a hospital date and time into a UTC instant", () => {
    expect(startsAtFrom("2026-12-18", "10:20")).toBe("2026-12-18T04:50:00.000Z");
    expect(startsAtFrom("2026-12-18", "08:00")).toBe("2026-12-18T02:30:00.000Z");
  });
  it("refuses anything that is not a date and an HH:MM time", () => {
    expect(startsAtFrom("2026-12-18", "25:00")).toBeNull();
    expect(startsAtFrom("2026-12-18", "9:5")).toBeNull();
    expect(startsAtFrom("2026-02-30", "10:00")).toBeNull();
    expect(startsAtFrom("", "10:00")).toBeNull();
    expect(startsAtFrom("2026-12-18", undefined)).toBeNull();
  });
  it("reads back as the same hospital time", () => {
    expect(timeOf(startsAtFrom("2026-12-18", "19:59"))).toBe("19:59");
  });
});

describe("bookingProblems", () => {
  const ok = { orderItemId: "i", machineId: "m", date: "2026-12-18", time: "10:20", slotMinutes: 20 };
  it("passes a good booking", () => expect(bookingProblems(ok, NOW)).toEqual({}));
  it("asks for what is missing", () => {
    const p = bookingProblems({ date: "", time: "" }, NOW);
    expect(Object.keys(p).sort()).toEqual(["date", "machineId", "orderItemId", "time"]);
  });
  it("applies the booking hours to the start: 07:59 and 20:00 refused, 08:00 and 19:59 allowed", () => {
    expect(bookingProblems({ ...ok, time: "07:59" }, NOW).time).toMatch(/08:00 and 20:00/);
    expect(bookingProblems({ ...ok, time: "20:00" }, NOW).time).toMatch(/08:00 and 20:00/);
    expect(bookingProblems({ ...ok, time: "08:00" }, NOW)).toEqual({});
    expect(bookingProblems({ ...ok, time: "19:59" }, NOW)).toEqual({});
  });
  it("refuses an earlier day and a day beyond 30 days; allows today and today + 30", () => {
    expect(bookingProblems({ ...ok, date: "2026-12-16" }, NOW).date).toMatch(/passed/);
    expect(bookingProblems({ ...ok, date: "2027-01-16" }, NOW)).toEqual({});
    expect(bookingProblems({ ...ok, date: "2027-01-17" }, NOW).date).toMatch(/30 days/);
    expect(bookingProblems({ ...ok, date: "2026-12-17", time: "08:00" }, NOW)).toEqual({});
  });
});

describe("request bodies and helpers", () => {
  it("a booking body carries ids and the instant only", () => {
    expect(bookBody({ orderItemId: "i", machineId: "m", date: "2026-12-18", time: "10:20", extra: 1 })).toEqual({ orderItemId: "i", machineId: "m", startsAt: "2026-12-18T04:50:00.000Z" });
  });
  it("the booking window is today to today + 30", () => expect(bookingWindow(NOW)).toEqual({ min: "2026-12-17", max: "2027-01-16" }));
  it("machinesFor keeps active machines of the modality", () => {
    const machines = [
      { id: "1", name: "CT scanner", modality: "CT", active: true },
      { id: "2", name: "CT old", modality: "CT", active: false },
      { id: "3", name: "MRI", modality: "MRI", active: true },
    ];
    expect(machinesFor(machines, "CT").map((m) => m.id)).toEqual(["1"]);
  });
  it("firstFit finds the first gap that holds the slot", () => {
    const free = [
      { startsAt: "2026-12-18T02:30:00.000Z", endsAt: "2026-12-18T02:40:00.000Z" },
      { startsAt: "2026-12-18T03:00:00.000Z", endsAt: "2026-12-18T05:00:00.000Z" },
    ];
    expect(firstFit(free, 20)).toBe("2026-12-18T03:00:00.000Z");
    expect(firstFit(free, 200)).toBeNull();
    expect(firstFit(undefined, 20)).toBeNull();
  });
  it("reasonProblem needs the minimum length", () => {
    expect(reasonProblem("abc")).toMatch(/at least 5/);
    expect(reasonProblem("  Tube replacement  ", 3)).toBeNull();
    expect(reasonProblem("x".repeat(201))).toMatch(/at most 200/);
  });
});
