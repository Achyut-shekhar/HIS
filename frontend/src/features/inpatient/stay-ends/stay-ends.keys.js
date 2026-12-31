// TanStack Query keys of the "Other ways the stay ends" section (slice 25). Fixed words and ids (random UUIDs) only.
// They sit under ["inpatient"], so every inpatient write refreshes an open section.
import { inpatientKeys } from "../inpatient.keys.js";

const ALL = Object.freeze([...inpatientKeys.all, "stay-end"]);

export const stayEndKeys = Object.freeze({
  all: ALL,
  /** GET /inpatient/admissions/:id/end-record (its read is logged as an access). */
  admission: (admissionId) => Object.freeze([...ALL, admissionId, "record"]),
  /** GET /inpatient/stay-ends?view=&kind=&unitId=&departmentId= (ids and fixed words only). */
  list: ({ view, kind = null, unitId = null, departmentId = null }) => Object.freeze([...ALL, "list", Object.freeze({ view, kind, unitId, departmentId })]),
  /** GET /inpatient/end-records/:id */
  record: (endRecordId) => Object.freeze([...ALL, "record", endRecordId]),
  /** The staff a witness, counsellor or informer is chosen from. */
  staff: Object.freeze([...ALL, "staff"]),
});
