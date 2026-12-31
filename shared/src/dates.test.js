import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  addYears,
  ageOn,
  birthDateFromAge,
  daysBetween,
  financialYearLabel,
  hospitalDate,
  isDateOnly,
  startOfHospitalDay,
  visitDayState,
} from "./dates.js";

describe("hospital dates (Asia/Kolkata, UTC+05:30)", () => {
  it("18:29:59 UTC is still the same IST day", () => {
    expect(hospitalDate(new Date("2026-12-12T18:29:59Z"))).toBe("2026-12-12");
  });

  it("18:30:00 UTC is midnight IST: the next day", () => {
    expect(hospitalDate(new Date("2026-12-12T18:30:00Z"))).toBe("2026-12-13");
  });

  it("a record saved at 00:30 IST carries that day's date", () => {
    // 00:30 IST on 13 Dec = 19:00 UTC on 12 Dec
    expect(hospitalDate(new Date("2026-12-12T19:00:00Z"))).toBe("2026-12-13");
  });

  it("start of an IST day is 18:30 UTC the evening before", () => {
    expect(startOfHospitalDay("2026-12-13").toISOString()).toBe("2026-12-12T18:30:00.000Z");
  });

  it("adds days across month and leap-year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("accepts only real YYYY-MM-DD dates", () => {
    expect(isDateOnly("2026-02-29")).toBe(false);
    expect(isDateOnly("2028-02-29")).toBe(true);
    expect(isDateOnly("2026-1-5")).toBe(false);
    expect(isDateOnly(new Date())).toBe(false);
  });
});

describe("calendar arithmetic on YYYY-MM-DD dates", () => {
  it("adds years, clamping 29 February to the month end", () => {
    expect(addYears("2028-02-29", -1)).toBe("2027-02-28");
    expect(addYears("2028-02-29", 1)).toBe("2029-02-28");
    expect(addYears("2028-02-29", 4)).toBe("2032-02-29");
    expect(addYears("2026-12-13", -34)).toBe("1992-12-13");
    expect(addYears("2026-12-13", 0)).toBe("2026-12-13");
  });

  it("adds months across year ends, clamping to the month end", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonths("2026-05-31", -1)).toBe("2026-04-30");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
    expect(addMonths("2026-01-15", -1)).toBe("2025-12-15");
    expect(addMonths("2026-03-31", -13)).toBe("2025-02-28");
    expect(addMonths("2026-03-31", 0)).toBe("2026-03-31");
    expect(addMonths("2000-02-29", 12 * 100)).toBe("2100-02-28"); // 2100 is not a leap year
  });

  it("counts the days between two dates, signed", () => {
    expect(daysBetween("2026-12-13", "2026-12-13")).toBe(0);
    expect(daysBetween("2026-01-01", "2026-12-31")).toBe(364);
    expect(daysBetween("2028-01-01", "2029-01-01")).toBe(366);
    expect(daysBetween("2026-03-01", "2026-02-28")).toBe(-1);
    expect(daysBetween("1900-01-01", "2000-01-01")).toBe(36524);
  });

  it("gives the age the day before, on and after a birthday", () => {
    expect(ageOn("1992-06-30", "2026-06-29")).toEqual({ years: 33, months: 11, days: 30 });
    expect(ageOn("1992-06-30", "2026-06-30")).toEqual({ years: 34, months: 0, days: 0 });
    expect(ageOn("1992-06-30", "2026-07-01")).toEqual({ years: 34, months: 0, days: 1 });
    expect(ageOn("2026-12-13", "2026-12-13")).toEqual({ years: 0, months: 0, days: 0 });
    expect(ageOn("2025-08-20", "2026-12-13")).toEqual({ years: 1, months: 3, days: 23 });
  });

  it("puts a 29 February birthday on 28 February in other years", () => {
    expect(ageOn("2000-02-29", "2027-02-27")).toEqual({ years: 26, months: 11, days: 29 });
    expect(ageOn("2000-02-29", "2027-02-28")).toEqual({ years: 27, months: 0, days: 0 });
    expect(ageOn("2000-02-29", "2028-02-29")).toEqual({ years: 28, months: 0, days: 0 });
    // A month-end birth is not pulled earlier by short months in between.
    expect(ageOn("2026-01-31", "2026-03-30")).toEqual({ years: 0, months: 1, days: 30 });
    expect(ageOn("2026-01-31", "2026-03-31")).toEqual({ years: 0, months: 2, days: 0 });
  });

  it("turns an age into a birth date", () => {
    expect(birthDateFromAge("2026-03-31", { months: 1 })).toBe("2026-02-28");
    expect(birthDateFromAge("2026-06-30", { years: 34 })).toBe("1992-06-30");
    expect(birthDateFromAge("2026-03-01", { days: 1 })).toBe("2026-02-28");
    expect(birthDateFromAge("2026-12-13", { years: 1, months: 6, days: 15 })).toBe("2025-05-29");
    expect(birthDateFromAge("2026-12-13", {})).toBe("2026-12-13");
  });

  it("round-trips years and months of an age, and day ages under 28 days", () => {
    // Seeded (mulberry32), so a failure reproduces exactly.
    let seed = 20261213;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const start = Date.UTC(2020, 0, 1);
    for (let i = 0; i < 2000; i++) {
      const today = new Date(start + Math.floor(random() * 3653) * 86_400_000).toISOString().slice(0, 10);
      const years = Math.floor(random() * 121);
      const months = Math.floor(random() * 12);
      const born = birthDateFromAge(today, { years, months });
      const age = ageOn(born, today);
      expect([age.years, age.months], `${today} ${years}y${months}m`).toEqual([years, months]);
      const days = Math.floor(random() * 28);
      expect(ageOn(birthDateFromAge(today, { days }), today)).toEqual({ years: 0, months: 0, days });
    }
  });

  it("refuses impossible dates, fractions and negative ages, without echoing the value", () => {
    expect(() => addMonths("2026-02-30", 1)).toThrow(TypeError);
    expect(() => addMonths("2026-01-01", 1.5)).toThrow(TypeError);
    expect(() => addYears("2026-01-01", Number.NaN)).toThrow(TypeError);
    expect(() => daysBetween("2026-01-01", "1-1-2026")).toThrow(TypeError);
    expect(() => ageOn("2026-12-14", "2026-12-13")).toThrow(RangeError);
    expect(() => birthDateFromAge("2026-12-13", { years: -1 })).toThrow(RangeError);
    expect(() => birthDateFromAge("2026-12-13", { days: 0.5 })).toThrow(TypeError);
    expect(() => addMonths("9999-12-01", 1)).toThrow(RangeError);
    const messageOf = (fn) => {
      try {
        fn();
      } catch (err) {
        return err.message;
      }
      return "did not throw";
    };
    for (const fn of [
      () => ageOn("1986-12-1", "2026-12-13"),
      () => addDays("1986-12-1", 1),
      () => startOfHospitalDay("1986-12-1"),
      () => birthDateFromAge("1986-12-1", { years: 1 }),
    ]) {
      const message = messageOf(fn);
      expect(message).not.toBe("did not throw");
      expect(message).not.toContain("1986");
    }
  });

  it("adds only whole days, and refuses dates past 9999", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-13", 0)).toBe("2026-12-13");
    for (const days of [0.5, Number.NaN, Number.POSITIVE_INFINITY, "1", undefined]) {
      expect(() => addDays("2026-12-13", days), String(days)).toThrow(TypeError);
    }
    expect(() => addDays("9999-12-31", 1)).toThrow(RangeError);
    expect(() => addDays("2026-12-13", Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
  });
});

describe("financial years (April to March)", () => {
  it("31 March is the old year, 1 April the new one", () => {
    expect(financialYearLabel("2027-03-31")).toBe("2627");
    expect(financialYearLabel("2027-04-01")).toBe("2728");
    expect(financialYearLabel("2026-12-15")).toBe("2627");
    expect(financialYearLabel("2026-04-01")).toBe("2627");
    expect(financialYearLabel("2026-01-01")).toBe("2526");
  });

  it("wraps the century and keeps two digits each", () => {
    expect(financialYearLabel("2099-04-01")).toBe("9900");
    expect(financialYearLabel("2100-03-31")).toBe("9900");
    expect(financialYearLabel("2009-06-30")).toBe("0910");
  });

  it("an IST midnight boundary: the hospital date decides, not UTC", () => {
    // 2027-03-31T18:30Z is 00:00 IST on 1 April.
    expect(financialYearLabel(hospitalDate(new Date("2027-03-31T18:29:59Z")))).toBe("2627");
    expect(financialYearLabel(hospitalDate(new Date("2027-03-31T18:30:00Z")))).toBe("2728");
  });

  it("refuses anything but a real date, without echoing it", () => {
    for (const bad of ["2027-02-30", "2027-4-1", "", null, 20270401]) {
      expect(() => financialYearLabel(bad), String(bad)).toThrow("expected a real YYYY-MM-DD date");
    }
  });
});

describe("visitDayState", () => {
  const states = (status, serviceDate = "2026-12-15", today = "2026-12-16") => visitDayState({ serviceDate, status }, today);

  it("a visit of today is OPEN in any status", () => {
    for (const s of ["REGISTERED", "WAITING", "IN_CONSULTATION", "COMPLETED", "CANCELLED", "NOT_SEEN"]) expect(states(s, "2026-12-16"), s).toBe("OPEN");
  });

  it("an earlier day's finished, cancelled or not-seen visit is CLOSED", () => {
    for (const s of ["COMPLETED", "CANCELLED", "NOT_SEEN"]) expect(states(s), s).toBe("CLOSED");
  });

  it("an earlier day's registered, waiting or in-consultation visit is LEFT_OPEN", () => {
    for (const s of ["REGISTERED", "WAITING", "IN_CONSULTATION"]) expect(states(s), s).toBe("LEFT_OPEN");
  });

  it("the IST midnight boundary: 18:29:59 UTC is still the day, 18:30:00 UTC has ended it", () => {
    const visit = { serviceDate: "2026-12-15", status: "WAITING" };
    expect(visitDayState(visit, hospitalDate(new Date("2026-12-15T18:29:59Z")))).toBe("OPEN");
    expect(visitDayState(visit, hospitalDate(new Date("2026-12-15T18:30:00Z")))).toBe("LEFT_OPEN");
  });

  it("refuses anything but real dates, without echoing them", () => {
    expect(() => visitDayState({ serviceDate: "2026-02-30", status: "WAITING" }, "2026-12-16")).toThrow("expected a real YYYY-MM-DD date");
    expect(() => visitDayState({ serviceDate: "2026-12-15", status: "WAITING" }, "x")).toThrow("expected a real YYYY-MM-DD date");
  });
});
