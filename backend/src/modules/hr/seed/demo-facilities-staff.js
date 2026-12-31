// The three people of the maintenance and biomedical work for the demo (slice 32, E8): a facilities manager, a maintenance technician and a biomedical engineer. Only the demo seed (src/demo-seed.js)
// calls this, after slice 31's staff; the platform seed has made the departments, designations and roles. The same real services as seedDemoExtraStaff: HR creates the staff record, IT the login and the
// role (hospital-wide: the kind of work a person may do follows the hospital-wide role). None of the roles needs a professional registration. Each login then gets a demo password, printed with the
// demo logins' (or DEMO_PASSWORD; replaced with --reset-passwords). Re-runs add nothing, and keep the passwords. Names are invented.
//
//   EMP-1079 Harish Kandpal   Maintenance   facilities_manager     (designation Facilities manager)
//   EMP-1080 Yashpal Rana     Maintenance   maintenance_technician (designation Maintenance technician)
//   EMP-1081 Ruchi Dhyani     Biomedical    biomedical_engineer    (designation Biomedical engineer)
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_FACILITIES_STAFF = freezeAll([
  { employeeNo: "EMP-1079", username: "harish.kandpal", fullName: "Harish Kandpal", designation: "FACILITIES_MANAGER", department: "MAINTENANCE", role: "facilities_manager", joinedDaysAgo: 1500 },
  { employeeNo: "EMP-1080", username: "yashpal.rana", fullName: "Yashpal Rana", designation: "MAINTENANCE_TECHNICIAN", department: "MAINTENANCE", role: "maintenance_technician", joinedDaysAgo: 900 },
  { employeeNo: "EMP-1081", username: "ruchi.dhyani", fullName: "Ruchi Dhyani", designation: "BIOMEDICAL_ENGINEER", department: "BIOMEDICAL", role: "biomedical_engineer", joinedDaysAgo: 1100 },
]);

/** Seeds them; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoFacilitiesStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, { now, resetPasswords, password, staff: DEMO_FACILITIES_STAFF, registrations: [], departments: [], designations: [] });
}
