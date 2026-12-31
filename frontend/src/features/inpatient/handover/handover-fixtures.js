// Synthetic handover data for frontend tests: made-up names, shaped as the API answers (the header comment of
// shared/src/contracts/handover-diet.js). assertHandoverShape checks the enums and the shift keys against the shared contract
// so a fake that drifts from it fails the test.
import { expect } from "vitest";
import { HANDOVER_FLAGS, HANDOVER_STATUSES, SHIFTS, SBAR_FIELDS, shiftBounds } from "@his/shared/contracts/handover-diet";
import { ADMISSION_ID, PAT, UNIT_ID, uuid } from "../test-fixtures.js";

export { ADMISSION_ID, PAT, UNIT_ID, uuid };
export const WRITER = Object.freeze({ staffId: uuid("a7"), fullName: "Nurse Pqrs Wxy" });
export const NEXT_NURSE = Object.freeze({ staffId: uuid("a8"), fullName: "Nurse Jklm Nop" });
export const SUPER = Object.freeze({ staffId: uuid("a9"), fullName: "Nurse Superi Ntend" });
export const KEY = Object.freeze({ date: "2026-12-18", shift: "MORNING" });
export const PREV_KEY = Object.freeze({ date: "2026-12-17", shift: "NIGHT" });
const bounds = (k) => shiftBounds(k);
export const shiftObj = (k) => ({ date: k.date, shift: k.shift, start: bounds(k).start, end: bounds(k).end });

export const patientLine = () => ({ id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName, sex: PAT.sex, ageText: PAT.ageText });
export const note = (over = {}) => ({
  id: uuid("f1"),
  handoverId: uuid("e1"),
  admissionId: ADMISSION_ID,
  version: 1,
  bed: { id: uuid("b1"), code: "MW-01" },
  patient: patientLine(),
  situation: "Settled after the night, pain 3 of 10",
  background: "Admitted with a chest infection",
  assessment: null,
  recommendation: "Repeat the score at 10:00",
  writtenBy: WRITER,
  writtenAt: "2026-12-18T04:00:00.000Z",
  facts: null,
  addenda: [],
  ...over,
});
export const frozenFacts = (over = {}) => ({ ewsScore: 4, ewsBand: "LOW", missedDoses: 1, dietSummary: "Soft, vegetarian", inWardAtSubmit: true, ...over });
export function handover(over = {}) {
  const key = over.key ?? KEY;
  const { key: _k, ...rest } = over;
  return {
    id: uuid("e1"),
    unitId: UNIT_ID,
    unitName: "Medical ward",
    ...shiftObj(key),
    status: "DRAFT",
    version: 2,
    submittedAt: null,
    submittedBy: null,
    acceptedAt: null,
    acceptedBy: null,
    acceptComment: null,
    closedAt: null,
    closedBy: null,
    closeReason: null,
    flag: null,
    notes: [],
    counts: { written: 0, patientsInBeds: 0 },
    // Relative to now: a fixed instant would close the addendum window once the real clock passes it (the view compares with Date.now()).
    addendaOpenUntil: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
    ...rest,
  };
}
export const toHand = (over = {}) => ({
  admissionId: ADMISSION_ID,
  bed: { id: uuid("b1"), code: "MW-01" },
  patient: patientLine(),
  ipNo: "IP-2627-000001",
  ews: { score: 4, band: "LOW", scoredAt: "2026-12-18T03:30:00.000Z" },
  missedDoses: 1,
  diet: { words: "Soft, vegetarian", flag: null, nilByMouth: false, orderId: uuid("d1") },
  newOrders: 2,
  note: null,
  ...over,
});
export const wardPage = (over = {}) => ({
  unitId: UNIT_ID,
  unitName: "Medical ward",
  asOf: "2026-12-18T05:00:00.000Z",
  handoverFirstDate: null,
  current: null,
  currentShift: shiftObj(KEY),
  previous: null,
  previousShift: shiftObj(PREV_KEY),
  waiting: null,
  flags: [],
  patients: [],
  youCan: { write: true, submit: false, submitOpensAt: "2026-12-18T07:30:00.000Z", accept: false, acceptRefusal: null, addendum: true, close: false, writePrevious: false },
  ...over,
});
/** The page's `waiting` field for a SUBMITTED handover. */
export const waitingOf = (h) => ({ handoverId: h.id, date: h.date, shift: h.shift });
export const flag = (over = {}) => ({ unitId: UNIT_ID, unitName: "Medical ward", ...shiftObj(PREV_KEY), flag: "NOT_ACCEPTED", flaggedFrom: "2026-12-17T20:30:00.000Z", handoverId: uuid("e2"), status: "SUBMITTED", ...over });
export const oversightRow = (over = {}) => ({
  unitId: UNIT_ID,
  unitName: "Medical ward",
  ...shiftObj(PREV_KEY),
  handoverId: uuid("e2"),
  status: "SUBMITTED",
  submittedAt: "2026-12-17T19:10:00.000Z",
  submittedBy: WRITER,
  acceptedAt: null,
  acceptedBy: null,
  closedAt: null,
  closedBy: null,
  closeReason: null,
  flag: "NOT_ACCEPTED",
  noteCount: 1,
  ...over,
});

/** Throws (fails the test) when a fake drifts from the contract's enums. */
export function assertHandoverShape(h) {
  if (!h) return;
  expect(HANDOVER_STATUSES).toContain(h.status);
  expect(SHIFTS).toContain(h.shift);
  if (h.flag) expect(HANDOVER_FLAGS).toContain(h.flag);
  for (const n of h.notes ?? []) for (const f of SBAR_FIELDS) expect(f in n).toBe(true);
}
export function assertPageShape(page) {
  assertHandoverShape(page.current);
  assertHandoverShape(page.previous);
  for (const f of page.flags) expect(HANDOVER_FLAGS).toContain(f.flag);
  expect(SHIFTS).toContain(page.currentShift.shift);
}
