import { describe, expect, it } from "vitest";
import { DRUG_ITEM_CODE_PATTERN, GSTIN_PATTERN, LAB_PARAMETER_CODE_PATTERN, formatMilli, mergeDoseRules, validateDoseRules, validateRangeSet } from "./masters-rules.js";

// Synthetic values only.
const codes = (errs) => errs.map((e) => `${e.path}:${e.code}`);
const G1 = "00000000-0000-4000-8000-000000000001";
const G2 = "00000000-0000-4000-8000-000000000002";
const rule = (o = {}) => ({ genericId: G1, route: "ORAL", doseUnit: "MG", minSingle: "250", maxSingle: "500", maxDaily: "2000", ...o });
const band = (o = {}) => ({ parameterCode: "HB", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "12", high: "16", ...o });
const prm = [{ code: "HB", kind: "NUMERIC" }, { code: "NOTE", kind: "TEXT" }];

describe("patterns", () => {
  it("GSTIN", () => {
    expect(GSTIN_PATTERN.test("05ABCDE1234F1Z5")).toBe(true);
    for (const bad of ["05ABCDE1234F1Z", "05abcde1234f1z5", "05ABCDE1234F0Z5", "05ABCDE1234F1X5", "05ABCDE1234F1Z5 ", " 05ABCDE1234F1Z5", ""]) expect(GSTIN_PATTERN.test(bad), bad).toBe(false);
  });
  it("drug item code", () => {
    for (const ok of ["AB", "PARA-500", "1A", "A".repeat(20)]) expect(DRUG_ITEM_CODE_PATTERN.test(ok), ok).toBe(true);
    for (const bad of ["A", "-AB", "ab", "A".repeat(21), "A B", "A_B", "A\n"]) expect(DRUG_ITEM_CODE_PATTERN.test(bad), bad).toBe(false);
  });
  it("lab parameter code", () => {
    expect(LAB_PARAMETER_CODE_PATTERN.test("HB_A1C")).toBe(true);
    for (const bad of ["1HB", "hb", "H-B", "", "A".repeat(31)]) expect(LAB_PARAMETER_CODE_PATTERN.test(bad), bad).toBe(false);
  });
});

describe("validateRangeSet", () => {
  it("accepts a clean set", () => {
    const set = { ranges: [band({ sex: "MALE", low: "13", high: "17" }), band({ sex: "FEMALE" }), band({ ageMaxDays: 30, ageMinDays: 0 }), band({ ageMinDays: 30 })], rules: [{ parameterCode: "HB", criticalLow: "7", criticalHigh: "20", deltaKind: "ABSOLUTE", deltaThreshold: "3", deltaWindowDays: 7 }] };
    expect(validateRangeSet(prm, set)).toEqual([]);
  });
  it("age bands: exclusive upper edge touches, overlap by one day is refused, per sex", () => {
    const ok = { ranges: [band({ ageMinDays: 0, ageMaxDays: 30 }), band({ ageMinDays: 30 })], rules: [] };
    expect(validateRangeSet(prm, ok)).toEqual([]);
    const overlap = { ranges: [band({ ageMinDays: 0, ageMaxDays: 31 }), band({ ageMinDays: 30 })], rules: [] };
    expect(codes(validateRangeSet(prm, overlap))).toEqual(["ranges[1].ageMinDays:bands_overlap"]);
    const open = { ranges: [band(), band({ ageMinDays: 5000 })], rules: [] };
    expect(codes(validateRangeSet(prm, open))).toEqual(["ranges[1].ageMinDays:bands_overlap"]);
    const sexes = { ranges: [band({ sex: "MALE" }), band({ sex: "FEMALE" }), band({ sex: "ANY" })], rules: [] };
    expect(validateRangeSet(prm, sexes)).toEqual([]);
    const same = { ranges: [band({ sex: "MALE" }), band({ sex: "MALE" })], rules: [] };
    expect(codes(validateRangeSet(prm, same))).toEqual(["ranges[1].ageMinDays:bands_overlap"]);
  });
  it("age values", () => {
    for (const r of [{ ageMinDays: -1 }, { ageMinDays: 10, ageMaxDays: 10 }, { ageMinDays: 10, ageMaxDays: 5 }, { ageMinDays: 1.5 }, { ageMinDays: 99999 }, { ageMinDays: "0" }]) {
      expect(codes(validateRangeSet(prm, { ranges: [band(r)], rules: [] })), JSON.stringify(r)).toEqual(["ranges[0].ageMinDays:age_invalid"]);
    }
  });
  it("limits: low <= high (equal is fine), one limit is enough, none is not", () => {
    expect(validateRangeSet(prm, { ranges: [band({ low: "5", high: "5" })], rules: [] })).toEqual([]);
    expect(validateRangeSet(prm, { ranges: [band({ low: null })], rules: [] })).toEqual([]);
    expect(validateRangeSet(prm, { ranges: [band({ high: null })], rules: [] })).toEqual([]);
    expect(codes(validateRangeSet(prm, { ranges: [band({ low: "5.0001", high: "5" })], rules: [] }))).toEqual(["ranges[0].high:low_above_high"]);
    expect(codes(validateRangeSet(prm, { ranges: [band({ low: null, high: null })], rules: [] }))).toEqual(["ranges[0].low:limits_missing"]);
  });
  it("decimals are strings with at most 4 places", () => {
    for (const v of ["1e3", "1.23456", "abc", " ", "0x10", "--1", 5, "1,5", "١٢"]) {
      expect(codes(validateRangeSet(prm, { ranges: [band({ low: v, high: null })], rules: [] })), String(v)).toContain("ranges[0].low:not_a_decimal");
    }
    expect(validateRangeSet(prm, { ranges: [band({ low: "-1.2345", high: "0" })], rules: [] })).toEqual([]);
  });
  it("critical limits: below low, above high, ordered, checked against every band", () => {
    const r = (o) => ({ ranges: [band({ ageMaxDays: 30, low: "14" , high: "20" }), band({ ageMinDays: 30 })], rules: [{ parameterCode: "HB", criticalLow: null, criticalHigh: null, deltaKind: null, deltaThreshold: null, deltaWindowDays: null, ...o }] });
    expect(validateRangeSet(prm, r({ criticalLow: "12", criticalHigh: "20" }))).toEqual([]); // equal edge allowed
    expect(codes(validateRangeSet(prm, r({ criticalLow: "12.0001" })))).toEqual(["rules[0].criticalLow:critical_low_above_low"]);
    expect(codes(validateRangeSet(prm, r({ criticalHigh: "15.9999" })))).toEqual(["rules[0].criticalHigh:critical_high_below_high"]);
    expect(codes(validateRangeSet(prm, r({ criticalLow: "30", criticalHigh: "30" })))).toContain("rules[0].criticalLow:critical_low_above_high");
    expect(validateRangeSet(prm, r({ criticalLow: "1" }))).toEqual([]); // only one set
  });
  it("delta: all three or none, threshold above 0, window 1..365", () => {
    const r = (o) => ({ ranges: [band()], rules: [{ parameterCode: "HB", criticalLow: null, criticalHigh: null, deltaKind: null, deltaThreshold: null, deltaWindowDays: null, ...o }] });
    expect(validateRangeSet(prm, r({ deltaKind: "PERCENT", deltaThreshold: "0.0001", deltaWindowDays: 365 }))).toEqual([]);
    for (const o of [{ deltaKind: "PERCENT" }, { deltaThreshold: "2" }, { deltaWindowDays: 3 }, { deltaKind: "PERCENT", deltaThreshold: "2" }]) expect(codes(validateRangeSet(prm, r(o))), JSON.stringify(o)).toEqual(["rules[0].deltaKind:delta_incomplete"]);
    for (const o of [{ deltaThreshold: "0" }, { deltaThreshold: "-1" }, { deltaWindowDays: 0 }, { deltaWindowDays: 366 }, { deltaWindowDays: 1.5 }, { deltaKind: "RELATIVE" }]) {
      expect(codes(validateRangeSet(prm, r({ deltaKind: "ABSOLUTE", deltaThreshold: "2", deltaWindowDays: 7, ...o }))), JSON.stringify(o)).toEqual(["rules[0].deltaThreshold:delta_invalid"]);
    }
  });
  it("parameters: unknown, text with limits, duplicate rule; shape-only when parameters is null", () => {
    expect(codes(validateRangeSet(prm, { ranges: [band({ parameterCode: "XX" })], rules: [] }))).toEqual(["ranges[0].parameterCode:unknown_parameter"]);
    expect(codes(validateRangeSet(prm, { ranges: [band({ parameterCode: "NOTE" })], rules: [] }))).toEqual(["ranges[0].parameterCode:text_parameter_has_limits"]);
    const dup = { parameterCode: "HB", criticalLow: "1", criticalHigh: null, deltaKind: null, deltaThreshold: null, deltaWindowDays: null };
    expect(codes(validateRangeSet(prm, { ranges: [band()], rules: [dup, dup] }))).toEqual(["rules[1].parameterCode:duplicate_rule"]);
    expect(validateRangeSet(null, { ranges: [band({ parameterCode: "XX" })], rules: [] })).toEqual([]);
    expect(validateRangeSet(prm, { ranges: [], rules: [] })).toEqual([]);
  });
});

describe("validateDoseRules", () => {
  it("accepts min <= max <= daily including edges", () => {
    expect(validateDoseRules([rule({ minSingle: "500", maxSingle: "500", maxDaily: "500" }), rule({ genericId: G2, minSingle: "0.001", maxSingle: "0.001", maxDaily: "0.002" })])).toEqual([]);
  });
  it("refuses zero, negatives, order and over-precise doses", () => {
    expect(codes(validateDoseRules([rule({ minSingle: "0" })]))).toEqual(["rules[0].minSingle:not_positive"]);
    expect(codes(validateDoseRules([rule({ minSingle: "501" })]))).toEqual(["rules[0].minSingle:min_above_max"]);
    expect(codes(validateDoseRules([rule({ maxDaily: "499.999" })]))).toEqual(["rules[0].maxSingle:max_above_daily"]);
    for (const v of ["-1", "1.0001", "1e2", "", "abc", 5, null]) expect(codes(validateDoseRules([rule({ maxSingle: v })])), String(v)).toContain("rules[0].maxSingle:not_a_dose");
  });
  it("one rule per generic, route and unit; unknown generics when asked", () => {
    expect(codes(validateDoseRules([rule(), rule()]))).toEqual(["rules[1].genericId:duplicate_key"]);
    expect(validateDoseRules([rule(), rule({ route: "IV" }), rule({ doseUnit: "G" })])).toEqual([]);
    expect(codes(validateDoseRules([rule({ genericId: G2 })], { knownGenericIds: new Set([G1]) }))).toEqual(["rules[0].genericId:unknown_generic"]);
  });
});

describe("mergeDoseRules", () => {
  const base = [rule({ minSingle: "250.000", maxSingle: "500.000", maxDaily: "2000.000" }), rule({ genericId: G2, minSingle: "1", maxSingle: "2", maxDaily: "4" })];
  it("returns the base rules, canonical and sorted, for no changes", () => {
    const out = mergeDoseRules([...base].reverse(), []);
    expect(out.errors).toEqual([]);
    expect(out.rules).toEqual([rule(), rule({ genericId: G2, minSingle: "1", maxSingle: "2", maxDaily: "4" })]);
  });
  it("sets, adds and removes", () => {
    const out = mergeDoseRules(base, [
      { op: "SET", ...rule({ maxSingle: "600", maxDaily: "2400" }) },
      { op: "SET", ...rule({ route: "IV", minSingle: "0.5", maxSingle: "1", maxDaily: "3" }) },
      { op: "REMOVE", genericId: G2, route: "ORAL", doseUnit: "MG" },
    ]);
    expect(out.errors).toEqual([]);
    expect(out.rules.map((r) => `${r.genericId.slice(-1)}|${r.route}|${r.maxSingle}|${r.maxDaily}`)).toEqual(["1|IV|1|3", "1|ORAL|600|2400"]);
  });
  it("reports a removal of nothing and a merged set that breaks the bands, without throwing", () => {
    const out = mergeDoseRules(base, [{ op: "REMOVE", genericId: G1, route: "IV", doseUnit: "MG" }, { op: "SET", ...rule({ maxSingle: "100" }) }]);
    expect(codes(out.errors)).toEqual(["changes[0]:not_in_set", "rules[0].minSingle:min_above_max"]);
  });
  it("does not change its inputs and is deterministic", () => {
    const copy = JSON.stringify(base);
    const a = mergeDoseRules(base, [{ op: "SET", ...rule({ maxSingle: "400" }) }]);
    expect(JSON.stringify(base)).toBe(copy);
    expect(mergeDoseRules(base, [{ op: "SET", ...rule({ maxSingle: "400" }) }])).toEqual(a);
  });
  it("formatMilli", () => {
    expect(formatMilli(500000)).toBe("500");
    expect(formatMilli(500)).toBe("0.5");
    expect(formatMilli(2250)).toBe("2.25");
    expect(formatMilli(1)).toBe("0.001");
    expect(formatMilli(10000)).toBe("10");
  });
});
