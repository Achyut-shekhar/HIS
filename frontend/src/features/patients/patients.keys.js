// TanStack Query keys of the patients feature. Every key the feature uses is
// here, so a key is never typed twice. Keys hold only fixed words and patient
// ids (random UUIDs), never anything typed.
//
// Everything under ["patients"] lives in memory only and is emptied by
// queryClient.clear() when the session ends.
const ALL = Object.freeze(["patients"]);

export const patientKeys = Object.freeze({
  all: ALL,
  /** One opened record: GET /patients/:id (PatientDetail). */
  detail: (id) => Object.freeze([...ALL, "detail", id]),
  /** The last search on this screen ({ text, request, result }), restored when the user comes back. */
  lastSearch: Object.freeze([...ALL, "last-search"]),
  /** Registration form values carried between the search and registration screens. */
  draft: Object.freeze([...ALL, "draft"]),
  /** What was typed in the header's patient search, handed to the search screen once ({ text }). */
  searchHandoff: Object.freeze([...ALL, "search-handoff"]),
  /** Every read of one patient's allergies (to read them all again after a change). */
  allergiesOf: (patientId) => Object.freeze([...ALL, "allergies", patientId]),
  /** GET /patients/:id/allergies, with the review of one visit when visitId is given (null: none asked). */
  allergies: (patientId, visitId = null) => Object.freeze([...ALL, "allergies", patientId, visitId]),
  /** Everything about merges (slice 15), to read again after a proposal. */
  mergesAll: Object.freeze([...ALL, "merges"]),
  /** POST /patients/merges/search (the history), by its filters. */
  merges: (filters) => Object.freeze([...ALL, "merges", "list", filters]),
  /** GET /patients/merges/:id. */
  merge: (id) => Object.freeze([...ALL, "merges", "one", id]),
});

export const patientMutationKeys = Object.freeze({
  search: Object.freeze([...ALL, "search"]),
  /** The picker's own search (other screens choose a patient with it): never shared with the search screen's last search. */
  lookup: Object.freeze([...ALL, "lookup"]),
  register: Object.freeze([...ALL, "register"]),
  update: (id) => Object.freeze([...ALL, "update", id]),
  addAllergy: (patientId) => Object.freeze([...ALL, "add-allergy", patientId]),
  allergyInError: (patientId) => Object.freeze([...ALL, "allergy-in-error", patientId]),
  previewMerge: Object.freeze([...ALL, "merge-preview"]),
  proposeMerge: Object.freeze([...ALL, "merge-propose"]),
  proposeReversal: (mergeId) => Object.freeze([...ALL, "merge-reversal", mergeId]),
  noneKnown: (patientId) => Object.freeze([...ALL, "allergies-none-known", patientId]),
});
