import { describe, expect, it } from "vitest";
import {
  administerMedicationRequest,
  cancelDispenseLineRequest,
  changeMedicationOrderRequest,
  checkMedicationOrderRequest,
  checkReturnRequest,
  labelPrintRequest,
  medicationAdministrationIdParams,
  medicationOrderIdParams,
  medicationReturnRequest,
  medicationReturnsQuery,
  medicationsQuery,
  pharmacyMedicationOrdersQuery,
  placeMedicationOrderRequest,
  rejectMedicationOrderRequest,
  stopMedicationOrderRequest,
  verifyMedicationOrderRequest,
  wardDispenseRequest,
} from "./medication.js";

// Synthetic values only.
const ch = (...codes) => String.fromCharCode(...codes);
const RLM = ch(0x200f);
const NUL = ch(0);
const ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const ID2 = "4f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const T = "2026-12-18T10:00:00.000Z";
const ok = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(true);
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const TEXT_HOSTILE = ["", " ", "ab", NUL, `abc${RLM}d`, "x".repeat(5000), null, 7, {}, []];

const ORDER = { itemId: ID, dose: 500, route: "ORAL", frequency: "TDS", days: 5 };
const SOS = { itemId: ID, dose: 650, route: "ORAL", frequency: "SOS", days: 3, indication: "Temperature above 38.5", minIntervalHours: 6 };
const STAT = { itemId: ID, dose: 1, route: "IV", frequency: "STAT" };

describe("orders", () => {
  it("accepts a regular, an SOS and a STAT order and fills the defaults", () => {
    const r = checkMedicationOrderRequest.parse(ORDER);
    expect(r).toMatchObject({ startAt: null, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null });
    ok(checkMedicationOrderRequest, SOS);
    ok(checkMedicationOrderRequest, STAT);
    ok(checkMedicationOrderRequest, { ...ORDER, startAt: T, firstDoseNow: true, instructions: "After food" });
    expect(placeMedicationOrderRequest.parse(ORDER)).toMatchObject({ allergyOverrideReason: null, doseOverrideReason: null, interactionOverrides: [] });
  });
  it("ties days, indication and interval to the frequency", () => {
    bad(checkMedicationOrderRequest, { ...ORDER, days: null });
    bad(checkMedicationOrderRequest, { ...ORDER, days: 0 });
    bad(checkMedicationOrderRequest, { ...ORDER, days: 15 });
    ok(checkMedicationOrderRequest, { ...ORDER, days: 14 });
    bad(checkMedicationOrderRequest, { ...ORDER, days: 1.5 });
    bad(checkMedicationOrderRequest, { ...STAT, days: 1 });
    bad(checkMedicationOrderRequest, { ...STAT, firstDoseNow: true });
    bad(checkMedicationOrderRequest, { ...SOS, indication: null });
    bad(checkMedicationOrderRequest, { ...SOS, minIntervalHours: null });
    bad(checkMedicationOrderRequest, { ...SOS, minIntervalHours: 0 });
    bad(checkMedicationOrderRequest, { ...SOS, minIntervalHours: 25 });
    bad(checkMedicationOrderRequest, { ...SOS, firstDoseNow: true });
    bad(checkMedicationOrderRequest, { ...SOS, indication: "x".repeat(121) });
    bad(checkMedicationOrderRequest, { ...ORDER, indication: "fever" });
    bad(checkMedicationOrderRequest, { ...ORDER, minIntervalHours: 6 });
  });
  it("refuses hostile fields and a price, a status or a dose unit", () => {
    for (const k of ["priceInPaise", "pricePaise", "status", "doseUnit", "allergyCheck", "orderedBy", "version"]) bad(checkMedicationOrderRequest, { ...ORDER, [k]: 1 });
    for (const v of [0, -1, NaN, Infinity, "5", null, 100001, 0.0001, 1.2345]) bad(checkMedicationOrderRequest, { ...ORDER, dose: v });
    for (const v of ["", "ORALLY", null, 1]) bad(checkMedicationOrderRequest, { ...ORDER, route: v });
    for (const v of ["", "tds", "EVERY", null]) bad(checkMedicationOrderRequest, { ...ORDER, frequency: v });
    for (const v of ["", "x", NUL, null]) bad(checkMedicationOrderRequest, { ...ORDER, itemId: v });
    for (const v of ["", "tomorrow", 5, "2026-12-18"]) bad(checkMedicationOrderRequest, { ...ORDER, startAt: v });
    for (const v of ["x".repeat(201), NUL, `a${RLM}b`, 7]) bad(checkMedicationOrderRequest, { ...ORDER, instructions: v });
    bad(checkMedicationOrderRequest, { ...ORDER, allergyOverrideReason: "enough" });
    bad(checkMedicationOrderRequest, null);
    bad(checkMedicationOrderRequest, []);
  });
  it("takes override reasons only on save", () => {
    ok(placeMedicationOrderRequest, { ...ORDER, allergyOverrideReason: "Tolerated before", doseOverrideReason: "Renal plan", interactionOverrides: [{ otherOrderId: ID2, reason: "Monitored" }] });
    for (const v of ["ab", NUL, `abc${RLM}d`, "x".repeat(201), 7, {}]) {
      bad(placeMedicationOrderRequest, { ...ORDER, allergyOverrideReason: v });
      bad(placeMedicationOrderRequest, { ...ORDER, doseOverrideReason: v });
    }
    for (const reason of TEXT_HOSTILE) bad(placeMedicationOrderRequest, { ...ORDER, interactionOverrides: [{ otherOrderId: ID2, reason }] });
    bad(placeMedicationOrderRequest, { ...ORDER, interactionOverrides: [{ otherOrderId: "x", reason: "Monitored" }] });
    bad(placeMedicationOrderRequest, { ...ORDER, interactionOverrides: [{ otherOrderId: ID2, reason: "Monitored", extra: 1 }] });
    bad(placeMedicationOrderRequest, { ...ORDER, interactionOverrides: [{ otherOrderId: ID2, reason: "Monitored" }, { otherOrderId: ID2, reason: "Again" }] });
    bad(placeMedicationOrderRequest, { ...ORDER, interactionOverrides: Array.from({ length: 21 }, (_, i) => ({ otherOrderId: `${String(i).padStart(8, "0")}-5d4a-4e6f-9a7b-1c2d3e4f5a6b`, reason: "Monitored" })) });
    bad(placeMedicationOrderRequest, { ...ORDER, interactionOverrides: "all" });
  });
  it("change carries the old order's version", () => {
    ok(changeMedicationOrderRequest, { version: 2, ...ORDER });
    bad(changeMedicationOrderRequest, ORDER);
    for (const v of [-1, 1.5, "1", null, 2147483648]) bad(changeMedicationOrderRequest, { version: v, ...ORDER });
  });
  it("stop, verify and reject need the version, and reasons of 3 to 200 characters", () => {
    ok(stopMedicationOrderRequest, { version: 0, reason: "Course complete" });
    ok(verifyMedicationOrderRequest, { version: 1 });
    ok(rejectMedicationOrderRequest, { version: 1, reason: "Dose too high" });
    for (const reason of TEXT_HOSTILE) {
      bad(stopMedicationOrderRequest, { version: 0, reason });
      bad(rejectMedicationOrderRequest, { version: 0, reason });
    }
    bad(stopMedicationOrderRequest, { reason: "Course complete" });
    bad(verifyMedicationOrderRequest, { version: 1, force: true });
    bad(verifyMedicationOrderRequest, {});
  });
  it("reads a window of at most 3 days", () => {
    ok(medicationsQuery, {});
    ok(medicationsQuery, { from: "2026-12-17", to: "2026-12-19" });
    bad(medicationsQuery, { from: "2026-12-17", to: "2026-12-20" });
    bad(medicationsQuery, { from: "2026-12-19", to: "2026-12-17" });
    bad(medicationsQuery, { from: "2026-02-30" });
    bad(medicationsQuery, { from: "18/12/2026" });
    bad(medicationsQuery, { patient: "x" });
  });
  it("checks ids in paths", () => {
    ok(medicationOrderIdParams, { id: ID });
    bad(medicationOrderIdParams, { id: "1" });
    bad(medicationAdministrationIdParams, { id: ID, x: 1 });
  });
});

describe("pharmacy lists", () => {
  it("takes a known tab and status", () => {
    for (const tab of ["verify", "second-check", "rejected"]) ok(pharmacyMedicationOrdersQuery, { tab });
    for (const tab of ["", "all", "Verify", null, undefined]) bad(pharmacyMedicationOrdersQuery, { tab });
    for (const status of ["PENDING_CHECK", "CHECKED"]) ok(medicationReturnsQuery, { status });
    for (const status of ["", "pending", null]) bad(medicationReturnsQuery, { status });
    bad(pharmacyMedicationOrdersQuery, { tab: "verify", q: "name" });
  });
});

describe("ward dispense", () => {
  const line = { orderId: ID, quantity: 6 };
  it("takes lines of order and quantity, never a price", () => {
    expect(wardDispenseRequest.parse({ admissionId: ID, lines: [line] }).lines[0].batchId).toBeNull();
    ok(wardDispenseRequest, { admissionId: ID, lines: [{ ...line, batchId: ID2 }] });
    for (const k of ["pricePaise", "linePricePaise", "mrpPaise", "labelCode", "status"]) bad(wardDispenseRequest, { admissionId: ID, lines: [{ ...line, [k]: 1 }] });
    for (const q of [0, -1, 1.5, "6", null, 1001, NaN]) bad(wardDispenseRequest, { admissionId: ID, lines: [{ ...line, quantity: q }] });
    bad(wardDispenseRequest, { admissionId: ID, lines: [] });
    bad(wardDispenseRequest, { admissionId: ID, lines: Array.from({ length: 21 }, () => line) });
    bad(wardDispenseRequest, { admissionId: "x", lines: [line] });
    bad(wardDispenseRequest, { lines: [line] });
    bad(wardDispenseRequest, { admissionId: ID, lines: [line], total: 5 });
    bad(wardDispenseRequest, { admissionId: ID, lines: "x" });
  });
  it("label print takes nothing; cancel takes a reason", () => {
    ok(labelPrintRequest, {});
    bad(labelPrintRequest, { reason: "again" });
    ok(cancelDispenseLineRequest, { reason: "Wrong patient" });
    for (const reason of TEXT_HOSTILE) bad(cancelDispenseLineRequest, { reason });
  });
});

describe("charting a dose", () => {
  const SCAN = { wristbandCode: "48219937010", labelCode: "ABCDEFGHJK" };
  const GIVEN = { outcome: "GIVEN", scheduledFor: T, ...SCAN };
  it("accepts a given dose with both scans, or an override reason and note", () => {
    const r = administerMedicationRequest.parse(GIVEN);
    expect(r).toMatchObject({ administeredAt: null, scanOverrideReason: null, timingReason: null });
    ok(administerMedicationRequest, { ...GIVEN, administeredAt: T });
    ok(administerMedicationRequest, { outcome: "GIVEN", scheduledFor: null, ...SCAN });
    ok(administerMedicationRequest, { outcome: "GIVEN", scheduledFor: T, scanOverrideReason: "SCANNER_NOT_WORKING", scanOverrideNote: "Scanner battery dead" });
    ok(administerMedicationRequest, { outcome: "GIVEN", scheduledFor: T, wristbandCode: SCAN.wristbandCode, scanOverrideReason: "LABEL_DAMAGED", scanOverrideNote: "Label torn" });
    ok(administerMedicationRequest, { ...GIVEN, timingReason: "GIVEN_LATE", timingNote: "Patient in the scan room" });
  });
  it("needs both scans or an override, never both, and a note with each reason", () => {
    bad(administerMedicationRequest, { outcome: "GIVEN", scheduledFor: T });
    bad(administerMedicationRequest, { outcome: "GIVEN", scheduledFor: T, wristbandCode: SCAN.wristbandCode });
    bad(administerMedicationRequest, { outcome: "GIVEN", scheduledFor: T, labelCode: SCAN.labelCode });
    bad(administerMedicationRequest, { ...GIVEN, scanOverrideReason: "SCANNER_NOT_WORKING", scanOverrideNote: "Dead battery" });
    bad(administerMedicationRequest, { outcome: "GIVEN", scheduledFor: T, scanOverrideReason: "SCANNER_NOT_WORKING" });
    bad(administerMedicationRequest, { ...GIVEN, scanOverrideNote: "A note alone" });
    bad(administerMedicationRequest, { ...GIVEN, timingReason: "GIVEN_EARLY" });
    bad(administerMedicationRequest, { ...GIVEN, timingNote: "A note alone" });
    for (const v of ["MATCHED", "", "WRONG_PATIENT", 1]) bad(administerMedicationRequest, { outcome: "GIVEN", scheduledFor: T, scanOverrideReason: v, scanOverrideNote: "Dead battery" });
    for (const v of ["ON_TIME", "", 1]) bad(administerMedicationRequest, { ...GIVEN, timingReason: v, timingNote: "Reason" });
  });
  it("refuses hostile scans and times, and never takes what the server decides", () => {
    for (const v of ["", " ", NUL, `1${RLM}1`, "9".repeat(41), 7, {}, []]) {
      bad(administerMedicationRequest, { ...GIVEN, wristbandCode: v });
      bad(administerMedicationRequest, { ...GIVEN, labelCode: v });
    }
    for (const k of ["wristbandMatched", "labelMatched", "matched", "late", "recordedBy", "recordedAt", "status", "patientId", "price", "pricePaise"]) bad(administerMedicationRequest, { ...GIVEN, [k]: true });
    for (const v of ["", "now", 5, "2026-12-18", "2026-12-18T10:00:00"]) {
      bad(administerMedicationRequest, { ...GIVEN, scheduledFor: v });
      bad(administerMedicationRequest, { ...GIVEN, administeredAt: v });
    }
    for (const v of [undefined, null, 7, "", "RETURNED", "given"]) bad(administerMedicationRequest, { ...GIVEN, outcome: v });
    bad(administerMedicationRequest, null);
    bad(administerMedicationRequest, []);
  });
  it("holds, refuses and closes a missed dose with a reason", () => {
    ok(administerMedicationRequest, { outcome: "HELD", scheduledFor: T, heldReason: "NIL_BY_MOUTH" });
    ok(administerMedicationRequest, { outcome: "HELD", scheduledFor: T, heldReason: "OTHER", note: "Awaiting scan" });
    bad(administerMedicationRequest, { outcome: "HELD", scheduledFor: T, heldReason: "OTHER" });
    bad(administerMedicationRequest, { outcome: "HELD", scheduledFor: T });
    bad(administerMedicationRequest, { outcome: "HELD", scheduledFor: T, heldReason: "SLEEPING" });
    bad(administerMedicationRequest, { outcome: "HELD", scheduledFor: T, heldReason: "NIL_BY_MOUTH", wristbandCode: "1" });
    ok(administerMedicationRequest, { outcome: "REFUSED", scheduledFor: T, note: "Patient said no" });
    ok(administerMedicationRequest, { outcome: "MISSED", scheduledFor: T, note: "Not given: patient in theatre" });
    for (const note of TEXT_HOSTILE) {
      bad(administerMedicationRequest, { outcome: "REFUSED", scheduledFor: T, note });
      bad(administerMedicationRequest, { outcome: "MISSED", scheduledFor: T, note });
    }
    bad(administerMedicationRequest, { outcome: "MISSED", scheduledFor: null, note: "Not given" });
    bad(administerMedicationRequest, { outcome: "REFUSED", scheduledFor: T });
  });
});

describe("returns", () => {
  const RET = { labelCode: "ABCDEFGHJK", units: 4, reason: "ORDER_STOPPED" };
  it("takes a scanned or chosen label, units and a reason", () => {
    expect(medicationReturnRequest.parse(RET).note).toBeNull();
    ok(medicationReturnRequest, { lineId: ID, units: 1, reason: "DISCHARGE", note: "Sealed" });
    bad(medicationReturnRequest, { units: 4, reason: "ORDER_STOPPED" });
    bad(medicationReturnRequest, { ...RET, lineId: ID });
    for (const u of [0, -1, 1.5, "4", null, 1001]) bad(medicationReturnRequest, { ...RET, units: u });
    for (const r of ["", "BROKEN", null, "order_stopped"]) bad(medicationReturnRequest, { ...RET, reason: r });
    for (const k of ["pricePaise", "creditPaise", "restocked", "status"]) bad(medicationReturnRequest, { ...RET, [k]: 1 });
    for (const v of TEXT_HOSTILE.filter((x) => x !== "" && x !== " " && x !== null)) bad(medicationReturnRequest, { ...RET, note: v });
  });
  it("checks units back on the shelf and discarded, with a reason only for discards", () => {
    ok(checkReturnRequest, { version: 0, restocked: 3, discarded: 0 });
    ok(checkReturnRequest, { version: 0, restocked: 1, discarded: 2, discardReason: "OPENED" });
    ok(checkReturnRequest, { version: 0, restocked: 0, discarded: 4, discardReason: "COLD_CHAIN_BROKEN" });
    bad(checkReturnRequest, { version: 0, restocked: 1, discarded: 2 });
    bad(checkReturnRequest, { version: 0, restocked: 3, discarded: 0, discardReason: "OPENED" });
    bad(checkReturnRequest, { version: 0, restocked: 0, discarded: 0 });
    bad(checkReturnRequest, { restocked: 3, discarded: 0 });
    for (const v of [-1, 1.5, "1", null, 1001, NaN]) {
      bad(checkReturnRequest, { version: 0, restocked: v, discarded: 0 });
      bad(checkReturnRequest, { version: 0, restocked: 1, discarded: v });
    }
    bad(checkReturnRequest, { version: 0, restocked: 1, discarded: 1, discardReason: "LOST" });
    bad(checkReturnRequest, { version: 0, restocked: 1, discarded: 0, creditPaise: 5 });
  });
});
