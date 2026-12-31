// Synthetic incident data for frontend tests: made-up names, shaped as the header of shared/src/contracts/incidents.js describes and checked against the shared
// answer schemas. Instants and dates are relative to now, never fixed, so a test does not break when the real date passes.
import { actionListRow, actionsListAnswer, countsAnswer, incidentAnswer, incidentsAnswer, lookupsAnswer, mineAnswer, peopleAnswer, workAnswer } from "@his/shared/contracts/incidents";
import { addDays, hospitalDate } from "@his/shared/dates";
import { uuid } from "../../opd/test-fixtures.js";

export { uuid };
export const TODAY = hospitalDate();
export const ME_STAFF = uuid("a1");
export const INCIDENT_ID = uuid("c1");
export const ACTION_ID = uuid("d1");
export const UNIT = Object.freeze({ id: uuid("b1"), name: "Medical ward" });
export const REPORTER = Object.freeze({ staffId: uuid("a2"), fullName: "Rekha Reporter" });
export const INVESTIGATOR = Object.freeze({ staffId: uuid("a3"), fullName: "Irfan Investigator" });
export const OWNER = Object.freeze({ staffId: uuid("a4"), fullName: "Omkar Owner" });
export const READ = ["quality.incident.read", "quality.incident.manage"];
export const NUMBER = "IR-2026-000001";
export const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

export const NO_CAN = Object.freeze({ grade: false, changeInvestigator: false, changeDueDate: false, recordFindings: false, addAction: false, close: false, decline: false, addNote: false, dropAction: false });
export const actionRow = (over = {}) => ({
  id: ACTION_ID,
  version: 1,
  description: "Retrain the ward on the falls checklist",
  owner: OWNER,
  dueOn: addDays(TODAY, 5),
  status: "OPEN",
  overdue: false,
  doneAt: null,
  doneNote: null,
  droppedReason: null,
  youCan: { done: false, drop: false },
  ...over,
});

/** A view for the quality team (FULL). */
export const fullView = (over = {}) => ({
  id: INCIDENT_ID,
  number: NUMBER,
  status: "REPORTED",
  category: "PATIENT_FALL",
  unit: UNIT,
  version: 1,
  viewKinds: ["FULL"],
  youCan: { ...NO_CAN },
  reportedAt: hoursAgo(5),
  occurredAt: hoursAgo(6),
  description: "A patient slipped near the bathroom door",
  immediateAction: "Helped the patient up and told the doctor",
  reporterHarm: "MILD",
  closureNote: null,
  patient: null,
  grading: null,
  serious: false,
  investigator: null,
  investigationDueOn: null,
  overdue: false,
  findings: null,
  contributingFactors: [],
  findingsBy: null,
  findingsAt: null,
  closedBy: null,
  closedAt: null,
  declinedReason: null,
  duplicateOf: null,
  openActionCount: 0,
  actions: [],
  timeline: [{ id: uuid("e1"), kind: "REPORTED", at: hoursAgo(5), by: REPORTER, note: null }],
  reporter: REPORTER,
  patientUhidEntered: null,
  ...over,
});
/** The reporter's own view. */
export const reporterView = (over = {}) => ({
  id: INCIDENT_ID,
  number: NUMBER,
  status: "REPORTED",
  category: "PATIENT_FALL",
  unit: UNIT,
  version: 1,
  viewKinds: ["REPORTER"],
  youCan: { ...NO_CAN, addNote: true },
  reportedAt: hoursAgo(5),
  occurredAt: hoursAgo(6),
  description: "A patient slipped near the bathroom door",
  immediateAction: null,
  reporterHarm: "MILD",
  closureNote: null,
  ...over,
});
/** The investigator's view: the reporter is "Confidential". */
export const investigatorView = (over = {}) => {
  const { patientUhidEntered: _omit, ...rest } = fullView({ status: "INVESTIGATING", viewKinds: ["INVESTIGATOR"], reporter: "Confidential", investigator: INVESTIGATOR });
  return { ...rest, ...over };
};
/** An action owner's view: no description, findings or patient. */
export const ownerView = (over = {}) => ({
  id: INCIDENT_ID,
  number: NUMBER,
  status: "INVESTIGATING",
  category: "PATIENT_FALL",
  unit: UNIT,
  version: 2,
  viewKinds: ["OWNER"],
  youCan: { ...NO_CAN },
  myActions: [actionRow({ youCan: { done: true, drop: false } })],
  ...over,
});

export const incidentBody = (view) => incidentAnswer.parse({ incident: view });
export const mineBody = (rows) => mineAnswer.parse({ rows, nextCursor: null });
export const workBody = (tab, rows) => workAnswer.parse({ tab, rows, nextCursor: null });
export const incidentsBody = (rows) => incidentsAnswer.parse({ rows, nextCursor: null });
export const actionsBody = (rows) => actionsListAnswer.parse({ rows, nextCursor: null });
export const peopleBody = (staff) => peopleAnswer.parse({ staff });
export const countsBody = (over = {}) => countsAnswer.parse({ toGrade: null, overdueInvestigations: null, overdueActions: null, myOpenWork: { toInvestigate: 0, myActions: 0, total: 0 }, ...over });

export const myReportRow = (over = {}) => ({ id: INCIDENT_ID, number: NUMBER, reportedAt: hoursAgo(5), occurredAt: hoursAgo(6), unit: UNIT, category: "PATIENT_FALL", status: "REPORTED", closureNote: null, ...over });
export const incidentRow = (over = {}) => ({
  id: INCIDENT_ID,
  number: NUMBER,
  reportedAt: hoursAgo(5),
  occurredAt: hoursAgo(6),
  unit: UNIT,
  category: "PATIENT_FALL",
  reporterHarm: "MILD",
  gradedHarm: null,
  serious: false,
  status: "REPORTED",
  reporter: REPORTER,
  investigator: null,
  investigationDueOn: null,
  overdue: false,
  openActions: 0,
  overdueActions: 0,
  ...over,
});
export const workInvestigation = (over = {}) => ({ kind: "INVESTIGATION", incident: { id: INCIDENT_ID, number: NUMBER, category: "PATIENT_FALL", unit: UNIT, status: "INVESTIGATING", reportedAt: hoursAgo(50), investigationDueOn: addDays(TODAY, -1), overdue: true, ...over } });
export const workAction = (over = {}) => ({
  kind: "ACTION",
  action: { id: ACTION_ID, version: 1, description: "Retrain the ward on the falls checklist", dueOn: addDays(TODAY, 2), overdue: false, status: "OPEN", ...over },
  incident: { id: INCIDENT_ID, number: NUMBER, category: "PATIENT_FALL", unit: UNIT, status: "INVESTIGATING" },
});
export const listActionRow = (over = {}) => actionListRow.parse({ id: ACTION_ID, version: 1, description: "Retrain the ward on the falls checklist", owner: OWNER, dueOn: addDays(TODAY, -3), status: "OPEN", overdue: true, daysOverdue: 3, incident: { id: INCIDENT_ID, number: NUMBER, category: "PATIENT_FALL", unit: UNIT }, ...over });

export const LOOKUPS = lookupsAnswer.parse({
  categories: [
    { value: "PATIENT_FALL", label: "Patient fall" },
    { value: "MEDICATION_ERROR", label: "Medication error" },
  ],
  harmLevels: [
    { value: "NEAR_MISS", label: "Near miss", serious: false },
    { value: "NO_HARM", label: "No harm", serious: false },
    { value: "MILD", label: "Mild", serious: false },
    { value: "MODERATE", label: "Moderate", serious: false },
    { value: "SEVERE", label: "Severe", serious: true },
    { value: "DEATH", label: "Death", serious: true },
  ],
  contributingFactors: [{ value: "COMMUNICATION", label: "Communication" }],
  units: [UNIT],
  dueDefaults: { seriousDays: 7, otherDays: 30, maxDays: 90 },
  reportWithinDays: 90,
});
