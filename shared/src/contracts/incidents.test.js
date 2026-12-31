import { describe, expect, it } from "vitest";
import {
  actionDoneRequest,
  actionDropRequest,
  actionListRow,
  actionsSearchRequest,
  addActionRequest,
  closeRequest,
  countsAnswer,
  declineRequest,
  dueDateRequest,
  findingsRequest,
  gradeRequest,
  incidentAnswer,
  incidentActionIdParams,
  incidentIdParams,
  incidentsSearchRequest,
  investigatorRequest,
  lookupsAnswer,
  mineAnswer,
  mineSearchRequest,
  noteRequest,
  peopleAnswer,
  reportIncidentRequest,
  workAnswer,
  workSearchRequest,
} from "./incidents.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const ID2 = "7a2d2f1f-9b63-4e3c-8e9f-4b2e8e1b2c22";
const T = "2026-12-20T10:00:00.000Z";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
// Free text may legitimately hold markup or SQL-looking words (it is stored as data and shown as text), so HOSTILE leaves those out; ids and enums are also tried with MARKUP.
const HOSTILE = [null, undefined, "", " ", 0, -1, 1.5, NaN, Infinity, "\u202e", "a\u0000b", [], {}, true, "\u200b"];
const MARKUP = ["<script>", "' OR 1=1 --"];
const text = "The patient slipped near the bed and nobody was hurt.";
const report = { occurredAt: T, unitId: ID, category: "PATIENT_FALL", description: text, reporterHarm: "NO_HARM" };

describe("ids", () => {
  it("take a uuid only", () => {
    for (const s of [incidentIdParams, incidentActionIdParams]) {
      ok(s, { id: ID.toUpperCase() });
      for (const h of [...HOSTILE, ...MARKUP]) bad(s, { id: h });
      bad(s, { id: ID, extra: 1 });
    }
  });
});

describe("reportIncidentRequest", () => {
  it("takes the form and fills the optional fields with null", () => {
    expect(ok(reportIncidentRequest, report)).toMatchObject({ immediateAction: null, uhid: null, occurredAt: T });
    expect(ok(reportIncidentRequest, { ...report, uhid: " U100 ", immediateAction: "Helped up" })).toMatchObject({ uhid: "U100", immediateAction: "Helped up" });
    expect(ok(reportIncidentRequest, { ...report, occurredAt: "2026-12-20T15:30:00+05:30" }).occurredAt).toBe(T.replace("10:00", "10:00"));
  });
  it("refuses hostile values in every field, and every key the server owns", () => {
    for (const h of HOSTILE) {
      for (const key of ["occurredAt", "unitId", "category", "description", "reporterHarm"]) bad(reportIncidentRequest, { ...report, [key]: h });
    }
    for (const h of ["\u202e", "a\u0000b", "\u200b", 5, [], {}]) bad(reportIncidentRequest, { ...report, uhid: h });
    for (const extra of ["status", "number", "serious", "reportedBy", "reportedByStaffId", "reportedAt", "patientId", "gradedHarm", "investigatorStaffId", "version"]) bad(reportIncidentRequest, { ...report, [extra]: "x" });
    bad(reportIncidentRequest, { ...report, description: "short" });
    bad(reportIncidentRequest, { ...report, description: "x".repeat(4001) });
    bad(reportIncidentRequest, { ...report, immediateAction: "x".repeat(2001) });
    bad(reportIncidentRequest, { ...report, uhid: "x".repeat(21) });
    bad(reportIncidentRequest, { ...report, category: "PATIENT FALL" });
    bad(reportIncidentRequest, { ...report, reporterHarm: "HIGH" });
    bad(reportIncidentRequest, { ...report, occurredAt: "2026-12-20" });
    bad(reportIncidentRequest, { ...report, occurredAt: "2026-12-20T10:00:00" });
    bad(reportIncidentRequest, {});
  });
});

describe("searches", () => {
  it("mine and work take enums and a cursor only", () => {
    ok(mineSearchRequest, {});
    ok(mineSearchRequest, { status: "CLOSED", cursor: "abc" });
    ok(workSearchRequest, { tab: "MY_ACTIONS" });
    for (const h of HOSTILE.filter((v) => v !== undefined)) {
      bad(mineSearchRequest, { status: h });
      bad(workSearchRequest, { tab: h });
    }
    bad(workSearchRequest, {});
    bad(workSearchRequest, { tab: "TO_INVESTIGATE", cursor: "x".repeat(401) });
    bad(mineSearchRequest, { name: "Rana" });
  });
  it("the incident search takes filters and a date range of at most 366 days, both ends together", () => {
    ok(incidentsSearchRequest, {});
    ok(incidentsSearchRequest, { status: "REPORTED", category: "OTHER", unitId: ID, serious: true, overdue: false, from: "2026-01-01", to: "2026-12-31" });
    ok(incidentsSearchRequest, { from: "2026-01-01", to: "2027-01-01" });
    bad(incidentsSearchRequest, { from: "2026-01-01", to: "2027-01-02" });
    bad(incidentsSearchRequest, { from: "2026-12-02", to: "2026-12-01" });
    bad(incidentsSearchRequest, { from: "2026-12-01" });
    bad(incidentsSearchRequest, { to: "2026-12-01" });
    bad(incidentsSearchRequest, { from: "2026-02-30", to: "2026-03-01" });
    for (const h of HOSTILE.filter((v) => v !== undefined)) {
      bad(incidentsSearchRequest, { status: h });
      bad(incidentsSearchRequest, { unitId: h });
      bad(incidentsSearchRequest, { serious: h === true ? "true" : h });
    }
    bad(incidentsSearchRequest, { serious: "true" });
    bad(incidentsSearchRequest, { q: "fall" });
  });
  it("the actions list defaults to OVERDUE", () => {
    expect(ok(actionsSearchRequest, {}).filter).toBe("OVERDUE");
    ok(actionsSearchRequest, { filter: "DONE" });
    bad(actionsSearchRequest, { filter: "ALL" });
  });
});

describe("transitions carry a version", () => {
  const v = { version: 2 };
  it("grade takes harm, category, investigator, and a date or null", () => {
    expect(ok(gradeRequest, { ...v, harm: "SEVERE", category: "MEDICATION_ERROR", investigatorStaffId: ID })).toMatchObject({ investigationDueOn: null });
    ok(gradeRequest, { ...v, harm: "MILD", category: "OTHER", investigatorStaffId: ID, investigationDueOn: "2027-01-05" });
    for (const h of HOSTILE) {
      bad(gradeRequest, { ...v, harm: h, category: "OTHER", investigatorStaffId: ID });
      bad(gradeRequest, { ...v, harm: "MILD", category: "OTHER", investigatorStaffId: h });
    }
    for (const h of [-1, 1.5, "2", NaN, null, undefined, 2 ** 31]) bad(gradeRequest, { version: h, harm: "MILD", category: "OTHER", investigatorStaffId: ID });
    bad(gradeRequest, { ...v, harm: "MILD", category: "OTHER", investigatorStaffId: ID, investigationDueOn: "2027-02-30" });
    bad(gradeRequest, { ...v, harm: "MILD", category: "OTHER", investigatorStaffId: ID, serious: true });
    bad(gradeRequest, { ...v, harm: "MILD", category: "OTHER", investigatorStaffId: ID, gradedByStaffId: ID });
  });
  it("investigator and due date need a reason", () => {
    ok(investigatorRequest, { ...v, investigatorStaffId: ID, reason: "Went on leave" });
    ok(dueDateRequest, { ...v, investigationDueOn: "2027-01-05", reason: "More time" });
    for (const h of HOSTILE) {
      bad(investigatorRequest, { ...v, investigatorStaffId: ID, reason: h });
      bad(dueDateRequest, { ...v, investigationDueOn: "2027-01-05", reason: h });
    }
    bad(investigatorRequest, { ...v, investigatorStaffId: ID, reason: "ab" });
    bad(investigatorRequest, { ...v, investigatorStaffId: ID, reason: "x".repeat(501) });
  });
  it("findings need text and 1 to 10 distinct factors", () => {
    const f = { ...v, findings: "The bed rail was not raised after the round.", contributingFactors: ["COMMUNICATION", "EQUIPMENT"] };
    ok(findingsRequest, f);
    bad(findingsRequest, { ...f, contributingFactors: [] });
    bad(findingsRequest, { ...f, contributingFactors: ["EQUIPMENT", "EQUIPMENT"] });
    bad(findingsRequest, { ...f, contributingFactors: ["NOPE"] });
    bad(findingsRequest, { ...f, contributingFactors: "EQUIPMENT" });
    bad(findingsRequest, { ...f, contributingFactors: Array(11).fill("OTHER") });
    bad(findingsRequest, { ...f, findings: "short" });
    bad(findingsRequest, { ...f, findings: "x".repeat(4001) });
    for (const h of HOSTILE) bad(findingsRequest, { ...f, findings: h });
  });
  it("close, decline and the action steps", () => {
    ok(closeRequest, { ...v, closureNote: "Thank you; the rails are now checked every round." });
    bad(closeRequest, { ...v, closureNote: "short" });
    bad(closeRequest, { ...v, closureNote: "x".repeat(2001) });
    expect(ok(declineRequest, { ...v, reason: "Duplicate" })).toMatchObject({ duplicateOfId: null });
    ok(declineRequest, { ...v, reason: "Duplicate", duplicateOfId: ID2 });
    bad(declineRequest, { ...v, reason: "Duplicate", duplicateOfId: "IR-2627-000001" });
    ok(actionDoneRequest, { ...v, note: "Rails checked" });
    ok(actionDropRequest, { ...v, reason: "No longer needed" });
    for (const h of HOSTILE) {
      bad(closeRequest, { ...v, closureNote: h });
      bad(declineRequest, { ...v, reason: h });
      bad(actionDoneRequest, { ...v, note: h });
      bad(actionDropRequest, { ...v, reason: h });
    }
    bad(actionDoneRequest, { note: "Rails checked" });
    bad(closeRequest, { ...v, closureNote: "Thank you; all done now.", closedBy: ID });
  });
  it("adding an action and a note", () => {
    ok(addActionRequest, { description: "Check the rails", ownerStaffId: ID, dueOn: "2027-01-05" });
    ok(noteRequest, { note: "Seen again today" });
    for (const h of HOSTILE) {
      bad(addActionRequest, { description: h, ownerStaffId: ID, dueOn: "2027-01-05" });
      bad(addActionRequest, { description: "Check the rails", ownerStaffId: h, dueOn: "2027-01-05" });
      bad(addActionRequest, { description: "Check the rails", ownerStaffId: ID, dueOn: h });
      bad(noteRequest, { note: h });
    }
    bad(addActionRequest, { description: "Check the rails", ownerStaffId: ID, dueOn: "2027-01-05", status: "DONE" });
    bad(addActionRequest, { description: "x".repeat(1001), ownerStaffId: ID, dueOn: "2027-01-05" });
    bad(noteRequest, { note: "x".repeat(1001) });
  });
});

describe("answers", () => {
  const person = { staffId: ID, fullName: "A" };
  const unit = { id: ID, name: "Ward" };
  const youCan = { grade: false, changeInvestigator: false, changeDueDate: false, recordFindings: false, addAction: false, close: false, decline: false, addNote: true, dropAction: false };
  it("the incident view lets every viewer-specific field be absent, and the reporter be a person or Confidential", () => {
    const base = { id: ID, number: "IR-2627-000001", status: "REPORTED", category: "OTHER", unit, version: 0, viewKinds: ["REPORTER"], youCan };
    ok(incidentAnswer, { incident: base });
    ok(incidentAnswer, { incident: { ...base, viewKinds: ["INVESTIGATOR"], reporter: "Confidential" } });
    ok(incidentAnswer, { incident: { ...base, viewKinds: ["FULL"], reporter: person } });
    bad(incidentAnswer, { incident: { ...base, reporter: "Rana" } });
    bad(incidentAnswer, { incident: { ...base, viewKinds: [] } });
    bad(incidentAnswer, { incident: { ...base, status: "WEIRD" } });
    bad(incidentAnswer, { incident: { ...base, youCan: {} } });
    bad(incidentAnswer, {});
  });
  it("the rows, counts, lookups and people", () => {
    ok(mineAnswer, { rows: [{ id: ID, number: "IR-2627-000001", reportedAt: T, occurredAt: T, unit, category: "OTHER", status: "CLOSED", closureNote: null }], nextCursor: null });
    ok(workAnswer, {
      tab: "MY_ACTIONS",
      rows: [
        { kind: "ACTION", action: { id: ID, version: 1, description: "d", dueOn: "2026-12-20", overdue: true, status: "OPEN" }, incident: { id: ID, number: "IR-2627-000001", category: "OTHER", unit, status: "INVESTIGATING" } },
        { kind: "INVESTIGATION", incident: { id: ID, number: "IR-2627-000001", category: "OTHER", unit, status: "INVESTIGATING", reportedAt: T, investigationDueOn: null, overdue: false } },
      ],
      nextCursor: "c",
    });
    bad(workAnswer, { tab: "MY_ACTIONS", rows: [{ kind: "OTHER" }], nextCursor: null });
    ok(actionListRow, { id: ID, version: 0, description: "d", owner: person, dueOn: "2026-12-20", status: "OPEN", overdue: true, daysOverdue: 3, incident: { id: ID, number: "IR-2627-000001", category: "OTHER", unit } });
    ok(countsAnswer, { toGrade: null, overdueInvestigations: null, overdueActions: null, myOpenWork: { toInvestigate: 0, myActions: 1, total: 1 } });
    bad(countsAnswer, { toGrade: 1 });
    ok(lookupsAnswer, { categories: [{ value: "OTHER", label: "Other" }], harmLevels: [{ value: "DEATH", label: "Death", serious: true }], contributingFactors: [], units: [unit], dueDefaults: { seriousDays: 7, otherDays: 30, maxDays: 90 }, reportWithinDays: 90 });
    ok(peopleAnswer, { staff: [{ staffId: ID, fullName: "A", designation: null, department: "Medicine" }] });
    bad(peopleAnswer, { staff: [{ staffId: ID }] });
  });
});
