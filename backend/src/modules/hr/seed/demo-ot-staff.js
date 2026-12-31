// The people of the operation theatre for the demo (slice 22, O1): an anaesthetist and the OT nurse of the main operation theatre. Only the demo seed
// (src/demo-seed.js) calls this, after the platform seed made the unit OT-MAIN and the department Anaesthesiology. The same real services as
// seedDemoExtraStaff: HR creates the staff record, IT the login and the role (the OT nurse for the unit OT-MAIN), HR enters and the HR manager verifies each
// registration before the role is granted (HIS10). Each login then gets a demo password, printed with the demo logins' (or DEMO_PASSWORD; replaced with
// --reset-passwords). Re-runs add nothing, and keep the passwords. The surgeon of the OT cases is the existing Dr Rajesh Nautiyal (Orthopaedics).
//
//   EMP-1043 Dr Vivek Ghildiyal   Anaesthesiology   anaesthetist, hospital-wide
//   EMP-1044 Rajni Maithani       Nursing           ot_nurse for the main operation theatre
import { addYears } from "@his/shared/dates";
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_OT_STAFF = freezeAll([
  { employeeNo: "EMP-1043", username: "vivek.ghildiyal", fullName: "Dr Vivek Ghildiyal", designation: "ANAESTHETIST", department: "ANAESTHESIOLOGY", role: "anaesthetist", joinedDaysAgo: 1300 },
  { employeeNo: "EMP-1044", username: "rajni.maithani", fullName: "Rajni Maithani", designation: "OT_NURSE", department: "NURSING", role: "ot_nurse", unit: "OT-MAIN", joinedDaysAgo: 900 },
]);

export const DEMO_OT_REGISTRATIONS = Object.freeze(
  [
    { username: "vivek.ghildiyal", employeeNo: "EMP-1043", profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UKMC/2011/03918", registeredOn: (today) => addYears(today, -14) },
    { username: "rajni.maithani", employeeNo: "EMP-1044", profession: "NURSING", council: "Uttarakhand Nurses Registration Council", registrationNo: "UKNC/2016/03381", registeredOn: (today) => addYears(today, -10) },
  ].map((r) => Object.freeze(r)),
);

/** Seeds them; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoOtStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, { now, resetPasswords, password, staff: DEMO_OT_STAFF, registrations: DEMO_OT_REGISTRATIONS, departments: [], designations: [] });
}
