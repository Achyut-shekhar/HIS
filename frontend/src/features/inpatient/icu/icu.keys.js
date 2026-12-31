// TanStack Query keys of the ICU stay on the chart (slice 23): the flowsheet window and the devices panel. Keys hold only fixed words,
// ids (random UUIDs) and the instant that ends a window, never a name or anything typed. They sit under ["inpatient"], so every
// inpatient write (which reads that whole tree again) refreshes an open ICU tab.
import { inpatientKeys } from "../inpatient.keys.js";

const ALL = Object.freeze([...inpatientKeys.all, "icu"]);

export const icuKeys = Object.freeze({
  all: ALL,
  /** GET /inpatient/admissions/:id/icu?to= (to null: the window ending now). */
  flowsheet: (admissionId, to) => Object.freeze([...ALL, admissionId, "flowsheet", to ?? "now"]),
  /** GET /inpatient/admissions/:id/devices */
  devices: (admissionId) => Object.freeze([...ALL, admissionId, "devices"]),
  /** GET /inpatient/icu/board?unitId= (unitId null: the first unit the caller may see). */
  board: (unitId) => Object.freeze([...ALL, "board", unitId ?? "first"]),
  /** GET /inpatient/device-days?month=&scope=&unitId= */
  deviceDays: (month, scope, unitId) => Object.freeze([...ALL, "device-days", month, scope, unitId ?? "all"]),
});
