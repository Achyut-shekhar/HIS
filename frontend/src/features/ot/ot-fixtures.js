// Synthetic OT data for frontend tests: made-up names, shaped as the API answers (the header comment of
// shared/src/contracts/ot.js). The assert functions check the enums and the shapes against the shared contract, so a fake that
// drifts from it fails the test; the requests the screens send are parsed by the shared request schemas in the tests.
import { expect } from "vitest";
import {
  ANAESTHESIA_TYPES,
  ASA_CLASSES,
  BOOKING_STATUSES,
  FITNESS_VALUES,
  SIDES,
  confirmationMissing,
} from "@his/shared/contracts/ot";
import { ADMISSION_ID, PAT, UNIT_ID, uuid } from "../inpatient/test-fixtures.js";

export { ADMISSION_ID, PAT, UNIT_ID, uuid };
export const BOOKING_ID = uuid("b0");
export const THEATRE_1 = Object.freeze({ id: uuid("71"), code: "OT-1", name: "Operation theatre 1" });
export const THEATRE_2 = Object.freeze({ id: uuid("72"), code: "OT-2", name: "Operation theatre 2" });
export const SURGEON = Object.freeze({ staffId: uuid("a1"), fullName: "Dr Zqone Kxw" });
export const ANAESTHETIST = Object.freeze({ staffId: uuid("a4"), fullName: "Dr Vbnm Ghj" });
export const PATIENT_LINE = Object.freeze({ id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName, sex: PAT.sex, ageText: PAT.ageText });
export const PROCEDURE = Object.freeze({ serviceId: uuid("c5"), code: "OT-ORIF-FEMUR", name: "Open reduction and internal fixation, femur" });
export const IMPLANT = Object.freeze({ itemId: uuid("d5"), code: "IMP-LCP-8", name: "Locking compression plate 8-hole" });
export const START = "2026-12-24T03:30:00.000Z"; // 09:00 on 24 Dec in hospital time
export const END = "2026-12-24T04:30:00.000Z";

export const PRICE = /₹|\bRs\.?\s?\d|price|paise|\bMRP\b|rupee|tariff/i;

export const pac = (over = {}) => ({
  id: uuid("e1"),
  bookingId: BOOKING_ID,
  asaClass: "II",
  emergency: false,
  mallampati: 2,
  airwayNotes: "Mouth opening normal",
  history: "Hypertension, on treatment",
  investigations: "Haemoglobin and ECG reviewed",
  fitness: "FIT",
  conditions: null,
  fastingAdvice: "Nil by mouth from 22:00",
  plannedAnaesthesia: "SPINAL",
  signedBy: ANAESTHETIST,
  signedAt: "2026-12-22T05:00:00.000Z",
  ...over,
});

export const consent = (over = {}) => ({
  id: uuid("f1"),
  bookingId: BOOKING_ID,
  formNo: "OTC-0007",
  signer: { kind: "PATIENT", name: null, relationship: null, phone: null },
  language: "HINDI",
  signedAt: "2026-12-22T06:00:00.000Z",
  anaesthesiaIncluded: true,
  recordedBy: SURGEON,
  recordedAt: "2026-12-22T06:05:00.000Z",
  voidedAt: null,
  voidedBy: null,
  voidReason: null,
  ...over,
});

const STATUS_TEXT = { BOOKED: "Booked, waiting for the pre-anaesthetic check and consent", CONFIRMED: "Confirmed", IN_PROGRESS: "In the operation theatre", CLOSED: "Closed", CANCELLED: "Cancelled" };

/** A booking as the API answers it. `over.pac` and `over.consent` set the ticks; confirmationMissing is computed as the server does. */
export function booking(over = {}) {
  const status = over.status ?? "BOOKED";
  const p = over.pac === undefined ? null : over.pac;
  const c = over.consent === undefined ? null : over.consent;
  const startAt = over.startAt ?? START;
  return {
    id: BOOKING_ID,
    version: 2,
    admissionId: ADMISSION_ID,
    ipNo: "IP-2627-000001",
    patient: PATIENT_LINE,
    wardName: "Orthopaedic ward",
    departmentName: "Orthopaedics",
    procedure: PROCEDURE,
    procedureText: "ORIF of the shaft of the femur with a plate",
    side: "LEFT",
    surgeon: SURGEON,
    assistantText: null,
    anaesthetist: ANAESTHETIST,
    plannedAnaesthesia: "SPINAL",
    theatre: THEATRE_1,
    startAt,
    durationMin: 60,
    endAt: END,
    implantsNeeded: [{ itemId: IMPLANT.itemId, itemName: IMPLANT.name, quantity: 1 }],
    implantsNote: null,
    notes: null,
    statusText: STATUS_TEXT[status],
    cancelReason: null,
    cancelledBy: null,
    cancelledAt: null,
    bookedBy: SURGEON,
    bookedAt: "2026-12-21T05:00:00.000Z",
    pacValid: p !== null,
    confirmationMissing: confirmationMissing({ pac: p ? { fitness: p.fitness, signedAt: p.signedAt } : null, consentRecorded: c !== null, startAt }),
    caseId: null,
    youCan: { reschedule: true, cancel: true, recordConsent: true, voidConsent: true, recordPac: false, checkIn: false, writeNote: false },
    ...over,
    status,
    pac: p,
    consent: c,
  };
}

export function assertBookingShape(b) {
  expect(BOOKING_STATUSES).toContain(b.status);
  expect(SIDES).toContain(b.side);
  if (b.plannedAnaesthesia) expect(ANAESTHESIA_TYPES).toContain(b.plannedAnaesthesia);
  if (b.pac) {
    expect(ASA_CLASSES).toContain(b.pac.asaClass);
    expect(FITNESS_VALUES).toContain(b.pac.fitness);
  }
  expect(Array.isArray(b.confirmationMissing)).toBe(true);
  expect(Object.keys(b.youCan).sort()).toEqual(["cancel", "checkIn", "recordConsent", "recordPac", "reschedule", "voidConsent", "writeNote"]);
}

export function scheduleBooking(over = {}) {
  return {
    id: BOOKING_ID,
    status: "CONFIRMED",
    statusText: "Confirmed",
    startAt: START,
    endAt: END,
    durationMin: 60,
    patient: PATIENT_LINE,
    ipNo: "IP-2627-000001",
    wardName: "Orthopaedic ward",
    procedureName: PROCEDURE.name,
    procedureText: "ORIF of the shaft of the femur with a plate",
    side: "LEFT",
    surgeon: SURGEON,
    anaesthetist: ANAESTHETIST,
    plannedAnaesthesia: "SPINAL",
    pacTick: true,
    consentTick: true,
    caseId: null,
    ...over,
  };
}

export const options = () => ({ procedures: [PROCEDURE, { serviceId: uuid("c6"), code: "OT-IMPLANT-REMOVAL", name: "Implant removal" }], surgeons: [SURGEON], anaesthetists: [ANAESTHETIST], theatres: [THEATRE_1, THEATRE_2] });
export const implantRows = () => ({ rows: [{ itemId: IMPLANT.itemId, code: IMPLANT.code, name: IMPLANT.name, unitWord: "piece" }] });

export const chartTab = (over = {}) => ({ admissionId: ADMISSION_ID, bookings: [], youCan: { book: true }, ...over });
