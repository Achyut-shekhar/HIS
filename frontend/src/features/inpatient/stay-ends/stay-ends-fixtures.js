// Synthetic stay-end data for frontend tests: made-up names, shaped as the header of shared/src/contracts/stay-ends.js describes. Every record
// built here is parsed with the shared answer schema, so a fixture that drifts from the contract fails the test.
import { endRecordAnswer, admissionEndRecordAnswer } from "@his/shared/contracts/stay-ends";
import { ADMISSION_ID, PAT, uuid } from "../chart/chart-fixtures.js";

export { ADMISSION_ID, uuid };
export const RECORD_ID = uuid("e5");
export const WITNESS = Object.freeze({ staffId: uuid("9a"), fullName: "Nurse Wqrt Pzx" });
export const DOCTOR_PERSON = Object.freeze({ staffId: uuid("a2"), fullName: "Dr Zqtwo Lmn" });
export const STAFF = Object.freeze([WITNESS, { staffId: uuid("9b"), fullName: "Nurse Ghjk Vbn" }]);

export const READ = ["inpatient.discharge.read", "inpatient.stay_end.read", "inpatient.chart.read", "inpatient.admission.read"];
export const PATIENT = Object.freeze({ id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName, sex: "FEMALE", ageText: "40 y", ageYears: 40 });

export const NO_FLAGS = Object.freeze({
  withdraw: false, patientLeft: false, acknowledge: false, signCertificate: false, amendCertificate: false, recordRelativesInformed: false, recordBodyLeft: false,
  recordBodyHandover: false, recordRegistrarReport: false, proposeVoid: false, printLamaForm: false, printReferralLetter: false, printCertificate: false, printDeathSummary: false,
});
const step = (code, label, over = {}) => ({ code, label, done: false, at: null, by: null, dueDate: null, overdue: false, ...over });
const cause = { immediate: { text: "Septic shock", interval: "2 days" }, antecedentB: { text: "Pneumonia", interval: null }, antecedentC: null, underlying: { line: "B", text: "Pneumonia" }, otherConditions: null, mannerOfDeath: "NATURAL" };

const base = (kind, over = {}) => ({
  id: RECORD_ID,
  version: 3,
  admissionId: ADMISSION_ID,
  ipNo: "IP-2627-000001",
  kind,
  status: "RECORDED",
  patient: PATIENT,
  department: { id: uuid("d1"), name: "Medicine" },
  ward: { id: uuid("9c"), name: "Medical ward" },
  bed: { id: uuid("b1"), code: "MW-01" },
  recordedBy: DOCTOR_PERSON,
  recordedAt: "2026-12-20T05:00:00.000Z",
  eventAt: "2026-12-20T04:30:00.000Z",
  endedAt: null,
  dues: { status: "SETTLED", balancePaise: 0 },
  withdrawal: null,
  voided: null,
  lama: null,
  referral: null,
  abscond: null,
  death: null,
  steps: [],
  openSteps: [],
  reviewId: null,
  youCan: NO_FLAGS,
  ...over,
});

export const lamaRecord = (over = {}) =>
  base("LAMA", {
    lama: { counsellingDone: true, counselledBy: DOCTOR_PERSON, risksExplained: "Risk of worsening infection explained at length", reasonCategory: "FAMILY_REASONS", reasonText: "Family wants to go home", formSignedBy: "RELATIVE", patientUnableToSign: false, signerName: "Ramesh Kumar", signerRelation: "Son", patientAgeYears: 40, witness: WITNESS, formSignedAt: "2026-12-20T04:30:00.000Z", paperFormNo: null },
    steps: [step("LEFT", "Patient left")],
    openSteps: ["LEFT"],
    ...over,
  });
export const deathRecord = (over = {}, deathOver = {}) =>
  base("DEATH", {
    death: {
      timeOfDeath: "2026-12-20T04:30:00.000Z",
      resuscitationAttempted: false,
      resuscitationNote: null,
      cause,
      medicoLegal: false,
      medicoLegalAuto: false,
      medicoLegalNote: null,
      certificate: { latestVersionNo: null, versions: [] },
      relativesInformed: null,
      bodyLeft: null,
      handover: null,
      registrar: null,
      registrarDueDate: "2027-01-10",
      registrarState: "DUE",
      summaryVersionId: null,
      summarySigned: false,
      voidProposal: null,
      ...deathOver,
    },
    steps: [step("CERTIFICATE_SIGNED", "Certificate signed"), step("RELATIVES_INFORMED", "Relatives informed"), step("BODY_LEFT_WARD", "Body left the ward"), step("BODY_HANDED_OVER", "Body handed over"), step("REGISTRAR_REPORTED", "Registrar reported", { dueDate: "2027-01-10" })],
    openSteps: ["CERTIFICATE_SIGNED", "RELATIVES_INFORMED", "BODY_LEFT_WARD", "BODY_HANDED_OVER", "REGISTRAR_REPORTED"],
    ...over,
  });
export const abscondRecord = (over = {}) =>
  base("ABSCONDED", {
    status: "ENDED",
    endedAt: "2026-12-20T05:00:00.000Z",
    abscond: { noticedAt: "2026-12-20T04:30:00.000Z", lastSeenAt: "2026-12-20T03:30:00.000Z", searchDone: "Ward and canteen searched by two nurses", msInformedAt: "2026-12-20T04:45:00.000Z", relatives: { informed: false, name: null, relation: null, at: null }, securityInformed: true, police: { informed: false, reason: "Not needed for this patient" }, acknowledgement: null },
    steps: [step("MS_ACKNOWLEDGED", "Medical superintendent acknowledged")],
    openSteps: ["MS_ACKNOWLEDGED"],
    ...over,
  });

/** A parsed (validated) end-record answer for GET /inpatient/admissions/:id/end-record. */
export function admissionAnswer(endRecord, youCan = {}) {
  return admissionEndRecordAnswer.parse({ endRecord, youCan: { ...NO_FLAGS, ...youCan } });
}
/** A parsed answer of a write (the whole record). */
export const writeAnswer = (endRecord) => endRecordAnswer.parse({ endRecord });
export const withFlags = (record, flags) => ({ ...record, youCan: { ...NO_FLAGS, ...flags } });
