import { describe, expect, it } from "vitest";
import {
  CRITICAL_ESCALATION_MINUTES,
  ageInDaysAt,
  deltaCheck,
  flagFor,
  fromScaled,
  isCriticalOverdue,
  isDecimalString,
  minutesOpen,
  selectRange,
  toScaled,
  valueFitsKind,
} from "./contracts/lab.js";

describe("decimal values", () => {
  it("parse exactly", () => {
    expect(toScaled("13.5")).toBe(135000);
    expect(toScaled("-0.0001")).toBe(-1);
    expect(toScaled("7")).toBe(70000);
    for (const v of ["", "1e3", "1.23456", ".5", "5.", "abc", "1,5", " ", "1234567890", "--1", null, undefined, NaN]) expect(toScaled(v), String(v)).toBeNull();
    expect(fromScaled(135000)).toBe("13.5");
    expect(fromScaled(-1)).toBe("-0.0001");
    expect(fromScaled(70000)).toBe("7");
    expect(isDecimalString("0.1")).toBe(true);
    expect(valueFitsKind("NUMERIC", "Positive")).toBe(false);
    expect(valueFitsKind("TEXT", "Positive")).toBe(true);
  });
});

describe("selectRange and flagFor", () => {
  const ranges = [
    { sex: "ANY", ageMinDays: 0, ageMaxDays: 365, low: "10", high: "14" },
    { sex: "MALE", ageMinDays: 5475, ageMaxDays: null, low: "13", high: "17" },
    { sex: "FEMALE", ageMinDays: 5475, ageMaxDays: null, low: "12", high: "15.5" },
    { sex: "ANY", ageMinDays: 5475, ageMaxDays: null, low: "11", high: "16" },
  ];
  it("prefers the patient's own sex, falls back to ANY, and gives null when no band fits", () => {
    expect(selectRange(ranges, "MALE", 9000).low).toBe("13");
    expect(selectRange(ranges, "FEMALE", 9000).low).toBe("12");
    expect(selectRange(ranges, "OTHER", 9000).low).toBe("11");
    expect(selectRange(ranges, "MALE", 100).low).toBe("10");
    expect(selectRange(ranges, "MALE", 365)).toBeNull(); // upper bound exclusive; a child of 1 to 15 has no range
    expect(selectRange(ranges, "MALE", 2000)).toBeNull();
    expect(selectRange(ranges, "MALE", null)).toBeNull();
    expect(selectRange(ranges, "MALE", -1)).toBeNull();
  });
  it("flags values, never calling a missing range normal", () => {
    const r = { low: "13", high: "17" };
    const crit = { low: "7", high: "20" };
    expect(flagFor("15", r, crit)).toBe("NORMAL");
    expect(flagFor("13", r, crit)).toBe("NORMAL");
    expect(flagFor("12.9", r, crit)).toBe("LOW");
    expect(flagFor("17.1", r, crit)).toBe("HIGH");
    expect(flagFor("7", r, crit)).toBe("CRITICAL_LOW");
    expect(flagFor("6.9", r, crit)).toBe("CRITICAL_LOW");
    expect(flagFor("20", r, crit)).toBe("CRITICAL_HIGH");
    expect(flagFor("15", null, crit)).toBe("NO_RANGE");
    expect(flagFor("5", null, crit)).toBe("CRITICAL_LOW");
    expect(flagFor("15", null, null)).toBe("NO_RANGE");
    expect(flagFor("15", { low: null, high: "17" })).toBe("NORMAL");
    expect(flagFor("Positive", r, crit)).toBeNull();
  });
  it("computes age in days at the collection date", () => {
    expect(ageInDaysAt("2026-12-01", "2026-12-17")).toBe(16);
    expect(ageInDaysAt("2026-12-18", "2026-12-17")).toBeNull();
  });
});

describe("deltaCheck", () => {
  const abs = { kind: "ABSOLUTE", threshold: "2", windowDays: 30 };
  const pct = { kind: "PERCENT", threshold: "20", windowDays: 30 };
  it("absolute change beyond the threshold, within the window", () => {
    expect(deltaCheck("10", "13", abs, 5)).toEqual({ delta: true, change: "-3" });
    expect(deltaCheck("11", "13", abs, 5)).toEqual({ delta: false, change: "-2" });
    expect(deltaCheck("10", "13", abs, 30).delta).toBe(true);
    expect(deltaCheck("10", "13", abs, 31)).toEqual({ delta: false, change: null });
  });
  it("percent of the previous value", () => {
    expect(deltaCheck("12.1", "10", pct, 1).delta).toBe(true);
    expect(deltaCheck("12", "10", pct, 1).delta).toBe(false);
    expect(deltaCheck("7.9", "10", pct, 1).delta).toBe(true);
    expect(deltaCheck("1", "0", pct, 1).delta).toBe(true);
    expect(deltaCheck("0", "0", pct, 1).delta).toBe(false);
  });
  it("is not checked without a previous value, a rule, or a number", () => {
    const none = { delta: false, change: null };
    expect(deltaCheck("10", null, abs, 1)).toEqual(none);
    expect(deltaCheck("10", "12", null, 1)).toEqual(none);
    expect(deltaCheck("Positive", "12", abs, 1)).toEqual(none);
    expect(deltaCheck("10", "12", abs, -1)).toEqual(none);
  });
});

describe("critical overdue", () => {
  const t0 = "2026-12-17T04:00:00Z";
  it("turns overdue at exactly 30 minutes, only while open", () => {
    expect(CRITICAL_ESCALATION_MINUTES).toBe(30);
    expect(minutesOpen(t0, "2026-12-17T04:29:59Z")).toBe(29);
    expect(isCriticalOverdue(t0, "2026-12-17T04:29:59Z")).toBe(false);
    expect(isCriticalOverdue(t0, "2026-12-17T04:30:00Z")).toBe(true);
    expect(isCriticalOverdue(t0, new Date("2026-12-17T09:00:00Z"), "2026-12-17T04:10:00Z")).toBe(false);
  });
});
