// TanStack Query keys of the Charts and Records to complete screens (slice 26). Fixed words, ids (random UUIDs) and filter values only.
const ALL = Object.freeze(["records"]);

export const recordsChartKeys = Object.freeze({
  all: ALL,
  /** GET /records/charts?tab=&departmentId=&endKind=&endedFrom=&endedTo=&overdue= */
  list: (filter) => Object.freeze([...ALL, "charts", Object.freeze({ ...filter })]),
  /** GET /records/charts/:admissionId (its read is logged as an access, so it is not repeated on its own). */
  record: (admissionId) => Object.freeze([...ALL, "record", admissionId]),
  /** GET /records/deficiencies */
  deficiencies: Object.freeze([...ALL, "deficiencies"]),
  /** GET /records/icd10-codes?q= and /records/procedure-codes?q= (a typed word: it is the search, not patient data). */
  icd10: (q) => Object.freeze([...ALL, "icd10", q]),
  procedures: (q) => Object.freeze([...ALL, "procedures", q]),
});
