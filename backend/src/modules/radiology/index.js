// The radiology module: machines, the machine calendar and bookings, performing a study, reports, and critical findings for OPD orders
// (Phase 1 slice 12, docs/decisions/0016-radiology.md). It reads the order, charge and visit tables itself (opd and billing
// do not depend on radiology, so there is no import cycle) and reaches the lab only through its index.js (the released creatinine).
// Other code reaches it only through this file.
import { contrastCheckModule } from "./features/booking/contrast-check.routes.js";
import { setupChangeKind } from "./features/masters/setup-change.kind.js";
import { radiologyRouter } from "./radiology.router.js";
import { radStudiesReportedMeasure } from "./features/reporting/reporting.measures.js";
import { radTatMonthlyMeasure } from "./features/reporting/reporting.monthly.js";

/**
 * The module as createApp mounts it, registering the radiology.study_setup_change approval kind (slice 13) on the app's
 * approvals engine (before approvals.module() freezes the registry).
 */
export function createRadiologyModule({ approvals } = {}) {
  if (!approvals || typeof approvals.registerKind !== "function" || typeof approvals.requestApproval !== "function") {
    throw new TypeError("createRadiologyModule needs the app's approvals engine: createRadiologyModule({ approvals })");
  }
  approvals.registerKind(setupChangeKind);
  return { path: "/radiology", router: (deps) => radiologyRouter({ ...deps, approvals }), measures: [radStudiesReportedMeasure()], monthly: [radTatMonthlyMeasure()] }; // slice 36: a daily number; slice 37: a monthly measure
}

/** The order form's contrast-check route, mounted at /opd (composed with the OPD router in modules/index.js; the OPD module is untouched). */
export function createContrastCheckModule() {
  return contrastCheckModule();
}

// For the demo seed and the tests: defining a study, the services the demo cases go through.
export { defineStudy } from "./features/masters/masters.service.js";
export { RADIOLOGY_DEMO_DEFINITIONS, RADIOLOGY_DEMO_MACHINES, seedRadiologyMasters } from "./seed/radiology-masters.js";
export { seedDemoRadiology } from "./seed/demo-radiology.js";
export { seedDemoWardRadiology } from "./seed/demo-ward-radiology.js";
// Before the OPD orders (a study with no definition cannot be ordered): the demo definitions and the setup cases (slice 13).
export { seedDemoRadiologySetups } from "./seed/demo-radiology-setups.js";
// For the end of an inpatient stay (slice 25, SE5): cancels the order item's booking while it is still BOOKED, inside the caller's transaction.
export { cancelBookedOfItem as cancelBookedStudyOfItemIn } from "./features/booking/booking.repo.js";
// For facilities (slice 32, E3): the machine behind a biomedical asset of the register, and linking or unlinking it inside facilities' own transaction.
export { bookingsToMoveIn, lockMachineForLinkIn, machineOfAssetIn, machineOptionsIn, setMachineAssetIn, setMachineOutOfServiceIn } from "./features/machines/machine-asset.js";
export { seedDemoRadiologyAlert } from "./seed/demo-radiology-alerts.js"; // slice 34: the alert of the open critical finding, case AL-C (the demo seed calls it)
