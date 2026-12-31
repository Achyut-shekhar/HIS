import { describe, expect, it } from "vitest";
import {
  CONFIDENTIAL_REPORTER,
  CONTRIBUTING_FACTORS,
  CONTRIBUTING_FACTOR_LABELS,
  HARM_LEVELS,
  HARM_LABELS,
  INCIDENT_ACTIONS,
  INCIDENT_CATEGORIES,
  INCIDENT_CATEGORY_LABELS,
  INCIDENT_NUMBER_PATTERN,
  INCIDENT_STATUSES,
  INCIDENT_TRANSITIONS,
  INCIDENT_VIEW_FIELDS,
  actionRefusal,
  actionYouCan,
  daysOverdue,
  defaultInvestigationDue,
  dueDateProblem,
  incidentNextStatus,
  incidentRefusal,
  incidentTimeProblem,
  incidentViewKinds,
  incidentYouCan,
  isActionOverdue,
  isIncidentNumber,
  isInvestigationOverdue,
  isSeriousHarm,
  isSeriousIncident,
  ownIncidentReason,
  pickIncidentView,
} from "./incident-rules.js";

const NOW = "2026-12-23T06:00:00.000Z";
const person = { staffId: "s1", fullName: "Rana" };

describe("lists", () => {
  it("have a label for every value", () => {
    for (const c of INCIDENT_CATEGORIES) expect(INCIDENT_CATEGORY_LABELS[c]).toBeTruthy();
    for (const h of HARM_LEVELS) expect(HARM_LABELS[h]).toBeTruthy();
    for (const f of CONTRIBUTING_FACTORS) expect(CONTRIBUTING_FACTOR_LABELS[f]).toBeTruthy();
    expect(INCIDENT_CATEGORIES).toHaveLength(15);
    expect(CONTRIBUTING_FACTORS).toHaveLength(10);
  });
  it("number pattern is IR-<4 digits>-<6 or more digits>", () => {
    for (const ok of ["IR-2627-000001", "IR-2627-1234567"]) expect(isIncidentNumber(ok)).toBe(true);
    for (const bad of ["IR-2627-00001", "IR-26-000001", "ir-2627-000001", "IR-2627-000001x", "", null, undefined, 5]) expect(isIncidentNumber(bad)).toBe(false);
    expect(INCIDENT_NUMBER_PATTERN.test("IR-2627-000001\n")).toBe(false);
  });
});

describe("serious (QG4)", () => {
  it("is SEVERE or DEATH as reported or graded", () => {
    expect(HARM_LEVELS.filter(isSeriousHarm)).toEqual(["SEVERE", "DEATH"]);
    expect(isSeriousIncident("MILD")).toBe(false);
    expect(isSeriousIncident("SEVERE")).toBe(true);
    expect(isSeriousIncident("MILD", "DEATH")).toBe(true);
    expect(isSeriousIncident("MILD", "MODERATE")).toBe(false);
  });
});

describe("the machine", () => {
  it("leads along E2's table and refuses the rest", () => {
    expect(incidentNextStatus("GRADE", "REPORTED")).toBe("INVESTIGATING");
    expect(incidentNextStatus("GRADE", "INVESTIGATING")).toBeUndefined();
    expect(incidentNextStatus("RECORD_FINDINGS", "INVESTIGATING")).toBe("FINDINGS_RECORDED");
    expect(incidentNextStatus("CLOSE", "FINDINGS_RECORDED")).toBe("CLOSED");
    expect(incidentNextStatus("CLOSE", "INVESTIGATING")).toBeUndefined();
    expect(incidentNextStatus("DECLINE", "REPORTED")).toBe("DECLINED");
    expect(incidentNextStatus("DECLINE", "FINDINGS_RECORDED")).toBeUndefined();
    expect(incidentNextStatus("ADD_ACTION", "FINDINGS_RECORDED")).toBe("FINDINGS_RECORDED");
    expect(incidentNextStatus("ADD_ACTION", "REPORTED")).toBeUndefined();
    expect(incidentNextStatus("NOPE", "REPORTED")).toBeUndefined();
    for (const a of INCIDENT_ACTIONS) for (const s of ["CLOSED", "DECLINED"]) expect(incidentNextStatus(a, s), `${a} ${s}`).toBeUndefined();
    for (const t of Object.values(INCIDENT_TRANSITIONS)) for (const s of t.from) expect(INCIDENT_STATUSES).toContain(s);
  });
});

describe("incidentRefusal", () => {
  const mgr = { canManage: true };
  it("lets the quality team grade a REPORTED incident but never the reporter", () => {
    expect(incidentRefusal("GRADE", { status: "REPORTED", ...mgr })).toBeNull();
    expect(incidentRefusal("GRADE", { status: "REPORTED", ...mgr, isReporter: true })).toBe("OWN_INCIDENT");
    expect(incidentRefusal("GRADE", { status: "REPORTED" })).toBe("NOT_ALLOWED");
    expect(incidentRefusal("GRADE", { status: "REPORTED", isInvestigator: true })).toBe("NOT_ALLOWED");
  });
  it("checks the person before the state, then the state, then open actions", () => {
    expect(incidentRefusal("GRADE", { status: "CLOSED" })).toBe("NOT_ALLOWED");
    expect(incidentRefusal("GRADE", { status: "CLOSED", ...mgr })).toBe("INCIDENT_NOT_OPEN");
    expect(incidentRefusal("GRADE", { status: "DECLINED", ...mgr })).toBe("INCIDENT_NOT_OPEN");
    expect(incidentRefusal("GRADE", { status: "INVESTIGATING", ...mgr })).toBe("WRONG_STATE");
    expect(incidentRefusal("CLOSE", { status: "FINDINGS_RECORDED", ...mgr, openActions: 1 })).toBe("ACTIONS_OPEN");
    expect(incidentRefusal("CLOSE", { status: "FINDINGS_RECORDED", ...mgr, openActions: 0 })).toBeNull();
    expect(incidentRefusal("CLOSE", { status: "INVESTIGATING", ...mgr, openActions: 1 })).toBe("WRONG_STATE");
  });
  it("never lets the investigator close, and the reporter does nothing but add a note", () => {
    expect(incidentRefusal("CLOSE", { status: "FINDINGS_RECORDED", ...mgr, isInvestigator: true })).toBe("OWN_INCIDENT");
    expect(ownIncidentReason({ isInvestigator: true })).toBe("INVESTIGATOR");
    expect(ownIncidentReason({ isReporter: true })).toBe("REPORTER");
    for (const a of INCIDENT_ACTIONS.filter((x) => x !== "ADD_NOTE")) {
      expect(incidentRefusal(a, { status: "INVESTIGATING", ...mgr, isReporter: true }), a).toBe("OWN_INCIDENT");
    }
    expect(incidentRefusal("ADD_NOTE", { status: "INVESTIGATING", isReporter: true })).toBeNull();
    expect(incidentRefusal("ADD_NOTE", { status: "CLOSED", isReporter: true })).toBe("INCIDENT_NOT_OPEN");
    expect(incidentRefusal("ADD_NOTE", { status: "REPORTED" })).toBe("NOT_ALLOWED");
  });
  it("lets the investigator record findings and add actions, not change their own grading", () => {
    const inv = { status: "INVESTIGATING", isInvestigator: true };
    expect(incidentRefusal("RECORD_FINDINGS", inv)).toBeNull();
    expect(incidentRefusal("ADD_ACTION", inv)).toBeNull();
    expect(incidentRefusal("CHANGE_INVESTIGATOR", inv)).toBe("NOT_ALLOWED");
    expect(incidentRefusal("CHANGE_DUE_DATE", inv)).toBe("NOT_ALLOWED");
    expect(incidentRefusal("DECLINE", inv)).toBe("NOT_ALLOWED");
    expect(incidentRefusal("DROP_ACTION", inv)).toBe("NOT_ALLOWED");
  });
  it("youCan follows the refusals", () => {
    const y = incidentYouCan({ status: "FINDINGS_RECORDED", canManage: true, openActions: 2 });
    expect(y).toMatchObject({ close: true, addAction: true, grade: false, decline: false, recordFindings: false, dropAction: true });
    expect(incidentYouCan({ status: "FINDINGS_RECORDED", canManage: true, isReporter: true })).toMatchObject({ close: false, dropAction: false, addNote: true });
    expect(Object.values(incidentYouCan({ status: "CLOSED", canManage: true })).some(Boolean)).toBe(false);
  });
});

describe("actionRefusal", () => {
  const base = { actionStatus: "OPEN", incidentStatus: "INVESTIGATING" };
  it("done is the owner's alone, drop the quality team's", () => {
    expect(actionRefusal("DONE", { ...base, isOwner: true })).toBeNull();
    expect(actionRefusal("DONE", { ...base, canManage: true })).toBe("NOT_ACTION_OWNER");
    expect(actionRefusal("DROP", { ...base, canManage: true })).toBeNull();
    expect(actionRefusal("DROP", { ...base, isOwner: true })).toBe("NOT_ALLOWED");
    expect(actionRefusal("DROP", { ...base, canManage: true, isReporter: true })).toBe("OWN_INCIDENT");
  });
  it("refuses a finished action or a frozen incident", () => {
    expect(actionRefusal("DONE", { ...base, isOwner: true, actionStatus: "DONE" })).toBe("ACTION_NOT_OPEN");
    expect(actionRefusal("DONE", { ...base, isOwner: true, actionStatus: "DROPPED" })).toBe("ACTION_NOT_OPEN");
    expect(actionRefusal("DONE", { ...base, isOwner: true, incidentStatus: "CLOSED" })).toBe("INCIDENT_NOT_OPEN");
    expect(actionYouCan({ ...base, isOwner: true })).toEqual({ done: true, drop: false });
  });
});

describe("dates (QG7, QG8), including the edges", () => {
  it("default due is 7 days for serious, 30 otherwise, across a month end", () => {
    expect(defaultInvestigationDue("2026-12-23", true)).toBe("2026-12-30");
    expect(defaultInvestigationDue("2026-12-23", false)).toBe("2027-01-22");
    expect(defaultInvestigationDue("2028-02-25", true)).toBe("2028-03-03");
  });
  it("a due date may be today and 90 days ahead, not yesterday or 91 days", () => {
    expect(dueDateProblem("2026-12-23", "2026-12-23")).toBeNull();
    expect(dueDateProblem("2026-12-23", "2026-12-22")).toBe("BEFORE_TODAY");
    expect(dueDateProblem("2026-12-23", "2027-03-23")).toBeNull();
    expect(dueDateProblem("2026-12-23", "2027-03-24")).toBe("TOO_FAR");
  });
  it("the event may be at most 90 x 24 hours before the report, never after it", () => {
    const now = Date.parse(NOW);
    expect(incidentTimeProblem(new Date(now), NOW)).toBeNull();
    expect(incidentTimeProblem(new Date(now + 1), NOW)).toBe("IN_FUTURE");
    expect(incidentTimeProblem(new Date(now - 90 * 86_400_000), NOW)).toBeNull();
    expect(incidentTimeProblem(new Date(now - 90 * 86_400_000 - 1), NOW)).toBe("TOO_OLD");
  });
  it("overdue is after the due date: a due date that is today is not overdue", () => {
    const inc = (status, d) => ({ status, investigationDueOn: d });
    expect(isInvestigationOverdue(inc("INVESTIGATING", "2026-12-23"), "2026-12-23")).toBe(false);
    expect(isInvestigationOverdue(inc("INVESTIGATING", "2026-12-22"), "2026-12-23")).toBe(true);
    expect(isInvestigationOverdue(inc("FINDINGS_RECORDED", "2026-12-01"), "2026-12-23")).toBe(false);
    expect(isInvestigationOverdue(inc("INVESTIGATING", null), "2026-12-23")).toBe(false);
    expect(isActionOverdue({ status: "OPEN", dueOn: "2026-12-23" }, "2026-12-23")).toBe(false);
    expect(isActionOverdue({ status: "OPEN", dueOn: "2026-12-22" }, "2026-12-23")).toBe(true);
    expect(isActionOverdue({ status: "DONE", dueOn: "2026-12-01" }, "2026-12-23")).toBe(false);
    expect(daysOverdue("2026-12-20", "2026-12-23")).toBe(3);
    expect(daysOverdue("2026-12-24", "2026-12-23")).toBe(0);
  });
});

describe("who sees what (QG5)", () => {
  const full = {
    id: "i1",
    number: "IR-2627-000001",
    status: "CLOSED",
    category: "PATIENT_FALL",
    unit: { id: "u", name: "Ward" },
    version: 3,
    viewKinds: [],
    youCan: {},
    reportedAt: "x",
    occurredAt: "x",
    description: "d",
    immediateAction: null,
    reporterHarm: "MILD",
    closureNote: "thanks",
    patient: { id: "p", uhid: "U1", fullName: "P" },
    patientUhidEntered: "U1",
    findings: "f",
    actions: [],
    myActions: [{ id: "a" }],
    timeline: [],
    reporter: person,
    grading: null,
  };
  it("orders the kinds and gives nobody else nothing", () => {
    expect(incidentViewKinds({ canRead: true, isReporter: true })).toEqual(["FULL", "REPORTER"]);
    expect(incidentViewKinds({ isInvestigator: true, isActionOwner: true })).toEqual(["INVESTIGATOR", "OWNER"]);
    expect(incidentViewKinds({})).toEqual([]);
    expect(pickIncidentView(full, [])).toBeNull();
  });
  it("shows the full view with the reporter's name to the read holder only", () => {
    const v = pickIncidentView(full, ["FULL"]);
    expect(v.reporter).toEqual(person);
    expect(v.patientUhidEntered).toBe("U1");
    expect(v.findings).toBe("f");
    expect("myActions" in v).toBe(false);
  });
  it("shows the investigator everything but the reporter and the UHID as typed", () => {
    const v = pickIncidentView(full, ["INVESTIGATOR"]);
    expect(v.reporter).toBe(CONFIDENTIAL_REPORTER);
    expect(v.findings).toBe("f");
    expect("patientUhidEntered" in v).toBe(false);
    expect(JSON.stringify(v)).not.toContain("Rana");
  });
  it("shows an action owner the incident's number, category, unit and status and their actions only", () => {
    const v = pickIncidentView(full, ["OWNER"]);
    expect(Object.keys(v).sort()).toEqual(["category", "id", "myActions", "number", "status", "unit", "version", "viewKinds", "youCan"].sort());
    expect("reporter" in v).toBe(false);
  });
  it("shows the reporter what they wrote and the closure note only once closed; no grading, investigator, findings or patient", () => {
    const v = pickIncidentView(full, ["REPORTER"]);
    expect(v.closureNote).toBe("thanks");
    for (const k of ["patient", "findings", "grading", "investigator", "actions", "timeline", "reporter", "patientUhidEntered", "myActions", "serious"]) expect(k in v, k).toBe(false);
    expect(pickIncidentView({ ...full, status: "INVESTIGATING", closureNote: "draft" }, ["REPORTER"]).closureNote).toBeNull();
    expect(pickIncidentView({ ...full, status: "INVESTIGATING", closureNote: "draft" }, ["REPORTER", "OWNER"]).closureNote).toBeNull();
  });
  it("gives a login in two roles the union, never more than FULL", () => {
    const v = pickIncidentView(full, ["OWNER", "REPORTER"]);
    expect(v.myActions).toHaveLength(1);
    expect(v.description).toBe("d");
    expect("reporter" in v).toBe(false);
    for (const kind of Object.keys(INCIDENT_VIEW_FIELDS)) expect(INCIDENT_VIEW_FIELDS.FULL.length).toBeGreaterThanOrEqual(INCIDENT_VIEW_FIELDS[kind].filter((f) => f !== "myActions").length);
  });
});
