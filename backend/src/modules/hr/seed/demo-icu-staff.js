// The ICU doctor for the demo (slice 23, I11). Only the demo seed (src/demo-seed.js) calls this, after the platform seed (the role icu_doctor, the designation
// Intensivist, the department Anaesthesiology) and after the wards exist (the units HDU and ICU are made by the ward seed: a missing unit stops the seed instead of
// granting the role hospital-wide). The same real services as seedDemoExtraStaff: HR creates the staff record, IT the login, HR enters and the HR manager verifies the
// medical registration before the role is granted (HIS10), IT grants icu_doctor for the HDU and for the ICU (a per-unit role: nothing hospital-wide). The login then gets
// a demo password, printed with the demo logins' (or DEMO_PASSWORD; replaced with --reset-passwords). Re-runs add nothing, and keep the password.
//
//   EMP-1045 Dr Girish Chandra Negi   Anaesthesiology   icu_doctor for the HDU and the ICU
import { addYears } from "@his/shared/dates";
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_ICU_STAFF = freezeAll([
  { employeeNo: "EMP-1045", username: "girish.negi", fullName: "Dr Girish Chandra Negi", designation: "INTENSIVIST", department: "ANAESTHESIOLOGY", role: "icu_doctor", units: Object.freeze(["HDU", "ICU"]), joinedDaysAgo: 1100 },
]);

export const DEMO_ICU_REGISTRATIONS = Object.freeze(
  [{ username: "girish.negi", employeeNo: "EMP-1045", profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UKMC/2008/02174", registeredOn: (today) => addYears(today, -17) }].map((r) => Object.freeze(r)),
);

/** Seeds him; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoIcuStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, { now, resetPasswords, password, staff: DEMO_ICU_STAFF, registrations: DEMO_ICU_REGISTRATIONS, departments: [], designations: [] });
}
