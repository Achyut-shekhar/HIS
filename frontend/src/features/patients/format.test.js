import { describe, expect, it } from "vitest";
import { RELATIONS, PATIENT_SEX } from "@his/shared/contracts/patients";
import { formatAge, formatAgeSex, formatDate, formatMobile, maskMobile, relationLabel, relationLine, toDayMonthYear } from "./format.js";

const TODAY = "2026-12-13";
const DOT = String.fromCodePoint(0xb7);
const BULLETS = String.fromCodePoint(0x2022).repeat(6);

describe("formatAge", () => {
  it.each([
    ["1992-12-13", true, "~34 y"],
    ["1992-12-14", false, "33 y"],
    ["2025-08-13", false, "1 y 4 m"],
    ["2025-12-13", false, "1 y"],
    ["2022-01-01", false, "4 y 11 m"],
    ["2021-12-13", false, "5 y"],
    ["2026-04-13", false, "8 m"],
    ["2026-12-01", false, "12 d"],
    ["2026-12-13", false, "0 d"],
    ["2026-04-13", true, "~8 m"],
  ])("born %s (estimated %s) is %s", (birth, estimated, expected) => {
    expect(formatAge(birth, TODAY, { estimated })).toBe(expected);
  });

  it("never throws on a screen: missing, malformed or future dates give ''", () => {
    for (const bad of [null, undefined, "", "1990-02-31", "12/05/1990", "2026-12-14", 42]) {
      expect(formatAge(bad, TODAY)).toBe("");
    }
  });

  it("formatAgeSex joins the age and the sex letter", () => {
    expect(formatAgeSex({ birthDate: "1992-12-13", birthDateEstimated: true, sex: "FEMALE" }, TODAY)).toBe(`~34 y ${DOT} F`);
    expect(formatAgeSex({ birthDate: "2026-12-01", birthDateEstimated: false, sex: "OTHER" }, TODAY)).toBe(`12 d ${DOT} O`);
  });
});

describe("relationLabel", () => {
  const expected = {
    FATHER: { MALE: "S/o", FEMALE: "D/o", OTHER: "C/o" },
    MOTHER: { MALE: "S/o", FEMALE: "D/o", OTHER: "C/o" },
    HUSBAND: { MALE: "C/o", FEMALE: "W/o", OTHER: "C/o" },
    WIFE: { MALE: "H/o", FEMALE: "C/o", OTHER: "C/o" },
    GUARDIAN: { MALE: "C/o", FEMALE: "C/o", OTHER: "C/o" },
  };

  it("covers every relation and sex", () => {
    expect(Object.keys(expected).sort()).toEqual([...RELATIONS].sort());
    for (const relation of RELATIONS) {
      for (const sex of PATIENT_SEX) expect(relationLabel(sex, relation), `${relation} ${sex}`).toBe(expected[relation][sex]);
    }
  });

  it("sex OTHER with FATHER or MOTHER shows C/o, and an unchosen sex never shows a gendered word", () => {
    expect(relationLabel("OTHER", "FATHER")).toBe("C/o");
    expect(relationLabel("", "MOTHER")).toBe("C/o");
    expect(relationLabel("", "HUSBAND")).toBe("C/o");
  });

  it("an unknown relation has no label", () => {
    expect(relationLabel("MALE", "UNCLE")).toBe("");
    expect(relationLabel("MALE", "")).toBe("");
  });

  it("relationLine writes the whole line", () => {
    expect(relationLine("FEMALE", { relation: "HUSBAND", name: "Ramesh Kumar" })).toBe("W/o Ramesh Kumar");
    expect(relationLine("MALE", null)).toBe("");
  });
});

describe("maskMobile", () => {
  it("shows only the last 4 digits, from a full number or the last 4", () => {
    expect(maskMobile("9876543210")).toBe(`${BULLETS}3210`);
    expect(maskMobile("3210")).toBe(`${BULLETS}3210`);
  });

  it("shows nothing without a number", () => {
    for (const v of [null, undefined, "", "12", 9876543210]) expect(maskMobile(v)).toBe("");
  });
});

describe("dates and numbers", () => {
  it("formatDate, toDayMonthYear and formatMobile", () => {
    expect(formatDate("1990-05-12")).toBe("12 May 1990");
    expect(formatDate("1990-02-31")).toBe("");
    expect(toDayMonthYear("1990-05-12")).toBe("12/05/1990");
    expect(formatMobile("9876543210")).toBe("98765 43210");
    expect(formatMobile(null)).toBe("");
  });
});
