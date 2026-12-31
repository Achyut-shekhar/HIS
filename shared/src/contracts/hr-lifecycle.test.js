import { describe, expect, it } from "vitest";
import {
  acknowledgeAlertRequest,
  alertsSearchRequest,
  bookAttendeesRequest,
  cancelSessionRequest,
  changeLastWorkingDateRequest,
  clearItemRequest,
  clearanceSearchRequest,
  createCourseRequest,
  createRequirementRequest,
  createSessionRequest,
  dueSearchRequest,
  endAccessRequest,
  exitAnswer,
  exitsSearchRequest,
  externalCompletionRequest,
  recordAttendanceRequest,
  recordExitRequest,
  renewalsSearchRequest,
  reopenItemRequest,
  sessionAnswer,
  sessionsQuery,
  staffExitAnswer,
  staffPickerRequest,
  staffTrainingAnswer,
  updateCourseRequest,
  updateSessionRequest,
  voidCompletionRequest,
  withdrawExitRequest,
  coursesQuery,
  clearanceItemParams,
  exitIdParams,
} from "./hr-lifecycle.js";
import { PERMISSIONS } from "../permissions.js";
import { PROBLEM } from "../problems.js";
import { LIFECYCLE_PERMISSIONS } from "./hr-lifecycle.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = id(1);
const B = id(2);
const ok = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(true);
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const HOSTILE = [null, undefined, 0, -1, 1.5, "", " ", "x".repeat(10_000), "2026-02-30", "\u0000", "\u202Etext", [], {}, true, NaN, Infinity, "<script>", "'; DROP TABLE hr_staff_exit; --"];
// Plain text of enough length is a valid reason, note or place; the database is never given SQL by text.
const legit = (key, v) => (key === "version" && v === 0) || ["note", "reason", "issuer", "certificateNo", "name", "place", "trainer"].includes(key) && ["2026-02-30", "<script>", "'; DROP TABLE hr_staff_exit; --"].includes(v);
const hostileFor = (schema, make, keys, optional = []) => {
  for (const key of keys) for (const v of HOSTILE) if (!legit(key, v) && !(optional.includes(key) && v === undefined)) bad(schema, make({ [key]: v }));
};
const future = "2026-12-30T04:00:00.000Z";
const futureEnd = "2026-12-30T08:00:00.000Z";

describe("the registry and codes of the slice", () => {
  it("the permissions exist and every problem code is defined", () => {
    for (const code of Object.values(LIFECYCLE_PERMISSIONS)) expect(PERMISSIONS[code].length, code).toBeGreaterThan(10);
    for (const code of ["exit_open", "exit_not_open", "exit_not_allowed", "last_working_date_not_allowed", "access_already_ended", "session_full", "session_not_open", "training_not_bookable", "attendance_window_closed", "own_record", "clearance_not_yours"]) {
      expect(Object.values(PROBLEM)).toContain(code);
    }
  });
});

describe("courses and requirements", () => {
  it("a course code is upper-cased and validity may be null", () => {
    const r = createCourseRequest.parse({ code: " bls ", name: "Basic life support", validityMonths: 24 });
    expect(r).toEqual({ code: "BLS", name: "Basic life support", validityMonths: 24 });
    expect(createCourseRequest.parse({ code: "ORIENT_1", name: "Orientation" }).validityMonths).toBeNull();
    expect(createCourseRequest.parse({ code: "ORIENT_1", name: "Orientation", validityMonths: "" }).validityMonths).toBeNull();
  });
  it("hostile course fields", () => {
    const base = { code: "BLS", name: "Basic life support", validityMonths: 24 };
    hostileFor(createCourseRequest, (o) => ({ ...base, ...o }), ["code", "name"]);
    for (const m of [0, 121, 1.5, -3, "x", true, NaN]) bad(createCourseRequest, { ...base, validityMonths: m });
    for (const c of ["B", "1BLS", "BL S", "BLS-2", "B".repeat(21), "\u0131BLS"]) bad(createCourseRequest, { ...base, code: c });
    bad(createCourseRequest, { ...base, active: true });
    bad(createCourseRequest, { ...base, id: A });
  });
  it("an update needs the version and a change; the code never changes", () => {
    ok(updateCourseRequest, { version: 0, active: false });
    ok(updateCourseRequest, { version: 3, validityMonths: null });
    bad(updateCourseRequest, { version: 0 });
    bad(updateCourseRequest, { active: false });
    bad(updateCourseRequest, { version: 0, code: "X1" });
    hostileFor(updateCourseRequest, (o) => ({ version: 1, active: true, ...o }), ["version"], []);
  });
  it("a requirement names a course and a designation or null", () => {
    ok(createRequirementRequest, { courseId: A, designationId: B });
    ok(createRequirementRequest, { courseId: A, designationId: null });
    ok(createRequirementRequest, { courseId: A, designationId: "" });
    hostileFor(createRequirementRequest, (o) => ({ courseId: A, designationId: B, ...o }), ["courseId"]);
    bad(createRequirementRequest, { courseId: A, designationId: "nope" });
    bad(createRequirementRequest, { courseId: A });
  });
  it("the includeInactive query", () => {
    ok(coursesQuery, {});
    ok(coursesQuery, { includeInactive: "true" });
    bad(coursesQuery, { includeInactive: "yes" });
    bad(coursesQuery, { x: "1" });
  });
});

describe("sessions", () => {
  const base = { courseId: A, startsAt: future, endsAt: futureEnd, place: "Seminar room 2", trainer: "Dr Rao", capacity: 20 };
  it("schedules with instants that end after the start within 12 hours", () => {
    ok(createSessionRequest, base);
    expect(createSessionRequest.parse({ ...base, startsAt: "2026-12-30T09:30:00+05:30" }).startsAt).toBe("2026-12-30T04:00:00.000Z");
    bad(createSessionRequest, { ...base, endsAt: future });
    bad(createSessionRequest, { ...base, endsAt: "2026-12-30T03:00:00.000Z" });
    bad(createSessionRequest, { ...base, endsAt: "2026-12-30T16:00:01.000Z" });
    ok(createSessionRequest, { ...base, endsAt: "2026-12-30T16:00:00.000Z" });
    bad(createSessionRequest, { ...base, status: "HELD" });
    hostileFor(createSessionRequest, (o) => ({ ...base, ...o }), ["courseId", "startsAt", "endsAt", "place", "trainer", "capacity"]);
    for (const c of [0, 201, 2.5, "20"]) bad(createSessionRequest, { ...base, capacity: c });
    ok(createSessionRequest, { ...base, capacity: 1 });
    ok(createSessionRequest, { ...base, capacity: 200 });
  });
  it("an update changes the times together", () => {
    ok(updateSessionRequest, { version: 0, capacity: 10 });
    ok(updateSessionRequest, { version: 0, startsAt: future, endsAt: futureEnd });
    bad(updateSessionRequest, { version: 0, startsAt: future });
    bad(updateSessionRequest, { version: 0 });
    bad(updateSessionRequest, { version: 0, startsAt: futureEnd, endsAt: future });
    bad(updateSessionRequest, { capacity: 10 });
  });
  it("the calendar query", () => {
    ok(sessionsQuery, { from: "2026-12-01", to: "2026-12-31" });
    ok(sessionsQuery, { from: "2026-12-01", to: "2026-12-31", status: "SCHEDULED", courseId: A });
    bad(sessionsQuery, { from: "2026-12-31", to: "2026-12-01" });
    bad(sessionsQuery, { from: "2026-01-01", to: "2026-12-31" });
    bad(sessionsQuery, { from: "2026-12-01" });
    bad(sessionsQuery, { from: "2026-12-01", to: "2026-12-31", status: "OPEN" });
  });
  it("booking, removing, attendance and cancelling", () => {
    ok(bookAttendeesRequest, { staffIds: [A, B] });
    bad(bookAttendeesRequest, { staffIds: [] });
    bad(bookAttendeesRequest, { staffIds: [A, A] });
    bad(bookAttendeesRequest, { staffIds: Array.from({ length: 51 }, (_, i) => id(i + 1)) });
    bad(bookAttendeesRequest, { staffIds: ["nope"] });
    hostileFor(bookAttendeesRequest, (o) => ({ staffIds: [A], ...o }), ["staffIds"]);
    ok(recordAttendanceRequest, { marks: [{ staffId: A, attendance: "ATTENDED", result: "PASSED" }, { staffId: B, attendance: "ABSENT" }] });
    expect(recordAttendanceRequest.parse({ marks: [{ staffId: A, attendance: "ATTENDED" }] }).marks[0].result).toBeNull();
    bad(recordAttendanceRequest, { marks: [{ staffId: A, attendance: "ABSENT", result: "PASSED" }] });
    bad(recordAttendanceRequest, { marks: [{ staffId: A, attendance: "NOT_MARKED" }] });
    bad(recordAttendanceRequest, { marks: [{ staffId: A, attendance: "ATTENDED" }, { staffId: A, attendance: "ABSENT" }] });
    bad(recordAttendanceRequest, { marks: [] });
    bad(recordAttendanceRequest, { marks: [{ staffId: A, attendance: "ATTENDED", result: "MAYBE" }] });
    bad(recordAttendanceRequest, { marks: [{ staffId: A, attendance: "ATTENDED", markedBy: B }] });
    ok(cancelSessionRequest, { reason: "The trainer is unwell" });
    bad(cancelSessionRequest, { reason: "short" });
    hostileFor(cancelSessionRequest, (o) => ({ reason: "The trainer is unwell", ...o }), ["reason"]);
  });
});

describe("due, certificates, picker", () => {
  it("the due filters", () => {
    ok(dueSearchRequest, {});
    ok(dueSearchRequest, { status: "EXPIRING", courseId: A, departmentId: B, designationId: A, cursor: "abc" });
    bad(dueSearchRequest, { status: "CURRENT" });
    bad(dueSearchRequest, { q: "Asha" });
    hostileFor(dueSearchRequest, (o) => ({ ...o }), ["departmentId", "designationId", "courseId"], ["departmentId", "designationId", "courseId"]);
  });
  it("an outside certificate", () => {
    const base = { staffId: A, courseId: B, completedOn: "2026-12-20", issuer: "Indian Resuscitation Council", certificateNo: "IRC/2026/118" };
    ok(externalCompletionRequest, base);
    hostileFor(externalCompletionRequest, (o) => ({ ...base, ...o }), ["staffId", "courseId", "completedOn", "issuer", "certificateNo"]);
    bad(externalCompletionRequest, { ...base, validUntil: "2028-12-19" });
    bad(externalCompletionRequest, { ...base, source: "SESSION" });
    ok(voidCompletionRequest, { reason: "Entered for the wrong person" });
    bad(voidCompletionRequest, { reason: "oops" });
  });
  it("the picker sends the text in the body", () => {
    ok(staffPickerRequest, { q: "Asha" });
    ok(staffPickerRequest, { q: "EMP-10", courseId: A });
    bad(staffPickerRequest, { q: "A" });
    bad(staffPickerRequest, {});
    bad(staffPickerRequest, { q: "x".repeat(61) });
    bad(staffPickerRequest, { q: "Asha\u202E" });
    bad(staffPickerRequest, { q: "Asha", staffId: A });
  });
});

describe("renewals", () => {
  it("defaults to 90 days and all states", () => {
    expect(renewalsSearchRequest.parse({})).toEqual({ withinDays: 90, state: "ALL" });
    ok(renewalsSearchRequest, { kind: "CERTIFICATE", withinDays: 1, state: "EXPIRED" });
    for (const w of [0, 91, 1.5, "30"]) bad(renewalsSearchRequest, { withinDays: w });
    bad(renewalsSearchRequest, { kind: "LICENCE" });
    bad(renewalsSearchRequest, { state: "CURRENT" });
  });
  it("alerts filters", () => {
    expect(alertsSearchRequest.parse({})).toEqual({ acknowledgement: "ALL", openOnly: true });
    ok(alertsSearchRequest, { threshold: "EXPIRED", acknowledgement: "WAITING", openOnly: false });
    bad(alertsSearchRequest, { threshold: "D5" });
    bad(alertsSearchRequest, { openOnly: "yes" });
  });
  it("an acknowledgement needs a note of 10 characters", () => {
    ok(acknowledgeAlertRequest, { note: "Informed the department head" });
    bad(acknowledgeAlertRequest, { note: "seen" });
    bad(acknowledgeAlertRequest, { note: "x".repeat(301) });
    bad(acknowledgeAlertRequest, { note: "Informed the department head", staffId: A });
    hostileFor(acknowledgeAlertRequest, (o) => ({ note: "Informed the department head", ...o }), ["note"]);
  });
});

describe("exits", () => {
  const base = { staffId: A, kind: "RESIGNATION", noticeGivenOn: "2026-12-01", lastWorkingDate: "2026-12-31", note: null };
  it("records an exit", () => {
    ok(recordExitRequest, base);
    expect(recordExitRequest.parse({ staffId: A, kind: "DEATH", noticeGivenOn: "2026-12-22", lastWorkingDate: "2026-12-22" }).note).toBeNull();
    ok(recordExitRequest, { ...base, note: "Moving abroad with family" });
    bad(recordExitRequest, { ...base, lastWorkingDate: "2026-11-30" });
    bad(recordExitRequest, { ...base, kind: "FIRED" });
    bad(recordExitRequest, { ...base, status: "COMPLETED" });
    bad(recordExitRequest, { ...base, accessEndsAt: "2026-12-31T18:30:00.000Z" });
    bad(recordExitRequest, { ...base, note: "x".repeat(501) });
    hostileFor(recordExitRequest, (o) => ({ ...base, ...o }), ["staffId", "kind", "noticeGivenOn", "lastWorkingDate"]);
  });
  it("search, change, withdraw, end access, clearance", () => {
    ok(exitsSearchRequest, {});
    ok(exitsSearchRequest, { status: "OPEN", kind: "RETIREMENT", departmentId: A });
    bad(exitsSearchRequest, { status: "DONE" });
    bad(exitsSearchRequest, { q: "Asha" });
    const reasonOk = "The notice period was shortened";
    for (const [schema, extra] of [[changeLastWorkingDateRequest, { lastWorkingDate: "2026-12-31" }], [withdrawExitRequest, {}], [endAccessRequest, {}]]) {
      ok(schema, { version: 0, reason: reasonOk, ...extra });
      bad(schema, { version: 0, reason: "short", ...extra });
      bad(schema, { reason: reasonOk, ...extra });
      bad(schema, { version: 0, reason: reasonOk, ...extra, accessEndsAt: "2026-12-31T18:30:00.000Z" });
      hostileFor(schema, (o) => ({ version: 0, reason: reasonOk, ...extra, ...o }), ["reason"]);
    }
    hostileFor(changeLastWorkingDateRequest, (o) => ({ version: 0, reason: reasonOk, lastWorkingDate: "2026-12-31", ...o }), ["lastWorkingDate", "version"]);
    ok(clearItemRequest, { outcome: "CLEAR" });
    ok(clearItemRequest, { outcome: "CLEAR", note: "Keys returned" });
    ok(clearItemRequest, { outcome: "DUES_NOTED", note: "Uniform not returned" });
    bad(clearItemRequest, { outcome: "DUES_NOTED" });
    bad(clearItemRequest, { outcome: "DUES_NOTED", note: "  " });
    bad(clearItemRequest, { outcome: "PAID" });
    bad(clearItemRequest, { outcome: "CLEAR", amountPaise: 100 });
    ok(reopenItemRequest, { reason: "Cleared by mistake" });
    bad(reopenItemRequest, { reason: "oops" });
    expect(clearanceSearchRequest.parse({})).toEqual({ state: "WAITING" });
    ok(clearanceSearchRequest, { state: "CLEARED", item: "IT" });
    bad(clearanceSearchRequest, { item: "PAYROLL" });
    ok(exitIdParams, { id: A });
    bad(exitIdParams, { id: "nope" });
    ok(clearanceItemParams, { id: A, itemId: B });
    bad(clearanceItemParams, { id: A });
  });
});

describe("answers", () => {
  const staff = { id: A, fullName: "Asha Rao", employeeNo: "EMP-1", designation: "Staff Nurse", department: "Nursing" };
  const course = { id: A, code: "BLS", name: "Basic life support" };
  const summary = { id: A, course, startsAt: future, endsAt: futureEnd, place: "Room", trainer: "Dr Rao", capacity: 4, booked: 3, seatsLeft: 1, status: "SCHEDULED", cancelReason: null };
  it("a session with attendees", () => {
    ok(sessionAnswer, {
      session: { ...summary, version: 0, attendees: [{ staff, attendance: "NOT_MARKED", result: null, dueStatus: "EXPIRING", markedByName: null, markedAt: null }], attendeesNotShown: 0, attendanceOpensAt: future, attendanceClosesAt: futureEnd, youCan: { edit: true, book: true, cancel: true, mark: false } },
    });
    bad(sessionAnswer, { session: { ...summary } });
    bad(sessionAnswer, {});
  });
  it("a person's training", () => {
    ok(staffTrainingAnswer, {
      staff,
      due: [{ course, status: "DUE", completedOn: null, validUntil: null, daysLeft: null }],
      completions: [{ id: A, course, completedOn: "2026-12-01", validUntil: "2028-11-30", source: "EXTERNAL", sessionId: null, issuer: "IRC", certificateNo: "1", voided: false, voidReason: null }],
      sessions: [{ session: summary, attendance: "ATTENDED", result: "PASSED" }],
      youCan: { recordCertificate: false },
    });
    bad(staffTrainingAnswer, { staff, due: [{ course, status: "SOON", completedOn: null, validUntil: null, daysLeft: null }], completions: [], sessions: [], youCan: { recordCertificate: false } });
  });
  it("an exit carries the note only where the schema allows null", () => {
    const item = { id: A, item: "IT", state: "WAITING", outcome: null, note: null, clearedByName: null, clearedAt: null, youCanClear: false, youCanReopen: false };
    const exit = {
      id: A, staff, kind: "RESIGNATION", status: "OPEN", noticeGivenOn: "2026-12-01", lastWorkingDate: "2026-12-31", daysLeft: 9, accessEndsAt: "2026-12-31T18:30:00.000Z", accessEndedAt: null,
      clearanceCleared: 0, clearanceTotal: 5, version: 0, note: null, endedNowReason: null, recordedByName: "Hema", clearance: [item], clearanceComplete: false,
      warnings: [{ kind: "ROSTERED_AFTER", count: 2, firstDate: "2027-01-02" }], youCan: { changeDate: true, withdraw: true, endAccess: true },
    };
    ok(exitAnswer, { exit });
    ok(staffExitAnswer, { exit, history: [], youCan: { record: false } });
    ok(staffExitAnswer, { exit: null, history: [], youCan: { record: true } });
    bad(exitAnswer, { exit: { ...exit, warnings: [{ kind: "OTHER", count: 1, firstDate: null }] } });
    bad(exitAnswer, { exit: { ...exit, status: "DONE" } });
  });
});
