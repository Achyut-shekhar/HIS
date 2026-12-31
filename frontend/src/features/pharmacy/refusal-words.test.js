import { describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { medicationRefusalText as inpatientWords } from "../inpatient/words.js";
import { medicationRefusalText as pharmacyWords } from "./words.js";

const err = (code, problem = {}) => Object.assign(new Error("x"), { name: "ApiError", code, problem });

describe("invalid_state words by cause (F8)", () => {
  it("a dose closed as missed too early says its shift has not ended", () => {
    expect(inpatientWords(err(PROBLEM.INVALID_STATE, { status: "NOT_MISSED" }))).toMatch(/only after its shift has ended/);
  });
  it("a cancel of a returned label says so; other invalid states keep the generic words", () => {
    expect(pharmacyWords(err(PROBLEM.INVALID_STATE, { status: "RETURNED" }))).toMatch(/returned from this label/);
    expect(pharmacyWords(err(PROBLEM.INVALID_STATE, { status: "DISPENSED" }))).toMatch(/another screen/);
  });
});
