// The OPD coordinator for the demo (slice 18): keeps the doctors' weekly sessions and unavailability and books appointments. Only the demo
// seed calls this, before the appointments seed. The same real services as seedDemoExtraStaff (HR creates the staff record, IT the login and
// the role); the role is not clinical, so no professional registration is needed. The login then gets a demo password, printed with the
// demo logins' (or DEMO_PASSWORD; replaced with --reset-passwords). Re-runs add nothing, and keep the password.
//
//   EMP-1036 Savita Rawal   Front Office   opd_coordinator (designation OPD Coordinator)
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

export const DEMO_OPD_COORDINATOR_STAFF = Object.freeze([
  Object.freeze({ employeeNo: "EMP-1036", username: "savita.rawal", fullName: "Savita Rawal", designation: "OPD_COORDINATOR", department: "FRONT_OFFICE", role: "opd_coordinator", joinedDaysAgo: 420 }),
]);

/** Seeds the coordinator; the report is seedDemoExtraStaff's. */
export function seedDemoOpdCoordinatorStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, {
    now,
    resetPasswords,
    password,
    staff: DEMO_OPD_COORDINATOR_STAFF,
    registrations: [],
    departments: [{ code: "FRONT_OFFICE", name: "Front Office" }],
    designations: [{ code: "OPD_COORDINATOR", name: "OPD Coordinator" }],
  });
}
