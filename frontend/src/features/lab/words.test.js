import { describe, expect, it } from "vitest";
import { LAB_STATUS_WORDS, REJECT_REASONS } from "@his/shared/lab-rules";
import { PROBLEM } from "@his/shared/problems";
import { collectionStateWords, containerWords, flagWords, isStale, labRefusalText, labStatusWords, minutesWords, rangeWords, refusedParameters, rejectReasonTitle } from "./words.js";

describe("lab words", () => {
  it("says a reference range, and 'No range' when there is none", () => {
    expect(rangeWords({ low: "12", high: "15.5", text: null })).toBe("12 to 15.5");
    expect(rangeWords({ low: null, high: "5", text: null })).toBe("up to 5");
    expect(rangeWords({ low: "4", high: null, text: null })).toBe("from 4");
    expect(rangeWords({ low: null, high: null, text: "Negative" })).toBe("Negative");
    expect(rangeWords(null)).toBe("No range");
    expect(flagWords("NO_RANGE")).toBe("No range");
    expect(flagWords(null)).toBe("");
  });

  it("says the collection states, a recollection with its reason", () => {
    expect(collectionStateWords({ state: "WAITING_FOR_PAYMENT" })).toBe("Waiting for payment");
    expect(collectionStateWords({ state: "RECOLLECT", recollectReason: "HAEMOLYSED" })).toBe("Recollect: haemolysed");
    expect(collectionStateWords({ state: "READY" })).toBe("Ready to collect");
    expect(containerWords("FLUORIDE")).toBe("Fluoride (grey)");
    expect(rejectReasonTitle("CLOTTED")).toBe("Clotted");
  });

  it("has words for every status the doctor's card can show, and for every reason", () => {
    for (const status of LAB_STATUS_WORDS) expect(labStatusWords({ status })).not.toBe("Unknown");
    for (const reason of REJECT_REASONS) expect(rejectReasonTitle(reason)).not.toBe("");
  });

  it("says ages in words", () => {
    expect(minutesWords(0)).toBe("just now");
    expect(minutesWords(1)).toBe("1 minute");
    expect(minutesWords(45)).toBe("45 minutes");
    expect(minutesWords(65)).toBe("1 h 5 min");
    expect(minutesWords(120)).toBe("2 hours");
    expect(minutesWords(3000)).toBe("2 days");
  });

  it("has words for each of the lab's refusals, never a raw code", () => {
    for (const code of [PROBLEM.NOT_PAID, PROBLEM.ID_NOT_CHECKED, PROBLEM.NOT_COLLECTABLE, PROBLEM.SAMPLE_NOT_FOUND, PROBLEM.ALREADY_RECEIVED, PROBLEM.SAMPLE_NOT_RECEIVED, PROBLEM.SAME_PERSON, PROBLEM.ALREADY_RELEASED, PROBLEM.NOT_VERIFIED, PROBLEM.RESULT_INCOMPLETE, PROBLEM.RESULT_INVALID, PROBLEM.RESULT_FROZEN, PROBLEM.CRITICAL_NEEDS_RECIPIENT, PROBLEM.CRITICAL_CLOSED, PROBLEM.NOT_ORDERING_DOCTOR]) {
      const text = labRefusalText({ name: "ApiError", code, message: code, status: 409 });
      expect(text).not.toBe(code);
      expect(text).toMatch(/\.$/);
    }
    expect(labRefusalText(null)).toBeNull();
  });

  it("reads the parameters a refusal names, and knows a stale row", () => {
    expect(refusedParameters({ problem: { parameters: ["HB", { parameter: "TLC" }] } })).toEqual(["HB", "TLC"]);
    expect(refusedParameters({})).toEqual([]);
    expect(isStale({ code: PROBLEM.CONFLICT })).toBe(true);
    expect(isStale({ code: PROBLEM.NOT_PAID })).toBe(false);
  });
  it("shows the server's own words for a 422, and the words for a cancelled or rejected sample", () => {
    const e422 = { code: PROBLEM.VALIDATION_FAILED, message: "x", errors: [{ field: "sampleNo", message: "Enter the sample number as printed, like SM-2627-000001" }] };
    expect(labRefusalText(e422)).toBe("Enter the sample number as printed, like SM-2627-000001");
    expect(labRefusalText({ code: PROBLEM.VALIDATION_FAILED, message: "x", errors: [] })).toBe("Check the form: something was refused.");
    expect(labRefusalText({ code: PROBLEM.ITEM_CANCELLED, message: "x" })).toMatch(/cancelled/);
    expect(labRefusalText({ code: PROBLEM.ALREADY_RECEIVED, message: "This sample was rejected" })).toMatch(/rejected/);
    expect(labRefusalText({ code: PROBLEM.ALREADY_RECEIVED, message: "Already" })).toBe("This sample was already received.");
  });
});
