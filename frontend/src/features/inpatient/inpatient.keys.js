// TanStack Query keys of the inpatient feature. Keys hold only fixed words and
// ids (random UUIDs), never a name or anything typed. Everything under
// ["inpatient"] lives in memory only and is emptied when the session ends.
const ALL = Object.freeze(["inpatient"]);

export const inpatientKeys = Object.freeze({
  all: ALL,
  /** GET /inpatient/admission-requests?status=REQUESTED: the requests waiting for the admission desk. */
  admissionRequests: Object.freeze([...ALL, "admission-requests"]),
  /** GET /inpatient/admission-requests/:id: one request (its read is logged as an access). */
  admissionRequest: (id) => Object.freeze([...ALL, "admission-request", id]),
  /** GET /inpatient/admissions/:id: one admission. */
  admission: (id) => Object.freeze([...ALL, "admission", id]),
  /** POST /inpatient/admissions/search: the list; `filters` is only enums and flags (the typed text is kept out of the key by the caller). */
  admissions: (filters) => Object.freeze([...ALL, "admissions", filters]),
  /** GET /inpatient/beds/board with its filters (unit, class, state and the choose-a-bed target: ids and enums). */
  board: (filters) => Object.freeze([...ALL, "board", filters]),
  /** GET /inpatient/wards/:unitId/census */
  census: (unitId) => Object.freeze([...ALL, "census", unitId]),
  /** GET /inpatient/wards/:unitId/medicines-due (slice 20). */
  medicinesDue: (unitId) => Object.freeze([...ALL, "medicines-due", unitId]),
  /** GET /inpatient/wards/:unitId/missed-doses (slice 20). */
  missedDoses: (unitId) => Object.freeze([...ALL, "missed-doses", unitId]),
  /** GET /inpatient/wards/:unitId/handover (slice 21: the ward's Handover page). */
  handover: (unitId) => Object.freeze([...ALL, "handover", unitId]),
  /** GET /inpatient/handovers/:id (one handover, read-only). */
  handoverOne: (id) => Object.freeze([...ALL, "handover-one", id]),
  /** GET /inpatient/handovers?unitId=&flagged=true (the nursing superintendent's list): ids and a flag only. */
  handovers: (unitId, flagged) => Object.freeze([...ALL, "handovers", unitId ?? "all", flagged ? "flagged" : "all"]),
  /** GET /inpatient/admissions/:id/diet (slice 21: the diet page and the chart's Diet tab). */
  diet: (admissionId) => Object.freeze([...ALL, "diet", admissionId]),
  /** GET /inpatient/diet-orders (the dietician's list: every patient in a bed). */
  dietList: Object.freeze([...ALL, "diet-list"]),
  /** GET /inpatient/kitchen-list?date=&meal= (ids and enums only; the kitchen list holds no name). */
  kitchen: (date, meal) => Object.freeze([...ALL, "kitchen", date ?? "next", meal ?? "next"]),
  /** POST /inpatient/transfers/search (the live ones). */
  transfers: Object.freeze([...ALL, "transfers"]),
  /** GET /inpatient/beds/to-clean */
  toClean: Object.freeze([...ALL, "to-clean"]),
  /** GET /inpatient/operations/board */
  operations: Object.freeze([...ALL, "operations"]),
});

export const inpatientMutationKeys = Object.freeze({
  admitted: (id) => Object.freeze([...ALL, "admitted", id]),
  cancel: (id) => Object.freeze([...ALL, "cancel", id]),
  start: Object.freeze([...ALL, "start"]),
  admissionPost: (id) => Object.freeze([...ALL, "admission-post", id]),
  release: Object.freeze([...ALL, "release-reservation"]),
  bed: (id) => Object.freeze([...ALL, "bed", id]),
  transfer: (id) => Object.freeze([...ALL, "transfer", id]),
  orderDiet: (admissionId) => Object.freeze([...ALL, "order-diet", admissionId]),
  markChangesSeen: Object.freeze([...ALL, "kitchen-seen"]),
});
