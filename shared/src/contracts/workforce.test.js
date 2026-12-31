import { describe, expect, it } from "vitest";
import {
  addEntriesRequest,
  amendRosterRequest,
  attendanceAnswer,
  attendanceSearchRequest,
  cancelLeaveRequest,
  copyRosterRequest,
  coverOptionsRequest,
  createRosterRequest,
  declineSwapRequest,
  hrCoverOptionsRequest,
  importPunchesRequest,
  leaveAnswer,
  leaveApprovalDetail,
  leaveSearchRequest,
  manualPunchRequest,
  myShiftsAnswer,
  myShiftsQuery,
  proposeSwapRequest,
  publishRosterRequest,
  recordLeaveRequest,
  removeEntriesRequest,
  requestLeaveRequest,
  rosterAnswer,
  rostersQuery,
  setStaffingNormRequest,
  shiftStaffAnswer,
  staffingNormsQuery,
  swapActionRequest,
  swapAnswer,
  swapOptionsRequest,
  WORKFORCE_APPROVAL_KINDS,
  WORKFORCE_KIND_PERMISSIONS,
} from "./workforce.js";
import { PERMISSIONS } from "../permissions.js";
import { PROBLEM } from "../problems.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = id(1);
const B = id(2);
const ok = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(true);
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const HOSTILE = [null, undefined, 0, -1, 1.5, "", " ", "x".repeat(10_000), "2026-02-30", "\u0000", "\u202Etext", [], {}, true, NaN, Infinity, "__proto__", "<script>", "'; DROP TABLE hr_roster; --"];
// Values that are legitimately valid for a field (a version of 0, a default that fills an omitted list) are not hostile there.
const legit = (key, v) =>
  (v === 0 && (key === "version" || key === "minimumStaff")) ||
  (["add", "remove", "acknowledgements", "covers"].includes(key) && (v === undefined || (Array.isArray(v) && v.length === 0))) ||
  (key === "filter" && v === undefined) ||
  (["note", "reason"].includes(key) && (v === "2026-02-30" || v === "__proto__" || v === "<script>" || v === "'; DROP TABLE hr_roster; --")); // plain text of enough length is fine; the database is never given SQL by text
const hostileFor = (schema, make, keys, optional = []) => {
  for (const key of keys) for (const v of HOSTILE) if (!legit(key, v) && !(optional.includes(key) && v === undefined)) bad(schema, make({ [key]: v }));
};

describe("the registry and codes of the slice", () => {
  it("every new permission and problem code exists with words", () => {
    for (const code of ["hr.roster.read", "hr.roster.write", "hr.staffing_norm.set", "hr.attendance.read", "hr.attendance.import", "hr.attendance.mark", "hr.leave.record", "hr.leave.approve", "hr.swap.approve"]) {
      expect(PERMISSIONS[code].length).toBeGreaterThan(10);
    }
    for (const code of ["roster_shortfall", "roster_not_draft", "roster_exists", "roster_week_not_allowed", "double_booked", "not_rosterable", "cover_unavailable", "swap_unavailable", "swap_not_open", "leave_overlaps", "leave_not_cancellable", "leave_dates_not_allowed", "punch_file_too_large", "punch_not_allowed", "own_attendance", "no_staff_record"]) {
      expect(Object.values(PROBLEM)).toContain(code);
    }
  });
  it("the approval kinds name permissions that exist", () => {
    expect(WORKFORCE_APPROVAL_KINDS).toEqual({ LEAVE: "hr.leave", SHIFT_SWAP: "hr.shift_swap" });
    for (const pair of Object.values(WORKFORCE_KIND_PERMISSIONS)) expect(PERMISSIONS[pair.approve]).toBeTruthy();
  });
});

describe("staffing norms", () => {
  const base = { unitId: A, shift: "NIGHT", patientsPerStaff: 8, minimumStaff: 1, validFrom: "2026-12-22" };
  it("take one scope, a shift of it, a ratio or a minimum, and a date", () => {
    ok(setStaffingNormRequest, base);
    ok(setStaffingNormRequest, { ...base, patientsPerStaff: null });
    ok(setStaffingNormRequest, { ...base, patientsPerStaff: "" }); // a blank form field means none
    expect(setStaffingNormRequest.parse({ unitId: A, shift: "NIGHT", minimumStaff: 2, validFrom: "2026-12-22" }).patientsPerStaff).toBeNull();
    ok(setStaffingNormRequest, { departmentId: A, shift: "GENERAL", minimumStaff: 2, validFrom: "2026-12-22" });
    ok(setStaffingNormRequest, { ...base, patientsPerStaff: 20, minimumStaff: 50 });
    ok(setStaffingNormRequest, { ...base, patientsPerStaff: 1, minimumStaff: 0 });
  });
  it("refuse both or neither scope, GENERAL on a unit, ratios and minimums out of range, no figure at all, and unknown keys", () => {
    bad(setStaffingNormRequest, { ...base, departmentId: B });
    bad(setStaffingNormRequest, { shift: "NIGHT", minimumStaff: 1, validFrom: "2026-12-22" });
    bad(setStaffingNormRequest, { ...base, shift: "GENERAL" });
    bad(setStaffingNormRequest, { ...base, patientsPerStaff: 21 });
    bad(setStaffingNormRequest, { ...base, patientsPerStaff: 0 });
    bad(setStaffingNormRequest, { ...base, minimumStaff: 51 });
    bad(setStaffingNormRequest, { ...base, minimumStaff: -1 });
    bad(setStaffingNormRequest, { ...base, patientsPerStaff: null, minimumStaff: 0 });
    bad(setStaffingNormRequest, { ...base, status: "ACTIVE" });
    bad(setStaffingNormRequest, { ...base, createdById: A });
    hostileFor(setStaffingNormRequest, (o) => ({ ...base, ...o }), ["shift", "minimumStaff", "validFrom", "unitId"]);
    for (const v of HOSTILE.filter((x) => x !== null && x !== undefined && x !== "" && x !== " ")) bad(setStaffingNormRequest, { ...base, patientsPerStaff: v });
  });
  it("the query takes exactly one scope", () => {
    ok(staffingNormsQuery, { unitId: A });
    ok(staffingNormsQuery, { departmentId: A, asOf: "2026-12-22" });
    bad(staffingNormsQuery, {});
    bad(staffingNormsQuery, { unitId: A, departmentId: B });
    bad(staffingNormsQuery, { unitId: A, asOf: "2026-02-30" });
    bad(staffingNormsQuery, { unitId: "not-a-uuid" });
  });
});

describe("rosters", () => {
  it("a list query takes at most one scope and an ordered range", () => {
    ok(rostersQuery, {});
    ok(rostersQuery, { unitId: A, from: "2026-12-21", to: "2027-01-04", status: "DRAFT", cursor: "abc" });
    bad(rostersQuery, { unitId: A, departmentId: B });
    bad(rostersQuery, { from: "2027-01-04", to: "2026-12-21" });
    bad(rostersQuery, { status: "ARCHIVED" });
    bad(rostersQuery, { cursor: "x".repeat(101) });
  });
  it("a roster is made for one scope and a Monday", () => {
    ok(createRosterRequest, { unitId: A, weekStart: "2026-12-21" });
    ok(createRosterRequest, { departmentId: A, weekStart: "2026-12-28" });
    bad(createRosterRequest, { unitId: A, weekStart: "2026-12-22" }); // a Tuesday
    bad(createRosterRequest, { unitId: A, weekStart: "2026-12-20" }); // a Sunday
    bad(createRosterRequest, { weekStart: "2026-12-21" });
    bad(createRosterRequest, { unitId: A, departmentId: B, weekStart: "2026-12-21" });
    bad(createRosterRequest, { unitId: A, weekStart: "2026-12-21", status: "PUBLISHED" });
    hostileFor(createRosterRequest, (o) => ({ unitId: A, weekStart: "2026-12-21", ...o }), ["weekStart", "unitId"]);
  });
  const entry = { staffId: A, date: "2026-12-22", shift: "MORNING" };
  it("entries are added as person, date and shift, never a time, source or status", () => {
    ok(addEntriesRequest, { version: 0, entries: [entry] });
    bad(addEntriesRequest, { version: 0, entries: [] });
    bad(addEntriesRequest, { version: 0 });
    bad(addEntriesRequest, { entries: [entry] });
    bad(addEntriesRequest, { version: 0, entries: [entry, entry] });
    bad(addEntriesRequest, { version: 0, entries: [{ ...entry, startsAt: "2026-12-22T02:30:00Z" }] });
    bad(addEntriesRequest, { version: 0, entries: [{ ...entry, source: "COVER" }] });
    bad(addEntriesRequest, { version: 0, entries: [{ ...entry, status: "ON_LEAVE" }] });
    bad(addEntriesRequest, { version: 0, entries: [{ ...entry, shift: "LUNCH" }] });
    bad(addEntriesRequest, { version: -1, entries: [entry] });
    bad(addEntriesRequest, { version: 2_147_483_648, entries: [entry] });
    ok(addEntriesRequest, { version: 3, entries: Array.from({ length: 200 }, (_, i) => ({ ...entry, staffId: id(i + 1) })) });
    bad(addEntriesRequest, { version: 3, entries: Array.from({ length: 201 }, (_, i) => ({ ...entry, staffId: id(i + 1) })) });
    hostileFor(addEntriesRequest, (o) => ({ version: 0, entries: [{ ...entry, ...o }] }), ["staffId", "date", "shift"]);
    for (const v of HOSTILE.filter((x) => x !== 0)) bad(addEntriesRequest, { version: v, entries: [entry] });
  });
  it("entries are removed by id", () => {
    ok(removeEntriesRequest, { version: 1, entryIds: [A, B] });
    bad(removeEntriesRequest, { version: 1, entryIds: [] });
    bad(removeEntriesRequest, { version: 1, entryIds: [A, A] });
    bad(removeEntriesRequest, { version: 1, entryIds: ["x"] });
    bad(removeEntriesRequest, { version: 1, entryIds: [A], staffId: B });
  });
  it("copy and publish carry the version; every shortfall acknowledgement needs a note of 10 or more characters", () => {
    ok(copyRosterRequest, { version: 0 });
    bad(copyRosterRequest, {});
    bad(copyRosterRequest, { version: 0, from: "2026-12-14" });
    const ack = { date: "2026-12-22", shift: "NIGHT", note: "Locum confirmed" };
    ok(publishRosterRequest, { version: 2 });
    expect(publishRosterRequest.parse({ version: 2 }).acknowledgements).toEqual([]);
    ok(publishRosterRequest, { version: 2, acknowledgements: [ack] });
    ok(publishRosterRequest, { version: 2, acknowledgements: [{ ...ack, note: "1234567890" }] });
    bad(publishRosterRequest, { version: 2, acknowledgements: [{ ...ack, note: "123456789" }] });
    bad(publishRosterRequest, { version: 2, acknowledgements: [{ ...ack, note: "          x         " }] }); // spaces do not count
    bad(publishRosterRequest, { version: 2, acknowledgements: [{ ...ack, note: "x".repeat(201) }] });
    bad(publishRosterRequest, { version: 2, acknowledgements: [{ ...ack, note: "bad\u202Enote here" }] });
    bad(publishRosterRequest, { version: 2, acknowledgements: [ack, ack] });
    bad(publishRosterRequest, { version: 2, acknowledgements: [{ date: "2026-12-22", shift: "NIGHT" }] });
    bad(publishRosterRequest, { version: 2, acknowledgements: [{ ...ack, required: 3 }] });
    hostileFor(publishRosterRequest, (o) => ({ version: 2, acknowledgements: [{ ...ack, ...o }] }), ["date", "shift", "note"]);
  });
  it("an amendment has a reason and at least one change", () => {
    const amend = { version: 4, reason: "Nurse is unwell today", add: [entry], remove: [A] };
    ok(amendRosterRequest, amend);
    ok(amendRosterRequest, { version: 4, reason: "Nurse is unwell today", remove: [A] });
    ok(amendRosterRequest, { version: 4, reason: "Nurse is unwell today", add: [entry] });
    bad(amendRosterRequest, { version: 4, reason: "Nurse is unwell today" });
    bad(amendRosterRequest, { ...amend, reason: "short" });
    bad(amendRosterRequest, { ...amend, reason: undefined });
    bad(amendRosterRequest, { ...amend, add: [entry, entry] });
    bad(amendRosterRequest, { ...amend, remove: [A, A] });
    bad(amendRosterRequest, { ...amend, source: "AMENDED" });
    hostileFor(amendRosterRequest, (o) => ({ ...amend, ...o }), ["version", "reason", "add", "remove", "acknowledgements"]);
  });
});

describe("attendance", () => {
  it("a search needs a range of at most 31 days", () => {
    ok(attendanceSearchRequest, { from: "2026-12-01", to: "2026-12-31" });
    expect(attendanceSearchRequest.parse({ from: "2026-12-22", to: "2026-12-22" }).filter).toBe("ALL");
    ok(attendanceSearchRequest, { unitId: A, from: "2026-12-22", to: "2026-12-22", filter: "ABSENT", cursor: "c" });
    bad(attendanceSearchRequest, { from: "2026-12-01", to: "2027-01-01" }); // 32 days
    bad(attendanceSearchRequest, { from: "2026-12-22", to: "2026-12-21" });
    bad(attendanceSearchRequest, { from: "2026-12-22" });
    bad(attendanceSearchRequest, { unitId: A, departmentId: B, from: "2026-12-22", to: "2026-12-22" });
    bad(attendanceSearchRequest, { from: "2026-12-22", to: "2026-12-22", filter: "PRESENT" });
    bad(attendanceSearchRequest, { from: "2026-12-22", to: "2026-12-22", staffName: "x" });
    hostileFor(attendanceSearchRequest, (o) => ({ from: "2026-12-22", to: "2026-12-22", ...o }), ["from", "to", "filter", "unitId"], ["unitId"]);
  });
  it("an import is a name and text of at most 2 MB, with no NUL", () => {
    ok(importPunchesRequest, { fileName: "punches.csv", csv: "E001,2026-12-22 08:00,D1" });
    ok(importPunchesRequest, { fileName: "punches.csv", csv: "x".repeat(2 * 1024 * 1024) });
    bad(importPunchesRequest, { fileName: "punches.csv", csv: "x".repeat(2 * 1024 * 1024 + 1) });
    bad(importPunchesRequest, { fileName: "punches.csv", csv: "" });
    bad(importPunchesRequest, { fileName: "punches.csv", csv: "E001\u0000" });
    bad(importPunchesRequest, { fileName: "", csv: "x" });
    bad(importPunchesRequest, { fileName: "x".repeat(121), csv: "x" });
    bad(importPunchesRequest, { fileName: "a\u202Eb.csv", csv: "x" });
    bad(importPunchesRequest, { fileName: "punches.csv", csv: "x", rows: [] });
    for (const v of HOSTILE.filter((x) => typeof x !== "string" || x === "" )) bad(importPunchesRequest, { fileName: "p.csv", csv: v });
  });
  it("a manual punch is a person, an instant, and a reason", () => {
    const punch = { staffId: A, punchedAt: "2026-12-22T02:35:00+05:30", reason: "Device was down" };
    ok(manualPunchRequest, punch);
    expect(manualPunchRequest.parse(punch).punchedAt).toBe("2026-12-21T21:05:00.000Z"); // normalised to UTC
    bad(manualPunchRequest, { ...punch, punchedAt: "2026-12-22 08:00" }); // no zone
    bad(manualPunchRequest, { ...punch, punchedAt: "yesterday" });
    bad(manualPunchRequest, { ...punch, reason: "no" });
    bad(manualPunchRequest, { ...punch, source: "MANUAL" });
    bad(manualPunchRequest, { ...punch, recordedById: B });
    hostileFor(manualPunchRequest, (o) => ({ ...punch, ...o }), ["staffId", "punchedAt", "reason"]);
  });
});

describe("leave", () => {
  const leave = { type: "CASUAL", from: "2026-12-28", to: "2026-12-30" };
  it("is asked for with a type, dates, an optional reason and covers per shift, never a staff id", () => {
    ok(requestLeaveRequest, leave);
    const r = requestLeaveRequest.parse({ ...leave, reason: "  Family   function  ", covers: [{ entryId: A, coverStaffId: B }] });
    expect(r.reason).toBe("Family function");
    expect(requestLeaveRequest.parse(leave)).toEqual({ ...leave, reason: null, covers: [] });
    expect(requestLeaveRequest.parse({ ...leave, reason: "" }).reason).toBeNull();
    bad(requestLeaveRequest, { ...leave, staffId: A }); // the session decides who
    bad(requestLeaveRequest, { ...leave, status: "APPROVED" });
    bad(requestLeaveRequest, { ...leave, type: "HOLIDAY" });
    bad(requestLeaveRequest, { ...leave, to: "2026-12-27" });
    bad(requestLeaveRequest, { ...leave, reason: "x".repeat(501) });
    ok(requestLeaveRequest, { ...leave, reason: "x".repeat(500) });
    bad(requestLeaveRequest, { ...leave, reason: "bad\u200Btext" });
    bad(requestLeaveRequest, { ...leave, covers: [{ entryId: A, coverStaffId: B }, { entryId: A, coverStaffId: id(3) }] });
    bad(requestLeaveRequest, { ...leave, covers: [{ entryId: A }] });
    bad(requestLeaveRequest, { ...leave, covers: [{ entryId: A, coverStaffId: null }] });
    bad(requestLeaveRequest, { ...leave, covers: Array.from({ length: 401 }, (_, i) => ({ entryId: id(i + 1), coverStaffId: B })) });
    hostileFor(requestLeaveRequest, (o) => ({ ...leave, ...o }), ["type", "from", "to", "covers"]);
  });
  it("is at most 180 days", () => {
    ok(requestLeaveRequest, { type: "EARNED", from: "2026-12-22", to: "2027-06-19" });
    bad(requestLeaveRequest, { type: "EARNED", from: "2026-12-22", to: "2027-06-20" });
  });
  it("HR records it for a named staff member", () => {
    ok(recordLeaveRequest, { ...leave, staffId: A });
    bad(recordLeaveRequest, leave);
    bad(recordLeaveRequest, { ...leave, staffId: "E001" });
  });
  it("cancelling needs a reason", () => {
    ok(cancelLeaveRequest, { reason: "Posting changed" });
    bad(cancelLeaveRequest, { reason: "no" });
    bad(cancelLeaveRequest, {});
    bad(cancelLeaveRequest, { reason: "Posting changed", restore: true });
  });
  it("a search and the cover options", () => {
    ok(leaveSearchRequest, {});
    ok(leaveSearchRequest, { status: "WAITING", staffId: A, from: "2026-12-01", to: "2026-12-31", cursor: "c" });
    bad(leaveSearchRequest, { status: "DONE" });
    bad(leaveSearchRequest, { from: "2026-12-31", to: "2026-12-01" });
    bad(leaveSearchRequest, { name: "Asha" });
    ok(coverOptionsRequest, { from: "2026-12-28", to: "2026-12-30" });
    bad(coverOptionsRequest, { from: "2026-12-28", to: "2026-12-27" });
    bad(coverOptionsRequest, { from: "2026-12-28", to: "2026-12-30", staffId: A });
    bad(coverOptionsRequest, { from: "2026-12-22", to: "2027-06-20" });
    ok(hrCoverOptionsRequest, { staffId: A, from: "2026-12-28", to: "2026-12-30" });
    bad(hrCoverOptionsRequest, { from: "2026-12-28", to: "2026-12-30" });
    hostileFor(coverOptionsRequest, (o) => ({ from: "2026-12-28", to: "2026-12-30", ...o }), ["from", "to"]);
  });
});

describe("swaps and my shifts", () => {
  it("a proposal names my shift and the partner, and the partner's shift for an exchange", () => {
    ok(proposeSwapRequest, { entryId: A, partnerStaffId: B });
    expect(proposeSwapRequest.parse({ entryId: A, partnerStaffId: B }).partnerEntryId).toBeNull();
    ok(proposeSwapRequest, { entryId: A, partnerStaffId: B, partnerEntryId: id(3) });
    ok(proposeSwapRequest, { entryId: A, partnerStaffId: B, partnerEntryId: "" });
    bad(proposeSwapRequest, { entryId: A });
    bad(proposeSwapRequest, { partnerStaffId: B });
    bad(proposeSwapRequest, { entryId: A, partnerStaffId: B, proposerStaffId: B }); // the session decides who proposes
    bad(proposeSwapRequest, { entryId: A, partnerStaffId: B, status: "AGREED" });
    hostileFor(proposeSwapRequest, (o) => ({ entryId: A, partnerStaffId: B, ...o }), ["entryId", "partnerStaffId"]);
  });
  it("options, decline and the empty actions", () => {
    ok(swapOptionsRequest, { entryId: A });
    bad(swapOptionsRequest, {});
    ok(declineSwapRequest, {});
    ok(declineSwapRequest, { note: "I am away" });
    bad(declineSwapRequest, { note: "x".repeat(201) });
    bad(declineSwapRequest, { note: "a", status: "DECLINED" });
    ok(swapActionRequest, {});
    bad(swapActionRequest, { agree: true });
  });
  it("my shifts take both dates or neither, at most 56 days", () => {
    ok(myShiftsQuery, {});
    ok(myShiftsQuery, { from: "2026-12-22", to: "2027-02-15" }); // 56 days
    bad(myShiftsQuery, { from: "2026-12-22", to: "2027-02-16" }); // 57
    bad(myShiftsQuery, { from: "2026-12-22" });
    bad(myShiftsQuery, { to: "2026-12-22" });
    bad(myShiftsQuery, { from: "2026-12-22", to: "2026-12-21" });
    bad(myShiftsQuery, { staffId: A });
  });
});

describe("answers the screens read", () => {
  const staff = { id: A, fullName: "Asha Rao", employeeNo: "N001", designation: "Staff nurse" };
  const scope = { kind: "UNIT", id: B, code: "WARD-MED", name: "Medical ward", unitKind: "WARD" };
  const entry = { id: id(5), staff, date: "2026-12-22", shift: "MORNING", startsAt: "2026-12-22T02:30:00.000Z", endsAt: "2026-12-22T08:30:00.000Z", status: "ON_DUTY", source: "PLANNED", note: null, leaveId: null };
  it("a roster with its entries, coverage, shortfalls and warnings", () => {
    const row = { date: "2026-12-22", shift: "NIGHT", required: 2, rostered: 1 };
    const roster = {
      id: id(9),
      scope,
      weekStart: "2026-12-21",
      status: "DRAFT",
      version: 3,
      publishedAt: null,
      publishedByName: null,
      activeBeds: 12,
      entries: [entry],
      coverage: [row],
      shortfalls: [{ ...row, acknowledged: false, note: null, afterPublishing: false }],
      warnings: [{ kind: "REST_UNDER_8H", staffId: A, staffName: "Asha Rao", date: "2026-12-22", shift: "MORNING", hours: 0 }],
      acknowledgements: [],
      youCan: { write: true, publish: true, amend: false, mark: false },
    };
    ok(rosterAnswer, { roster });
    ok(rosterAnswer, { roster, extra: "ignored" });
    bad(rosterAnswer, { roster: { ...roster, status: "ARCHIVED" } });
    bad(rosterAnswer, { roster: { ...roster, entries: [{ ...entry, shift: "LUNCH" }] } });
    bad(rosterAnswer, { roster: { ...roster, version: "3" } });
  });
  it("an entry never carries a leave reason", () => {
    expect(Object.keys(entry)).not.toContain("reason");
    expect(rosterAnswer.shape.roster.shape.entries.element.shape).not.toHaveProperty("reason");
    expect(shiftStaffAnswer.shape.card.shape.staff.element.shape).not.toHaveProperty("reason");
    expect(attendanceAnswer.shape.rows.element.shape).not.toHaveProperty("reason");
  });
  it("attendance rows, the shift-staff card, leave and swaps", () => {
    ok(attendanceAnswer, {
      rows: [{ entryId: A, rosterId: B, date: "2026-12-22", shift: "MORNING", startsAt: entry.startsAt, endsAt: entry.endsAt, staff, scopeName: "Medical ward", status: "LATE", leftEarly: true, inAt: entry.startsAt, outAt: null, minutes: null, hours: null, markedByHand: false, canMark: true }],
      nextCursor: null,
    });
    ok(shiftStaffAnswer, { card: { unit: { id: B, name: "Medical ward" }, date: "2026-12-22", shift: "MORNING", startsAt: entry.startsAt, endsAt: entry.endsAt, rosterPublished: true, required: 2, staff: [{ staffId: A, fullName: "Asha Rao", designation: null, status: "ABSENT", inAt: null }], absentCount: 1 } });
    const lv = {
      id: A,
      staff,
      type: "SICK",
      from: "2026-12-22",
      to: "2026-12-23",
      status: "WAITING",
      reason: null,
      requestedByName: "Asha Rao",
      requestedByYou: true,
      shifts: [{ entryId: A, rosterId: B, scopeName: "Medical ward", date: "2026-12-22", shift: "NIGHT", startsAt: entry.startsAt, endsAt: entry.endsAt, cover: staff }],
      uncoveredCount: 0,
      approvalRequestId: null,
      decidedByName: null,
      decidedAt: null,
      cancelReason: null,
      createdAt: entry.startsAt,
      youCan: { cancel: false, decide: false },
    };
    ok(leaveAnswer, { leave: lv });
    ok(leaveApprovalDetail, { leave: lv, stale: false, cannotApprove: "cover_unavailable" });
    bad(leaveApprovalDetail, { leave: lv, cannotApprove: "swap_unavailable" });
    bad(leaveAnswer, { leave: { ...lv, status: "DONE" } });
    const ref = { entryId: A, rosterId: B, scopeName: "Medical ward", date: "2026-12-22", shift: "NIGHT", startsAt: entry.startsAt, endsAt: entry.endsAt };
    ok(swapAnswer, { swap: { id: A, status: "PROPOSED", proposer: staff, partner: staff, give: ref, take: null, approvalRequestId: null, decidedByName: null, createdAt: entry.startsAt, youCan: { agree: false, decline: false, withdraw: true } } });
    ok(myShiftsAnswer, { staff, from: "2026-12-22", to: "2027-01-18", shifts: [{ ...ref, status: "ON_DUTY", source: "SWAP", youCan: { proposeSwap: true } }] });
    bad(myShiftsAnswer, { staff, from: "2026-12-22", to: "2027-01-18", shifts: [{ ...ref, status: "ON_DUTY", source: "SWAP" }] });
  });
});
