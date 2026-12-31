// Synthetic pharmacy data for frontend tests: made-up names and numbers, never
// real people. Shapes are the API's (spec section 4 of phase-1-slice-8).
import { UHID, uuid } from "../opd/test-fixtures.js";

export { UHID, uuid };
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const PHARMACIST = Object.freeze([
  "opd.prescription.read",
  "pharmacy.formulary.read",
  "pharmacy.receipt.create",
  "pharmacy.stock.read",
  "pharmacy.dispense",
  "pharmacy.register.read",
]);

export const PRESCRIPTION_ID = uuid("a1");
export const DISPENSE_ID = uuid("d1");
export const PATIENT = Object.freeze({ id: uuid("61"), uhid: UHID, fullName: "Qwertyu Asdfghj", ageText: "40 y", sex: "FEMALE" });

export const PARACETAMOL = Object.freeze({ id: uuid("b1"), code: "ZQ-PCM", name: "Zq paracetamol", strength: "500 mg", form: "TABLET", schedule: "NONE" });
export const CEFIXIME = Object.freeze({ id: uuid("b2"), code: "ZQ-CFX", name: "Zq cefixime", strength: "200 mg", form: "TABLET", schedule: "H1" });

export const LINE_1 = uuid("c1");
export const LINE_2 = uuid("c2");
export const PLAN = Object.freeze({
  prescription: { id: PRESCRIPTION_ID, visitId: uuid("f1"), patient: PATIENT, doctor: { fullName: "Dr Zqone Kxw" }, payer: { kind: "CASH" } },
  dispense: null,
  lines: [
    { prescriptionLineId: LINE_1, item: PARACETAMOL, dose: "1", doseUnit: "TABLET", frequency: "TDS", durationDays: 3, suggestedQuantity: 9, onHand: 40 },
    { prescriptionLineId: LINE_2, item: CEFIXIME, dose: "1", doseUnit: "TABLET", frequency: "BD", durationDays: 3, suggestedQuantity: null, onHand: 0 },
  ],
});

export function dispense(overrides = {}) {
  return {
    id: DISPENSE_ID,
    version: 1,
    status: "PREPARED",
    prescriptionId: PRESCRIPTION_ID,
    visitId: uuid("f1"),
    patient: PATIENT,
    doctor: { fullName: "Dr Zqone Kxw" },
    lines: [
      { item: PARACETAMOL, quantity: 9, batches: [{ batchNo: "ZQB1", expiryDate: "2027-08-31", quantity: 9 }], amountPaise: 2700 },
      { item: CEFIXIME, quantity: 6, batches: [{ batchNo: "ZQC1", expiryDate: "2027-03-31", quantity: 6 }], amountPaise: 9000 },
    ],
    bounces: [],
    payment: { status: "DUE", amountPaise: 11700, receiptId: null },
    preparedAt: "2026-12-16T05:00:00.000Z",
    preparedBy: { displayName: "Test Pharmacist" },
    handedOverAt: null,
    handedOverBy: null,
    cancelledAt: null,
    cancelReason: null,
    ...overrides,
  };
}
