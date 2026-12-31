import { describe, expect, it } from "vitest";
import { changeTenths, formatChange } from "./change-percent.js";

describe("change percent", () => {
  it.each([
    [100000, 125050, 251, "+25.1%"], // 25.05 rounds half up
    [100000, 50000, -500, "-50.0%"],
    [100000, 100000, 0, "0.0%"],
    [30000, 10000, -667, "-66.7%"],
    [3, 4, 333, "+33.3%"],
    [1, 1_000_000_000, 999999999000, "+99999999900.0%"],
    [200, 201, 5, "+0.5%"], // exactly half: away from zero
    [200, 199, -5, "-0.5%"],
  ])("%i -> %i paise is %i tenths (%s)", (from, to, tenths, text) => {
    expect(changeTenths(from, to)).toBe(tenths);
    expect(formatChange(tenths)).toBe(text);
  });

  it("is exact where floats are not: 0.1 + 0.2 style amounts", () => {
    // 10 -> 13 paise is +30%: (13 - 10) / 10 * 100 in floats gives 30.000000000000004.
    expect(changeTenths(10, 13)).toBe(300);
    expect(changeTenths(Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER)).toBe(0);
  });

  it("has no percentage without an old price, from 0, or without a new one", () => {
    expect(changeTenths(null, 100)).toBeNull();
    expect(changeTenths(0, 100)).toBeNull();
    expect(changeTenths(100, null)).toBeNull();
    expect(changeTenths(100.5, 200)).toBeNull();
    expect(formatChange(null)).toBe("");
  });
});
