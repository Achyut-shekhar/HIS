import { describe, expect, it } from "vitest";
import { BOOKING_STATUSES, CONTRAST_CHECK_STATUSES, IMAGING_STATUS_WORDS, MODALITIES, TO_BOOK_STATES } from "@his/shared/contracts/radiology";
import { PROBLEM } from "@his/shared/problems";
import { bookingStatusWords, contrastWords, imagingStatusWords, isStale, modalityWords, radiologyRefusalText, sourceWords, toBookStateWords } from "./words.js";

const err = (code, extra = {}) => ({ name: "ApiError", code, message: code, status: 409, problem: {}, errors: [], ...extra });

describe("radiology words", () => {
  it("has words for every modality, booking status, to-book state, contrast status and doctor status", () => {
    for (const m of MODALITIES) expect(modalityWords(m)).not.toBe("Unknown");
    for (const s of BOOKING_STATUSES) expect(bookingStatusWords(s)).not.toBe("Unknown");
    for (const s of TO_BOOK_STATES) expect(toBookStateWords(s)).not.toBe("Unknown");
    for (const s of CONTRAST_CHECK_STATUSES) expect(contrastWords(s)).not.toBe("Unknown");
    for (const status of IMAGING_STATUS_WORDS) expect(imagingStatusWords({ status })).not.toBe("Unknown");
    expect(imagingStatusWords({ status: "BOOKED", statusText: "Booked", booking: { text: "Booked for 18 Dec, 10:20 (CT scanner)" } })).toBe("Booked for 18 Dec, 10:20 (CT scanner)");
    expect(bookingStatusWords("NO_SHOW")).toBe("Did not come");
  });

  it("tags critical entries as Lab (the default) or Radiology", () => {
    expect(sourceWords("RADIOLOGY")).toBe("Radiology");
    expect(sourceWords(undefined)).toBe("Lab");
  });

  it("has words for each of radiology's refusals, never a raw code", () => {
    const codes = [
      PROBLEM.SLOT_TAKEN, PROBLEM.OUTSIDE_HOURS, PROBLEM.MACHINE_DOWN, PROBLEM.DOWNTIME_OVER_BOOKING, PROBLEM.WRONG_MODALITY, PROBLEM.NOT_BOOKABLE,
      PROBLEM.CLINICAL_QUESTION_REQUIRED, PROBLEM.CONTRAST_CHECK_FAILED, PROBLEM.CONSENT_MISSING, PROBLEM.ORDER_CANCELLED, PROBLEM.BOOKING_CLOSED,
      PROBLEM.NOT_YET_ENDED, PROBLEM.STUDY_NOT_FINISHED, PROBLEM.REPORT_INCOMPLETE, PROBLEM.REPORT_FROZEN, PROBLEM.NOT_RELEASED, PROBLEM.MACHINE_CODE_IN_USE,
      PROBLEM.DOWNTIME_NOT_ACTIVE, PROBLEM.NOT_PAID, PROBLEM.ID_NOT_CHECKED, PROBLEM.CRITICAL_NEEDS_RECIPIENT, PROBLEM.CRITICAL_CLOSED, PROBLEM.NOT_ORDERING_DOCTOR, PROBLEM.ALREADY_RELEASED,
    ];
    for (const code of codes) {
      const text = radiologyRefusalText(err(code));
      expect(text).not.toBe(code);
      expect(text).toMatch(/\.$/);
    }
    expect(radiologyRefusalText(null)).toBeNull();
  });

  it("names the reason of an outside-hours refusal and the sections of an incomplete report", () => {
    expect(radiologyRefusalText(err(PROBLEM.OUTSIDE_HOURS, { problem: { reason: "too_far" } }))).toMatch(/30 days/);
    expect(radiologyRefusalText(err(PROBLEM.OUTSIDE_HOURS, { problem: { reason: "in_the_past" } }))).toMatch(/passed/);
    expect(radiologyRefusalText(err(PROBLEM.OUTSIDE_HOURS))).toMatch(/08:00 and 20:00/);
    expect(radiologyRefusalText(err(PROBLEM.REPORT_INCOMPLETE, { problem: { sections: ["impression", "findings"] } }))).toBe("Fill in Impression, Findings first.");
  });

  it("shows the server's own words for a 422 and knows a stale row", () => {
    expect(radiologyRefusalText(err(PROBLEM.VALIDATION_FAILED, { errors: [{ field: "reason", message: "Write the reason (at least 5 characters)" }] }))).toBe("Write the reason (at least 5 characters)");
    expect(isStale({ code: PROBLEM.CONFLICT })).toBe(true);
    expect(isStale({ code: PROBLEM.SLOT_TAKEN })).toBe(false);
  });
});
