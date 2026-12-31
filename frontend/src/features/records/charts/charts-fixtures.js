// Synthetic medical-records data for frontend tests: made-up names, shaped as the header of shared/src/contracts/records.js describes and checked
// against the shared answer schemas. Dates are relative to now, never fixed, so a test does not break when the real date passes.
import { chartListAnswer, deficienciesAnswer, recordAnswer } from "@his/shared/contracts/records";
import { hospitalDate } from "@his/shared/dates";
import { uuid } from "../../opd/test-fixtures.js";

export { uuid };
export const ADMISSION_ID = uuid("a1");
export const TODAY = hospitalDate();
export const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
export const NOW = new Date().toISOString();
export const OFFICER = ["records.chart.read", "records.chart.code", "records.chart.close", "records.chart.reopen.propose"];
export const READER = ["records.chart.read"];
export const PATIENT = Object.freeze({ id: uuid("90"), uhid: "H26270000001", fullName: "Qwertyu Asdfghj" });
export const DEPT = Object.freeze({ id: uuid("d1"), name: "Medicine" });
export const PERSON = Object.freeze({ staffId: uuid("c1"), fullName: "Dr Zqtwo Lmn" });
export const OFFICER_PERSON = Object.freeze({ staffId: uuid("c2"), fullName: "Rkvbn Officer" });

export const chartRow = (over = {}) => ({
  admissionId: ADMISSION_ID,
  ipNo: "IP-2627-000001",
  patient: PATIENT,
  department: DEPT,
  consultant: PERSON,
  endKind: "DISCHARGED",
  endedAt: daysAgo(2),
  daysSinceEnd: 2,
  overdue: false,
  status: "NOT_STARTED",
  completeness: { resolved: 6, total: 8 },
  coded: false,
  medicoLegal: false,
  closedAt: null,
  retainUntil: null,
  retentionHold: false,
  changedAfterClosure: false,
  ...over,
});
export const listAnswerOf = (rows, over = {}) =>
  chartListAnswer.parse({
    now: NOW,
    today: TODAY,
    refreshSeconds: 60,
    tab: "TO_DO",
    counts: { TO_DO: rows.length, READY: 1, CLOSED: 4, CHANGED: 2, DUE_REVIEW: 0 },
    departments: [DEPT],
    rows,
    nextCursor: null,
    ...over,
  });

export const item = (id, label, owner, over = {}) => ({ id, label, status: "ok", owner, detail: null, manual: false, fixAt: null, accepted: null, ...over });
export const ITEMS = () => [
  item("GENERAL_CONSENT", "General consent recorded", "NURSE"),
  item("DISCHARGE_SUMMARY_SIGNED", "Discharge summary signed", "DOCTOR", { status: "missing", fixAt: "Amend the discharge summary on the Discharge tab" }),
  item("FILE_RECEIVED", "Physical file received by medical records", "RECORDS", { status: "missing", manual: true }),
  item("PAPER_FILED", "Paper pages filed", "RECORDS", { status: "missing", manual: true }),
];

export const recordOf = (over = {}, chartOver = {}, youCan = {}) => ({
  admissionId: ADMISSION_ID,
  ipNo: "IP-2627-000001",
  patient: { ...PATIENT, sex: "FEMALE", ageText: "40 years", ageYears: 40 },
  department: DEPT,
  consultant: PERSON,
  ward: { id: uuid("9c"), name: "Medical ward" },
  bed: { id: uuid("b1"), code: "M-29" },
  admittedAt: daysAgo(6),
  endKind: "DISCHARGED",
  endedAt: daysAgo(2),
  daysSinceEnd: 2,
  overdue: false,
  medicoLegal: false,
  chart: {
    id: null,
    status: "NOT_STARTED",
    version: 0,
    fileReceivedOn: null,
    fileReceivedBy: null,
    closureNo: 0,
    closedAt: null,
    closedBy: null,
    retentionClass: null,
    retainUntil: null,
    retentionHold: false,
    retentionRuleId: null,
    ...chartOver,
  },
  completeness: { items: ITEMS(), resolved: 1, total: 4 },
  coding: { principal: null, secondary: [], externalCause: null, underlyingCause: null, procedures: [] },
  suggestions: { provisional: null, finalDiagnoses: [], deathCause: null, procedures: [] },
  history: [],
  changedAfterClosure: [],
  reopenPending: null,
  blockers: [{ code: "ITEMS_OPEN", text: "Some completeness items are missing; fix them or accept them as missing" }],
  youCan: { receive: true, tickManual: true, acceptMissing: true, saveCoding: true, close: true, proposeReopen: false, openChart: true, ...youCan },
  ...over,
});
export const recordBody = (record) => recordAnswer.parse({ chart: record });

export const deficiencyRow = (over = {}) => ({
  admissionId: ADMISSION_ID,
  ipNo: "IP-2627-000001",
  patient: PATIENT,
  department: DEPT,
  endedAt: daysAgo(9),
  daysSinceEnd: 9,
  overdue: true,
  items: [
    { id: "DISCHARGE_SUMMARY_SIGNED", label: "Discharge summary signed", owner: "DOCTOR", fixAt: "Amend the discharge summary on the Discharge tab" },
    { id: "FILE_RECEIVED", label: "Physical file received by medical records", owner: "RECORDS", fixAt: null },
  ],
  ...over,
});
export const deficienciesBody = (rows) => deficienciesAnswer.parse({ now: NOW, rows, nextCursor: null });
