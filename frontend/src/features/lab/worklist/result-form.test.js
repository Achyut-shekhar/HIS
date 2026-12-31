import { describe, expect, it } from "vitest";
import { emptyCodes, formProblems, initialValues, isDirty, resultValues, valueProblem } from "./result-form.js";

const HB = { code: "HB", kind: "NUMERIC", value: null };
const TLC = { code: "TLC", kind: "NUMERIC", value: "7.2" };
const FILM = { code: "FILM", kind: "TEXT", value: null };
const PARAMS = [HB, TLC, FILM];

describe("result form", () => {
  it("starts from what the test holds", () => {
    expect(initialValues(PARAMS)).toEqual({ HB: "", TLC: "7.2", FILM: "" });
  });

  it("sends only typed values, as tidied strings, in display order", () => {
    expect(resultValues(PARAMS, { HB: " 13.5 ", TLC: "7.2", FILM: "  normal   film " })).toEqual([
      { parameter: "HB", value: "13.5" },
      { parameter: "TLC", value: "7.2" },
      { parameter: "FILM", value: "normal film" },
    ]);
    expect(resultValues(PARAMS, { HB: "", TLC: "7.2", FILM: "" })).toEqual([{ parameter: "TLC", value: "7.2" }]);
  });

  it("catches a letter in a number, and too many decimals, but not text in a text parameter", () => {
    expect(valueProblem(HB, "13.5")).toBeNull();
    expect(valueProblem(HB, "")).toBeNull();
    expect(valueProblem(HB, "abc")).toMatch(/Enter a number/);
    expect(valueProblem(HB, "1,5")).toMatch(/Enter a number/);
    expect(valueProblem(HB, "1.23456")).toMatch(/Enter a number/);
    expect(valueProblem({ ...HB, decimals: 1 }, "13.55")).toMatch(/at most 1 decimal place/);
    expect(valueProblem({ ...HB, decimals: 1 }, "13.5")).toBeNull();
    expect(valueProblem(FILM, "Normal 12")).toBeNull();
    expect(valueProblem(FILM, "x".repeat(201))).toMatch(/at most 200/);
    expect(formProblems(PARAMS, { HB: "x", TLC: "7", FILM: "" })).toEqual({ HB: expect.any(String) });
  });

  it("knows when something changed and what is still empty", () => {
    expect(isDirty(PARAMS, initialValues(PARAMS))).toBe(false);
    expect(isDirty(PARAMS, { ...initialValues(PARAMS), HB: "12" })).toBe(true);
    expect(emptyCodes(PARAMS, { HB: "", TLC: "7.2", FILM: " " })).toEqual(["HB", "FILM"]);
  });
});
