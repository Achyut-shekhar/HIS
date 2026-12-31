import { describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { WORKFORCE_PROBLEM_WORDS, attendanceStatusWords, leaveStatusWords, shiftWords, workforceRefusalText } from "./words.js";
import { workforceKeys } from "./workforce.keys.js";
import { workforceRoutes } from "./routes.jsx";
import { WORKFORCE_PERMISSIONS } from "./permissions.js";
import { PERMISSIONS } from "@his/shared/permissions";

describe("workforce feature skeleton", () => {
  it("has words for every code of the slice, never a raw code", () => {
    for (const code of ["roster_shortfall", "roster_not_draft", "roster_exists", "roster_week_not_allowed", "double_booked", "not_rosterable", "cover_unavailable", "swap_unavailable", "swap_not_open", "leave_overlaps", "leave_not_cancellable", "leave_dates_not_allowed", "punch_file_too_large", "punch_not_allowed", "own_attendance", "no_staff_record"]) {
      expect(Object.values(PROBLEM)).toContain(code);
      expect(WORKFORCE_PROBLEM_WORDS[code], code).toMatch(/\w/);
      expect(WORKFORCE_PROBLEM_WORDS[code]).not.toContain(code);
    }
  });
  it("falls back to the generic message and says Unknown for an unknown state", () => {
    expect(workforceRefusalText({ name: "ApiError", code: "nope", message: "Plain", status: 409 })).toBe("Plain");
    expect(attendanceStatusWords("NOT_YET")).toBe("Not yet in");
    expect(leaveStatusWords("WAITING")).toBe("Waiting for approval");
    expect(shiftWords("GENERAL")).toContain("09:00");
    expect(shiftWords("x")).toBe("Unknown");
  });
  it("every permission the screens name exists in the registry", () => {
    for (const code of Object.values(WORKFORCE_PERMISSIONS)) expect(PERMISSIONS[code], code).toBeTruthy();
  });
  it("has words for every code of slice 31, and the lifecycle keys and permissions exist", () => {
    for (const code of ["exit_open", "exit_not_open", "exit_not_allowed", "last_working_date_not_allowed", "access_already_ended", "last_admin", "session_full", "session_not_open", "training_not_bookable", "attendance_window_closed", "own_record", "clearance_not_yours"]) {
      expect(Object.values(PROBLEM)).toContain(code);
      expect(WORKFORCE_PROBLEM_WORDS[code], code).toMatch(/\w/);
      expect(WORKFORCE_PROBLEM_WORDS[code]).not.toContain(code);
    }
    for (const code of ["hr.training.read", "hr.training.manage", "hr.renewal.read", "hr.renewal.acknowledge", "hr.exit.manage", "hr.exit.read", "hr.exit.clear"]) expect(Object.values(WORKFORCE_PERMISSIONS)).toContain(code);
    expect(workforceKeys.staffExit("a")[0]).toBe("workforce");
    expect(workforceKeys.myTraining[0]).toBe("workforce");
  });
  it("keys sit under one root, and no route exists until the builders add them", () => {
    expect(workforceKeys.roster("a")[0]).toBe("workforce");
    expect(workforceKeys.myShifts()[0]).toBe("workforce");
    expect(Array.isArray(workforceRoutes)).toBe(true);
  });
});
