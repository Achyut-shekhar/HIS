// The people the training, renewal and exit cases of slice 31 need (E8). Only the demo seed (src/demo-seed.js) calls this, after slice 30's staff. The same real services as
// seedDemoExtraStaff: HR creates each staff record, IT the login. None has a role or a registration here (the renewal cases enter theirs in demo-lifecycle.js, where each one's date is
// set), and every login is a case nobody signs in as (the password is one nobody has seen). Names are invented. (RN-B's doctor is given the doctor role there too.)
//
//   EMP-1065 to EMP-1068  Pratibha Rawat, Hemlata Joshi, Kamla Pandey, Sushila Negi   Nursing   the four nurses of TR-C (BLS current, expiring, expired; one with FIRE never done)
//   EMP-1069 to EMP-1071  Gita Bisht, Mamta Rana, Poonam Kholiya                      Nursing   the FIRE session of TR-A (two attended, one absent); the third is booked for TR-B
//   EMP-1072              Savita Chauhan                                              Nursing   RN-A: a registration that ends in 25 days
//   EMP-1073, EMP-1074    Dr Naveen Kukreti, Dr Ritika Sati                           Medicine  RN-B (a registration that ended yesterday) and RN-C (an expired one, acknowledged, then renewed)
//   EMP-1075 to EMP-1078  Bhagwati Mehra, Sarla Fartiyal, Dr Yogesh Tiwari, Nirmala Adhikari   Nursing (Dr Tiwari: Medicine)   EX-A (serving notice), EX-B (last day today), EX-C (left), EX-D (withdrawn)
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));
const nurse = (employeeNo, username, fullName, joinedDaysAgo) => ({ employeeNo, username, fullName, designation: "WARD_NURSE", department: "NURSING", role: null, joinedDaysAgo, hidePassword: true });
const doctor = (employeeNo, username, fullName, joinedDaysAgo) => ({ employeeNo, username, fullName, designation: "MEDICAL_OFFICER", department: "MEDICINE", role: null, joinedDaysAgo, hidePassword: true });

export const DEMO_LIFECYCLE_STAFF = freezeAll([
  nurse("EMP-1065", "pratibha.rawat", "Pratibha Rawat", 1500),
  nurse("EMP-1066", "hemlata.joshi", "Hemlata Joshi", 1300),
  nurse("EMP-1067", "kamla.pandey", "Kamla Pandey", 2100),
  nurse("EMP-1068", "sushila.negi", "Sushila Negi", 800),
  nurse("EMP-1069", "gita.bisht", "Gita Bisht", 1000),
  nurse("EMP-1070", "mamta.rana", "Mamta Rana", 600),
  nurse("EMP-1071", "poonam.kholiya", "Poonam Kholiya", 450),
  nurse("EMP-1072", "savita.chauhan", "Savita Chauhan", 1900),
  doctor("EMP-1073", "naveen.kukreti", "Dr Naveen Kukreti", 2300),
  doctor("EMP-1074", "ritika.sati", "Dr Ritika Sati", 1700),
  nurse("EMP-1075", "bhagwati.mehra", "Bhagwati Mehra", 1600),
  nurse("EMP-1076", "sarla.fartiyal", "Sarla Fartiyal", 1250),
  doctor("EMP-1077", "yogesh.tiwari", "Dr Yogesh Tiwari", 3300),
  nurse("EMP-1078", "nirmala.adhikari", "Nirmala Adhikari", 700),
]);

/** Seeds them; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoLifecycleStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, { now, resetPasswords, password, staff: DEMO_LIFECYCLE_STAFF, registrations: [], departments: [], designations: [] });
}
