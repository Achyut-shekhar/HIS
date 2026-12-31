// The emergency department's people for the demo (slice 14): an emergency desk executive, two emergency nurses, two
// emergency doctors, the head of department (a doctor, granted for the ED unit and hospital-wide) and a quality team member. Only the demo
// seed calls this, after seedDemoExtraStaff's first run and before the emergency cases. Each goes through the same real
// services as seedDemoExtraStaff (HR creates the staff record, IT the login and the roles, HR enters and the HR manager
// verifies each professional registration before a clinical role is granted). Each login then gets a demo password, printed
// with the demo logins' (or DEMO_PASSWORD; replaced with --reset-passwords). Re-runs add nothing, and keep the passwords.
//
//   EMP-1025 Himani Pokhriyal     Emergency   emergency_desk
//   EMP-1026 Bhawna Kandwal       Nursing     emergency_nurse
//   EMP-1027 Rekha Aswal          Nursing     emergency_nurse
//   EMP-1028 Dr Nitin Bahuguna    Emergency   emergency_doctor
//   EMP-1029 Dr Divya Chamoli     Emergency   emergency_doctor
//   EMP-1030 Dr Ashutosh Nainwal  Emergency   head_of_department, for the ED unit AND hospital-wide (the approvals engine counts hospital-wide grants only, so
//                                              the unit grant alone cannot decide the leave and swaps of the emergency department: slice 30 WF14; an older database
//                                              gets the hospital-wide grant on the next run, the unit grant stays)
//   EMP-1031 Garima Rana          Quality     quality_team
import { addYears } from "@his/shared/dates";
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_EMERGENCY_STAFF = freezeAll([
  { employeeNo: "EMP-1025", username: "himani.pokhriyal", fullName: "Himani Pokhriyal", designation: "FRONT_OFFICE_EXEC", department: "EMERGENCY", role: "emergency_desk", joinedDaysAgo: 420 },
  { employeeNo: "EMP-1026", username: "bhawna.kandwal", fullName: "Bhawna Kandwal", designation: "STAFF_NURSE", department: "NURSING", role: "emergency_nurse", joinedDaysAgo: 800 },
  { employeeNo: "EMP-1027", username: "rekha.aswal", fullName: "Rekha Aswal", designation: "STAFF_NURSE", department: "NURSING", role: "emergency_nurse", joinedDaysAgo: 600 },
  { employeeNo: "EMP-1028", username: "nitin.bahuguna", fullName: "Dr Nitin Bahuguna", designation: "MEDICAL_OFFICER", department: "EMERGENCY", role: "emergency_doctor", joinedDaysAgo: 1300 },
  { employeeNo: "EMP-1029", username: "divya.chamoli", fullName: "Dr Divya Chamoli", designation: "MEDICAL_OFFICER", department: "EMERGENCY", role: "emergency_doctor", joinedDaysAgo: 950 },
  { employeeNo: "EMP-1030", username: "ashutosh.nainwal", fullName: "Dr Ashutosh Nainwal", designation: "MEDICAL_OFFICER", department: "EMERGENCY", role: "head_of_department", units: ["ED", null], joinedDaysAgo: 2400 },
  { employeeNo: "EMP-1031", username: "garima.rana", fullName: "Garima Rana", designation: "QUALITY_OFFICER", department: "QUALITY", role: "quality_team", joinedDaysAgo: 520 },
]);

const NURSING = "Uttarakhand Nurses Registration Council";
const MEDICAL = "Uttarakhand Medical Council";
export const DEMO_EMERGENCY_REGISTRATIONS = Object.freeze([
  { username: "bhawna.kandwal", employeeNo: "EMP-1026", profession: "NURSING", council: NURSING, registrationNo: "UKNC/2015/02218", registeredOn: (today) => addYears(today, -11) },
  { username: "rekha.aswal", employeeNo: "EMP-1027", profession: "NURSING", council: NURSING, registrationNo: "UKNC/2019/04406", registeredOn: (today) => addYears(today, -7) },
  { username: "nitin.bahuguna", employeeNo: "EMP-1028", profession: "MEDICAL", council: MEDICAL, registrationNo: "UKMC/2014/03941", registeredOn: (today) => addYears(today, -12) },
  { username: "divya.chamoli", employeeNo: "EMP-1029", profession: "MEDICAL", council: MEDICAL, registrationNo: "UKMC/2017/05126", registeredOn: (today) => addYears(today, -9) },
  { username: "ashutosh.nainwal", employeeNo: "EMP-1030", profession: "MEDICAL", council: MEDICAL, registrationNo: "UKMC/2005/00873", registeredOn: (today) => addYears(today, -21) },
].map((r) => Object.freeze(r)));

/** Seeds them; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoEmergencyStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, {
    now,
    resetPasswords,
    password,
    staff: DEMO_EMERGENCY_STAFF,
    registrations: DEMO_EMERGENCY_REGISTRATIONS,
    departments: [{ code: "QUALITY", name: "Quality and Patient Safety" }],
    designations: [{ code: "QUALITY_OFFICER", name: "Quality Officer" }],
  });
}
