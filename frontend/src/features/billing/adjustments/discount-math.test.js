import { describe, expect, it } from "vitest";
import { percentOfPaise, readPercent } from "./discount-math.js";

describe("discount math", () => {
  it("takes a whole percent of a line, rounding down", () => {
    expect(percentOfPaise(50000, 10)).toBe(5000);
    expect(percentOfPaise(33333, 10)).toBe(3333);
    expect(percentOfPaise(50000, 100)).toBe(50000);
    expect(percentOfPaise(1, 50)).toBe(0);
  });
  it("refuses what is not whole paise or a percent of 1 to 100", () => {
    expect(percentOfPaise(0, 10)).toBeNull();
    expect(percentOfPaise(1.5, 10)).toBeNull();
    expect(percentOfPaise(500, 101)).toBeNull();
    expect(percentOfPaise(500, 0)).toBeNull();
  });
  it("reads a typed percent in plain digits only", () => {
    expect(readPercent(" 25 ")).toBe(25);
    expect(readPercent("100")).toBe(100);
    for (const bad of ["", "0", "101", "2.5", "-5", "1e1", "abc", null]) expect(readPercent(bad)).toBeNull();
  });
});
