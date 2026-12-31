// The head of the Medicine department for the demo (slice 19, W1, W13): a doctor with the head_of_department role, who reads the chart and
// sees Ward rounds for the Medicine department (the service narrows a hospital-wide grant to the department of the staff record). Only the
// demo seed calls this, after the first run of seedDemoExtraStaff (the Medicine department exists) and before the ward-care cases. The same
// real services as seedDemoExtraStaff: HR creates the staff record, IT the login and the role, HR enters and the HR manager verifies the
// medical registration before the role is granted (HIS10). The login then gets a demo password, printed with the demo logins' (or
// DEMO_PASSWORD; replaced with --reset-passwords). Re-runs add nothing, and keep the password.
//
//   EMP-1037 Dr Surendra Panwar   Medicine   head_of_department (designation Head of Department)
import { addYears } from "@his/shared/dates";
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_WARD_CARE_STAFF = freezeAll([
  { employeeNo: "EMP-1037", username: "surendra.panwar", fullName: "Dr Surendra Panwar", designation: "HOD", department: "MEDICINE", role: "head_of_department", joinedDaysAgo: 3100 },
]);

export const DEMO_WARD_CARE_REGISTRATIONS = Object.freeze([
  Object.freeze({ username: "surendra.panwar", employeeNo: "EMP-1037", profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UKMC/2002/00419", registeredOn: (today) => addYears(today, -24) }),
]);

/** Seeds him; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoWardCareStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, {
    now,
    resetPasswords,
    password,
    staff: DEMO_WARD_CARE_STAFF,
    registrations: DEMO_WARD_CARE_REGISTRATIONS,
    departments: [],
    designations: [{ code: "HOD", name: "Head of Department" }],
  });
}
