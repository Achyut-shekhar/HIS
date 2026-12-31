// The medical records module (Phase 2 slice 26, docs/decisions/0030-medical-records.md): the record (chart) of every ended inpatient stay, its completeness
// check, ICD-10 and procedure coding, closing (which locks the stay's clinical writes in the database, HIS34), reopening, the Records to complete list, releases of copies and
// retention. It reaches other modules' tables by raw SQL reads and the restricted medico-legal record never (only yes or no flags). Other code reaches it only through
// this file.
import { LOOKUP_LIMITS } from "#modules/patients/index.js";
import { recordsRouter } from "./records.router.js";
import { reopenKind } from "./features/charts/reopen.kind.js";
import { releaseKind } from "./features/releases/release.kind.js";
import { retentionKind } from "./features/retention/retention.kind.js";

/** The module as createApp mounts it, under /api/v1/records. `approvals` is the one approvals engine: the reopening, release and retention kinds register on it (before module() freezes it). */
export function createRecordsModule({ approvals, lookupLimits = LOOKUP_LIMITS } = {}) {
  if (!approvals || typeof approvals.registerKind !== "function" || typeof approvals.requestApproval !== "function" || typeof approvals.getSummary !== "function") {
    throw new TypeError("createRecordsModule needs the app's approvals engine: createRecordsModule({ approvals })");
  }
  approvals.registerKind(reopenKind); // records.chart_reopen
  approvals.registerKind(releaseKind); // records.release
  approvals.registerKind(retentionKind); // records.retention_change
  return { path: "/records", router: (deps) => recordsRouter({ ...deps, approvals, lookupLimits }) };
}

// For the demo seed (slice 26, E13): the code lists the cases need, then the cases MR-A to MR-G and the releases of copies, through the real services.
export { RECORDS_DEMO_ICD10, RECORDS_DEMO_PROCEDURES, seedDemoRecordsMasters } from "./seed/demo-records-masters.js";
export { seedDemoRecords } from "./seed/demo-records.js";
// For billing's cashless insurance desk (slice 27, E6): the documents sent to a payer are logged as a release of copies (origin INSURANCE) in the step's own transaction.
export { recordInsurerRelease } from "./features/releases/insurer-release.js";
