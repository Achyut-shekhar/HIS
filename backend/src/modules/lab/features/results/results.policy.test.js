import { describe, expect, it } from "vitest";
import { evaluateValues, firstCritical, missingParameters, statusWord, testStatus } from "./results.policy.js";

const adult = (low, high, sex = "ANY") => ({ sex, ageMinDays: 6575, ageMaxDays: null, low, high });
const definition = {
  parameters: [
    { id: "p1", code: "HB", name: "Haemoglobin", kind: "NUMERIC", decimals: 1, position: 1 },
    { id: "p2", code: "NOTE", name: "Note", kind: "TEXT", decimals: 0, position: 2 },
  ],
  ranges: new Map([["p1", [adult("13.0", "17.0", "MALE"), adult("12.0", "15.5", "FEMALE")]]]),
  rules: new Map([["p1", { critical: { low: "7.0", high: "20.0" }, delta: { kind: "ABSOLUTE", threshold: "2.0", windowDays: 30 } }]]),
};
const base = { definition, sex: "MALE", ageDays: 9000, previous: new Map(), today: "2026-12-17" };

describe("evaluateValues", () => {
  it("flags against the patient's sex-and-age range, critical limits first", () => {
    const r = evaluateValues({ ...base, entered: [{ parameter: "HB", value: "12.5" }] });
    expect(r.invalid).toEqual([]);
    expect(r.rows[0]).toMatchObject({ code: "HB", flag: "LOW", rangeLow: "13.0", rangeHigh: "17.0" });
    expect(evaluateValues({ ...base, sex: "FEMALE", entered: [{ parameter: "HB", value: "12.5" }] }).rows[0].flag).toBe("NORMAL");
    expect(evaluateValues({ ...base, entered: [{ parameter: "HB", value: "6.9" }] }).rows[0].flag).toBe("CRITICAL_LOW");
  });

  it("gives No range for a child, and no flag for a text value", () => {
    expect(evaluateValues({ ...base, ageDays: 1000, entered: [{ parameter: "HB", value: "11.0" }] }).rows[0].flag).toBe("NO_RANGE");
    expect(evaluateValues({ ...base, entered: [{ parameter: "NOTE", value: "Hazy" }] }).rows[0]).toMatchObject({ flag: null, valueNum: null, delta: false });
  });

  it("refuses an unknown parameter, text for a number, and more decimals than the parameter takes", () => {
    const r = evaluateValues({ ...base, entered: [{ parameter: "XX", value: "1" }, { parameter: "HB", value: "abc" }, { parameter: "HB", value: "12.55" }] });
    expect(r.invalid).toEqual(["XX", "HB", "HB"]);
    expect(r.rows).toEqual([]);
  });

  it("checks a delta only inside the window of the last released value", () => {
    const previous = new Map([["p1", { value: "15.0", on: "2026-12-10" }]]);
    const inside = evaluateValues({ ...base, previous, entered: [{ parameter: "HB", value: "12.5" }] }).rows[0];
    expect(inside).toMatchObject({ delta: true, previousValue: "15.0", previousAt: "2026-12-10" });
    expect(evaluateValues({ ...base, previous, entered: [{ parameter: "HB", value: "14.0" }] }).rows[0].delta).toBe(false);
    const old = new Map([["p1", { value: "15.0", on: "2026-11-16" }]]); // 31 days
    expect(evaluateValues({ ...base, previous: old, entered: [{ parameter: "HB", value: "12.5" }] }).rows[0].delta).toBe(false);
    const edge = new Map([["p1", { value: "15.0", on: "2026-11-17" }]]); // 30 days
    expect(evaluateValues({ ...base, previous: edge, entered: [{ parameter: "HB", value: "12.5" }] }).rows[0].delta).toBe(true);
  });
});

describe("missingParameters and firstCritical", () => {
  it("lists what has no value, in order, and the first critical value", () => {
    expect(missingParameters(definition, [{ parameterId: "p2" }])).toEqual(["HB"]);
    expect(missingParameters(definition, [{ parameterId: "p1" }, { parameterId: "p2" }])).toEqual([]);
    expect(firstCritical(definition, [{ parameterId: "p1", flag: "HIGH", valueText: "18" }])).toBeNull();
    expect(firstCritical(definition, [{ parameterId: "p1", flag: "CRITICAL_HIGH", valueText: "21" }])).toMatchObject({ code: "HB", name: "Haemoglobin", flag: "CRITICAL_HIGH", valueText: "21" });
  });
});

describe("the doctor's words", () => {
  const item = { status: "ORDERED", ready: true };
  const sample = (status) => ({ status });
  it("follows the item, then the newest sample, then the result", () => {
    expect(statusWord({ status: "CANCELLED", ready: true }, null, null)).toBe("CANCELLED");
    expect(statusWord({ ...item, ready: false }, null, null)).toBe("WAITING_FOR_PAYMENT");
    expect(statusWord(item, null, null)).toBe("WAITING_FOR_COLLECTION");
    expect(statusWord(item, sample("COLLECTED"), null)).toBe("COLLECTED");
    expect(statusWord(item, sample("RECEIVED"), null)).toBe("IN_THE_LAB");
    expect(statusWord(item, sample("REJECTED"), null)).toBe("SAMPLE_REJECTED");
    expect(statusWord(item, sample("RECEIVED"), { status: "VERIFIED", reportVersion: 0 })).toBe("IN_THE_LAB");
    expect(statusWord(item, sample("RECEIVED"), { status: "RELEASED", reportVersion: 1 })).toBe("RESULT_READY");
    expect(statusWord(item, sample("RECEIVED"), { status: "RELEASED", reportVersion: 2 })).toBe("AMENDED");
  });
  it("shows the result's status when there is one, else the sample's", () => {
    expect(testStatus({ status: "RECEIVED" }, null)).toBe("RECEIVED");
    expect(testStatus({ status: "RECEIVED" }, { status: "RESULTED" })).toBe("RESULTED");
  });
});
