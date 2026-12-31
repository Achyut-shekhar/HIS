// The lab module: sample collection, receiving, results, report versions and critical values for OPD orders (Phase 1
// slice 11, docs/decisions/0015-laboratory.md). It reads the order, charge and visit tables itself (opd and billing
// do not depend on the lab, so there is no import cycle) and reaches no other module. Other code reaches it only through this file.
import { setupChangeKind } from "./features/masters/setup-change.kind.js";
import { labRouter } from "./lab.router.js";
import { labTestsReportedMeasure } from "./features/reports/reports.measures.js";
import { labTatMonthlyMeasure } from "./features/reports/reports.monthly.js";

/**
 * The module as createApp mounts it, registering the lab.test_setup_change approval kind (slice 13) on the app's approvals
 * engine (before approvals.module() freezes the registry).
 */
export function createLabModule({ approvals } = {}) {
  if (!approvals || typeof approvals.registerKind !== "function" || typeof approvals.requestApproval !== "function") {
    throw new TypeError("createLabModule needs the app's approvals engine: createLabModule({ approvals })");
  }
  approvals.registerKind(setupChangeKind);
  return { path: "/lab", router: (deps) => labRouter({ ...deps, approvals }), measures: [labTestsReportedMeasure()], monthly: [labTatMonthlyMeasure()] }; // slice 36: a daily number; slice 37: a monthly measure
}

// For the demo seed and the tests: defining a test, the services the demo cases go through.
export { collect as collectSamples } from "./features/collection/collection.service.js";
export { defineLabTest } from "./features/masters/masters.service.js";
export { seedLabMasters, LAB_DEMO_DEFINITIONS } from "./seed/lab-masters.js";
export { seedDemoLab } from "./seed/demo-lab.js";
export { seedDemoWardLab } from "./seed/demo-ward-lab.js";
// Before the OPD orders (a test with no definition cannot be ordered): the demo definitions and the setup cases (slice 13).
export { seedDemoLabSetups } from "./seed/demo-lab-setups.js";
export { seedDemoLabCreatinine } from "./seed/demo-lab-creatinine.js";
// For radiology (slice 12): the released creatinine its contrast check reads, and the small helpers both modules' screens share.
export { latestReleasedCreatinine } from "./internal/creatinine.js";
export { decimal, decodeOffset, holdsAny, iso, LAB_PAGE, pageOf, patientBrief, person } from "./internal/lab-common.js";
export { seedDemoWardLabAmend } from "./seed/demo-ward-lab-amend.js"; // slice 26: amends a released ward report as the pathologist (the medical records demo: a report changed after closure)
export { seedDemoLabCriticals } from "./seed/demo-lab-criticals.js"; // slice 34: the critical values of the alert cases AL-A, AL-B and AL-D (the demo seed calls it)
