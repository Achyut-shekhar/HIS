import { describe, expect, it } from "vitest";
import { JOB_CATALOGUE, JOB_NAMES } from "./census-rules.js";
import {
  DERIVED,
  DERIVED_CODES,
  DIGEST_DEADLINE_MINUTES,
  MEASURES,
  MEASURE_CODES,
  NUMBERS_RANGE_DAYS,
  RECOUNT_DAYS,
  derive,
  deriveAll,
  deriveTenths,
  digestAudience,
  digestNumberDates,
  isNewRestatement,
  liveFromProblem,
  recountDates,
  sevenDayAverage,
  tenthsPercentText,
  tenthsText,
} from "./mis-rules.js";

describe("the measures", () => {
  it("holds the fifteen of spec E3, money only in collections", () => {
    expect(MEASURE_CODES).toHaveLength(15);
    expect(MEASURE_CODES[0]).toBe("opd.visits");
    expect(MEASURE_CODES.filter((c) => MEASURES[c].unit === "PAISE")).toEqual(["billing.collections"]);
    expect(Object.isFrozen(MEASURES)).toBe(true);
  });
  it("derived figures name real measures", () => {
    expect(DERIVED_CODES).toEqual(["opd_to_inpatient", "emergency_conversion", "bed_occupancy"]);
    for (const d of Object.values(DERIVED)) {
      expect(MEASURE_CODES).toContain(d.numerator);
      expect(MEASURE_CODES).toContain(d.denominator);
    }
  });
});

describe("deriveTenths", () => {
  it("rounds half up with integers", () => {
    expect(deriveTenths(1, 2)).toBe(500);
    expect(deriveTenths(1, 3)).toBe(333);
    expect(deriveTenths(2, 3)).toBe(667);
    expect(deriveTenths(0, 5)).toBe(0);
    expect(deriveTenths(1, 8)).toBe(125); // exactly 12.5% needs no rounding
    expect(deriveTenths(1, 16)).toBe(63); // 6.25% = 62.5 tenths: half rounds up
    expect(deriveTenths(7, 7)).toBe(1000);
    expect(deriveTenths(12, 10)).toBe(1200); // can exceed 100%
  });
  it("is null when the denominator is 0 or missing, or a value is not a whole number", () => {
    expect(deriveTenths(5, 0)).toBeNull();
    expect(deriveTenths(5, null)).toBeNull();
    expect(deriveTenths(null, 5)).toBeNull();
    expect(deriveTenths(undefined, 5)).toBeNull();
    expect(deriveTenths(5, -3)).toBeNull();
    expect(deriveTenths(-1, 5)).toBeNull();
    expect(deriveTenths(1.5, 5)).toBeNull();
    expect(deriveTenths(1, NaN)).toBeNull();
    expect(deriveTenths("1", 2)).toBeNull();
  });
  it("stays exact on big numbers", () => {
    expect(deriveTenths(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toBe(1000);
  });
  it("derives from a day's values and writes the text", () => {
    const values = { "ipd.admissions_from_opd": 3, "opd.visits": 40, "ed.admitted": 5, "ed.arrivals": 0, "ipd.beds_occupied": null, "ipd.beds_in_service": 20 };
    expect(derive("opd_to_inpatient", values)).toBe(75);
    expect(derive("emergency_conversion", values)).toBeNull();
    expect(derive("bed_occupancy", values)).toBeNull();
    expect(derive("nope", values)).toBeNull();
    expect(deriveAll(values)).toEqual({ opd_to_inpatient: 75, emergency_conversion: null, bed_occupancy: null });
    expect(tenthsPercentText(75)).toBe("7.5%");
    expect(tenthsPercentText(1000)).toBe("100.0%");
    expect(tenthsPercentText(5)).toBe("0.5%");
    expect(tenthsPercentText(null)).toBe("-");
    expect(tenthsText(145)).toBe("14.5");
  });
});

describe("sevenDayAverage", () => {
  it("averages the days that have a number and leaves null days out", () => {
    expect(sevenDayAverage([10, 12, 11, 14, 9, 10, 10])).toEqual({ days: 7, tenths: 109, whole: 11 });
    expect(sevenDayAverage([10, null, 11, null])).toEqual({ days: 2, tenths: 105, whole: 11 }); // 10.5 rounds half up
    expect(sevenDayAverage([0, 0, 0])).toEqual({ days: 3, tenths: 0, whole: 0 });
  });
  it("is null when no day has a number", () => {
    expect(sevenDayAverage([])).toEqual({ days: 0, tenths: null, whole: null });
    expect(sevenDayAverage([null, null])).toEqual({ days: 0, tenths: null, whole: null });
    expect(sevenDayAverage([1.5, "3", NaN])).toEqual({ days: 0, tenths: null, whole: null });
  });
  it("keeps money exact", () => {
    expect(sevenDayAverage([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]).whole).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("timing and dates", () => {
  it("has the digest and snapshot times", () => {
    expect(DIGEST_DEADLINE_MINUTES).toBe(555);
    expect(RECOUNT_DAYS).toBe(7);
    expect(NUMBERS_RANGE_DAYS).toBe(92);
    expect(JOB_CATALOGUE[JOB_NAMES.MIS_DIGEST].deadline.minutes).toBe(DIGEST_DEADLINE_MINUTES);
  });
  it("finds the numbers a digest shows and the dates a recount looks at", () => {
    expect(digestNumberDates("2026-12-24")).toEqual({ yesterday: "2026-12-23", averageFrom: "2026-12-16", averageTo: "2026-12-22" });
    expect(recountDates("2026-12-23")).toEqual(["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"]);
    expect(recountDates("2027-01-03")[0]).toBe("2026-12-27");
  });
  it("sets the audience from the live date", () => {
    expect(digestAudience(null, "2026-12-24")).toBe("SHADOW");
    expect(digestAudience("2026-12-25", "2026-12-24")).toBe("SHADOW");
    expect(digestAudience("2026-12-24", "2026-12-24")).toBe("LIVE");
    expect(digestAudience("2026-12-01", "2026-12-24")).toBe("LIVE");
    expect(digestAudience("nope", "2026-12-24")).toBe("SHADOW");
  });
  it("refuses a live date in the past or not a date, allows today", () => {
    expect(liveFromProblem("2026-12-24", "2026-12-24")).toBeNull();
    expect(liveFromProblem("2027-01-02", "2026-12-24")).toBeNull();
    expect(liveFromProblem("2026-12-23", "2026-12-24")).toBe("IN_THE_PAST");
    expect(liveFromProblem("2026-02-30", "2026-12-24")).toBe("INVALID");
    expect(liveFromProblem("", "2026-12-24")).toBe("INVALID");
    expect(liveFromProblem(null, "2026-12-24")).toBe("INVALID");
  });
  it("reports a difference once", () => {
    expect(isNewRestatement(14, 14)).toBe(false);
    expect(isNewRestatement(14, 15)).toBe(true);
    expect(isNewRestatement(14, 15, 15)).toBe(false); // already reported
    expect(isNewRestatement(14, 16, 15)).toBe(true); // changed again
    expect(isNewRestatement(null, 3)).toBe(true); // a null found to be a number
    expect(isNewRestatement(null, null)).toBe(false);
    expect(isNewRestatement(14, 14, 15)).toBe(false); // back to the frozen value: nothing to report
  });
});
