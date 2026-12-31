// The OPD screens' words: every fee status the API sends has words, so none
// is ever shown as "Unknown".
import { describe, expect, it } from "vitest";
import { FEE_STATUSES, VISIT_STATUSES } from "@his/shared/contracts/opd";
import { FEE_STATUS_WORDS, feeStatusWords, VISIT_STATUS_WORDS } from "./words.js";

describe("OPD words", () => {
  it("has words for every fee status (FEE_STATUSES), and nothing else", () => {
    expect(Object.keys(FEE_STATUS_WORDS).sort()).toEqual([...FEE_STATUSES].sort());
    expect(feeStatusWords("CANCELLED")).toBe("Cancelled: no fee to collect");
  });

  it("has words for every visit status (VISIT_STATUSES), and nothing else", () => {
    expect(Object.keys(VISIT_STATUS_WORDS).sort()).toEqual([...VISIT_STATUSES].sort());
  });
});

describe("allergy review words", () => {
  it("says allergies_not_recorded in plain words", async () => {
    const { clinicalRefusalText } = await import("./words.js");
    expect(clinicalRefusalText({ code: "allergies_not_recorded" }, "review")).toMatch(/No known allergies/);
  });

  it("says already_dispensed (cancelling a dispensed prescription) in plain words", async () => {
    const { prescriptionRefusalText } = await import("./words.js");
    expect(prescriptionRefusalText({ code: "already_dispensed" })).toMatch(/Ask the pharmacist to cancel the dispense/);
  });
});

describe("non_formulary_not_approved on the prescription screen (ST-A9)", () => {
  it("names the request button, not the server title", async () => {
    const { prescriptionRefusalText } = await import("./words.js");
    expect(prescriptionRefusalText({ code: "non_formulary_not_approved", title: "SERVER TITLE" })).toMatch(/Request non-formulary medicine/);
  });
});
