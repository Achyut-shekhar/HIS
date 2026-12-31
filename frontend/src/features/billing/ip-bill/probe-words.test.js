import { describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { ipBillRefusalText } from "./words.js";
import { refundPayRefusalText } from "../words.js";
import { medicationRefusalText } from "../../inpatient/words.js";

const err = (code, problem = {}) => Object.assign(new Error("x"), { name: "ApiError", code, problem });

describe("slice 24 probe-fix refusals", () => {
  it("settlement refused while a discharge credit stands", () => {
    expect(ipBillRefusalText(err(PROBLEM.SETTLEMENT_NOT_ALLOWED, { reason: "CREDIT_LIVE" }))).toMatch(/discharge credit is proposed or approved/);
    expect(ipBillRefusalText(err(PROBLEM.SETTLEMENT_NOT_ALLOWED, {}))).toMatch(/cannot be taken now/);
  });
  it("refund pay refused on a bill that is not current", () => {
    expect(refundPayRefusalText(err(PROBLEM.BILL_NOT_CURRENT, { billId: "x" }))).toMatch(/made again/);
  });
  it("medicine return refused after the pharmacy cleared", () => {
    expect(medicationRefusalText(err(PROBLEM.INVALID_STATE, { reason: "PHARMACY_CLEARED" }))).toMatch(/undo its clearance/);
  });
});
