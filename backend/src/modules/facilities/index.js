// The facilities module (slice 32, Facilities 1 and 2; docs/decisions/0036-maintenance-biomedical.md): the asset register with its service contracts, maintenance requests with escalation,
// preventive maintenance, calibration and breakdowns. It reaches radiology (the machine behind a biomedical asset) and the stores vendor master only through their index.js.
// Other code reaches it only through this file.
import { facilitiesRouter } from "./facilities.router.js";
import { complianceAlertsJob } from "./features/compliance/compliance.job.js";
import { cleaningRoundsJob } from "./features/cleaning/cleaning.job.js";
import { licenceExpiredSignal, dutyOverdueSignal } from "./features/compliance/compliance.signals.js";
import { wasteStoredLongSignal } from "./features/waste/waste.signals.js";
import { escalationsJob } from "./features/requests/escalations.job.js";

/** The module as createApp mounts it. Jobs: facilities.escalations (late maintenance requests; the parts that build more add theirs here). */
export function createFacilitiesModule() {
  return { path: "/facilities", router: (deps) => facilitiesRouter(deps), jobs: [escalationsJob(), cleaningRoundsJob(), complianceAlertsJob()], signals: [licenceExpiredSignal(), dutyOverdueSignal(), wasteStoredLongSignal()] }; // slice 36: the red-flag signals
}

export { seedDemoFacilities } from "./seed/demo-facilities.js"; // slice 32: the demo assets and the cases MR-A to MR-F and BM-A to BM-F (the demo seed calls it)
export { seedDemoCompliance } from "./seed/demo-compliance.js"; // slice 33: the demo cases HK-A to HK-D, BW-A to BW-E, LC-A to LC-F and SD-A to SD-D (the demo seed calls it)

// Slice 33: what the digest (Quality and governance) and the Expired licences list read; any database handle, read only.
export { expiredLicencesOn, overdueDutiesOn } from "./features/compliance/compliance.digest.js";
