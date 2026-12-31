// The emergency module: arrivals, the board, triage, taking a case, medicines given, disposition and hand-over (Phase 2 slice 14).
// An emergency case is an encounter of type EMERGENCY with its ed_case; the OPD note, orders and prescriptions are the existing ones.
// It reaches billing, opd, inpatient and patients only through their index.js files. Other code reaches it only through this file.
import { emergencyRouter } from "./emergency.router.js";
import { edArrivalsMonthly, edReturnsMonthly } from "./features/cases/cases.monthly.js";
import { edAdmittedMeasure, edArrivalsMeasure } from "./features/cases/cases.measures.js";

/** The module as createApp mounts it. */
export function createEmergencyModule() {
  return { path: "/ed", router: (deps) => emergencyRouter(deps), measures: [edArrivalsMeasure(), edAdmittedMeasure()], monthly: [edArrivalsMonthly(), edReturnsMonthly()] }; // slices 36, 37: daily and monthly numbers
}

// For the demo seed (slice 36): a case entered afterwards for an earlier arrival, the real back-dated record a daily number is restated by.
export { enterLateArrival } from "./features/cases/late-arrival.js";
export { noteExistingRecord } from "./features/cases/note-record.js";
export { seedDemoEmergency } from "./seed/demo-emergency.js";
export { DEMO_MLC_CASE, DEMO_MLC_RECORDS_CASE, DEMO_MLC_REQUEST_NOTE, seedDemoMlcAdmission } from "./seed/demo-mlc-admission.js";
