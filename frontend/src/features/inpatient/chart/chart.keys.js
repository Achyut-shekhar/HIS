// TanStack Query keys of the inpatient chart and Ward rounds (slice 19). Keys hold only fixed words, ids (random
// UUIDs), dates and enums, never a name or anything typed. They sit under ["inpatient"], so every inpatient write
// (which reads that whole tree again) refreshes an open chart.
import { inpatientKeys } from "../inpatient.keys.js";

const ALL = Object.freeze([...inpatientKeys.all, "chart"]);

export const chartKeys = Object.freeze({
  all: ALL,
  /** GET /inpatient/admissions/:id/chart: the banner and summary (its read is logged as an access). */
  chart: (admissionId) => Object.freeze([...ALL, admissionId, "chart"]),
  /** GET /inpatient/admissions/:id/rounds (pages). */
  rounds: (admissionId) => Object.freeze([...ALL, admissionId, "rounds"]),
  /** GET /inpatient/admissions/:id/observations over a window (the Rounds tab's "in view" read). */
  observations: (admissionId, windowKey) => Object.freeze([...ALL, admissionId, "observations", windowKey]),
  /** GET /inpatient/admissions/:id/fluids for a day. */
  fluids: (admissionId, date) => Object.freeze([...ALL, admissionId, "fluids", date ?? "today"]),
  /** GET /inpatient/admissions/:id/risks */
  risks: (admissionId) => Object.freeze([...ALL, admissionId, "risks"]),
  /** GET /inpatient/admissions/:id/medications (the Medicines tab: orders, checks, slots, supply). */
  medications: (admissionId) => Object.freeze([...ALL, admissionId, "medications"]),
  /** GET /inpatient/admissions/:id/orders */
  orders: (admissionId) => Object.freeze([...ALL, admissionId, "orders"]),
  /** GET /inpatient/admissions/:id/handover-notes (the chart's Handover tab, slice 21). */
  handoverNotes: (admissionId) => Object.freeze([...ALL, admissionId, "handover-notes"]),
  /** GET /inpatient/rounds?date=&departmentId= (Ward rounds). */
  wardRounds: (date, departmentId) => Object.freeze([...inpatientKeys.all, "ward-rounds", date, departmentId ?? "all"]),
});

export const chartMutationKeys = Object.freeze({
  writeRound: (admissionId) => Object.freeze([...ALL, admissionId, "write-round"]),
  amendRound: (noteId) => Object.freeze([...ALL, "amend-round", noteId]),
  placeOrders: (admissionId) => Object.freeze([...ALL, admissionId, "place-orders"]),
  cancelOrder: (itemId) => Object.freeze([...ALL, "cancel-order", itemId]),
  medicineSearch: Object.freeze([...ALL, "medicine-search"]),
  checkMedicine: (admissionId) => Object.freeze([...ALL, admissionId, "check-medicine"]),
  orderMedicine: (admissionId) => Object.freeze([...ALL, admissionId, "order-medicine"]),
  changeMedicine: (orderId) => Object.freeze([...ALL, "change-medicine", orderId]),
  stopMedicine: (orderId) => Object.freeze([...ALL, "stop-medicine", orderId]),
  administer: (orderId) => Object.freeze([...ALL, "administer", orderId]),
  medicationInError: (id) => Object.freeze([...ALL, "medication-in-error", id]),
  saveHandoverNote: (admissionId) => Object.freeze([...ALL, admissionId, "save-handover-note"]),
  submitHandover: (unitId) => Object.freeze([...ALL, unitId, "submit-handover"]),
  acceptHandover: (id) => Object.freeze([...ALL, "accept-handover", id]),
  handoverAddendum: (noteId) => Object.freeze([...ALL, "handover-addendum", noteId]),
  closeHandover: (unitId) => Object.freeze([...ALL, unitId, "close-handover"]),
  returnMedicines: (admissionId) => Object.freeze([...ALL, admissionId, "return-medicines"]),
});
