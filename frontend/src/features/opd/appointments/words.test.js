import { describe, expect, it } from "vitest";
import { APPOINTMENT_DAY_STATES, APPOINTMENT_SOURCES, APPOINTMENT_STATUSES, CANCEL_REASON_KINDS, REMINDER_OUTCOMES } from "@his/shared/contracts/appointments";
import { PROBLEM } from "@his/shared/problems";
import {
  appointmentRefusalText,
  APPOINTMENT_STATUS_WORDS,
  bookingRefusalText,
  CANCEL_KIND_WORDS,
  checkInRefusalText,
  DAY_STATE_WORDS,
  REMINDER_OUTCOME_WORDS,
  SOURCE_WORDS,
} from "./words.js";

const keys = (o) => Object.keys(o).sort();

describe("appointment words", () => {
  it("has words for every status, source, cancel kind, reminder outcome and day state, and nothing else", () => {
    expect(keys(APPOINTMENT_STATUS_WORDS)).toEqual([...APPOINTMENT_STATUSES].sort());
    expect(keys(SOURCE_WORDS)).toEqual([...APPOINTMENT_SOURCES].sort());
    expect(keys(CANCEL_KIND_WORDS)).toEqual([...CANCEL_REASON_KINDS].sort());
    expect(keys(REMINDER_OUTCOME_WORDS)).toEqual([...REMINDER_OUTCOMES].sort());
    expect(keys(DAY_STATE_WORDS)).toEqual([...APPOINTMENT_DAY_STATES].sort());
  });

  it("says every new problem code in plain words, never the code", () => {
    for (const code of [PROBLEM.SLOT_FULL, PROBLEM.SLOT_NOT_AVAILABLE, PROBLEM.OUTSIDE_HORIZON, PROBLEM.APPOINTMENT_EXISTS, PROBLEM.PATIENT_MERGED, PROBLEM.DOCTOR_NOT_ELIGIBLE]) {
      const text = bookingRefusalText({ name: "ApiError", code, status: 409, message: code });
      expect(text).toBeTruthy();
      expect(text).not.toContain("_");
    }
    for (const code of [PROBLEM.APPOINTMENT_STATE_CHANGED, PROBLEM.CONFLICT, PROBLEM.NOT_FOUND]) {
      expect(appointmentRefusalText({ name: "ApiError", code, status: 409, message: code })).not.toContain("_");
    }
    for (const code of [PROBLEM.APPOINTMENT_NOT_TODAY, PROBLEM.VISIT_EXISTS, PROBLEM.DOCTOR_NOT_ELIGIBLE]) {
      expect(checkInRefusalText({ name: "ApiError", code, status: 409, message: code })).not.toContain("_");
    }
  });

  it("names why a doctor cannot be booked", () => {
    expect(bookingRefusalText({ code: PROBLEM.DOCTOR_NOT_ELIGIBLE, reason: "NO_CURRENT_REGISTRATION" })).toMatch(/no current verified medical registration/);
  });
});
