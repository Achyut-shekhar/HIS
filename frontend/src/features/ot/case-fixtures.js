// Synthetic OT case data for frontend tests (made-up names), shaped as the API answers (the header comment of
// shared/src/contracts/ot.js). assertCaseShape checks the fake against the shared enums, so a fake that drifts fails the test.
import { expect } from "vitest";
import { CASE_STATUSES, CASE_TIME_FIELDS, CHECKLIST_ITEMS, CHECKLIST_PHASES, ITEM_KINDS, closeMissing } from "@his/shared/contracts/ot";
import { ANAESTHETIST, BOOKING_ID, IMPLANT, PATIENT_LINE, SURGEON, THEATRE_1, booking, consent, pac, uuid } from "./ot-fixtures.js";

export const CASE_ID = uuid("ca");
export const NURSE = Object.freeze({ staffId: uuid("a7"), fullName: "Sister Lmnop Rstu" });
export const T0 = "2026-12-24T03:25:00.000Z";

export const phaseState = (phase, done = null) => ({
  phase,
  completedBy: done ? NURSE : null,
  completedAt: done ? T0 : null,
  items: CHECKLIST_ITEMS.filter((i) => i.phase === phase).map((i) => ({ code: i.code, text: i.text, answer: done ? i.answers[0] : null, reason: null })),
});

export const noteSigned = (over = {}) => ({
  id: uuid("n1"),
  version: 2,
  procedure: null,
  procedureText: "ORIF of the shaft of the femur with a plate",
  side: "LEFT",
  findings: "Comminuted fracture of the shaft",
  steps: "Reduced and fixed with an 8-hole plate",
  specimens: null,
  estimatedBloodLossMl: 200,
  complications: null,
  postOpInstructions: "Non weight bearing",
  implants: [],
  status: "SIGNED",
  savedBy: SURGEON,
  savedAt: T0,
  signedBy: SURGEON,
  signedAt: T0,
  addenda: [],
  ...over,
});

export const recordSigned = (over = {}) => ({
  id: uuid("r1"),
  version: 2,
  anaesthesiaType: "SPINAL",
  asaClass: "II",
  airwayDevice: null,
  drugsAndDoses: "Bupivacaine heavy 3 ml",
  fluidsAndBlood: null,
  estimatedBloodLossMl: null,
  events: null,
  status: "SIGNED",
  savedBy: ANAESTHETIST,
  savedAt: T0,
  signedBy: ANAESTHETIST,
  signedAt: T0,
  addenda: [],
  ...over,
});

export const itemLine = (over = {}) => ({
  id: uuid("u1"),
  caseId: CASE_ID,
  item: { id: uuid("d1"), code: "SUT-2-0", name: "Absorbable suture 2-0", kind: "CONSUMABLE" },
  batchId: uuid("b9"),
  batchNo: "B-12",
  expiry: "2028-06-30",
  units: 2,
  serialNo: null,
  status: "ACTIVE",
  cancelReason: null,
  recordedBy: NURSE,
  recordedAt: T0,
  cancelledBy: null,
  cancelledAt: null,
  ...over,
});

export const storeItem = (over = {}) => ({
  itemId: IMPLANT.itemId,
  code: IMPLANT.code,
  name: IMPLANT.name,
  kind: "IMPLANT",
  unitWord: "piece",
  serialTracked: true,
  onHand: 4,
  batches: [{ batchId: uuid("b8"), batchNo: "LOT-77", expiry: "2029-01-31", onHand: 4 }],
  ...over,
});

/** A case as the API answers it. `completed` lists the phases done; `over.youCan` is merged over the nurse's rights. */
export function caseView(over = {}) {
  const completed = over.completed ?? [];
  const status = over.status ?? "IN_PROGRESS";
  const times = { inOtAt: T0, anaesthesiaStartAt: null, incisionAt: null, closureAt: null, anaesthesiaEndAt: null, outOtAt: null, ...(over.times ?? {}) };
  const note = over.operationNote ?? null;
  const record = over.anaesthesiaRecord ?? null;
  const next = CHECKLIST_PHASES.find((p) => !completed.includes(p)) ?? null;
  const { completed: _c, youCan, times: _t, ...rest } = over;
  return {
    id: CASE_ID,
    bookingId: BOOKING_ID,
    version: 3,
    status,
    booking: booking({ status: status === "CLOSED" ? "CLOSED" : "IN_PROGRESS", caseId: CASE_ID, pac: pac(), consent: consent(), youCan: { reschedule: false, cancel: false, recordConsent: false, voidConsent: false, recordPac: false, checkIn: false, writeNote: false } }),
    checkedInBy: NURSE,
    checkedInAt: T0,
    times,
    outTo: null,
    outToText: null,
    checklist: { completed, next, phases: CHECKLIST_PHASES.map((p) => phaseState(p, completed.includes(p))) },
    anaesthesiaRecord: record,
    operationNote: note,
    items: [],
    closeMissing: closeMissing({ completedPhases: completed, operationNoteSigned: note?.status === "SIGNED", anaesthesiaSigned: record?.status === "SIGNED", times }),
    closedBy: status === "CLOSED" ? NURSE : null,
    closedAt: status === "CLOSED" ? T0 : null,
    ...rest,
    youCan: { setTimes: true, completePhase: next, recordAnaesthesia: false, writeNote: false, recordItems: true, close: true, ...(youCan ?? {}) },
  };
}

export function assertCaseShape(c) {
  expect(CASE_STATUSES).toContain(c.status);
  expect(Object.keys(c.times)).toEqual(CASE_TIME_FIELDS);
  expect(c.checklist.phases.map((p) => p.phase)).toEqual(CHECKLIST_PHASES);
  expect(Object.keys(c.youCan).sort()).toEqual(["close", "completePhase", "recordAnaesthesia", "recordItems", "setTimes", "writeNote"]);
  for (const l of c.items) expect(ITEM_KINDS).toContain(l.item.kind);
}

export const dayRow = (over = {}) => ({
  bookingId: BOOKING_ID,
  caseId: null,
  status: "CONFIRMED",
  statusText: "Confirmed",
  startAt: "2026-12-24T03:30:00.000Z",
  endAt: "2026-12-24T04:30:00.000Z",
  theatre: THEATRE_1,
  patient: PATIENT_LINE,
  ipNo: "IP-2627-000001",
  wardName: "Orthopaedic ward",
  procedureText: "ORIF of the shaft of the femur with a plate",
  side: "LEFT",
  surgeon: SURGEON,
  anaesthetist: ANAESTHETIST,
  checkInOpensAt: "2026-12-24T01:30:00.000Z",
  canCheckIn: true,
  checklist: null,
  ...over,
});
