import { describe, expect, it } from "vitest";
import { addDays, addYears } from "./dates.js";
import { ageText, GUARDIAN_RELATIONS, registrationRuleErrors, resolveBirth } from "./patient-rules.js";

const TODAY = "2026-12-13";
const patient = (birth, relative = null) => ({ fullName: "Synthetic Person", sex: "FEMALE", birth, relative });
const born = (date) => ({ kind: "DATE", date });
const CHILD_RULE = { field: "relative", message: "A child needs a parent or guardian" };

describe("resolveBirth", () => {
  it("keeps a typed date, and turns an age into an estimated date", () => {
    expect(resolveBirth(born("1986-12-14"), TODAY)).toEqual({ birthDate: "1986-12-14", estimated: false });
    expect(resolveBirth({ kind: "AGE", years: 34, months: 0, days: 0 }, TODAY)).toEqual({ birthDate: "1992-12-13", estimated: true });
    expect(resolveBirth({ kind: "AGE", years: 0, months: 1, days: 0 }, "2026-03-31")).toEqual({ birthDate: "2026-02-28", estimated: true });
  });

  it("refuses unparsed input", () => {
    expect(() => resolveBirth({ kind: "AGE", years: 1 }, "13/12/2026")).toThrow(TypeError);
    expect(() => resolveBirth(born("1990-02-30"), TODAY)).toThrow(TypeError);
    expect(() => resolveBirth({ kind: "GUESS" }, TODAY)).toThrow(TypeError);
    expect(() => resolveBirth(undefined, TODAY)).toThrow(TypeError);
  });
});

describe("registrationRuleErrors", () => {
  it("passes an adult with no relative", () => {
    expect(registrationRuleErrors(patient(born("1986-12-14")), TODAY)).toEqual([]);
    expect(registrationRuleErrors(patient({ kind: "AGE", years: 40, months: 0, days: 0 }), TODAY)).toEqual([]);
  });

  it("refuses a date of birth in the future, but allows today", () => {
    expect(registrationRuleErrors(patient(born(addDays(TODAY, 1))), TODAY)).toEqual([
      { field: "birth.date", message: "Date of birth cannot be in the future" },
    ]);
    expect(registrationRuleErrors(patient(born(TODAY), { relation: "MOTHER", name: "Sita Devi" }), TODAY)).toEqual([]);
  });

  it("refuses an age over 120 years", () => {
    expect(registrationRuleErrors(patient(born(addYears(TODAY, -121))), TODAY)).toEqual([
      { field: "birth.date", message: "Check the date of birth: the age would be over 120 years" },
    ]);
    expect(registrationRuleErrors(patient(born(addDays(addYears(TODAY, -121), 1))), TODAY)).toEqual([]);
    expect(registrationRuleErrors(patient({ kind: "AGE", years: 120, months: 11, days: 30 }), TODAY)).toEqual([]);
  });

  it("needs a parent or guardian for a child under 18", () => {
    const seventeen = born(addDays(addYears(TODAY, -18), 1));
    expect(registrationRuleErrors(patient(seventeen), TODAY)).toEqual([CHILD_RULE]);
    expect(registrationRuleErrors(patient({ kind: "AGE", years: 17, months: 11, days: 0 }), TODAY)).toEqual([CHILD_RULE]);
    for (const relation of ["HUSBAND", "WIFE"]) {
      expect(registrationRuleErrors(patient(seventeen, { relation, name: "Ramesh Kumar" }), TODAY), relation).toEqual([CHILD_RULE]);
    }
    for (const relation of GUARDIAN_RELATIONS) {
      expect(registrationRuleErrors(patient(seventeen, { relation, name: "Ramesh Kumar" }), TODAY), relation).toEqual([]);
    }
  });

  it("treats 18 years exactly as an adult", () => {
    expect(registrationRuleErrors(patient(born(addYears(TODAY, -18))), TODAY)).toEqual([]);
    expect(registrationRuleErrors(patient({ kind: "AGE", years: 18, months: 0, days: 0 }), TODAY)).toEqual([]);
    // Born 29 Feb: 18 on 28 Feb of a non-leap year.
    expect(registrationRuleErrors(patient(born("2008-02-29")), "2026-02-28")).toEqual([]);
    expect(registrationRuleErrors(patient(born("2008-02-29")), "2026-02-27")).toEqual([CHILD_RULE]);
  });

  it("names the age field when an age was entered", () => {
    expect(registrationRuleErrors(patient({ kind: "AGE", years: 5, months: 0, days: 0 }), TODAY)).toEqual([CHILD_RULE]);
    expect(registrationRuleErrors(patient({ kind: "AGE", years: 0, months: 0, days: 3 }), TODAY)).toEqual([CHILD_RULE]);
  });
});

describe("ageText", () => {
  it("years from 5, years and months below 5, then months, then days", () => {
    expect(ageText("1986-12-13", TODAY)).toBe("40 y");
    expect(ageText("2021-12-13", TODAY)).toBe("5 y");
    expect(ageText("2022-12-14", TODAY)).toBe("3 y 11 m");
    expect(ageText("2025-12-13", TODAY)).toBe("1 y");
    expect(ageText("2025-08-01", TODAY)).toBe("1 y 4 m");
    expect(ageText("2026-04-13", TODAY)).toBe("8 m");
    expect(ageText("2026-12-01", TODAY)).toBe("12 d");
    expect(ageText(TODAY, TODAY)).toBe("0 d");
  });

  it("marks an estimated birth date with ~", () => {
    expect(ageText("1986-12-13", TODAY, { estimated: true })).toBe("~40 y");
  });

  it("never throws: a bad or future date gives an empty text", () => {
    for (const bad of [null, undefined, "", "2026-02-30", addDays(TODAY, 1), 19861213]) expect(ageText(bad, TODAY), String(bad)).toBe("");
    expect(ageText("1986-12-13", "today")).toBe("");
  });
});
