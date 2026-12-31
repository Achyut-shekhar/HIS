import { describe, expect, it } from "vitest";
import { labSetupChangeRequest } from "@his/shared/contracts/masters";
import { blankParameter, blankRange, blankRule, definitionCreate, definitionUpdate, rangeRows, rangeSet, ruleRows } from "./setup-form.js";
import { bandText, limitsText, perParameter } from "./range-text.js";
import { labDefinition, LAB_SERVICE_ID } from "../../../shared/masters/test-fixtures.js";

const accepted = (change) => labSetupChangeRequest.safeParse({ note: null, change });

describe("definitionCreate", () => {
  const f = {
    container: "FLUORIDE",
    needsPathologist: true,
    parameters: [
      { ...blankParameter(), code: "glu", name: "Glucose", unit: "mg/dL", decimals: "0" },
      { ...blankParameter(), code: "stain", name: "Stain", kind: "TEXT" },
    ],
    ranges: [{ ...blankRange("GLU"), low: "70", high: "100" }, { ...blankRange("STAIN"), low: "1", high: "2" }],
    rules: [{ ...blankRule("GLU"), criticalLow: "40", criticalHigh: "500" }, blankRule("STAIN")],
  };
  it("builds what the contract accepts: whole numbers for ages, strings for limits, nulls for empty boxes", () => {
    const c = definitionCreate(LAB_SERVICE_ID, f);
    expect(c.ranges).toEqual([{ parameterCode: "GLU", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "70", high: "100" }]);
    expect(c.rules).toEqual([{ parameterCode: "GLU", criticalLow: "40", criticalHigh: "500", deltaKind: null, deltaThreshold: null, deltaWindowDays: null }]);
    expect(c.parameters[1]).toMatchObject({ code: "stain", kind: "TEXT", decimals: 0, unit: null });
    expect(accepted(c).success).toBe(true);
  });
  it("leaves out the ranges and limits of a text parameter, and an empty limits row", () => {
    const c = definitionCreate(LAB_SERVICE_ID, f);
    expect(c.ranges.some((r) => r.parameterCode === "STAIN")).toBe(false);
    expect(c.rules).toHaveLength(1);
  });
  it("sends a mistyped age as typed, never as null (null means no end)", () => {
    const c = definitionCreate(LAB_SERVICE_ID, { ...f, ranges: [{ ...blankRange("GLU"), ageMaxDays: "12x", low: "1", high: "2" }] });
    expect(c.ranges[0].ageMaxDays).toBe("12x");
    expect(accepted(c).success).toBe(false);
  });
});

describe("rangeSet and definitionUpdate", () => {
  const d = labDefinition();
  it("an untouched form re-sends the current set with its version (approve as they are)", () => {
    const c = rangeSet(d, 1, { ranges: rangeRows(d.currentSet.ranges), rules: ruleRows(d.currentSet.rules) });
    expect(c).toEqual({ op: "RANGE_SET", definitionId: d.id, baseVersion: 1, ranges: d.currentSet.ranges, rules: d.currentSet.rules });
    expect(accepted(c).success).toBe(true);
  });
  it("definitionUpdate carries only the flag", () => {
    expect(definitionUpdate(d, true)).toEqual({ op: "DEFINITION_UPDATE", definitionId: d.id, needsPathologist: true });
  });
});

describe("range words", () => {
  it("one line per band and per limits", () => {
    expect(bandText({ sex: "MALE", ageMinDays: 0, ageMaxDays: 365, low: "1.0", high: "5.0" })).toBe("Male, 0 to under 365 days: 1.0 to 5.0");
    expect(bandText({ sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: null, high: "5" })).toBe("Any, All ages: up to 5");
    expect(limitsText({ criticalLow: "2", criticalHigh: null, deltaKind: "PERCENT", deltaThreshold: "20", deltaWindowDays: 7 })).toBe("Critical low 2; delta check: 20 (Per cent change) within 7 days");
    expect(limitsText(undefined)).toBe("");
    const d = labDefinition();
    expect(perParameter(d.parameters, d.currentSet.ranges, d.currentSet.rules)[0]).toMatchObject({ code: "GLU", bands: ["Any, All ages: 70 to 100"], limits: "Critical low 40; critical high 500" });
  });
});
