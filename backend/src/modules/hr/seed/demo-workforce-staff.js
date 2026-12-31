// The people the rosters of slice 30 need for the demo (E9): enough nurses for the medical ward (with Geeta Juyal and Pushpa Bisht, six) and for the ICU (with Lalita Rawat, six),
// and three more doctors of Medicine (with Dr Priya Semwal and Dr Anil Joshi, five), so a week of the ward's, the ICU's and the department's shifts can be rostered without
// anyone working more than 48 hours. Only the demo seed (src/demo-seed.js) calls this, after the ward, handover and ICU staff. The same real services as seedDemoExtraStaff: HR
// creates each staff record, IT the login, HR enters and the HR manager verifies each registration (a rostered nurse or doctor whose registration is not current is flagged on the roster).
// None of them is given a role: they are rostered by their designation (a ward nurse, a medical officer), and nothing else in the demo changes. Their logins are cases nobody
// signs in as (their password is one nobody has seen), but the leave and swap cases are made as them, through the same services a login would call.
//
//   EMP-1053 to EMP-1056  Sarojini Rana, Chandra Kala Bisht, Manju Pokhriyal, Reena Chamoli   Nursing    ward nurses (the medical ward's roster)
//   EMP-1057 to EMP-1061  Anju Bhatt, Vandana Gairola, Suman Naithani, Jyoti Barthwal, Radha Kanyal   Nursing   ward nurses (the ICU's roster)
//   EMP-1062 to EMP-1064  Dr Ankit Dhyani, Dr Meghna Kothari, Dr Tarun Pundir   Medicine   medical officers (the department's roster)
import { addYears } from "@his/shared/dates";
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

const nurse = (employeeNo, username, fullName, joinedDaysAgo) => ({ employeeNo, username, fullName, designation: "WARD_NURSE", department: "NURSING", role: null, joinedDaysAgo, hidePassword: true });
const doctor = (employeeNo, username, fullName, joinedDaysAgo) => ({ employeeNo, username, fullName, designation: "MEDICAL_OFFICER", department: "MEDICINE", role: null, joinedDaysAgo, hidePassword: true });

export const DEMO_WORKFORCE_STAFF = freezeAll([
  nurse("EMP-1053", "sarojini.rana", "Sarojini Rana", 900),
  nurse("EMP-1054", "chandrakala.bisht", "Chandra Kala Bisht", 1400),
  nurse("EMP-1055", "manju.pokhriyal", "Manju Pokhriyal", 500),
  nurse("EMP-1056", "reena.chamoli", "Reena Chamoli", 700),
  nurse("EMP-1057", "anju.bhatt", "Anju Bhatt", 1100),
  nurse("EMP-1058", "vandana.gairola", "Vandana Gairola", 650),
  nurse("EMP-1059", "suman.naithani", "Suman Naithani", 1800),
  nurse("EMP-1060", "jyoti.barthwal", "Jyoti Barthwal", 400),
  nurse("EMP-1061", "radha.kanyal", "Radha Kanyal", 950),
  doctor("EMP-1062", "ankit.dhyani", "Dr Ankit Dhyani", 1200),
  doctor("EMP-1063", "meghna.kothari", "Dr Meghna Kothari", 800),
  doctor("EMP-1064", "tarun.pundir", "Dr Tarun Pundir", 1600),
]);

const NURSING = "Uttarakhand Nurses Registration Council";
const MEDICAL = "Uttarakhand Medical Council";
const reg = (s, profession, council, registrationNo, years) => ({ username: s.username, employeeNo: s.employeeNo, profession, council, registrationNo, registeredOn: (today) => addYears(today, -years) });
const NUMBERS = ["UKNC/2015/02201", "UKNC/2011/00987", "UKNC/2019/04450", "UKNC/2017/03518", "UKNC/2014/01760", "UKNC/2018/04002", "UKNC/2009/00631", "UKNC/2020/05113", "UKNC/2016/02947", "UKMC/2010/02214", "UKMC/2015/03871", "UKMC/2008/01562"];
export const DEMO_WORKFORCE_REGISTRATIONS = Object.freeze(
  DEMO_WORKFORCE_STAFF.map((s, i) => Object.freeze(reg(s, s.designation === "WARD_NURSE" ? "NURSING" : "MEDICAL", s.designation === "WARD_NURSE" ? NURSING : MEDICAL, NUMBERS[i], 2026 - Number(NUMBERS[i].split("/")[1])))),
);

/** Seeds them; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoWorkforceStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, { now, resetPasswords, password, staff: DEMO_WORKFORCE_STAFF, registrations: DEMO_WORKFORCE_REGISTRATIONS, departments: [], designations: [] });
}
