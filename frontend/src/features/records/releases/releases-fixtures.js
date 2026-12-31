// Test fixtures of the Releases page, Retention page and the three Reviews: answers shaped by the shared schemas (every fixture is parsed by them).
import { releaseListAnswer, releasePatientRow, releaseSlip, releaseView, retentionRule, retentionRulesAnswer } from "@his/shared/contracts/records";

export const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const REL_ID = uuid(501);
export const PATIENT_ID = uuid(601);
export const ADM_A = uuid(701);
export const ADM_MLC = uuid(702);
export const APPROVAL_ID = uuid(801);
export const ME_STAFF = uuid(901);

const person = (name = "Sarika Pundir", n = 902) => ({ staffId: uuid(n), fullName: name });
const NOW = () => new Date().toISOString();

export const patient = () => ({ id: PATIENT_ID, uhid: "H26270000001", fullName: "Qwertyu Asdfghj", sex: "F", ageText: "42 y", ageYears: 42 });
export const stay = (over = {}) => ({ admissionId: ADM_A, ipNo: "IP-26-0101", endKind: "DISCHARGED", endedAt: NOW(), medicoLegal: false, documents: ["DISCHARGE_SUMMARY", "LAB_REPORTS", "FULL_FILE"], ...over });

export function release(over = {}) {
  const { stays, ...rest } = over;
  return releaseView.parse({
    id: REL_ID,
    version: 3,
    number: "RL-2627-000123",
    status: "REQUESTED",
    origin: "RECORDS",
    patient: patient(),
    requesterKind: "RELATIVE",
    requesterName: "Zxcvbn Lkjhgf",
    relation: "Son",
    idProof: { type: "AADHAAR", last4: "1234" },
    purpose: "Claim at another insurer",
    legalBasis: "PATIENT_CONSENT",
    evidence: { reference: "CONSENT-77", date: "2026-12-01", authority: null, officer: null },
    items: stays ?? [{ admissionId: ADM_A, ipNo: "IP-26-0101", endKind: "DISCHARGED", endedAt: NOW(), medicoLegal: false, documents: ["DISCHARGE_SUMMARY"] }],
    needsMs: false,
    requestedBy: person(),
    requestedAt: NOW(),
    approvalRequestId: APPROVAL_ID,
    decision: null,
    cancelled: null,
    released: null,
    youCan: { cancel: true, record: false, printSlip: false },
    ...rest,
  });
}

export const approved = (over = {}) =>
  release({ status: "APPROVED", decision: { status: "APPROVED", by: person("Mahesh Dangwal", 903), at: NOW(), note: null }, youCan: { cancel: true, record: true, printSlip: false }, ...over });
export const released = (over = {}) =>
  release({
    status: "RELEASED",
    decision: { status: "APPROVED", by: person("Mahesh Dangwal", 903), at: NOW(), note: null },
    released: { at: NOW(), mode: "IN_PERSON", copies: 12, receivedBy: "Zxcvbn Lkjhgf", receivedIdProof: { type: "AADHAAR", last4: "1234" }, by: person() },
    youCan: { cancel: false, record: false, printSlip: true },
    ...over,
  });

export const logAnswer = (rows, nextCursor = null) => releaseListAnswer.parse({ now: NOW(), rows, nextCursor });
export const releaseBody = (r) => ({ release: r });
export const slipBody = (r) => releaseSlip.parse({ release: r, printedAt: NOW(), printedBy: person() });

export function patientRow(over = {}) {
  return releasePatientRow.parse({
    patient: patient(),
    deceased: false,
    stays: [
      { ...stay(), department: { id: uuid(11), name: "General Medicine" } },
      { ...stay({ admissionId: ADM_MLC, ipNo: "IP-26-0102", endKind: "LAMA", medicoLegal: true, documents: ["LAMA_FORM", "FULL_FILE"] }), department: { id: uuid(11), name: "General Medicine" } },
    ],
    ...over,
  });
}

export function rule(over = {}) {
  return retentionRule.parse({ id: uuid(21), class: "GENERAL", years: 10, minorUntilAge: null, hold: false, effectiveFrom: "2026-01-01", approvedAt: NOW(), approvedBy: person("Mahesh Dangwal", 903), ...over });
}
export const rulesBody = (rules, inForce) => retentionRulesAnswer.parse({ rules, inForce: inForce ?? rules });

export const READ = ["records.release.read"];
export const REQUEST = [...READ, "records.release.request"];
export const RECORD = [...READ, "records.release.record"];
