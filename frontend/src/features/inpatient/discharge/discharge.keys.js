// TanStack Query keys of the chart's Discharge tab (slice 24). Fixed words and ids (random UUIDs) only, never a name or anything typed.
// They sit under ["inpatient"], so every inpatient write refreshes an open Discharge tab.
import { inpatientKeys } from "../inpatient.keys.js";

const ALL = Object.freeze([...inpatientKeys.all, "discharge"]);

export const dischargeKeys = Object.freeze({
  all: ALL,
  /** GET /inpatient/admissions/:id/discharge (its read is logged as an access). */
  tab: (admissionId) => Object.freeze([...ALL, admissionId, "tab"]),
  /** GET /inpatient/admissions/:id/discharge-summary/suggestions */
  suggestions: (admissionId) => Object.freeze([...ALL, admissionId, "suggestions"]),
  /** GET /inpatient/discharges?view=&unitId=&departmentId=: the Discharges board (ids and fixed words only). */
  board: ({ view, unitId = null, departmentId = null }) => Object.freeze([...ALL, "board", Object.freeze({ view, unitId, departmentId })]),
  /** GET /inpatient/discharge-summary-versions/:id */
  version: (versionId) => Object.freeze([...ALL, "version", versionId]),
});
