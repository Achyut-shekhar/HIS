import { describe, expect, it } from "vitest";
import { decimal, decodeOffset, encodeOffset, holdsAny, LAB_PAGE, pageOf, patientBrief, person, rangeView } from "./lab-common.js";

describe("lab-common", () => {
  it("reads database numerics as decimal strings", () => {
    expect(decimal("13.0000")).toBe("13");
    expect(decimal("4.5000")).toBe("4.5");
    expect(decimal("-0.2500")).toBe("-0.25");
    expect(decimal(null)).toBeNull();
  });
  it("words a range", () => {
    expect(rangeView({ low: "13.0000", high: "17.0000" })).toEqual({ low: "13", high: "17", text: "13 to 17" });
    expect(rangeView({ low: "150000.0000", high: null })).toEqual({ low: "150000", high: null, text: "at least 150000" });
    expect(rangeView({ low: null, high: "5.6000" }).text).toBe("up to 5.6");
    expect(rangeView(null)).toBeNull();
  });
  it("names a person only when there is a name", () => {
    expect(person("s1", "Kiran Mamgain")).toEqual({ staffId: "s1", fullName: "Kiran Mamgain" });
    expect(person(null, null)).toBeNull();
  });
  it("shows the patient with an age and whether it is estimated", () => {
    const row = { patientId: "p", uhid: "U1", patientName: "A B", sex: "FEMALE", birthDate: "2000-01-01", birthDateEstimated: true };
    expect(patientBrief(row, "2026-12-17")).toMatchObject({ id: "p", uhid: "U1", ageEstimated: true, ageText: "~26 y" });
  });
  it("pages by offset and refuses a cursor it did not make", () => {
    expect(decodeOffset(undefined)).toBe(0);
    expect(decodeOffset(encodeOffset(100))).toBe(100);
    expect(() => decodeOffset("x1")).toThrow();
    expect(() => decodeOffset("o-5")).toThrow();
    const rows = Array.from({ length: LAB_PAGE + 1 }, (_, i) => i);
    expect(pageOf(rows, 0)).toEqual({ rows: rows.slice(0, LAB_PAGE), nextCursor: "o50" });
    expect(pageOf(rows.slice(0, 3), 50)).toEqual({ rows: [0, 1, 2], nextCursor: null });
  });
  it("tells a hospital-wide grant from a unit one", () => {
    const auth = { permissions: new Map([["lab.report.read", { all: true }], ["lab.status.read", { all: false }]]) };
    expect(holdsAny(auth, "lab.report.read")).toBe(true);
    expect(holdsAny(auth, "lab.status.read")).toBe(false);
    expect(holdsAny(auth, "x")).toBe(false);
  });
});
