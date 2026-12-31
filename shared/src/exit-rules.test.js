import { describe, expect, it } from "vitest";
import {
  CLEARANCE_ITEMS,
  CLEARANCE_ROLE_CODES,
  accessEndsAtFor,
  accessOpenAt,
  clearanceComplete,
  clearanceNoteRequired,
  clearanceProgress,
  clearanceRoles,
  exitDueForJob,
  exitTransitionAllowed,
  lastWorkingDateAfterEndNow,
  lastWorkingDateProblem,
  statusAfterRecording,
  statusAfterWithdrawal,
} from "./exit-rules.js";
import { PERMISSIONS } from "./permissions.js";

describe("the access end instant", () => {
  it("is 00:00 IST the day after the last working date (18:30 UTC the same day)", () => {
    expect(accessEndsAtFor("2026-12-22")).toBe("2026-12-22T18:30:00.000Z");
    expect(accessEndsAtFor("2026-06-30")).toBe("2026-06-30T18:30:00.000Z");
  });
  it("a last working day of 31 December ends access at 00:00 IST on 1 January", () => {
    expect(accessEndsAtFor("2026-12-31")).toBe("2026-12-31T18:30:00.000Z");
    expect(accessEndsAtFor("2028-02-29")).toBe("2028-02-29T18:30:00.000Z"); // ends on 1 March 00:00 IST
  });
  it("a login works at 23:59:59 IST on the last day and is refused from 00:00:00 IST", () => {
    // 23:59:59 IST on 2026-12-31 = 18:29:59 UTC; 00:00:00 = 18:30:00; 00:00:01 = 18:30:01
    expect(accessOpenAt("2026-12-31T18:29:59Z", "2026-12-31")).toBe(true);
    expect(accessOpenAt("2026-12-31T18:30:00Z", "2026-12-31")).toBe(false);
    expect(accessOpenAt("2026-12-31T18:30:01Z", "2026-12-31")).toBe(false);
    expect(accessOpenAt(new Date("2026-12-22T10:00:00Z"), "2026-12-22")).toBe(true);
  });
  it("refuses a bad date", () => {
    expect(() => accessEndsAtFor("2026-02-30")).toThrow();
    expect(() => accessEndsAtFor("x")).toThrow();
  });
});

describe("dates", () => {
  it("the last working date is today or later and not before the notice date", () => {
    expect(lastWorkingDateProblem("2026-12-22", "2026-12-01", "2026-12-22")).toBeNull();
    expect(lastWorkingDateProblem("2026-12-21", "2026-12-01", "2026-12-22")).toBe("BEFORE_TODAY");
    expect(lastWorkingDateProblem("2026-12-30", "2026-12-31", "2026-12-22")).toBe("BEFORE_NOTICE");
  });
  it("the job takes an exit once its last working date is before the run's date", () => {
    expect(exitDueForJob("2026-12-21", "2026-12-22")).toBe(true);
    expect(exitDueForJob("2026-12-22", "2026-12-22")).toBe(false);
    expect(exitDueForJob("2026-12-31", "2027-01-01")).toBe(true);
  });
  it("End access now pulls a later last working date back to today", () => {
    expect(lastWorkingDateAfterEndNow("2026-12-30", "2026-12-22")).toBe("2026-12-22");
    expect(lastWorkingDateAfterEndNow("2026-12-22", "2026-12-22")).toBe("2026-12-22");
    expect(lastWorkingDateAfterEndNow("2026-12-20", "2026-12-22")).toBe("2026-12-20");
  });
});

describe("the exit state machine and the staff status", () => {
  it("OPEN becomes COMPLETED or WITHDRAWN and nothing else moves", () => {
    expect(exitTransitionAllowed("OPEN", "COMPLETED")).toBe(true);
    expect(exitTransitionAllowed("OPEN", "WITHDRAWN")).toBe(true);
    for (const from of ["COMPLETED", "WITHDRAWN"]) for (const to of ["OPEN", "COMPLETED", "WITHDRAWN"]) expect(exitTransitionAllowed(from, to)).toBe(false);
  });
  it("recording turns ACTIVE into NOTICE, withdrawing turns NOTICE back; SUSPENDED stays", () => {
    expect(statusAfterRecording("ACTIVE")).toBe("NOTICE");
    expect(statusAfterRecording("SUSPENDED")).toBe("SUSPENDED");
    expect(statusAfterRecording("NOTICE")).toBe("NOTICE");
    expect(statusAfterWithdrawal("NOTICE")).toBe("ACTIVE");
    expect(statusAfterWithdrawal("SUSPENDED")).toBe("SUSPENDED");
  });
});

describe("clearance", () => {
  it("the five items and who clears each", () => {
    expect(CLEARANCE_ITEMS).toEqual(["DEPARTMENT", "IT", "STORES", "ACCOUNTS", "HR"]);
    expect(clearanceRoles("IT")).toEqual(["it_admin"]);
    expect(clearanceRoles("STORES")).toEqual(["store_keeper", "materials_manager"]);
    expect(clearanceRoles("ACCOUNTS")).toEqual(["billing_head"]);
    expect(clearanceRoles("HR")).toEqual(["hr_manager", "hr_executive"]);
  });
  it("DEPARTMENT: nursing superintendent for nursing, else the head, with no head HR", () => {
    expect(clearanceRoles("DEPARTMENT", { nursing: true, hasHead: true })).toEqual(["nursing_superintendent"]);
    expect(clearanceRoles("DEPARTMENT", { nursing: true, hasHead: false })).toEqual(["nursing_superintendent"]);
    expect(clearanceRoles("DEPARTMENT", { nursing: false, hasHead: true })).toEqual(["head_of_department"]);
    expect(clearanceRoles("DEPARTMENT", { nursing: false, hasHead: false })).toEqual(["hr_manager", "hr_executive"]);
    expect(clearanceRoles("DEPARTMENT")).toEqual(["hr_manager", "hr_executive"]);
    expect(() => clearanceRoles("PAYROLL")).toThrow();
  });
  it("every role that clears is in CLEARANCE_ROLE_CODES", () => {
    for (const item of CLEARANCE_ITEMS) for (const nursing of [true, false]) for (const hasHead of [true, false]) for (const r of clearanceRoles(item, { nursing, hasHead })) expect(CLEARANCE_ROLE_CODES).toContain(r);
  });
  it("complete only when every item is cleared", () => {
    const items = (...s) => s.map((state) => ({ state }));
    expect(clearanceComplete(items("CLEARED", "CLEARED"))).toBe(true);
    expect(clearanceComplete(items("CLEARED", "WAITING"))).toBe(false);
    expect(clearanceComplete([])).toBe(false);
    expect(clearanceProgress(items("CLEARED", "WAITING", "CLEARED"))).toEqual({ cleared: 2, total: 3 });
  });
  it("a note is required for dues noted only", () => {
    expect(clearanceNoteRequired("DUES_NOTED")).toBe(true);
    expect(clearanceNoteRequired("CLEAR")).toBe(false);
  });
});

describe("the permissions the slice adds", () => {
  it("exist with words", () => {
    for (const code of ["hr.training.read", "hr.training.manage", "hr.renewal.read", "hr.renewal.acknowledge", "hr.exit.manage", "hr.exit.read", "hr.exit.clear"]) expect(PERMISSIONS[code].length).toBeGreaterThan(10);
  });
});
