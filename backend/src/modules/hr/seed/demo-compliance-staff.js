// The people of the housekeeping, waste and licence cases (slice 33, E8): a housekeeping staff member, the administration head and the biomedical waste in-charge, and one more role for the housekeeping
// supervisor who already exists (EMP-1035, from slice 16). Only the demo seed (src/demo-seed.js) calls this, after slice 32's staff; the platform seed has made the roles and designations. The same
// real services as seedDemoExtraStaff (HR creates the staff record, IT the login and the roles, hospital-wide unless units are listed). None of the roles needs a professional registration.
// Names are invented. Re-runs add nothing and keep the passwords.
//
//   EMP-1082 Sunita Bhatt    Housekeeping    housekeeping, the ICU, the HDU and the medical ward
//   EMP-1083 Mahesh Joshi    Administration  admin_head (designation Administration Head)
//   EMP-1084 Kamal Semwal    Nursing         waste_incharge (the infection control nurse who runs the biomedical waste handover)
//   EMP-1035 Dharmendra Negi (exists)        housekeeping_supervisor, added to the housekeeping role they already hold; no password is given or changed
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_COMPLIANCE_STAFF = freezeAll([
  { employeeNo: "EMP-1082", username: "sunita.bhatt", fullName: "Sunita Bhatt", designation: "HOUSEKEEPING_STAFF", department: "HOUSEKEEPING", role: "housekeeping", units: Object.freeze(["ICU", "HDU", "WARD-MED"]), joinedDaysAgo: 800 },
  { employeeNo: "EMP-1083", username: "mahesh.joshi", fullName: "Mahesh Joshi", designation: "ADMIN_HEAD", department: "ADMIN", role: "admin_head", joinedDaysAgo: 2000 },
  { employeeNo: "EMP-1084", username: "kamal.semwal", fullName: "Kamal Semwal", designation: "WARD_NURSE", department: "NURSING", role: "waste_incharge", joinedDaysAgo: 1200 },
  // The existing supervisor: the staff record and the login are found (kept), the second role is granted; hidePassword keeps the password as it is.
  { employeeNo: "EMP-1035", username: "dharmendra.negi", fullName: "Dharmendra Negi", designation: "HOUSEKEEPING_SUPERVISOR", department: "HOUSEKEEPING", role: "housekeeping_supervisor", joinedDaysAgo: 1400, hidePassword: true },
]);

/** Seeds them; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoComplianceStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, {
    now,
    resetPasswords,
    password,
    staff: DEMO_COMPLIANCE_STAFF,
    registrations: [],
    departments: [
      { code: "HOUSEKEEPING", name: "Housekeeping" },
      { code: "NURSING", name: "Nursing" },
    ],
    designations: [],
  });
}
