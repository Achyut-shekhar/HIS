// Synthetic Discharge tab data for frontend tests: made-up names, shaped as the header of shared/src/contracts/discharge.js describes.
import { ADMISSION_ID, CONSULTANT, PAT, uuid } from "../chart/chart-fixtures.js";

export { ADMISSION_ID, uuid };
export const ADVICE_ID = uuid("ad");
export const VERSION_ID = uuid("v1");
export const NURSING_ID = uuid("c7");
export const REPORT_ID = uuid("f1");
export const WHO = Object.freeze({ staffId: uuid("a5"), fullName: "Dr Zqfive Nmq" });
export const PATIENT = Object.freeze({ id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName, sex: "FEMALE", ageText: "40 y", ageYears: 40 });

export const READ = ["inpatient.discharge.read", "inpatient.chart.read", "inpatient.admission.read"];
export const DOCTOR = [...READ, "inpatient.discharge.advise", "inpatient.discharge.summary.write", "inpatient.discharge.summary.sign"];
export const NURSE = [...READ, "inpatient.discharge.clearance.nursing", "inpatient.ward.care"];
export const PHARMACIST = [...READ, "inpatient.discharge.clearance.pharmacy"];

export const advice = (over = {}) => ({
  id: ADVICE_ID,
  version: 2,
  admissionId: ADMISSION_ID,
  status: "LIVE",
  adviceAt: "2026-12-19T04:00:00.000Z",
  expectedDepartureAt: "2026-12-20T09:00:00.000Z",
  note: null,
  advisedBy: WHO,
  withdrawal: null,
  changes: [],
  ...over,
});

export const head = (over = {}) => ({ id: VERSION_ID, versionNo: 1, status: "DRAFT", version: 4, draftedBy: WHO, draftedAt: "2026-12-19T05:00:00.000Z", signedBy: null, signedAt: null, amendmentReason: null, ...over });

export const sections = (over = {}) => ({
  header: { patient: PATIENT, ipNo: "IP-2627-000001", admittedAt: "2026-12-17T03:00:00.000Z", department: { id: uuid("d1"), name: "Medicine" }, consultant: CONSULTANT, ward: { id: uuid("w1"), name: "Medical ward" }, bed: { id: uuid("b1"), code: "MW-01" }, dischargeDate: "2026-12-20" },
  diagnoses: { provisional: "Fever under study", finalDiagnoses: [] },
  procedures: { otCases: [], bedside: [] },
  keyResults: { available: [{ kind: "LAB", reportId: REPORT_ID, test: "Complete blood count", date: "2026-12-18", flags: ["Low"] }], included: [] },
  course: null,
  condition: null,
  conditionText: null,
  medicines: [],
  allergies: { reviewed: true, noKnownAllergies: true, items: [] },
  followUp: { date: null, department: null, doctor: null, instructions: null },
  advice: { diet: null, activity: null, warningSigns: null },
  ...over,
});

export const reasons = (codes = []) => codes.map(([code, text]) => ({ code, text }));

export function discharge(over = {}) {
  return {
    admissionId: ADMISSION_ID,
    ipNo: "IP-2627-000001",
    status: "IN_WARD",
    patient: PATIENT,
    department: { id: uuid("d1"), name: "Medicine" },
    consultant: CONSULTANT,
    bed: { id: uuid("b1"), code: "MW-01" },
    ward: { id: uuid("w1"), name: "Medical ward" },
    advice: null,
    adviceHistory: [],
    clock: null,
    summary: null,
    clearances: { nursing: null, pharmacy: null },
    clearanceHistory: [],
    devicesActive: [],
    returnsPending: 0,
    openLabels: 0,
    readiness: { finalBill: { ready: false, reasons: reasons([["NO_LIVE_ADVICE", "Discharge is not advised"]]) }, gatePass: { ready: false, reasons: reasons([["NO_SIGNED_SUMMARY", "The summary is not signed"]]) } },
    gatePass: null,
    end: null,
    youCan: {
      advise: false, change: false, withdraw: false, writeSummary: false, signSummary: false, amend: false, print: false,
      recordNursingClearance: false, recordPharmacyClearance: false, undoNursingClearance: false, undoPharmacyClearance: false, issueGatePass: false, recordDeparture: false,
    },
    ...over,
  };
}

export const clearance = (kind, over = {}) => ({
  id: kind === "NURSING" ? NURSING_ID : uuid("c8"),
  version: 1,
  kind,
  admissionId: ADMISSION_ID,
  recordedBy: WHO,
  recordedAt: "2026-12-20T05:00:00.000Z",
  ticks: kind === "NURSING" ? { linesAndDevicesRemoved: true, belongingsHandedOver: true, medicinesSentBack: true } : null,
  undone: null,
  ...over,
});
