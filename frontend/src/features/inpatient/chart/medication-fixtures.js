// Synthetic medication data for frontend tests (slice 20): made-up names, shaped as the API answers (the header comment of
// shared/src/contracts/medication.js). `medOrder` and `check` are validated against that header by `assertOrderShape`
// and `assertCheckShape`, so a fixture that drifts from the contract fails here. The requests the screens send are
// checked against the shared request schemas by the tests.
import {
  INTERACTION_SEVERITIES,
  INTERACTION_SET_STATUSES,
  MED_FREQUENCIES,
  MED_ORDER_STATUSES,
  SLOT_DISPLAY_STATES,
} from "@his/shared/contracts/medication";
import { ALLERGY_CHECKS, DOSE_CHECKS } from "@his/shared/prescription-rules";
import { ADMISSION_ID, ME_DOCTOR, NURSE, uuid } from "./chart-fixtures.js";

export { ADMISSION_ID };
export const MED_DOCTOR_CODES = Object.freeze([
  "inpatient.chart.read",
  "inpatient.medication.order",
  "inpatient.admission.read",
  "inpatient.transfer.request",
  "patients.allergy.read",
  "pharmacy.formulary.read",
]);
export const MED_NURSE_CODES = Object.freeze(["inpatient.chart.read", "inpatient.medication.administer", "inpatient.observation.record", "inpatient.ward.care"]);

export const CEFTRIAXONE = Object.freeze({
  id: uuid("f1"),
  code: "ZQ-CEFTRI-1G",
  name: "Zqceftri 1 g injection",
  genericId: uuid("c101"),
  genericName: "Zqceftriaxone",
  strength: "1 g",
  form: "INJECTION",
  doseUnit: "MG",
  highAlert: false,
});
export const PARACETAMOL = Object.freeze({
  id: uuid("f2"),
  code: "ZQ-PARA-500",
  name: "Zqpara 500 mg tablet",
  genericId: uuid("c102"),
  genericName: "Zqparacetamol",
  strength: "500 mg",
  form: "TABLET",
  doseUnit: "TABLET",
  highAlert: false,
});
export const INSULIN = Object.freeze({
  id: uuid("f3"),
  code: "ZQ-INSULIN-R",
  name: "Zqinsulin regular 100 IU/mL injection",
  genericId: uuid("c103"),
  genericName: "Zqinsulin",
  strength: "100 IU/mL",
  form: "INJECTION",
  doseUnit: "UNIT",
  highAlert: true,
});
/** A formulary search row as GET /pharmacy/items answers it. */
export const searchRow = (item, over = {}) => ({ id: item.id, code: item.code, name: item.name, genericName: item.genericName, brandName: item.name, form: item.form, strength: item.strength, doseUnit: item.doseUnit, defaultRoute: "IV", schedule: "H", ...over });

export const checks = (over = {}) => ({
  allergy: { result: "NONE", substances: [], overrideReason: null },
  dose: { result: "NO_RULE", dailyDose: null, rule: null, overrideReason: null },
  interactions: [],
  interactionSet: { version: 1, status: "PROVISIONAL", provisional: true },
  ...over,
});

const none = { verifiedBy: null, verifiedAt: null, secondCheckedBy: null, secondCheckedAt: null, rejectedBy: null, rejectedAt: null, rejectionReason: null };

export function medOrder(over = {}) {
  return {
    id: uuid("ad01"),
    version: 1,
    admissionId: ADMISSION_ID,
    patientId: uuid("61"),
    item: CEFTRIAXONE,
    dose: 1000,
    doseUnit: "MG",
    route: "IV",
    frequency: "BD",
    startAt: "2026-12-18T03:30:00.000Z",
    stopAt: "2026-12-23T03:30:00.000Z",
    days: 5,
    firstDoseNow: false,
    indication: null,
    minIntervalHours: null,
    instructions: null,
    status: "PENDING_VERIFY",
    orderedBy: ME_DOCTOR,
    orderedAt: "2026-12-18T03:20:00.000Z",
    checks: checks(),
    verification: none,
    stop: null,
    supply: { supplied: 0, given: 0, returned: 0, unitsLeft: 0, coversNext24h: null, lines: [] },
    sos: null,
    slots: [],
    youCan: { stop: true, change: true, administer: false, return: false },
    ...over,
  };
}

/** A slot at 09:00 or 21:00 hospital time of 2026-12-18 (03:30 and 15:30 UTC). */
export const slot = (scheduledFor, state = "NOT_DUE", record = null) => ({ scheduledFor, state, record });
export const record = (over = {}) => ({
  id: uuid("ab01"),
  version: 1,
  orderId: uuid("ad01"),
  scheduledFor: "2026-12-18T03:30:00.000Z",
  outcome: "GIVEN",
  administeredAt: "2026-12-18T03:35:00.000Z",
  recordedAt: "2026-12-18T03:36:00.000Z",
  recordedBy: NURSE,
  late: false,
  labelCode: "ABCDEFGH23",
  scan: { wristbandCode: "12345678901", labelCode: "ABCDEFGH23", wristbandMatched: true, labelMatched: true, overrideReason: null, overrideNote: null },
  timingReason: null,
  timingNote: null,
  heldReason: null,
  note: null,
  status: "ACTIVE",
  enteredInError: null,
  ...over,
});

export const medications = (orders, over = {}) => ({ admissionId: ADMISSION_ID, from: "2026-12-17", to: "2026-12-19", asOf: "2026-12-18T04:00:00.000Z", orders, ...over });

export const checkAnswer = (item = CEFTRIAXONE, over = {}) => ({
  item,
  allergy: { result: "NONE", substances: [] },
  dose: { result: "NO_RULE", dailyDose: null, rule: null },
  duplicate: null,
  interactions: [],
  interactionSet: { version: 1, status: "PROVISIONAL", provisional: true },
  stopAt: "2026-12-23T03:30:00.000Z",
  needs: [],
  ...over,
});

// ---- Shape checks (the header of shared/src/contracts/medication.js).
const has = (o, keys, what) => {
  for (const k of keys) if (!(k in o)) throw new Error(`${what} is missing ${k}`);
};
const oneOf = (v, list, what) => {
  if (!list.includes(v)) throw new Error(`${what} ${String(v)} is not one of ${list.join(", ")}`);
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function assertOrderShape(o) {
  for (const id of [o.id, o.admissionId, o.patientId, o.item?.id, o.item?.genericId]) if (!UUID.test(id)) throw new Error(`not a UUID: ${id}`);
  has(o, ["id", "version", "admissionId", "patientId", "item", "dose", "doseUnit", "route", "frequency", "startAt", "stopAt", "days", "firstDoseNow", "indication", "minIntervalHours", "instructions", "status", "orderedBy", "orderedAt", "checks", "verification", "stop", "supply", "sos", "slots", "youCan"], "order");
  has(o.item, ["id", "code", "name", "genericId", "genericName", "strength", "form", "doseUnit", "highAlert"], "order.item");
  has(o.youCan, ["stop", "change", "administer", "return"], "order.youCan");
  has(o.supply, ["supplied", "given", "returned", "unitsLeft", "coversNext24h", "lines"], "order.supply");
  has(o.checks, ["allergy", "dose", "interactions", "interactionSet"], "order.checks");
  has(o.checks.allergy, ["result", "substances", "overrideReason"], "checks.allergy");
  has(o.checks.dose, ["result", "dailyDose", "rule", "overrideReason"], "checks.dose");
  oneOf(o.checks.allergy.result, ALLERGY_CHECKS, "allergy result");
  oneOf(o.checks.dose.result, DOSE_CHECKS, "dose result");
  oneOf(o.checks.interactionSet.status, INTERACTION_SET_STATUSES, "interaction set status");
  for (const f of o.checks.interactions) {
    has(f, ["otherOrderId", "otherItemName", "interactionId", "severity", "advice", "overrideReason"], "interaction");
    oneOf(f.severity, INTERACTION_SEVERITIES, "severity");
  }
  oneOf(o.frequency, MED_FREQUENCIES, "frequency");
  oneOf(o.status, MED_ORDER_STATUSES, "status");
  has(o.verification, ["verifiedBy", "verifiedAt", "secondCheckedBy", "secondCheckedAt", "rejectedBy", "rejectedAt", "rejectionReason"], "order.verification");
  for (const s of o.slots) {
    has(s, ["scheduledFor", "state", "record"], "slot");
    oneOf(s.state, SLOT_DISPLAY_STATES, "slot state");
  }
  if (o.frequency === "SOS") has(o.sos ?? {}, ["lastGivenAt", "nextAllowedAt"], "order.sos");
  return o;
}
export function assertCheckShape(a) {
  for (const f of a.interactions) if (!UUID.test(f.otherOrderId) || !UUID.test(f.interactionId)) throw new Error("interaction ids must be UUIDs");
  has(a, ["item", "allergy", "dose", "duplicate", "interactions", "interactionSet", "stopAt", "needs"], "check answer");
  oneOf(a.allergy.result, ALLERGY_CHECKS, "allergy result");
  oneOf(a.dose.result, DOSE_CHECKS, "dose result");
  for (const f of a.interactions) {
    has(f, ["otherOrderId", "otherItemName", "interactionId", "severity", "advice"], "interaction");
    oneOf(f.severity, INTERACTION_SEVERITIES, "severity");
  }
  return a;
}
