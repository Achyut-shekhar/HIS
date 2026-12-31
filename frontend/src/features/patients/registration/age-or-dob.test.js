import { describe, expect, it } from "vitest";
import { birthInput } from "@his/shared/contracts/patients";
import { parseAgeOrDob } from "./age-or-dob.js";

const TODAY = "2026-12-13";

describe("parseAgeOrDob: ages", () => {
  it.each([
    ["34", { years: 34, months: 0, days: 0 }],
    ["34y", { years: 34, months: 0, days: 0 }],
    ["34 Y", { years: 34, months: 0, days: 0 }],
    ["8m", { years: 0, months: 8, days: 0 }],
    ["15d", { years: 0, months: 0, days: 15 }],
    ["1y6m", { years: 1, months: 6, days: 0 }],
    ["1y 6m", { years: 1, months: 6, days: 0 }],
    ["2y3m10d", { years: 2, months: 3, days: 10 }],
    ["1m10d", { years: 0, months: 1, days: 10 }],
    ["120", { years: 120, months: 0, days: 0 }],
  ])("%s is an age", (text, age) => {
    const r = parseAgeOrDob(text, TODAY);
    expect(r.ok).toBe(true);
    expect(r.birth).toEqual({ kind: "AGE", ...age });
    expect(r.estimated).toBe(true);
    expect(birthInput.safeParse(r.birth).success).toBe(true); // the contract takes it as it is
  });

  it("reads back the age and the month it implies", () => {
    expect(parseAgeOrDob("34", TODAY).reading).toMatch(/^34 years .* born about Dec 1992 \(estimated\)$/);
    expect(parseAgeOrDob("1y6m", TODAY).reading).toMatch(/^1 year 6 months .* born about Jun 2025/);
    expect(parseAgeOrDob("15d", TODAY).reading).toMatch(/^15 days .* born about 28 Nov 2026/);
  });

  it.each([
    ["0", /newborn/],
    ["0y0m0d", /newborn/],
    ["121", /0 to 120/],
    ["12m", /0 to 11/],
    ["18m", /1y6m/],
    ["31d", /0 to 30/],
  ])("%s is refused", (text, message) => {
    const r = parseAgeOrDob(text, TODAY);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(message);
  });
});

describe("parseAgeOrDob: dates of birth, day first", () => {
  it.each(["12/05/1990", "12-05-1990", "12.05.1990", "12051990", "12/5/1990", " 12 / 05 / 1990 "])("%s is 12 May 1990", (text) => {
    const r = parseAgeOrDob(text, TODAY);
    expect(r.ok).toBe(true);
    expect(r.birth).toEqual({ kind: "DATE", date: "1990-05-12" });
    expect(r.estimated).toBe(false);
    expect(r.reading).toMatch(/^12 May 1990 .* 36 years$/);
    expect(birthInput.safeParse(r.birth).success).toBe(true);
  });

  it("accepts today (a newborn) and 29 February in a leap year", () => {
    expect(parseAgeOrDob("13/12/2026", TODAY).birth).toEqual({ kind: "DATE", date: "2026-12-13" });
    expect(parseAgeOrDob("29/02/2024", TODAY).birth).toEqual({ kind: "DATE", date: "2024-02-29" });
  });

  it.each([
    ["31/02/1990", /does not exist/],
    ["29/02/2023", /does not exist/],
    ["12/13/1990", /does not exist/],
    ["00/05/1990", /does not exist/],
    ["12/05/90", /4 digits/],
    ["12-05-90", /4 digits/],
    ["120590", /DD\/MM\/YYYY/],
    ["12/05-1990", /age or a date of birth/],
    ["14/12/2026", /future/],
    ["31/12/1899", /before 1900/],
    ["01/01/1900", /over 120 years/],
    ["abc", /age or a date of birth/],
  ])("%s is refused", (text, message) => {
    const r = parseAgeOrDob(text, TODAY);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(message);
  });

  it("an empty field asks for the age or the date", () => {
    expect(parseAgeOrDob("  ", TODAY)).toMatchObject({ ok: false, empty: true });
  });

  it("needs today as a date", () => {
    expect(() => parseAgeOrDob("34", "today")).toThrow(TypeError);
  });
});
