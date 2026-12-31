// The birth window around a birth date: min years either side or a share of
// the age, whichever is wider, never past today or before 1900.
import { describe, expect, it } from "vitest";
import { birthWindow, EARLIEST_BIRTH_DATE } from "./birth-window.js";

const DUP = { minYears: 5, pct: 0.15 };
const SEARCH = { minYears: 2, pct: 0.1 };

describe("birthWindow", () => {
  it("a young adult gets the minimum: 5 years (1827 days) either side, clamped to today", () => {
    // 2000-01-01 on 2026-12-13: 9843 days old; 15% = 1476.45 < 5 x 365.25 = 1826.25 -> 1827 days
    expect(birthWindow("2000-01-01", "2026-12-13", DUP)).toEqual({ lo: "1994-12-31", hi: "2005-01-01" });
    expect(birthWindow("2024-06-01", "2026-12-13", DUP)).toEqual({ lo: "2019-06-01", hi: "2026-12-13" });
  });

  it("an older patient gets a share of the age: 15% of 70 years is about 10.5 years", () => {
    const { lo, hi } = birthWindow("1956-12-13", "2026-12-13", DUP); // 25 567 days; 15% = 3835.05 -> 3836
    expect(lo).toBe("1946-06-13");
    expect(hi).toBe("1967-06-15");
  });

  it("search uses its own sizes: 2 years either side or 10%", () => {
    // 6190 days old: 10% = 619 < 2 x 365.25 -> 731 days
    expect(birthWindow("2010-01-01", "2026-12-13", SEARCH)).toEqual({ lo: "2008-01-01", hi: "2012-01-02" });
  });

  it("never reaches before 1900 (the database's earliest birth date) or past today", () => {
    expect(birthWindow("1905-03-01", "2026-12-13", DUP).lo).toBe(EARLIEST_BIRTH_DATE);
    expect(birthWindow("2026-12-13", "2026-12-13", DUP).hi).toBe("2026-12-13");
    // a date before 1900 or after today does not throw; the window is simply empty or ends today
    expect(birthWindow("1850-01-01", "2026-12-13", DUP)).toEqual({ lo: EARLIEST_BIRTH_DATE, hi: "1876-07-18" });
    expect(birthWindow("2030-01-01", "2026-12-13", DUP)).toEqual({ lo: "2024-12-31", hi: "2026-12-13" });
  });

  it("agrees with a plain day-number computation on 2000 random dates", () => {
    const day = (s) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
    const iso = (n) => new Date(n * 86_400_000).toISOString().slice(0, 10);
    const today = "2026-12-13";
    for (let i = 0; i < 2000; i++) {
      const b = iso(day("1890-01-01") + Math.floor(Math.random() * 50_000));
      const sizes = i % 2 ? DUP : SEARCH;
      const half = Math.ceil(Math.max(sizes.minYears * 365.25, sizes.pct * Math.max(0, day(today) - day(b))));
      const expected = { lo: iso(Math.max(day(EARLIEST_BIRTH_DATE), day(b) - half)), hi: iso(Math.min(day(today), day(b) + half)) };
      expect(birthWindow(b, today, sizes), b).toEqual(expected);
    }
  });

  it.each([
    ["a bad date", ["1990-02-30", "2026-12-13", DUP]],
    ["a bad today", ["1990-01-01", "13/12/2026", DUP]],
    ["no sizes", ["1990-01-01", "2026-12-13"]],
    ["a negative minYears", ["1990-01-01", "2026-12-13", { minYears: -1, pct: 0.1 }]],
    ["a pct over 1", ["1990-01-01", "2026-12-13", { minYears: 2, pct: 1.5 }]],
    ["a NaN pct", ["1990-01-01", "2026-12-13", { minYears: 2, pct: Number.NaN }]],
  ])("refuses %s, without echoing the date", (_, args) => {
    expect(() => birthWindow(...args)).toThrow(TypeError);
    try {
      birthWindow(...args);
    } catch (err) {
      expect(err.message).not.toContain("1990");
    }
  });
});
