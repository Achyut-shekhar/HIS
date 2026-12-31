// Demo logins for his_dev: one staff member and one login per patient-facing
// role (front office, cashier, doctor, pharmacist), per billing role (billing
// executive, billing head), per HR role (manager, executive) and a second IT
// administrator, each role granted hospital-wide. Only the demo seed calls
// this, after assertDemoDatabase.
//
// - A clinical role (doctor, pharmacist: role.required_profession) is
//   granted only once the staff member holds a current verified professional
//   registration; the database refuses it before (HIS10). So seedDemoStaff
//   grants every other role, the hr module's demo seed enters and verifies
//   the registrations (pooja.bhatt enters, meenakshi.dobhal verifies), and then
//   grantDemoClinicalRoles grants the clinical ones. src/demo-seed.js runs
//   the three in that order (platform never imports a module).
//
// - Passwords are random (15 bytes, base64url), returned once for the script
//   to print, and never stored anywhere but as an argon2id hash. With a
//   shared password (DEMO_PASSWORD, read by demoPasswordFrom), every login
//   created or reset gets that one instead, each with its own salted hash,
//   and the report never holds it (the operator already knows it).
// - mustChangePassword is false, so a demo can start at once (the spec's
//   choice; these accounts exist only in his_dev).
// - Re-running keeps existing logins and their passwords. With
//   resetPasswords, each demo login gets a new password and every session it
//   holds ends (as a password change does).
// - The staff later slices add (emergency, wards, medical records, the extra
//   doctors) get their logins through IT's real createLogin, in the hr
//   module's demo seeds; setDemoPasswords then gives each the same kind of
//   demo password, so every login a demo uses is in the printed table. Only
//   the HR cases (a suspended cashier, someone on notice, a doctor with no
//   role yet, an IT administrator role waiting) keep a password nobody sees.
// - Seeding only adds: it never removes a role or a grant. An existing login
//   with a demo username that is not linked to its demo staff record is
//   refused, so a re-run can never take over someone else's account.
import { randomBytes } from "node:crypto";
import { newPassword as newPasswordRule, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@his/shared/contracts/auth";
import { hospitalDate } from "@his/shared/dates";
import { hashPassword as argon2Hash } from "../auth/passwords.js";
import { bumpTokenVersion, recordSecurityEvent, revokeAllSessionsOfUser } from "../auth/auth.repo.js";
import { AUTH_CHANNEL, notifyPayload } from "../auth/session-cache.js";
import { toDbDate } from "../db/dates.js";
import { SYSTEM_USER_ID, withTx } from "../db/tx.js";
import { SEED_DESIGNATIONS } from "./platform-seed.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_DEPARTMENTS = freezeAll([
  { code: "FRONT_OFFICE", name: "Front Office" },
  { code: "ACCOUNTS", name: "Accounts" },
  { code: "MEDICINE", name: "Medicine" },
  { code: "NURSING", name: "Nursing" },
  { code: "PHARMACY", name: "Pharmacy" },
  { code: "LABORATORY", name: "Laboratory" },
  { code: "RADIOLOGY", name: "Radiology" },
]);

export const DEMO_STAFF = freezeAll([
  { employeeNo: "EMP-1001", username: "kavita.rawat", fullName: "Kavita Rawat", role: "front_office", designation: "FRONT_OFFICE_EXEC", department: "FRONT_OFFICE" },
  { employeeNo: "EMP-1002", username: "rohit.bisht", fullName: "Rohit Bisht", role: "cashier", designation: "CASHIER", department: "ACCOUNTS" },
  { employeeNo: "EMP-1003", username: "anil.joshi", fullName: "Dr Anil Joshi", role: "doctor", designation: "MEDICAL_OFFICER", department: "MEDICINE" },
  { employeeNo: "EMP-1004", username: "neha.negi", fullName: "Neha Negi", role: "pharmacist", designation: "PHARMACIST", department: "PHARMACY" },
  // The billing pair: the executive proposes, the head approves (never the same person).
  { employeeNo: "EMP-1005", username: "amit.thapa", fullName: "Amit Thapa", role: "billing_executive", designation: "BILLING_EXEC", department: "ACCOUNTS" },
  { employeeNo: "EMP-1006", username: "sunita.pant", fullName: "Sunita Pant", role: "billing_head", designation: "BILLING_HEAD", department: "ACCOUNTS" },
  // Manages staff records and verifies professional registrations; IT administrators create the logins.
  { employeeNo: "EMP-1007", username: "meenakshi.dobhal", fullName: "Meenakshi Dobhal", role: "hr_manager", designation: "HR_MGR", department: "HR" },
  // Second IT administrator, so a dev machine has two admins for maker-checker approvals.
  { employeeNo: "EMP-1008", username: "vikas.chauhan", fullName: "Vikas Chauhan", role: "it_admin", designation: "IT_ADMIN", department: "IT" },
  // Enters professional registrations, which meenakshi.dobhal verifies (never the same person).
  { employeeNo: "EMP-1009", username: "pooja.bhatt", fullName: "Pooja Bhatt", role: "hr_executive", designation: "HR_EXEC", department: "HR" },
  // OPD nurse: records vitals and allergies (verified NURSING registration).
  { employeeNo: "EMP-1010", username: "sarita.uniyal", fullName: "Sarita Uniyal", role: "opd_nurse", designation: "STAFF_NURSE", department: "NURSING" },
  // Admission desk: sees the doctors' admission requests and records Admitted or Cancelled (non-clinical).
  { employeeNo: "EMP-1011", username: "manoj.rautela", fullName: "Manoj Rautela", role: "admission_desk", designation: "ADMISSION_EXEC", department: "ADMIN" },
  // The laboratory (slice 11): the phlebotomist collects, the technician receives and enters results, the pathologist
  // (a verified MEDICAL registration) releases, the medical superintendent oversees critical values.
  { employeeNo: "EMP-1018", username: "suresh.kunwar", fullName: "Suresh Kunwar", role: "phlebotomist", designation: "PHLEBOTOMIST", department: "LABORATORY" },
  { employeeNo: "EMP-1019", username: "kiran.mamgain", fullName: "Kiran Mamgain", role: "lab_technician", designation: "LAB_TECHNICIAN", department: "LABORATORY" },
  { employeeNo: "EMP-1020", username: "shalini.raturi", fullName: "Dr Shalini Raturi", role: "pathologist", designation: "PATHOLOGIST", department: "LABORATORY" },
  { employeeNo: "EMP-1021", username: "mahesh.dangwal", fullName: "Dr Mahesh Dangwal", role: "medical_superintendent", designation: "MEDICAL_SUPERINTENDENT", department: "ADMIN" },
  // Radiology (slice 12): the desk books and manages machines, the radiographer performs, the radiologist (a verified MEDICAL
  // registration) reports.
  { employeeNo: "EMP-1022", username: "lalit.badoni", fullName: "Lalit Badoni", role: "radiology_desk", designation: "RADIOLOGY_DESK_EXEC", department: "RADIOLOGY" },
  { employeeNo: "EMP-1023", username: "hemant.pundir", fullName: "Hemant Pundir", role: "radiographer", designation: "RADIOGRAPHER", department: "RADIOLOGY" },
  { employeeNo: "EMP-1024", username: "ritu.kothiyal", fullName: "Dr Ritu Kothiyal", role: "radiologist", designation: "RADIOLOGIST", department: "RADIOLOGY" },
]);

/**
 * The designations the demo staff hold: the platform seed's own (so a name
 * cannot drift between the two), upserted again in case the platform seed
 * on this database predates them.
 */
export const DEMO_DESIGNATIONS = Object.freeze(SEED_DESIGNATIONS.filter((d) => DEMO_STAFF.some((s) => s.designation === d.code)));
if (DEMO_DESIGNATIONS.length !== new Set(DEMO_STAFF.map((s) => s.designation)).size) {
  throw new Error("Every demo staff designation must be one the platform seed ships");
}

/** A new demo password: 15 random bytes as base64url (20 characters). */
export const newDemoPassword = () => randomBytes(15).toString("base64url");

/** The security_event kind written when the seed replaces a demo login's password. */
export const DEMO_PASSWORD_RESET = "password_reset";

/** The environment variable that gives every demo login the seed creates or resets one password of the operator's choosing. */
export const DEMO_PASSWORD_ENV = "DEMO_PASSWORD";

// The API's rule for a new password (the password change applies the same schema).
const PASSWORD_RULE = `${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters`;
const passesRule = (password) => newPasswordRule.safeParse(password).success;

/**
 * The shared demo password: null when DEMO_PASSWORD is not set in `env`,
 * else its value, which must pass the rule for a new password. Set but
 * failing (an empty value included) throws; the message never holds the value.
 */
export function demoPasswordFrom(env) {
  if (env === null || typeof env !== "object") throw new TypeError("env is required");
  const value = env[DEMO_PASSWORD_ENV];
  if (value === undefined) return null;
  if (!passesRule(value)) throw new Error(`${DEMO_PASSWORD_ENV} must have ${PASSWORD_RULE}, the rule for a new password`);
  return value;
}

/**
 * Creates the demo staff and logins that are missing. Returns, per demo login,
 * { username, role, outcome: "created" | "reset" | "kept", password?, sharedPassword? }.
 * For "created" and "reset": `password` is the new random password, for the
 * caller to show once; or, when `password` was given (the shared demo
 * password), `sharedPassword: true` instead, never the value.
 */
export async function seedDemoStaff(
  prisma,
  { resetPasswords = false, password = null, now = () => new Date(), makePassword = newDemoPassword, hashPassword = argon2Hash } = {},
) {
  if (typeof resetPasswords !== "boolean") throw new TypeError("resetPasswords must be true or false");
  if (password !== null && !passesRule(password)) throw new Error(`The shared demo password must have ${PASSWORD_RULE}`);

  // Passwords are hashed before the transaction: argon2id takes ~90 ms and
  // must not hold a connection (passwords.js).
  const existing = await prisma.user.findMany({
    where: { username: { in: DEMO_STAFF.map((s) => s.username) } },
    select: { username: true },
  });
  const present = new Set(existing.map((u) => u.username));
  const passwords = new Map();
  for (const s of DEMO_STAFF) {
    if (present.has(s.username) && !resetPasswords) continue;
    const chosen = password ?? makePassword();
    if (!passesRule(chosen)) throw new Error(`A demo password must have ${PASSWORD_RULE}`);
    // A shared password is hashed per login (each hash has its own salt) and kept out of the report.
    passwords.set(s.username, { ...(password === null ? { password: chosen } : {}), hash: await hashPassword(chosen) });
  }

  const at = now();
  return withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    for (const d of DEMO_DESIGNATIONS) {
      await tx.designation.upsert({ where: { code: d.code }, create: d, update: {}, select: { id: true } });
    }
    for (const d of DEMO_DEPARTMENTS) {
      await tx.department.upsert({ where: { code: d.code }, create: d, update: {}, select: { id: true } });
    }

    const report = [];
    for (const s of DEMO_STAFF) {
      const staff = await demoStaffRecord(tx, s, at);
      const user = await tx.user.findUnique({ where: { username: s.username }, select: { id: true, kind: true, staffId: true } });
      const secret = passwords.get(s.username);
      let outcome;
      let userId;
      if (!user) {
        if (!secret) throw new Error(`Demo login ${s.username} appeared while seeding; run the seed again`);
        const owner = await tx.user.findUnique({ where: { staffId: staff.id }, select: { id: true } });
        if (owner) throw new Error(`Demo staff ${s.employeeNo} already has another login; not touched`);
        const created = await tx.user.create({
          data: { username: s.username, displayName: s.fullName, passwordHash: secret.hash, mustChangePassword: false, passwordChangedAt: at, staffId: staff.id },
          select: { id: true },
        });
        userId = created.id;
        outcome = "created";
      } else {
        if (user.kind !== "HUMAN" || user.staffId !== staff.id) {
          throw new Error(`A login named ${s.username} exists but is not the demo login of ${s.employeeNo}; not touched`);
        }
        userId = user.id;
        if (resetPasswords) {
          if (!secret) throw new Error(`Demo login ${s.username} appeared while seeding; run the seed again`);
          await replaceDemoPassword(tx, userId, secret.hash, at);
          outcome = "reset";
        } else {
          outcome = "kept";
        }
      }
      // A clinical role waits for its registration: grantDemoClinicalRoles.
      if (!(await isClinical(tx, s.role))) await grantHospitalWide(tx, userId, s.role, at);
      const shown = outcome === "kept" ? {} : password === null ? { password: secret.password } : { sharedPassword: true };
      report.push(Object.freeze({ username: s.username, role: s.role, outcome, ...shown }));
    }
    return Object.freeze(report);
  });
}

/**
 * Gives login `userId` the password hashed as `hash`, usable at once (mustChangePassword false), and ends every session it
 * holds, as a password change does: a new token version, its sessions revoked, a security event, and the NOTIFY that makes
 * every API process drop its cached sessions. In `tx`, as the system user.
 */
async function replaceDemoPassword(tx, userId, hash, at) {
  await bumpTokenVersion(tx, userId, { passwordHash: hash, passwordChangedAt: at, mustChangePassword: false });
  await revokeAllSessionsOfUser(tx, userId, at, DEMO_PASSWORD_RESET);
  await recordSecurityEvent(tx, { kind: DEMO_PASSWORD_RESET, userId, detail: { by: "seed_demo" } });
  await tx.$executeRaw`SELECT pg_notify(${AUTH_CHANNEL}, ${notifyPayload.user(userId)})`;
}

/**
 * Demo passwords for logins another demo seed made through the real services (IT's createLogin, whose one-time password
 * nobody sees): each of `logins`, [{ username, employeeNo, role, outcome: "created" | "reset" }], gets a password as
 * seedDemoStaff gives one (random, or the shared one when `password` is given; usable at once; every session ended).
 * Returns the report entries, shaped like seedDemoStaff's: { username, role, outcome, password? | sharedPassword? }.
 * Refuses, writing nothing, a login that is missing or is not linked to the staff record `employeeNo`: the seed never
 * takes over another account.
 */
export async function setDemoPasswords(prisma, logins, { password = null, now = () => new Date(), makePassword = newDemoPassword, hashPassword = argon2Hash } = {}) {
  if (!Array.isArray(logins)) throw new TypeError("logins must be a list");
  if (password !== null && !passesRule(password)) throw new Error(`The shared demo password must have ${PASSWORD_RULE}`);
  if (logins.length === 0) return Object.freeze([]);
  // Hashed before the transaction, as in seedDemoStaff.
  const secrets = [];
  for (const l of logins) {
    if (l.outcome !== "created" && l.outcome !== "reset") throw new TypeError("A demo login's outcome is created or reset");
    const chosen = password ?? makePassword();
    if (!passesRule(chosen)) throw new Error(`A demo password must have ${PASSWORD_RULE}`);
    secrets.push({ ...l, chosen, hash: await hashPassword(chosen) });
  }
  const at = now();
  return withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    const report = [];
    for (const s of secrets) {
      const user = await tx.user.findUnique({ where: { username: s.username }, select: { id: true, kind: true, staff: { select: { employeeNo: true } } } });
      if (!user) throw new Error(`The demo login ${s.username} is missing: its staff seed makes it first`);
      if (user.kind !== "HUMAN" || user.staff?.employeeNo !== s.employeeNo) {
        throw new Error(`A login named ${s.username} exists but is not the demo login of ${s.employeeNo}; not touched`);
      }
      await replaceDemoPassword(tx, user.id, s.hash, at);
      report.push(Object.freeze({ username: s.username, role: s.role, outcome: s.outcome, ...(password === null ? { password: s.chosen } : { sharedPassword: true }) }));
    }
    return Object.freeze(report);
  });
}

/** The demo staff record for `s`, created if missing. */
async function demoStaffRecord(tx, s, at) {
  const found = await tx.staff.findUnique({ where: { employeeNo: s.employeeNo }, select: { id: true } });
  if (found) return found;
  const [designation, department] = await Promise.all([
    tx.designation.findUniqueOrThrow({ where: { code: s.designation }, select: { id: true } }),
    tx.department.findUniqueOrThrow({ where: { code: s.department }, select: { id: true } }),
  ]);
  return tx.staff.create({
    data: {
      employeeNo: s.employeeNo,
      fullName: s.fullName,
      designationId: designation.id,
      departmentId: department.id,
      joinedOn: toDbDate(hospitalDate(at)),
    },
    select: { id: true },
  });
}

/** Whether role `roleCode` is clinical: it names a required profession (R1). */
async function isClinical(tx, roleCode) {
  const role = await tx.role.findUniqueOrThrow({ where: { code: roleCode }, select: { requiredProfession: true } });
  return role.requiredProfession !== null;
}

/**
 * Grants each demo login with a clinical role (doctor, pharmacist) that role,
 * hospital-wide, once its staff record holds a current verified registration
 * of the role's profession (the hr module's demo seed enters and verifies
 * them first). Returns [{ username, role, outcome: "granted" | "kept" }].
 * Throws, naming the login, when the registration is missing (the database
 * would refuse the grant anyway, HIS10).
 */
export async function grantDemoClinicalRoles(prisma, { now = () => new Date() } = {}) {
  const at = now();
  return withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    const report = [];
    for (const s of DEMO_STAFF) {
      if (!(await isClinical(tx, s.role))) continue;
      const user = await tx.user.findUnique({ where: { username: s.username }, select: { id: true } });
      if (!user) throw new Error(`The demo login ${s.username} is missing: the demo logins are seeded first`);
      const role = await tx.role.findUniqueOrThrow({ where: { code: s.role }, select: { id: true } });
      const [{ may }] = await tx.$queryRaw`SELECT public.his_user_may_hold_role(${user.id}::uuid, ${role.id}::uuid) AS may`;
      if (may !== true) {
        throw new Error(`The demo login ${s.username} has no current verified professional registration, so it cannot be given ${s.role}`);
      }
      const granted = await grantHospitalWide(tx, user.id, s.role, at);
      report.push(Object.freeze({ username: s.username, role: s.role, outcome: granted ? "granted" : "kept" }));
    }
    return Object.freeze(report);
  });
}

/**
 * Grants `roleCode` hospital-wide (no unit) unless a live hospital-wide grant
 * exists: whether it granted it. The database allows one unrevoked grant per user, role and unit, so
 * one that has expired is revoked first.
 */
async function grantHospitalWide(tx, userId, roleCode, at) {
  const role = await tx.role.findUniqueOrThrow({ where: { code: roleCode }, select: { id: true } });
  const current = await tx.userRole.findFirst({
    where: { userId, roleId: role.id, unitId: null, revokedAt: null },
    select: { id: true, expiresAt: true },
  });
  if (current && (current.expiresAt === null || current.expiresAt > at)) return false;
  if (current) await tx.userRole.update({ where: { id: current.id }, data: { revokedAt: at }, select: { id: true } });
  await tx.userRole.create({ data: { userId, roleId: role.id }, select: { id: true } });
  return true;
}
