// The people of the stores for the demo (slice 29, E13): the store keeper, the purchase officer and the materials manager, as three separate people (ST1). Only the demo seed
// (src/demo-seed.js) calls this, after the platform seed made the roles and designations. The same real services as seedDemoExtraStaff: HR creates the staff record, IT the
// login and the role (each hospital-wide: the main store, the purchases and the approvals have no unit of their own). None of the three roles needs a professional registration.
// Each login then gets a demo password, printed with the demo logins' (or DEMO_PASSWORD; replaced with --reset-passwords). Re-runs add nothing, and keep the passwords.
//
//   EMP-1050 Narendra Bangari   Stores   store_keeper
//   EMP-1051 Kamla Tamta        Stores   purchase_officer
//   EMP-1052 Ishwar Lohani      Stores   materials_manager
// And the unit stores grants (role unit_stores, per unit, ST22): the pharmacists on PHARMACY (neha.negi, rakesh.kimothi) and the emergency nurses on ED. These people already exist (their
// staff record, login and own role come from the other demo seeds), so only the grant is added and no login line is printed for it.
import { seedDemoExtraStaff } from "./demo-staff-extras.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_STORES_STAFF = freezeAll([
  { employeeNo: "EMP-1050", username: "narendra.bangari", fullName: "Narendra Bangari", designation: "STORE_KEEPER", department: "STORES", role: "store_keeper", joinedDaysAgo: 1200 },
  { employeeNo: "EMP-1051", username: "kamla.tamta", fullName: "Kamla Tamta", designation: "PURCHASE_OFFICER", department: "STORES", role: "purchase_officer", joinedDaysAgo: 800 },
  { employeeNo: "EMP-1052", username: "ishwar.lohani", fullName: "Ishwar Lohani", designation: "MATERIALS_MANAGER", department: "STORES", role: "materials_manager", joinedDaysAgo: 2000 },
  { employeeNo: "EMP-1004", username: "neha.negi", fullName: "Neha Negi", designation: "PHARMACIST", department: "PHARMACY", role: "unit_stores", unit: "PHARMACY", joinedDaysAgo: 1000, hidePassword: true },
  { employeeNo: "EMP-1038", username: "rakesh.kimothi", fullName: "Rakesh Kimothi", designation: "PHARMACIST", department: "PHARMACY", role: "unit_stores", unit: "PHARMACY", joinedDaysAgo: 1300, hidePassword: true },
  { employeeNo: "EMP-1026", username: "bhawna.kandwal", fullName: "Bhawna Kandwal", designation: "STAFF_NURSE", department: "NURSING", role: "unit_stores", unit: "ED", joinedDaysAgo: 800, hidePassword: true },
  { employeeNo: "EMP-1027", username: "rekha.aswal", fullName: "Rekha Aswal", designation: "STAFF_NURSE", department: "NURSING", role: "unit_stores", unit: "ED", joinedDaysAgo: 600, hidePassword: true },
]);

/** Seeds them; the report is seedDemoExtraStaff's: { staff, registrations, grants, logins }. */
export function seedDemoStoresStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, {
    now,
    resetPasswords,
    password,
    staff: DEMO_STORES_STAFF,
    registrations: [],
    departments: [{ code: "STORES", name: "Stores" }],
    designations: [],
  });
}
