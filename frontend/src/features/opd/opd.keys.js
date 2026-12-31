// TanStack Query keys of the OPD feature. Every key the feature uses is here,
// so a key is never typed twice. Keys hold only fixed words and ids (random
// UUIDs), never a name, a UHID or anything typed.
//
// Everything under ["opd"] lives in memory only and is emptied by
// queryClient.clear() when the session ends.
const ALL = Object.freeze(["opd"]);

export const opdKeys = Object.freeze({
  all: ALL,
  /** GET /opd/departments: departments with an active consultation service. */
  departments: Object.freeze([...ALL, "departments"]),
  /** GET /opd/departments/:id/options: eligible doctors, consultations and panels of one department. */
  options: (departmentId) => Object.freeze([...ALL, "department-options", departmentId]),
  /** GET /opd/patients/:id/visits: one patient's recent visits. */
  patientVisits: (patientId) => Object.freeze([...ALL, "patient-visits", patientId]),
  /** GET /opd/visits/:id: one visit (the visit view). */
  visit: (id) => Object.freeze([...ALL, "visit", id]),
  /** GET /opd/queue/mine: the signed-in doctor's queue today. */
  myQueue: Object.freeze([...ALL, "queue", "mine"]),
  /** GET /opd/queues: today's queue of every doctor. */
  queues: Object.freeze([...ALL, "queues"]),
  /** GET /opd/visits/left-open: earlier days' visits still open (pages by cursor). */
  leftOpen: Object.freeze([...ALL, "left-open"]),
  /** GET /opd/vitals/worklist: today's visits waiting for or with a doctor, for vitals. */
  vitalsWorklist: Object.freeze([...ALL, "vitals", "worklist"]),
  /** GET /opd/visits/:id/vitals: one visit's vitals sets and the ranges in force. */
  visitVitals: (visitId) => Object.freeze([...ALL, "visit-vitals", visitId]),
  /** GET /opd/visits/:id/note: one visit's consultation note (draft to its doctor, signed versions). */
  visitNote: (visitId) => Object.freeze([...ALL, "visit-note", visitId]),
  /** GET /opd/visits/:id/orders: one visit's order items (no price for a doctor or nurse). */
  visitOrders: (visitId) => Object.freeze([...ALL, "visit-orders", visitId]),
  /** GET /opd/visits/:id/orders/recent?serviceIds=: lab tests of the draft ordered in the last days (slice 11, L9). */
  recentOrders: (visitId, serviceIds) => Object.freeze([...ALL, "recent-orders", visitId, serviceIds]),
  /** GET /opd/visits/:id/prescriptions: one visit's prescriptions (signed and cancelled). */
  visitPrescriptions: (visitId) => Object.freeze([...ALL, "visit-prescriptions", visitId]),
  /** GET /opd/prescriptions/today: today's signed prescriptions (the pharmacist's list). */
  todayPrescriptions: Object.freeze([...ALL, "prescriptions-today"]),
  /** GET /opd/visits/:id/outcome: one visit's outcome (follow-up, referral or admission request). */
  visitOutcome: (visitId) => Object.freeze([...ALL, "visit-outcome", visitId]),
  /** GET /opd/follow-ups?date=: the follow-ups due on one date. */
  followUps: (date) => Object.freeze([...ALL, "follow-ups", date]),
  /** GET /opd/referrals?status=OPEN: the open referrals. */
  referrals: Object.freeze([...ALL, "referrals"]),
});

export const opdMutationKeys = Object.freeze({
  create: (patientId) => Object.freeze([...ALL, "create", patientId]),
  cancel: (id) => Object.freeze([...ALL, "cancel", id]),
  notSeen: (id) => Object.freeze([...ALL, "not-seen", id]),
  call: Object.freeze([...ALL, "call"]),
  finish: Object.freeze([...ALL, "finish"]),
  recordVitals: (visitId) => Object.freeze([...ALL, "record-vitals", visitId]),
  vitalsInError: (visitId) => Object.freeze([...ALL, "vitals-in-error", visitId]),
  saveDraft: (visitId) => Object.freeze([...ALL, "note-draft", visitId]),
  signNote: (visitId) => Object.freeze([...ALL, "note-sign", visitId]),
  amendNote: (visitId) => Object.freeze([...ALL, "note-amend", visitId]),
  allergyReview: (visitId) => Object.freeze([...ALL, "allergy-review", visitId]),
  /** The ICD-10 search: a mutation, so the typed words never become a query key. */
  diagnosisSearch: Object.freeze([...ALL, "diagnosis-search"]),
  /** The orderable-services search: a mutation too (the words typed never become a key). */
  orderableSearch: Object.freeze([...ALL, "orderable-search"]),
  placeOrders: (visitId) => Object.freeze([...ALL, "orders-place", visitId]),
  cancelOrderItem: (visitId) => Object.freeze([...ALL, "orders-cancel", visitId]),
  /** The formulary search: a mutation, so the typed words never become a key. */
  formularySearch: Object.freeze([...ALL, "formulary-search"]),
  checkPrescription: (visitId) => Object.freeze([...ALL, "prescription-check", visitId]),
  signPrescription: (visitId) => Object.freeze([...ALL, "prescription-sign", visitId]),
  cancelPrescription: (visitId) => Object.freeze([...ALL, "prescription-cancel", visitId]),
  saveOutcome: (visitId) => Object.freeze([...ALL, "outcome-save", visitId]),
});
