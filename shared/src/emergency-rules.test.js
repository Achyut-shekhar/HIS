import { describe, expect, it } from "vitest";
import {
  BOARD_HANDED_OVER_EXTENDED_HOURS,
  BOARD_HANDED_OVER_HOURS,
  DEFAULT_TRIAGE_SCALE,
  ageYearsAt,
  boardTimings,
  caseState,
  compareBoardRows,
  conversionRate,
  minutesBetween,
  unknownPatientName,
} from "./emergency-rules.js";

const T = (s) => `2026-12-17T${s}Z`;

describe("unknownPatientName", () => {
  it("builds the spec's names", () => {
    expect(unknownPatientName({ sex: "MALE", ageYears: 35 })).toBe("Unknown male, about 35");
    expect(unknownPatientName({ sex: "FEMALE", ageYears: 6 })).toBe("Unknown female, about 6");
    expect(unknownPatientName({ sex: "UNKNOWN", ageYears: 35 })).toBe("Unknown person, about 35");
    expect(unknownPatientName({ sex: "MALE", ageYears: 0 })).toBe("Unknown male, under 1 year");
  });
  it("refuses a hostile sex or age", () => {
    for (const sex of ["OTHER", "male", "", null, undefined, "<b>"]) expect(() => unknownPatientName({ sex, ageYears: 30 })).toThrow();
    for (const ageYears of [-1, 121, 1.5, "35", null, NaN, Infinity]) expect(() => unknownPatientName({ sex: "MALE", ageYears })).toThrow();
    expect(unknownPatientName({ sex: "MALE", ageYears: 120 })).toBe("Unknown male, about 120");
  });
});

describe("ageYearsAt", () => {
  it("counts completed years at the boundary", () => {
    expect(ageYearsAt("1990-12-17", "2026-12-16")).toBe(35);
    expect(ageYearsAt("1990-12-17", "2026-12-17")).toBe(36);
    expect(ageYearsAt("2026-12-17", "2026-12-17")).toBe(0);
  });
  it("throws for a birth date after the day or a bad date", () => {
    expect(() => ageYearsAt("2027-01-01", "2026-12-17")).toThrow();
    expect(() => ageYearsAt("nope", "2026-12-17")).toThrow();
  });
});

describe("caseState", () => {
  const c = (o) => ({ firstTriagedAt: null, doctorFirstSeenAt: null, disposedAt: null, departedAt: null, ...o });
  it("follows the order of the journey", () => {
    expect(caseState(c({}))).toBe("WAITING_FOR_TRIAGE");
    expect(caseState(c({ firstTriagedAt: T("10:00:00") }))).toBe("WAITING_FOR_DOCTOR");
    expect(caseState(c({ firstTriagedAt: T("10:00:00"), doctorFirstSeenAt: T("10:05:00") }))).toBe("WITH_DOCTOR");
    expect(caseState(c({ doctorFirstSeenAt: T("10:05:00"), disposedAt: T("11:00:00") }))).toBe("DISPOSED");
    expect(caseState(c({ disposedAt: T("11:00:00"), departedAt: T("11:10:00") }))).toBe("HANDED_OVER");
  });
});

describe("minutesBetween", () => {
  it("floors, and never goes negative", () => {
    expect(minutesBetween(T("10:00:00"), T("10:00:59"))).toBe(0);
    expect(minutesBetween(T("10:00:00"), T("10:01:00"))).toBe(1);
    expect(minutesBetween(T("10:05:00"), T("10:00:00"))).toBe(0);
    expect(minutesBetween(new Date(T("10:00:00")), new Date(T("10:30:00")))).toBe(30);
  });
  it("refuses anything that is not a time", () => {
    for (const bad of ["not a date", null, undefined, 5, {}]) expect(() => minutesBetween(bad, T("10:00:00"))).toThrow(TypeError);
  });
});

describe("boardTimings", () => {
  const base = { arrivedAt: T("10:00:00"), firstTriagedAt: null, doctorFirstSeenAt: null, category: null, departedAt: null };
  it("is never overdue while untriaged", () => {
    const t = boardTimings(base, T("15:00:00"));
    expect(t).toMatchObject({ targetMinutes: null, overdue: false, minutesSinceArrival: 300, arrivalToTriageMinutes: null, arrivalToDoctorMinutes: null });
  });
  it("YELLOW is overdue only after 30 full minutes", () => {
    const y = { ...base, category: "YELLOW", firstTriagedAt: T("10:05:00") };
    expect(boardTimings(y, T("10:30:00")).overdue).toBe(false);
    expect(boardTimings(y, "2026-12-17T10:30:00.001Z").overdue).toBe(true);
    expect(boardTimings(y, T("10:31:00"))).toMatchObject({ overdue: true, targetMinutes: 30, arrivalToTriageMinutes: 5 });
  });
  it("RED has no waiting allowance, GREEN has 120 minutes", () => {
    expect(boardTimings({ ...base, category: "RED" }, T("10:00:00")).overdue).toBe(false);
    expect(boardTimings({ ...base, category: "RED" }, "2026-12-17T10:00:00.001Z").overdue).toBe(true);
    expect(boardTimings({ ...base, category: "GREEN" }, T("12:00:00")).overdue).toBe(false);
    expect(boardTimings({ ...base, category: "GREEN" }, T("12:01:00")).overdue).toBe(true);
  });
  it("is not overdue once a doctor has seen the patient, and gives the minutes to the doctor", () => {
    const t = boardTimings({ ...base, category: "RED", doctorFirstSeenAt: T("10:20:00") }, T("11:00:00"));
    expect(t).toMatchObject({ overdue: false, arrivalToDoctorMinutes: 20 });
  });
  it("uses the scale it is given, and an unknown category has no target", () => {
    expect(boardTimings({ ...base, category: "GREEN" }, T("10:11:00"), { GREEN: { targetMinutes: 10 } }).overdue).toBe(true);
    expect(boardTimings({ ...base, category: "BLUE" }, T("20:00:00")).overdue).toBe(false);
  });
  it("a clock behind arrival shows zero, not a minus", () => {
    expect(boardTimings({ ...base, category: "YELLOW" }, T("09:00:00")).minutesSinceArrival).toBe(0);
  });
  it("crosses midnight without trouble", () => {
    const t = boardTimings({ ...base, arrivedAt: "2026-12-16T18:10:00Z", category: "YELLOW" }, "2026-12-16T19:00:00Z");
    expect(t).toMatchObject({ minutesSinceArrival: 50, overdue: true });
  });
});

describe("compareBoardRows", () => {
  it("sorts RED, YELLOW, GREEN, untriaged, then by arrival", () => {
    const rows = [
      { id: 1, category: null, arrivedAt: T("08:00:00") },
      { id: 2, category: "GREEN", arrivedAt: T("07:00:00") },
      { id: 3, category: "RED", arrivedAt: T("09:30:00") },
      { id: 4, category: "YELLOW", arrivedAt: T("09:00:00") },
      { id: 5, category: "RED", arrivedAt: T("09:00:00") },
    ];
    expect(rows.sort((a, b) => compareBoardRows(a, b)).map((r) => r.id)).toEqual([5, 3, 4, 2, 1]);
  });
});

describe("conversionRate", () => {
  it("is admitted + home + OPD over arrivals, one decimal", () => {
    expect(conversionRate({ arrivals: 10, byDisposition: { ADMIT: 2, HOME: 3, OPD: 1, LAMA: 1, DEATH: 1 } })).toBe(60);
    expect(conversionRate({ arrivals: 3, byDisposition: { ADMIT: 1 } })).toBe(33.3);
    expect(conversionRate({ arrivals: 3, byDisposition: { ADMIT: 2 } })).toBe(66.7);
  });
  it("is null with no arrivals and 0 with none converted", () => {
    expect(conversionRate({ arrivals: 0, byDisposition: {} })).toBeNull();
    expect(conversionRate({ arrivals: 4, byDisposition: { LAMA: 4 } })).toBe(0);
    expect(conversionRate({ arrivals: 4, byDisposition: undefined })).toBe(0);
  });
  it("refuses a hostile count", () => {
    for (const arrivals of [-1, 1.5, "3", null, NaN]) expect(() => conversionRate({ arrivals, byDisposition: {} })).toThrow(RangeError);
  });
});

describe("the provisional scale", () => {
  it("has the spec's targets, frozen", () => {
    expect(Object.entries(DEFAULT_TRIAGE_SCALE).map(([k, v]) => [k, v.name, v.targetMinutes])).toEqual([
      ["RED", "Immediate", 0],
      ["YELLOW", "Urgent", 30],
      ["GREEN", "Standard", 120],
    ]);
    expect(Object.isFrozen(DEFAULT_TRIAGE_SCALE)).toBe(true);
    expect(BOARD_HANDED_OVER_HOURS).toBe(2);
    expect(BOARD_HANDED_OVER_EXTENDED_HOURS).toBe(24);
  });
});
