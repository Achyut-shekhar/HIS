// The second pharmacist for the demo (slice 20, M2, M12): the high-alert second check needs a different pharmacist from the one who verified
// (neha.negi), so a demo can show an insulin order waiting for her colleague. Only the demo seed calls this, after the first run of
// seedDemoExtraStaff and before the medication cases. The same real services as seedDemoExtraStaff: HR creates the staff record, IT the login
// and the pharmacist role, HR enters and the HR manager verifies the pharmacy registration before the role is granted (HIS10). The login then
// gets a demo password, printed with the demo logins' (or DEMO_PASSWORD; replaced with --reset-passwords). Re-runs add nothing, and keep the password.
//
//   EMP-1038 Rakesh Kimothi   Pharmacy   pharmacist
import { addYears } from "@his/shared/dates";
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_PHARMACY_STAFF = freezeAll([
  { employeeNo: "EMP-1038", username: "rakesh.kimothi", fullName: "Rakesh Kimothi", designation: "PHARMACIST", department: "PHARMACY", role: "pharmacist", joinedDaysAgo: 1300 },
]);

export const DEMO_PHARMACY_REGISTRATIONS = Object.freeze([
  Object.freeze({ username: "rakesh.kimothi", employeeNo: "EMP-1038", profession: "PHARMACY", council: "Uttarakhand State Pharmacy Council", registrationNo: "UKPC/2016/00978", registeredOn: (today) => addYears(today, -10) }),
]);

/** Seeds him; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoPharmacyStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, {
    now,
    resetPasswords,
    password,
    staff: DEMO_PHARMACY_STAFF,
    registrations: DEMO_PHARMACY_REGISTRATIONS,
    departments: [],
    designations: [],
  });
}
