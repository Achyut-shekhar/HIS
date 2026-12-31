// The people of nursing handover and diet for the demo (slice 21, H1, H12): the nursing superintendent, the incoming ward nurse who accepts
// pushpa.bisht's handovers, a dietician and the kitchen supervisor. Only the demo seed calls this, after the ward units exist (seedDemoWardUnits)
// and the first ward nurses (seedDemoInpatientStaff). The same real services as seedDemoExtraStaff: HR creates the staff record, IT the login and
// the role (a ward nurse once per unit), HR enters and the HR manager verifies each nursing registration before the role is granted (HIS10); the
// dietician and the kitchen supervisor need no registration (DT10). Each login then gets a demo password, printed with the demo logins' (or
// DEMO_PASSWORD; replaced with --reset-passwords). Re-runs add nothing, and keep the passwords.
//
//   EMP-1039 Kusum Dimri         Nursing    nursing_superintendent, hospital-wide
//   EMP-1040 Geeta Juyal         Nursing    ward_nurse for the medical ward
//   EMP-1041 Meena Thapliyal     Dietetics  dietician, hospital-wide
//   EMP-1042 Jagdish Bijalwan    Kitchen    kitchen, hospital-wide
import { addYears } from "@his/shared/dates";
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_HANDOVER_STAFF = freezeAll([
  { employeeNo: "EMP-1039", username: "kusum.dimri", fullName: "Kusum Dimri", designation: "NURSING_SUPERINTENDENT", department: "NURSING", role: "nursing_superintendent", joinedDaysAgo: 2400 },
  { employeeNo: "EMP-1040", username: "geeta.juyal", fullName: "Geeta Juyal", designation: "WARD_NURSE", department: "NURSING", role: "ward_nurse", unit: "WARD-MED", joinedDaysAgo: 600 },
  { employeeNo: "EMP-1041", username: "meena.thapliyal", fullName: "Meena Thapliyal", designation: "DIETICIAN", department: "DIETETICS", role: "dietician", joinedDaysAgo: 800 },
  { employeeNo: "EMP-1042", username: "jagdish.bijalwan", fullName: "Jagdish Bijalwan", designation: "KITCHEN_SUPERVISOR", department: "KITCHEN", role: "kitchen", joinedDaysAgo: 1600 },
]);

const NURSING = "Uttarakhand Nurses Registration Council";
export const DEMO_HANDOVER_REGISTRATIONS = Object.freeze(
  [
    { username: "kusum.dimri", employeeNo: "EMP-1039", profession: "NURSING", council: NURSING, registrationNo: "UKNC/2005/00412", registeredOn: (today) => addYears(today, -21) },
    { username: "geeta.juyal", employeeNo: "EMP-1040", profession: "NURSING", council: NURSING, registrationNo: "UKNC/2018/04127", registeredOn: (today) => addYears(today, -8) },
  ].map((r) => Object.freeze(r)),
);

/** Seeds them; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoHandoverStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, {
    now,
    resetPasswords,
    password,
    staff: DEMO_HANDOVER_STAFF,
    registrations: DEMO_HANDOVER_REGISTRATIONS,
    departments: [
      { code: "DIETETICS", name: "Dietetics" },
      { code: "KITCHEN", name: "Kitchen" },
    ],
    designations: [],
  });
}
