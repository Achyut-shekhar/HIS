// TanStack Query keys of the emergency feature. Fixed words, ids (random UUIDs) and list names only: never a
// patient's name, a UHID or a typed word (the answers carry them in their data, never in a key).
//
// Everything under ["ed"] lives in memory only and is emptied by queryClient.clear() when the session ends.
const ALL = Object.freeze(["ed"]);

export const edKeys = Object.freeze({
  all: ALL,
  /** POST /ed/board (includeHandedOver). */
  boardAll: Object.freeze([...ALL, "board"]),
  board: (includeHandedOver) => Object.freeze([...ALL, "board", includeHandedOver === true]),
  /** GET /ed/today. */
  today: Object.freeze([...ALL, "today"]),
  /** GET /ed/triage-scale. */
  scale: Object.freeze([...ALL, "triage-scale"]),
  /** GET /ed/options (panels, departments), GET /ed/witnesses, GET /ed/departments/:id/doctors: lists for the forms. */
  options: Object.freeze([...ALL, "options"]),
  witnesses: Object.freeze([...ALL, "witnesses"]),
  doctors: (departmentId) => Object.freeze([...ALL, "doctors", departmentId]),
  /** GET /ed/cases/:id. */
  case: (encounterId) => Object.freeze([...ALL, "case", encounterId]),
  /** GET /ed/mlc/:mlcId (every read is logged by the server). */
  mlc: (mlcId) => Object.freeze([...ALL, "mlc", mlcId]),
  /** POST /ed/mlc/search with its filters (dates, nature, open): no patient data. */
  mlcRegisterAll: Object.freeze([...ALL, "mlc-register"]),
  mlcRegister: (filters) => Object.freeze([...ALL, "mlc-register", filters.from ?? "", filters.to ?? "", filters.nature ?? "", filters.caseOpen === undefined ? "any" : String(filters.caseOpen)]),
});

export const edMutationKeys = Object.freeze({
  register: Object.freeze([...ALL, "register"]),
  triage: (id) => Object.freeze([...ALL, "triage", id]),
  take: (id) => Object.freeze([...ALL, "take", id]),
  medication: (id) => Object.freeze([...ALL, "medication", id]),
  disposition: (id) => Object.freeze([...ALL, "disposition", id]),
  handover: (id) => Object.freeze([...ALL, "handover", id]),
  markMlc: (id) => Object.freeze([...ALL, "mark-mlc", id]),
  mlcVersion: (mlcId) => Object.freeze([...ALL, "mlc-version", mlcId]),
  identify: (patientId) => Object.freeze([...ALL, "identify", patientId]),
});
