import { describe, expect, it } from "vitest";
import {
  allergyMatches,
  checkDose,
  dailyDoseMilli,
  DOSE_UNITS,
  DOSES_A_DAY,
  FREQUENCIES,
  fromMilli,
  lineProblems,
  ROUTES,
  toMilli,
} from "./prescription-rules.js";

// Synthetic values only.
const amoxicillin = { name: "Amoxicillin", allergyTerms: ["amoxicillin", "penicillin", "beta-lactam"] };
const rule = { minSingle: 250, maxSingle: 1000, maxDaily: 3000 };

describe("lists", () => {
  it("are frozen and every frequency has a doses-a-day entry", () => {
    for (const l of [FREQUENCIES, DOSE_UNITS, ROUTES, DOSES_A_DAY]) expect(Object.isFrozen(l)).toBe(true);
    expect(Object.keys(DOSES_A_DAY)).toEqual(FREQUENCIES);
    expect(DOSES_A_DAY).toEqual({ OD: 1, BD: 2, TDS: 3, QID: 4, HS: 1, SOS: null, STAT: 1 });
  });
});

describe("toMilli", () => {
  it("reads numbers and decimal strings as whole thousandths", () => {
    expect(toMilli(0.1)).toBe(100);
    expect(toMilli(0.3)).toBe(300);
    expect(toMilli(1.234)).toBe(1234);
    expect(toMilli("500")).toBe(500000);
    expect(toMilli("2.50")).toBe(2500);
    expect(toMilli("0.005")).toBe(5);
    expect(fromMilli(1500)).toBe(1.5);
  });
  it("refuses more than three places and anything else", () => {
    for (const v of [0.0001, "1.2345", "abc", "", -1, NaN, Infinity, null, undefined, {}, "1e3", "-2", "1,5"]) expect(toMilli(v), String(v)).toBeNull();
  });
});

describe("allergyMatches", () => {
  it("matches a term inside the substance or the substance inside a term, in any case", () => {
    expect(allergyMatches(amoxicillin, [{ substance: "Penicillin" }])).toEqual(["Penicillin"]);
    expect(allergyMatches(amoxicillin, [{ substance: "PENICILLIN G allergy" }])).toEqual(["PENICILLIN G allergy"]);
    expect(allergyMatches(amoxicillin, [{ substance: "beta" }])).toEqual(["beta"]); // exactly 4 letters, inside "beta-lactam"
  });
  it("needs at least 4 letters in the contained text", () => {
    expect(allergyMatches(amoxicillin, [{ substance: "pen" }])).toEqual([]);
    expect(allergyMatches(amoxicillin, [{ substance: "amox" }])).toEqual(["amox"]);
    expect(allergyMatches({ name: "Ibuprofen", allergyTerms: ["nsaid"] }, [{ substance: "ib" }])).toEqual([]);
  });
  it("gives no match for an empty list or an unrelated allergy", () => {
    expect(allergyMatches(amoxicillin, [])).toEqual([]);
    expect(allergyMatches(amoxicillin, [{ substance: "Peanuts" }, { substance: "Latex" }])).toEqual([]);
    expect(allergyMatches({ name: "Paracetamol", allergyTerms: [] }, [{ substance: "Penicillin" }])).toEqual([]);
  });
  it("lists each matching substance once", () => {
    expect(allergyMatches(amoxicillin, [{ substance: "Penicillin" }, { substance: "Penicillin" }, { substance: "Amoxicillin rash" }])).toEqual(["Penicillin", "Amoxicillin rash"]);
  });
});

describe("dailyDoseMilli", () => {
  it("multiplies by doses a day; STAT is one dose; SOS has none", () => {
    expect(dailyDoseMilli(500000, "TDS")).toBe(1500000);
    expect(dailyDoseMilli(500000, "QID")).toBe(2000000);
    expect(dailyDoseMilli(500000, "STAT")).toBe(500000);
    expect(dailyDoseMilli(500000, "SOS")).toBeNull();
  });
});

describe("checkDose", () => {
  it("is IN_RANGE at both edges of the single dose and at the daily maximum", () => {
    expect(checkDose({ dose: 250, frequency: "TDS", rule, adult: true })).toEqual({ result: "IN_RANGE", dailyDose: 750 });
    expect(checkDose({ dose: 1000, frequency: "TDS", rule, adult: true })).toEqual({ result: "IN_RANGE", dailyDose: 3000 });
  });
  it("is OUT_OF_RANGE just past either single edge or the daily maximum", () => {
    expect(checkDose({ dose: 249.999, frequency: "OD", rule, adult: true }).result).toBe("OUT_OF_RANGE");
    expect(checkDose({ dose: 1000.001, frequency: "OD", rule, adult: true }).result).toBe("OUT_OF_RANGE");
    expect(checkDose({ dose: 1000, frequency: "QID", rule, adult: true })).toEqual({ result: "OUT_OF_RANGE", dailyDose: 4000 });
  });
  it("checks only the single dose for SOS and treats STAT as one dose", () => {
    expect(checkDose({ dose: 1000, frequency: "SOS", rule, adult: true })).toEqual({ result: "IN_RANGE", dailyDose: null });
    expect(checkDose({ dose: 1200, frequency: "SOS", rule, adult: true }).result).toBe("OUT_OF_RANGE");
    expect(checkDose({ dose: 1000, frequency: "STAT", rule, adult: true })).toEqual({ result: "IN_RANGE", dailyDose: 1000 });
  });
  it("gives NO_RULE with no rule and for a child, never IN_RANGE", () => {
    expect(checkDose({ dose: 500, frequency: "TDS", rule: null, adult: true })).toEqual({ result: "NO_RULE", dailyDose: 1500 });
    expect(checkDose({ dose: 500, frequency: "TDS", rule, adult: false })).toEqual({ result: "NO_RULE", dailyDose: 1500 });
    expect(checkDose({ dose: 500, frequency: "SOS", rule: null, adult: false })).toEqual({ result: "NO_RULE", dailyDose: null });
  });
  it("reads rule limits given as decimal strings, as the database returns them", () => {
    expect(checkDose({ dose: 0.5, frequency: "BD", rule: { minSingle: "0.250", maxSingle: "0.500", maxDaily: "1.000" }, adult: true }).result).toBe("IN_RANGE");
  });
  it("throws on a dose or limit it cannot read", () => {
    expect(() => checkDose({ dose: 0.0001, frequency: "OD", rule, adult: true })).toThrow(TypeError);
    expect(() => checkDose({ dose: 1, frequency: "OD", rule: { ...rule, maxDaily: "x" }, adult: true })).toThrow(TypeError);
  });
});

describe("lineProblems", () => {
  const ok = { allergy: { match: false }, dose: { result: "IN_RANGE" }, duplicate: null };
  it("has none for a clean line and for NO_RULE", () => {
    expect(lineProblems(ok, {})).toEqual([]);
    expect(lineProblems({ ...ok, dose: { result: "NO_RULE" } }, {})).toEqual([]);
  });
  it("asks for the reasons, and a duplicate always stops", () => {
    const bad = { allergy: { match: true }, dose: { result: "OUT_OF_RANGE" }, duplicate: { generic: "X", where: "THIS_PRESCRIPTION" } };
    expect(lineProblems(bad, {}).map((p) => p.code)).toEqual(["duplicate", "allergy_reason_required", "dose_reason_required"]);
    expect(lineProblems({ ...bad, duplicate: null }, { allergyOverrideReason: "a", doseOverrideReason: "b" })).toEqual([]);
    expect(lineProblems({ ...bad }, { allergyOverrideReason: "a", doseOverrideReason: "b" }).map((p) => p.code)).toEqual(["duplicate"]);
  });
});
