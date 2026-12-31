// Synthetic OPD data for frontend tests: made-up names and numbers, never
// real people. Shapes are the API's (shared/src/contracts/opd.js).
import { makeUhid } from "@his/shared/uhid";

/** A fixed-format v4 UUID ending in `tail` (hex digits). */
export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let n = 7;
const nextInt = (max) => {
  n = (n * 1103515245 + 12345) % 2147483648;
  return n % max;
};
export const UHID = makeUhid(nextInt);

// The demo roles' codes for slice 3 (spec section 4).
export const FRONT_OFFICE = Object.freeze([
  "patients.patient.read",
  "patients.patient.register",
  "patients.patient.update",
  "opd.visit.read",
  "opd.visit.create",
  "opd.visit.cancel",
  "opd.visit.close",
  "opd.queue.read",
]);
export const CASHIER = Object.freeze(["patients.patient.read", "billing.tariff.read", "opd.visit.read", "billing.payment.collect"]);
export const DOCTOR = Object.freeze(["patients.patient.read", "opd.visit.read", "opd.consult.queue"]);
export const BILLING_EXECUTIVE = Object.freeze(["billing.tariff.read", "billing.tariff.propose", "billing.catalogue.propose", "billing.charge.read"]);

export const MEDICINE = Object.freeze({ id: uuid("d1"), code: "MEDICINE", name: "Medicine" });
export const SURGERY = Object.freeze({ id: uuid("d2"), code: "SURGERY", name: "Surgery" });
export const DR_ONE = Object.freeze({ staffId: uuid("a1"), fullName: "Dr Zqone Kxw" });
export const DR_TWO = Object.freeze({ staffId: uuid("a2"), fullName: "Dr Zqtwo Pvb" });
export const CONS_NEW = Object.freeze({ id: uuid("b1"), code: "ZQ-OPD-NEW", name: "Zq consultation, new" });
export const CONS_FU = Object.freeze({ id: uuid("b2"), code: "ZQ-OPD-FU", name: "Zq consultation, follow-up" });
export const PANEL = Object.freeze({ id: uuid("c2"), code: "ZQ-TPA", name: "Zqtpa panel", payerType: "TPA" });

export const OPTIONS = Object.freeze({ doctors: [DR_ONE, DR_TWO], services: [CONS_NEW, CONS_FU], panels: [PANEL] });

export const PATIENT_ID = uuid(61);
export const VISIT_ID = uuid("f1");

/** A visit view (GET /opd/visits/:id): a cash visit with the fee due, unless overridden. */
export function visitView(overrides = {}) {
  return {
    id: VISIT_ID,
    visitNo: "1234567897",
    status: "REGISTERED",
    version: 0,
    serviceDate: "2026-12-16",
    visitType: "NEW",
    patient: { id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y" },
    department: { id: MEDICINE.id, name: MEDICINE.name },
    doctor: DR_ONE,
    service: { id: CONS_NEW.id, name: CONS_NEW.name },
    payer: { kind: "CASH", priceListName: "Cash", reference: null },
    token: null,
    fee: { status: "DUE" },
    times: { createdAt: "2026-12-16T04:30:00.000Z", calledAt: null, completedAt: null, cancelledAt: null },
    cancelReason: null,
    ...overrides,
  };
}

/** A visit with its token issued (paid, or a panel visit). */
export function waitingVisit(overrides = {}) {
  return visitView({
    status: "WAITING",
    version: 1,
    token: { no: 7, issuedAt: "2026-12-16T04:35:00.000Z" },
    fee: { status: "PAID", receiptId: uuid("e1") },
    ...overrides,
  });
}
