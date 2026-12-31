// Synthetic ward-care data for frontend tests: made-up names, shaped as the API answers (the header comment of
// shared/src/contracts/ward-care.js). The requests the screens send are checked against the shared schemas by the tests.
import { ADMISSION_ID, CONSULTANT, PAT, UNIT_ID, uuid } from "../test-fixtures.js";

export { ADMISSION_ID, CONSULTANT, PAT, UNIT_ID, uuid };
export const ENCOUNTER_ID = uuid("e1");
export const ME_DOCTOR = Object.freeze({ staffId: uuid("a2"), fullName: "Dr Zqtwo Lmn" });
export const NURSE = Object.freeze({ staffId: uuid("a3"), fullName: "Nurse Rtyu Bnm" });

export const DOCTOR_CODES = Object.freeze([
  "inpatient.chart.read",
  "inpatient.round.write",
  "inpatient.order.place",
  "inpatient.ews.review",
  "inpatient.admission.read",
  "inpatient.transfer.request",
  "patients.allergy.read",
  "opd.consult.note",
  "opd.order.place",
  "lab.report.read",
  "radiology.report.read",
]);
export const NURSE_CODES = Object.freeze(["inpatient.chart.read", "inpatient.observation.record", "inpatient.admission.read", "inpatient.ward.care"]);

export const score = (over = {}) => ({
  calculated: true,
  recorded: 7,
  total: 6,
  highestSingle: 2,
  band: "MEDIUM",
  points: { RESPIRATORY_RATE: 2, SPO2: 1, OXYGEN: 0, SYSTOLIC_BP: 1, PULSE: 1, CONSCIOUSNESS: 0, TEMPERATURE: 1 },
  scaleVersion: 1,
  provisional: true,
  ...over,
});

export function chart(over = {}) {
  return {
    admissionId: ADMISSION_ID,
    admissionNo: "IP-2627-000001",
    status: "IN_WARD",
    patient: { id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName, sex: "FEMALE", ageText: "40 y", ageYears: 40 },
    ipNo: "IP-2627-000001",
    department: { id: uuid("d1"), name: "Medicine" },
    consultant: CONSULTANT,
    bed: { id: uuid("b1"), code: "MW-01", unitId: UNIT_ID, unitName: "Medical ward" },
    wardArrivedAt: "2026-12-18T03:00:00.000Z",
    dayOfStay: 2,
    allergies: { reviewed: false, noKnownAllergies: false, items: [] },
    latest: { observationId: uuid("o1"), observedAt: "2026-12-18T05:00:00.000Z", score: score(), enteredBy: NURSE },
    scale: { version: 1, status: "PROVISIONAL", provisional: true, name: "NEWS2-based default" },
    needsReview: true,
    observationsDueAt: "2026-12-18T06:00:00.000Z",
    observationsOverdue: false,
    seenToday: false,
    notSeenToday: true,
    lastRoundAt: "2026-12-17T05:00:00.000Z",
    lastRoundBy: CONSULTANT,
    fluidBalanceTodayMl: 350,
    risksDue: [],
    youCan: { writeRound: true, placeOrders: true, recordObservations: false, review: true, amendableNoteIds: [] },
    ...over,
  };
}

export const version = (over = {}) => ({
  versionNo: 1,
  findings: "Cough and fever for two days",
  assessment: "Chest infection",
  plan: "Antibiotics and review tomorrow",
  signedAt: "2026-12-17T05:00:00.000Z",
  signedBy: CONSULTANT,
  amendmentReason: null,
  ...over,
});

export const note = (over = {}) => ({
  id: uuid("n1"),
  admissionId: ADMISSION_ID,
  author: CONSULTANT,
  firstSignedAt: "2026-12-17T05:00:00.000Z",
  latestSignedAt: "2026-12-17T05:00:00.000Z",
  currentVersionNo: 1,
  versions: [version()],
  youCanAmend: false,
  ...over,
});

export const CBC = Object.freeze({ id: uuid("a1"), code: "ZQ-CBC", name: "Zq complete blood count", category: "INVESTIGATION", departmentName: "Pathology" });
export const XRAY = Object.freeze({ id: uuid("a2"), code: "RAD-CXR", name: "Zq chest X-ray", category: "INVESTIGATION", departmentName: "Radiology" });

export const orderItem = (over = {}) => ({
  id: uuid("i1"),
  version: 0,
  orderId: uuid("o9"),
  service: CBC,
  priority: "ROUTINE",
  note: null,
  status: "ORDERED",
  orderedAt: "2026-12-18T04:00:00.000Z",
  orderedOn: "2026-12-18",
  orderedBy: ME_DOCTOR,
  cancelledAt: null,
  cancelReason: null,
  progress: "ORDERED",
  kind: "LAB",
  report: null,
  critical: false,
  canCancel: true,
  ...over,
});

export const wardRoundRow = (over = {}) => ({
  admissionId: ADMISSION_ID,
  admissionNo: "IP-2627-000001",
  patient: { id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName, sex: "FEMALE", ageText: "40 y" },
  ward: { id: UNIT_ID, name: "Medical ward" },
  bed: { id: uuid("b1"), code: "MW-01" },
  consultant: CONSULTANT,
  department: { id: uuid("d1"), name: "Medicine" },
  daysSinceAdmission: 2,
  lastRoundAt: null,
  lastRoundBy: null,
  seenToday: false,
  notSeenToday: true,
  band: "HIGH",
  scoredAt: "2026-12-18T05:00:00.000Z",
  needsReview: true,
  ...over,
});
