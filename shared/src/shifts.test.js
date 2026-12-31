import { describe, expect, it } from "vitest";
import { nextShift, previousShift, sameShift, shiftBounds, shiftKeyOf, shiftOf, shiftsEndedIn } from "./shifts.js";
import * as med from "./medication-rules.js";

// Hospital time is UTC+5:30: 08:00 is 02:30 UTC, 14:00 is 08:30 UTC, 20:00 is 14:30 UTC.
describe("shift keys and bounds", () => {
  it("re-exports slice 20's names unchanged from medication-rules", () => {
    expect(med.shiftOf).toBe(shiftOf);
    expect(med.SHIFTS).toEqual(["MORNING", "EVENING", "NIGHT"]);
    expect(med.SHIFT_STARTS_MINUTES).toEqual({ MORNING: 480, EVENING: 840, NIGHT: 1200 });
  });
  it("changes shift at 02:30, 08:30 and 14:30 UTC", () => {
    expect(shiftKeyOf("2026-12-18T02:29:59Z")).toEqual({ date: "2026-12-17", shift: "NIGHT" });
    expect(shiftKeyOf("2026-12-18T02:30:00Z")).toEqual({ date: "2026-12-18", shift: "MORNING" });
    expect(shiftKeyOf("2026-12-18T08:29:59Z")).toEqual({ date: "2026-12-18", shift: "MORNING" });
    expect(shiftKeyOf("2026-12-18T08:30:00Z")).toEqual({ date: "2026-12-18", shift: "EVENING" });
    expect(shiftKeyOf("2026-12-18T14:29:59Z")).toEqual({ date: "2026-12-18", shift: "EVENING" });
    expect(shiftKeyOf("2026-12-18T14:30:00Z")).toEqual({ date: "2026-12-18", shift: "NIGHT" });
  });
  it("puts a night shift after midnight on the day it started", () => {
    expect(shiftKeyOf("2026-12-18T18:30:00Z")).toEqual({ date: "2026-12-18", shift: "NIGHT" }); // 00:00 on the 19th
    expect(shiftKeyOf("2026-12-18T20:00:00Z")).toEqual({ date: "2026-12-18", shift: "NIGHT" }); // 01:30 on the 19th
  });
  it("gives each shift's bounds", () => {
    expect(shiftBounds({ date: "2026-12-18", shift: "MORNING" })).toEqual({ date: "2026-12-18", shift: "MORNING", start: "2026-12-18T02:30:00.000Z", end: "2026-12-18T08:30:00.000Z" });
    expect(shiftBounds({ date: "2026-12-18", shift: "EVENING" })).toMatchObject({ start: "2026-12-18T08:30:00.000Z", end: "2026-12-18T14:30:00.000Z" });
    expect(shiftBounds({ date: "2026-12-18", shift: "NIGHT" })).toMatchObject({ start: "2026-12-18T14:30:00.000Z", end: "2026-12-19T02:30:00.000Z" });
  });
  it("bounds agree with shiftOf for every instant of a day", () => {
    for (let m = 0; m < 24 * 60; m += 7) {
      const at = new Date(Date.parse("2026-12-18T00:00:00Z") + m * 60_000).toISOString();
      const k = shiftKeyOf(at);
      const b = shiftBounds(k);
      expect(Date.parse(b.start) <= Date.parse(at) && Date.parse(at) < Date.parse(b.end)).toBe(true);
      expect(b.end).toBe(shiftOf(at).end);
    }
  });
  it("walks to the previous and next shift across days", () => {
    expect(previousShift({ date: "2026-12-18", shift: "MORNING" })).toMatchObject({ date: "2026-12-17", shift: "NIGHT" });
    expect(previousShift({ date: "2026-12-18", shift: "EVENING" })).toMatchObject({ date: "2026-12-18", shift: "MORNING" });
    expect(nextShift({ date: "2026-12-18", shift: "NIGHT" })).toMatchObject({ date: "2026-12-19", shift: "MORNING" });
    expect(nextShift({ date: "2026-12-18", shift: "MORNING" })).toMatchObject({ date: "2026-12-18", shift: "EVENING" });
    expect(nextShift(previousShift({ date: "2026-12-18", shift: "EVENING" }))).toMatchObject({ date: "2026-12-18", shift: "EVENING" });
  });
  it("lists the shifts that ended in a window (from exclusive, to inclusive)", () => {
    const ends = (a, b) => shiftsEndedIn(a, b).map((s) => `${s.date} ${s.shift}`);
    expect(ends("2026-12-18T08:29:59Z", "2026-12-18T08:30:00Z")).toEqual(["2026-12-18 MORNING"]);
    expect(ends("2026-12-18T08:30:00Z", "2026-12-18T14:29:59Z")).toEqual([]);
    expect(ends("2026-12-18T08:30:00Z", "2026-12-19T02:30:00Z")).toEqual(["2026-12-18 EVENING", "2026-12-18 NIGHT"]);
    expect(ends("2026-12-18T10:00:00Z", "2026-12-18T10:00:00Z")).toEqual([]);
    expect(ends("2026-12-18T10:00:00Z", "2026-12-18T09:00:00Z")).toEqual([]);
    expect(shiftsEndedIn("2026-12-15T10:00:00Z", "2026-12-18T10:00:00Z")).toHaveLength(9);
  });
  it("compares keys and refuses malformed ones", () => {
    expect(sameShift({ date: "2026-12-18", shift: "NIGHT" }, shiftKeyOf("2026-12-18T20:00:00Z"))).toBe(true);
    expect(sameShift(null, { date: "2026-12-18", shift: "NIGHT" })).toBe(false);
    for (const k of [null, {}, { date: "2026-02-30", shift: "NIGHT" }, { date: "2026-12-18", shift: "DAY" }, { date: "18-12-2026", shift: "NIGHT" }]) expect(() => shiftBounds(k)).toThrow(TypeError);
    expect(() => shiftOf("not a time")).toThrow(TypeError);
  });
});
