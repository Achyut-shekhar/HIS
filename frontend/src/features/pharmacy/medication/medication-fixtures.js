// Synthetic data for the medication screens' tests (slice 20): made-up names and numbers, never real people. Shapes are EXACTLY the
// header of shared/src/contracts/medication.js, not what a screen would find handy.
import { PHARMACIST, UHID, uuid } from "../test-fixtures.js";

export { UHID, uuid };
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const PHARMACIST_WARD = Object.freeze([...PHARMACIST, "pharmacy.medication.verify", "pharmacy.ward.dispense", "pharmacy.return.check"]);
export const ADMISSION_ID = uuid("e1");
export const ORDER_ID = uuid("e2");
export const ORDER_2_ID = uuid("e3");
export const APPROVAL_ID = uuid("e4");
export const BATCH_1 = uuid("e5");
export const BATCH_2 = uuid("e6");
export const LINE_ID = uuid("e7");
export const RETURN_ID = uuid("e8");
export const WARD_PATIENT = Object.freeze({ id: uuid("61"), uhid: UHID, fullName: "Qwertyu Asdfghj", ageText: "40 y", sex: "FEMALE", ageYears: 40 });
export const PERSON = Object.freeze({ staffId: uuid("b9"), fullName: "Zq Doctor" });
export const NO_VERIFICATION = Object.freeze({ verifiedBy: null, verifiedAt: null, secondCheckedBy: null, secondCheckedAt: null, rejectedBy: null, rejectedAt: null, rejectionReason: null });

export function medItem(over = {}) {
  return { id: uuid("b1"), code: "ZQ-PCM", name: "Zqcalpol", genericId: uuid("b7"), genericName: "Zq paracetamol", strength: "500 mg", form: "TABLET", doseUnit: "MG", highAlert: false, ...over };
}
export const HIGH_ALERT_ITEM = Object.freeze(
  medItem({ id: uuid("c9"), code: "ZQ-INS", name: "Zq insulin", genericName: "Zq insulin", strength: "100 IU/ml", form: "INJECTION", doseUnit: "IU", highAlert: true }),
);

export function medOrder(over = {}) {
  return {
    id: ORDER_ID,
    version: 3,
    admissionId: ADMISSION_ID,
    patientId: WARD_PATIENT.id,
    item: medItem(),
    dose: 1,
    doseUnit: "TABLET",
    route: "ORAL",
    frequency: "TDS",
    startAt: "2026-12-18T03:30:00.000Z",
    stopAt: "2026-12-21T03:30:00.000Z",
    days: 3,
    firstDoseNow: false,
    indication: null,
    minIntervalHours: null,
    instructions: "After food",
    status: "PENDING_VERIFY",
    orderedBy: PERSON,
    orderedAt: "2026-12-18T03:00:00.000Z",
    checks: {
      allergy: { result: "NONE", substances: [], overrideReason: null },
      dose: { result: "IN_RANGE", dailyDose: 1500, rule: { minSingle: 250, maxSingle: 1000, maxDaily: 4000, unit: "MG" }, overrideReason: null },
      interactions: [],
      interactionSet: { version: 1, status: "PROVISIONAL", provisional: true },
    },
    verification: NO_VERIFICATION,
    stop: null,
    supply: { supplied: 0, given: 0, returned: 0, unitsLeft: 0, coversNext24h: null, lines: [] },
    sos: null,
    slots: [],
    youCan: { stop: false, change: false, administer: false, return: false },
    ...over,
  };
}

export function pharmacyRow(over = {}) {
  return {
    order: medOrder(),
    patient: WARD_PATIENT,
    ipNo: "IP-0001",
    ward: { id: uuid("d9"), name: "Medical ward" },
    bed: { id: uuid("d8"), code: "M-04" },
    allergies: { reviewed: true, noKnownAllergies: false, items: [{ substance: "penicillin", reaction: "rash", severity: "MODERATE" }] },
    otherActiveOrders: [{ orderId: ORDER_2_ID, itemName: "Zq ibuprofen 400 mg tablet", dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "BD" }],
    approvalId: null,
    youCanVerify: true,
    youCanSecondCheck: false,
    ...over,
  };
}

export function dispenseLine(over = {}) {
  return {
    id: LINE_ID,
    orderId: ORDER_ID,
    itemName: "Zq paracetamol 500 mg tablet",
    genericName: "Zq paracetamol",
    quantity: 9,
    batchId: BATCH_1,
    batchNo: "ZQB1",
    expiry: "2027-08-31",
    labelCode: "ABCDEFGH23",
    linePricePaise: 2700,
    cancelled: null,
    given: 0,
    returned: 0,
    unitsLeft: 9,
    prints: 0,
    ...over,
  };
}

export function wardOrder(over = {}) {
  return {
    order: medOrder({ status: "VERIFIED", supply: { supplied: 0, given: 0, returned: 0, unitsLeft: 0, coversNext24h: false, lines: [] } }),
    prefillQuantity: 3,
    batches: [
      { batchId: BATCH_1, batchNo: "ZQB1", expiry: "2027-08-31", onHand: 40 },
      { batchId: BATCH_2, batchNo: "ZQB2", expiry: "2027-11-30", onHand: 5 },
    ],
    lines: [],
    ...over,
  };
}

export function wardPage(orders = [wardOrder()]) {
  return {
    admission: {
      id: ADMISSION_ID,
      ipNo: "IP-0001",
      patient: WARD_PATIENT,
      ward: { id: uuid("d9"), name: "Medical ward" },
      bed: { id: uuid("d8"), code: "M-04" },
      allergies: { reviewed: true, noKnownAllergies: true, items: [] },
    },
    orders,
  };
}

export function labelPrint(over = {}) {
  return {
    lineId: LINE_ID,
    reprint: false,
    printedAt: "2026-12-18T04:00:00.000Z",
    patient: { fullName: WARD_PATIENT.fullName, uhid: UHID },
    ipNo: "IP-0001",
    ward: "Medical ward",
    bed: "M-04",
    item: { genericName: "Zq paracetamol", brand: "Zqcalpol", strength: "500 mg", form: "TABLET" },
    dose: 1,
    doseUnit: "TABLET",
    route: "ORAL",
    frequencyText: "TDS",
    highAlert: false,
    batchNo: "ZQB1",
    expiry: "2027-08-31",
    dispensedOn: "2026-12-18",
    quantity: 9,
    labelCode: "ABCDEFGH23",
    barcode: { symbology: "CODE128", value: "ABCDEFGH23" },
    ...over,
  };
}

export function medReturn(over = {}) {
  return {
    id: RETURN_ID,
    version: 1,
    status: "PENDING_CHECK",
    admissionId: ADMISSION_ID,
    ipNo: "IP-0001",
    patient: { id: WARD_PATIENT.id, uhid: UHID, fullName: WARD_PATIENT.fullName },
    lineId: LINE_ID,
    labelCode: "ABCDEFGH23",
    itemName: "Zq paracetamol 500 mg tablet",
    batchNo: "ZQB1",
    expiry: "2027-08-31",
    units: 4,
    reason: "ORDER_STOPPED",
    note: null,
    returnedBy: { staffId: uuid("b8"), fullName: "Zq Nurse" },
    returnedAt: "2026-12-18T05:00:00.000Z",
    check: null,
    ...over,
  };
}
