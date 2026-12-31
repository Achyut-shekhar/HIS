// Synthetic emergency data for frontend tests: made-up names, shaped exactly like the API's answers
// (shared/src/contracts/emergency.js, its header comment).
import { PATIENT_ID, UHID, uuid } from "../opd/test-fixtures.js";

export { PATIENT_ID, UHID, uuid };
export const CASE_ID = uuid("e1");
export const MLC_ID = uuid("e2");
export const DOCTOR = Object.freeze({ staffId: uuid("a1"), fullName: "Dr Zqone Kxw" });
export const NURSE = Object.freeze({ staffId: uuid("a3"), fullName: "Nrs Qzthree Lmv" });
export const EDPATIENT = Object.freeze({ id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y", ageYears: 40, ageEstimated: false, isUnknown: false });
export const UNKNOWN_PATIENT = Object.freeze({ id: uuid(62), uhid: UHID, fullName: "Unknown male, about 35", sex: "MALE", ageText: "~35 y", ageYears: 35, ageEstimated: true, isUnknown: true });

export function boardRow(over = {}) {
  return {
    encounterId: CASE_ID,
    visitNo: "1234567897",
    version: 0,
    patient: EDPATIENT,
    arrivalMode: "AMBULANCE",
    category: "RED",
    categoryName: "Immediate",
    isMlc: false,
    arrivedAt: "2026-12-17T04:00:00.000Z",
    firstTriagedAt: "2026-12-17T04:02:00.000Z",
    doctorFirstSeenAt: null,
    disposedAt: null,
    departedAt: null,
    minutesSinceArrival: 12,
    arrivalToTriageMinutes: 2,
    arrivalToDoctorMinutes: null,
    targetMinutes: 0,
    overdue: true,
    doctor: null,
    state: "WAITING_FOR_DOCTOR",
    dispositionKind: null,
    ...over,
  };
}

export const BOARD = (cases) => ({ body: { now: "2026-12-17T04:12:00.000Z", refreshSeconds: 30, cases } });
export const TODAY = {
  today: "2026-12-17",
  arrivals: 4,
  open: 2,
  byDisposition: { ADMIT: 1, HOME: 1, OPD: 0, LAMA: 0, DEATH: 0, REFERRED_OUT: 0 },
  conversionRatePercent: 50,
};
export const SCALE = {
  scale: {
    versionId: uuid("s1"),
    versionNo: 1,
    status: "PROVISIONAL",
    categories: [
      { category: "RED", name: "Immediate", targetMinutes: 0, rank: 0 },
      { category: "YELLOW", name: "Urgent", targetMinutes: 30, rank: 1 },
      { category: "GREEN", name: "Standard", targetMinutes: 120, rank: 2 },
    ],
  },
};

/** CaseDetail: an arrived, not yet triaged case unless overridden. */
export function caseDetail(over = {}) {
  return {
    ...boardRow({ state: "WAITING_FOR_TRIAGE", category: null, categoryName: null, firstTriagedAt: null, overdue: false, targetMinutes: null, arrivalToTriageMinutes: null }),
    unitId: uuid("u1"),
    broughtBy: null,
    chiefComplaint: null,
    triage: [],
    lastVitalsId: null,
    noteSigned: false,
    youAreCurrentDoctor: false,
    mlcId: null,
    notedUhid: null,
    dues: { duesPaise: 0, status: "SETTLED", payerKind: "CASH" },
    medication: { lines: [], entries: [] },
    disposition: null,
    handover: null,
    ...over,
  };
}

/** A case a doctor has taken (the current doctor is the signed-in user), note signed. */
export const withDoctor = (over = {}) =>
  caseDetail({
    state: "WITH_DOCTOR",
    category: "YELLOW",
    categoryName: "Urgent",
    firstTriagedAt: "2026-12-17T04:02:00.000Z",
    doctorFirstSeenAt: "2026-12-17T04:10:00.000Z",
    arrivalToDoctorMinutes: 10,
    overdue: false,
    doctor: DOCTOR,
    youAreCurrentDoctor: true,
    noteSigned: true,
    version: 4,
    ...over,
  });

export const MLC_DETAILS = Object.freeze({
  versionNo: 1,
  nature: "ROAD_TRAFFIC",
  historyAsTold: "Hit by a truck on the bypass",
  injuriesNoted: "Fracture of the left leg",
  policeStation: "Zqpur police station",
  intimatedAt: "2026-12-17T04:20:00.000Z",
  intimationMode: "PHONE",
  officerName: "Insp Qzfour",
  gdEntryNo: "GD 123",
  broughtByPolice: true,
  recordedBy: DOCTOR,
  recordedAt: "2026-12-17T04:25:00.000Z",
});

export function mlcDetail(over = {}) {
  return {
    id: MLC_ID,
    mlcNo: "MLC-2627-000001",
    encounterId: CASE_ID,
    patient: { id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj" },
    caseState: "WITH_DOCTOR",
    caseOpen: true,
    canWrite: false,
    registeredAt: "2026-12-17T04:25:00.000Z",
    unitName: "Emergency department",
    latestVersionNo: 1,
    versions: [MLC_DETAILS],
    ...over,
  };
}
