import { describe, expect, it } from "vitest";
import {
  bmiOf,
  bmiTenths,
  fahrenheitTenthsToCelsiusTenths,
  flagOf,
  isOutOfRange,
  rangesForAge,
  temperatureCTenthsOf,
  vitalFlags,
} from "./vitals.js";

const adult = [
  { measure: "PULSE", ageMinYears: 18, ageMaxYears: null, low: 60, high: 100 },
  { measure: "TEMPERATURE", ageMinYears: 18, ageMaxYears: null, low: 36.1, high: 37.2 },
  { measure: "BMI", ageMinYears: 18, ageMaxYears: null, low: 18.5, high: 24.9 },
];

describe("flags at the band edges", () => {
  it.each([
    ["PULSE", 59, "LOW"],
    ["PULSE", 60, "NORMAL"],
    ["PULSE", 100, "NORMAL"],
    ["PULSE", 101, "HIGH"],
    ["TEMPERATURE", 36, "LOW"],
    ["TEMPERATURE", 36.1, "NORMAL"],
    ["TEMPERATURE", 37.2, "NORMAL"],
    ["TEMPERATURE", 37.3, "HIGH"],
    ["BMI", 18.4, "LOW"],
    ["BMI", 24.9, "NORMAL"],
    ["BMI", 25, "HIGH"],
  ])("%s %s is %s", (measure, value, flag) => {
    const range = rangesForAge(adult, 40)[measure];
    expect(flagOf(measure, value, range)).toBe(flag);
  });

  it("18 gets a range, 17 gets none (NO_RANGE, never NORMAL), unknown age gets none", () => {
    expect(rangesForAge(adult, 18).PULSE).toEqual({ low: 60, high: 100 });
    expect(vitalFlags({ pulse: 72, temperatureC: 36.6 }, rangesForAge(adult, 17))).toEqual({ PULSE: "NO_RANGE", TEMPERATURE: "NO_RANGE" });
    expect(rangesForAge(adult, null)).toEqual({});
    expect(isOutOfRange({ PULSE: "NO_RANGE" })).toBe(false);
    expect(isOutOfRange({ PULSE: "NORMAL", SPO2: "LOW" })).toBe(true);
  });

  it("values not taken have no flag", () => {
    expect(vitalFlags({ pulse: 72 }, rangesForAge(adult, 30))).toEqual({ PULSE: "NORMAL" });
  });
});

describe("conversions", () => {
  it("Fahrenheit to Celsius tenths", () => {
    expect(fahrenheitTenthsToCelsiusTenths(986)).toBe(370);
    expect(fahrenheitTenthsToCelsiusTenths(1004)).toBe(380);
    expect(fahrenheitTenthsToCelsiusTenths(320)).toBe(0);
    expect(fahrenheitTenthsToCelsiusTenths(1010)).toBe(383);
    expect(temperatureCTenthsOf({ value: 101, unit: "F" })).toBe(383);
    expect(temperatureCTenthsOf({ value: 36.6, unit: "C" })).toBe(366);
    expect(() => temperatureCTenthsOf({ value: 36, unit: "K" })).toThrow();
  });

  it("BMI", () => {
    expect(bmiTenths(70_000, 1700)).toBe(242);
    expect(bmiOf(70, 170)).toBe(24.2);
    expect(bmiOf(70, null)).toBeNull();
    expect(bmiTenths(null, 1700)).toBeNull();
    expect(() => bmiTenths(0, 1700)).toThrow();
  });
});
