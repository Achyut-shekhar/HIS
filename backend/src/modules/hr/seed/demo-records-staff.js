// The medical records officer for the demo (slice 15): the second person who approves patient merges. Only the demo seed calls this,
// after the emergency people. The same real services as seedDemoExtraStaff (HR creates the staff record, IT the login and the role);
// the role is not clinical, so no professional registration is needed. The login then gets a demo password, printed with the
// demo logins' (or DEMO_PASSWORD; replaced with --reset-passwords). Re-runs add nothing, and keep the password.
//
//   EMP-1032 Sarika Pundir   Medical Records   medical_records
//   EMP-1046 Rekha Bhandari  Medical Records   medical_records (slice 26: the second officer, who approves releases of copies and is never the requester)
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

export const DEMO_RECORDS_STAFF = Object.freeze([
  Object.freeze({ employeeNo: "EMP-1032", username: "sarika.pundir", fullName: "Sarika Pundir", designation: "MEDICAL_RECORDS_OFFICER", department: "MEDICAL_RECORDS", role: "medical_records", joinedDaysAgo: 640 }),
  Object.freeze({ employeeNo: "EMP-1046", username: "rekha.bhandari", fullName: "Rekha Bhandari", designation: "MEDICAL_RECORDS_OFFICER", department: "MEDICAL_RECORDS", role: "medical_records", joinedDaysAgo: 410 }),
]);

/** Seeds the officer; the report is seedDemoExtraStaff's. */
export function seedDemoRecordsStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, {
    now,
    resetPasswords,
    password,
    staff: DEMO_RECORDS_STAFF,
    registrations: [],
    departments: [{ code: "MEDICAL_RECORDS", name: "Medical Records" }],
    designations: [],
  });
}
