// The hr module: staff records (who works here, in what designation and
// department, and whether they may log in), and the designation and
// department lists. HR creates and edits staff; logins and roles are the
// platform admin API's (/admin), so one person cannot both invent an
// employee and give them access (D1). Other code reaches it only through
// this file.
//
// Professional registrations (docs/decisions/0005-professional-registration.md)
// live here too: HR enters one, a second person verifies it through the
// app's approvals engine (kind hr.professional_registration), so the module
// receives the engine from createModules, as billing and admin do.
import { hrRouter } from "./hr.router.js";
import { registrationKind } from "./features/registrations/registration.kind.js";
import { leaveKind } from "./features/workforce/leave.kind.js";
import { swapKind } from "./features/workforce/swap.kind.js";
import { renewalAlertsJob } from "./features/renewals/renewal-alerts.job.js";
import { registrationExpiredSignal } from "./features/renewals/renewals.signals.js";
import { staffExitJob } from "./features/exits/staff-exit.job.js";

/**
 * The module as createApp mounts it, registering hr.professional_registration
 * on `approvals` (before approvals.module() freezes the registry).
 */
export function createHrModule({ approvals } = {}) {
  if (!approvals || typeof approvals.registerKind !== "function" || typeof approvals.requestApproval !== "function") {
    throw new TypeError("createHrModule needs the app's approvals engine: createHrModule({ approvals })");
  }
  approvals.registerKind(registrationKind);
  approvals.registerKind(leaveKind); // slice 30: hr.leave (title Leave)
  approvals.registerKind(swapKind); // slice 30: hr.shift_swap (title Shift swap)
  return { path: "/hr", router: (deps) => hrRouter({ ...deps, approvals }), jobs: [renewalAlertsJob(), staffExitJob()], signals: [registrationExpiredSignal()] }; // slice 31: hr.renewal_alerts, hr.staff_exit
}

export { seedDemoRegistrations } from "./seed/demo-registrations.js";
export { DEMO_EXTRA_STAFF, seedDemoExtraStaff } from "./seed/demo-staff-extras.js";
export { DEMO_EMERGENCY_STAFF, seedDemoEmergencyStaff } from "./seed/demo-emergency-staff.js";
export { DEMO_RECORDS_STAFF, seedDemoRecordsStaff } from "./seed/demo-records-staff.js";
export { DEMO_OPD_COORDINATOR_STAFF, seedDemoOpdCoordinatorStaff } from "./seed/demo-opd-coordinator-staff.js";
export { DEMO_INPATIENT_STAFF, seedDemoInpatientStaff } from "./seed/demo-inpatient-staff.js";
export { DEMO_WARD_CARE_STAFF, seedDemoWardCareStaff } from "./seed/demo-ward-care-staff.js";
export { DEMO_PHARMACY_STAFF, seedDemoPharmacyStaff } from "./seed/demo-pharmacy-staff.js";
export { DEMO_HANDOVER_STAFF, seedDemoHandoverStaff } from "./seed/demo-handover-staff.js";
export { DEMO_OT_STAFF, seedDemoOtStaff } from "./seed/demo-ot-staff.js";
export { DEMO_ICU_STAFF, seedDemoIcuStaff } from "./seed/demo-icu-staff.js"; // slice 23: the ICU doctor (icu_doctor for the HDU and the ICU)
export { DEMO_STORES_STAFF, seedDemoStoresStaff } from "./seed/demo-stores-staff.js"; // slice 29: the store keeper, the purchase officer and the materials manager
export { DEMO_WORKFORCE_STAFF, seedDemoWorkforceStaff } from "./seed/demo-workforce-staff.js"; // slice 30: the nurses and doctors the demo rosters need
export { demoPunchCsv, seedDemoWorkforce } from "./seed/demo-workforce.js"; // slice 30: the cases RO-A to RO-C, AT-A, AT-B, LV-A to LV-C, SW-A and SW-B
export { DEMO_LIFECYCLE_STAFF, seedDemoLifecycleStaff } from "./seed/demo-lifecycle-staff.js"; // slice 31: the people of the training, renewal and exit cases
export { seedDemoLifecycle } from "./seed/demo-lifecycle.js"; // slice 31: the cases TR-A to TR-C, RN-A to RN-C and EX-A to EX-D
export { DEFAULT_NORMS_FROM, seedDemoStaffingNorms } from "./seed/demo-staffing-norms.js"; // slice 30: the default staffing norms of the units and a department (the demo seed calls it)
// Who may work as a doctor (billing's doctor-specific prices, OPD visits): one definition.
export { DOCTOR_REASON, DOCTOR_ROLE, doctorProblem, loadDoctorFacts, toDoctor } from "./internal/doctors.js";
export { DEMO_FACILITIES_STAFF, seedDemoFacilitiesStaff } from "./seed/demo-facilities-staff.js"; // slice 32: the facilities manager, the maintenance technician and the biomedical engineer
export { DEMO_COMPLIANCE_STAFF, seedDemoComplianceStaff } from "./seed/demo-compliance-staff.js"; // slice 33: the housekeeping staff member, the administration head and the waste in-charge (and a second role for EMP-1035)
