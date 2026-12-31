// TanStack Query keys of radiology. Fixed words, ids (random UUIDs), dates and
// list names only: never a patient's name, a UHID or a typed word (the answers
// carry them in their data, never in a key).
//
// Everything under ["radiology"] lives in memory only and is emptied by
// queryClient.clear() when the session ends.
const ALL = Object.freeze(["radiology"]);

export const radiologyKeys = Object.freeze({
  all: ALL,
  /** POST /radiology/to-book/search. */
  toBook: Object.freeze([...ALL, "to-book"]),
  /** POST /radiology/calendar for one hospital date. */
  calendarAll: Object.freeze([...ALL, "calendar"]),
  calendar: (date, machineIds = "all") => Object.freeze([...ALL, "calendar", date, machineIds]),
  /** GET /radiology/machines. */
  machines: Object.freeze([...ALL, "machines"]),
  /** GET /radiology/bookings/:id/slip. */
  slip: (bookingId) => Object.freeze([...ALL, "slip", bookingId]),
  /** POST /radiology/today/search. */
  todayAll: Object.freeze([...ALL, "today"]),
  today: (machineId = "all") => Object.freeze([...ALL, "today", machineId]),
  /** POST /radiology/reporting/search for one tab. */
  reportingAll: Object.freeze([...ALL, "reporting"]),
  reporting: (tab) => Object.freeze([...ALL, "reporting", tab]),
  /** GET /radiology/studies/:bookingId/report-draft. */
  draft: (bookingId) => Object.freeze([...ALL, "draft", bookingId]),
  /** GET /radiology/studies/:bookingId/report?version=. */
  report: (bookingId, version = "latest") => Object.freeze([...ALL, "report", bookingId, version]),
  /** GET /radiology/visits/:encounterId/imaging: the doctor's card. */
  visitImaging: (encounterId) => Object.freeze([...ALL, "visit-imaging", encounterId]),
  /** POST /radiology/critical/search for one list. */
  criticalAll: Object.freeze([...ALL, "critical"]),
  critical: (status) => Object.freeze([...ALL, "critical", status]),
  /** The menu's overdue count (the first page of the open list). */
  overdueCount: Object.freeze([...ALL, "overdue-count"]),
  /** GET /opd/visits/:id/contrast-check. */
  contrastCheck: (visitId) => Object.freeze([...ALL, "contrast-check", visitId]),
  /** POST /radiology/masters/studies/search, with the state, the modality and the words typed (study names). */
  studySetupList: (state, modality, q) => Object.freeze([...ALL, "masters", "studies", state, modality, q]),
  /** GET /radiology/masters/studies/:serviceId. */
  studySetup: (serviceId) => Object.freeze([...ALL, "masters", "study", serviceId]),
});

export const radiologyMutationKeys = Object.freeze({
  checkMasterChange: Object.freeze([...ALL, "master-check"]),
  proposeMasterChange: Object.freeze([...ALL, "master-propose"]),
  book: Object.freeze([...ALL, "book"]),
  reschedule: (id) => Object.freeze([...ALL, "reschedule", id]),
  cancel: (id) => Object.freeze([...ALL, "cancel", id]),
  noShow: (id) => Object.freeze([...ALL, "no-show", id]),
  createMachine: Object.freeze([...ALL, "create-machine"]),
  updateMachine: (id) => Object.freeze([...ALL, "update-machine", id]),
  addDowntime: (id) => Object.freeze([...ALL, "add-downtime", id]),
  endDowntime: (id) => Object.freeze([...ALL, "end-downtime", id]),
  step: (bookingId, step) => Object.freeze([...ALL, "step", bookingId, step]),
  saveDraft: (bookingId) => Object.freeze([...ALL, "save-draft", bookingId]),
  release: (bookingId) => Object.freeze([...ALL, "release", bookingId]),
  amend: (bookingId) => Object.freeze([...ALL, "amend", bookingId]),
  communication: (id) => Object.freeze([...ALL, "communication", id]),
  acknowledge: (id) => Object.freeze([...ALL, "acknowledge", id]),
});
