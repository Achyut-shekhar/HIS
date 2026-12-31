// The billing screens' words for why a staff member may not carry a
// doctor-specific price: every reason the API gives has words.
import { describe, expect, it } from "vitest";
import { DOCTOR_INELIGIBLE_REASONS } from "@his/shared/contracts/billing";
import { DOCTOR_REASON_WORDS } from "./words.js";

describe("DOCTOR_REASON_WORDS", () => {
  it("has words for every reason (DOCTOR_INELIGIBLE_REASONS), and nothing else", () => {
    expect(Object.keys(DOCTOR_REASON_WORDS).sort()).toEqual([...DOCTOR_INELIGIBLE_REASONS].sort());
    expect(DOCTOR_REASON_WORDS.NO_CURRENT_REGISTRATION).toBe("has no current verified medical registration");
    for (const r of DOCTOR_INELIGIBLE_REASONS) expect(DOCTOR_REASON_WORDS[r]).not.toMatch(/_/);
  });
});
