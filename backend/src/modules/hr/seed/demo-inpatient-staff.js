// The ward people for the demo (slice 16): two ward nurses (one for the medical and orthopaedic wards, one for the high dependency and
// intensive care units) and a housekeeping supervisor (every ward). Only the demo seed calls this, after the ward units exist
// (seedDemoWardUnits) and before the inpatient cases. The same real services as seedDemoExtraStaff: HR creates the staff record, IT the
// login and the roles (a ward nurse once per unit), HR enters and the HR manager verifies each nursing registration before the role is
// granted (HIS10). Each login then gets a demo password, printed with the demo logins' (or DEMO_PASSWORD; replaced with
// --reset-passwords). Re-runs add nothing, and keep the passwords.
//
//   EMP-1033 Pushpa Bisht       Nursing        ward_nurse for the medical and orthopaedic wards
//   EMP-1034 Lalita Rawat       Nursing        ward_nurse for the HDU and the ICU
//   EMP-1035 Dharmendra Negi    Housekeeping   housekeeping, every ward
import { addYears } from "@his/shared/dates";
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_INPATIENT_STAFF = freezeAll([
  { employeeNo: "EMP-1033", username: "pushpa.bisht", fullName: "Pushpa Bisht", designation: "WARD_NURSE", department: "NURSING", role: "ward_nurse", units: Object.freeze(["WARD-MED", "WARD-ORTHO"]), joinedDaysAgo: 1000 },
  { employeeNo: "EMP-1034", username: "lalita.rawat", fullName: "Lalita Rawat", designation: "WARD_NURSE", department: "NURSING", role: "ward_nurse", units: Object.freeze(["HDU", "ICU"]), joinedDaysAgo: 700 },
  { employeeNo: "EMP-1035", username: "dharmendra.negi", fullName: "Dharmendra Negi", designation: "HOUSEKEEPING_SUPERVISOR", department: "HOUSEKEEPING", role: "housekeeping", joinedDaysAgo: 1400 },
]);

const NURSING = "Uttarakhand Nurses Registration Council";
export const DEMO_INPATIENT_REGISTRATIONS = Object.freeze(
  [
    { username: "pushpa.bisht", employeeNo: "EMP-1033", profession: "NURSING", council: NURSING, registrationNo: "UKNC/2012/01174", registeredOn: (today) => addYears(today, -14) },
    { username: "lalita.rawat", employeeNo: "EMP-1034", profession: "NURSING", council: NURSING, registrationNo: "UKNC/2016/03052", registeredOn: (today) => addYears(today, -10) },
  ].map((r) => Object.freeze(r)),
);

/** Seeds them; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoInpatientStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, {
    now,
    resetPasswords,
    password,
    staff: DEMO_INPATIENT_STAFF,
    registrations: DEMO_INPATIENT_REGISTRATIONS,
    departments: [{ code: "HOUSEKEEPING", name: "Housekeeping" }],
    designations: [],
  });
}
