// More staff for the demo, one for each case the workflows document names for Hospital HR 1-2 and the extra doctors the
// OPD journey needs (three doctors in two departments). Only the demo seed (src/demo-seed.js) calls this, after
// seedDemoStaff, seedDemoRegistrations and grantDemoClinicalRoles; seedDemoStaff itself stays the 11 logins the e2e
// suite also uses.
//
// Everything goes through the real services as the person the workflow names, never a direct insert:
// - HR (Pooja Bhatt) creates each staff record (createStaff) and changes a status (updateStaff, the staff edit path);
// - IT (Vikas Chauhan) creates each login (createLogin) and grants roles (grantRole); a privileged role (it_admin) is
//   only proposed, so it waits for the other IT administrator (platform.privileged_access);
// - HR enters each professional registration and Meenakshi Dobhal verifies it (seedDemoRegistrations); the doctor role is
//   granted after that, since the database refuses it before (HIS10).
// - Then each login a demo signs in as gets a demo password like the demo logins' (setDemoPasswords: printed once, or
//   DEMO_PASSWORD; replaced with resetPasswords). An HR case (hidePassword) keeps the one-time password createLogin made,
//   which nobody sees: it exists to be seen on the staff and login pages, and an IT administrator resets it to use it.
//
//   EMP-1012 Dr Priya Semwal      Medicine       doctor; registration expires in 45 days
//   EMP-1013 Dr Rajesh Nautiyal   Orthopaedics   doctor
//   EMP-1014 Dr Sameer Kandari    Medicine       joined this week; registration waiting for verification; no role (HR case)
//   EMP-1015 Deepak Gusain        Front Office   front_office; on NOTICE (HR case)
//   EMP-1016 Anita Bhandari       Accounts       cashier; SUSPENDED (HR case)
//   EMP-1017 Harish Dhoundiyal    IT             it_admin proposed, waiting for the second IT administrator (HR case)
// A last working day cannot be set: the staff edit path does not take one (the staff exit is a later slice).
// Re-runs add nothing, and keep the passwords.
import { randomUUID } from "node:crypto";
import { createStaffRequest } from "@his/shared/contracts/hr";
import { addDays, addYears, hospitalDate } from "@his/shared/dates";
import { createApprovals } from "#platform/approvals/index.js";
import { createLogin, CREATE_LOGIN_SCOPE } from "#platform/admin/logins.service.js";
import { GRANT_SCOPE, grantRole } from "#platform/admin/grants.service.js";
import { PRIVILEGED_ACTION } from "#platform/admin/privileged-access.policy.js";
import { privilegedAccessKind } from "#platform/admin/privileged-access.kind.js";
import * as adminRepo from "#platform/admin/logins.repo.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { setDemoPasswords } from "#platform/seed/demo-staff.js";
import { CREATE_STAFF_SCOPE, createStaff, updateStaff } from "../features/staff/staff.service.js";
import { seedDemoRegistrations } from "./demo-registrations.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

/** Platform data the extra staff need that seedDemoStaff does not make. Upserted as the system user. */
const EXTRA_DEPARTMENTS = freezeAll([{ code: "ORTHOPAEDICS", name: "Orthopaedics" }]);

/**
 * `joinedDaysAgo` is how long ago they joined (the joining date is that day); `role` is null for a login with none yet.
 * `hidePassword`: an HR case, not someone a demo signs in as; its password stays one nobody has seen.
 */
export const DEMO_EXTRA_STAFF = freezeAll([
  { employeeNo: "EMP-1012", username: "priya.semwal", fullName: "Dr Priya Semwal", designation: "MEDICAL_OFFICER", department: "MEDICINE", role: "doctor", joinedDaysAgo: 900 },
  { employeeNo: "EMP-1013", username: "rajesh.nautiyal", fullName: "Dr Rajesh Nautiyal", designation: "MEDICAL_OFFICER", department: "ORTHOPAEDICS", role: "doctor", joinedDaysAgo: 1500 },
  { employeeNo: "EMP-1014", username: "sameer.kandari", fullName: "Dr Sameer Kandari", designation: "MEDICAL_OFFICER", department: "MEDICINE", role: null, joinedDaysAgo: 2, hidePassword: true },
  { employeeNo: "EMP-1015", username: "deepak.gusain", fullName: "Deepak Gusain", designation: "FRONT_OFFICE_EXEC", department: "FRONT_OFFICE", role: "front_office", status: "NOTICE", joinedDaysAgo: 1100, hidePassword: true },
  { employeeNo: "EMP-1016", username: "anita.bhandari", fullName: "Anita Bhandari", designation: "CASHIER", department: "ACCOUNTS", role: "cashier", status: "SUSPENDED", joinedDaysAgo: 700, hidePassword: true },
  { employeeNo: "EMP-1017", username: "harish.dhoundiyal", fullName: "Harish Dhoundiyal", designation: "IT_ADMIN", department: "IT", role: "it_admin", joinedDaysAgo: 500, hidePassword: true },
]);

/** The extra doctors' registrations: Dr Priya Semwal's ends in 45 days; Dr Sameer Kandari's is entered and left for verification. */
export const DEMO_EXTRA_REGISTRATIONS = Object.freeze([
  Object.freeze({ username: "priya.semwal", employeeNo: "EMP-1012", profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UKMC/2018/05290", registeredOn: (today) => addYears(today, -8), validUntil: (today) => addDays(today, 45) }),
  Object.freeze({ username: "rajesh.nautiyal", employeeNo: "EMP-1013", profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UKMC/2012/02864", registeredOn: (today) => addYears(today, -14) }),
  Object.freeze({ username: "sameer.kandari", employeeNo: "EMP-1014", profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UKMC/2025/07731", registeredOn: (today) => addDays(today, -400), leaveWaiting: true }),
]);

const HR_MAKER = "pooja.bhatt";
const IT_ADMIN = "vikas.chauhan";
const WITHOUT_CACHE = Object.freeze({ cache: { invalidateUser() {} } }); // the seed is not the API: nothing is cached
const LOGIN_CONFIG = Object.freeze({ LOGIN_FAILS_PER_USER: 5 });

/** { userId, staffId, sessionId: null, requestId: null } of a demo login that holds every code in `codes` hospital-wide at `at`. */
async function actorOf(prisma, username, codes, at) {
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!user) throw new Error(`The demo login ${username} is missing: the demo logins are seeded first`);
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  const missing = codes.filter((c) => permissions.get(c)?.all !== true);
  if (missing.length > 0) throw new Error(`The demo login ${username} does not hold ${missing.join(", ")} hospital-wide`);
  return { userId: user.id, staffId: user.staffId, sessionId: null, requestId: null };
}

const idemOf = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

/**
 * Seeds them. Returns { staff: [{ username, outcome: "created" | "kept" }], registrations: [{ username, outcome }],
 * grants: [{ username, role, outcome: "granted" | "waiting" | "kept" }], logins }, where logins has one entry per login
 * that is not an HR case, shaped like seedDemoStaff's report: { username, role, outcome: "created" | "reset" | "kept",
 * password? | sharedPassword? }. `resetPasswords` and `password` (the shared demo password) act as in seedDemoStaff.
 */
export async function seedDemoExtraStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null, staff: staffList = DEMO_EXTRA_STAFF, registrations: registrationList = DEMO_EXTRA_REGISTRATIONS, departments: extraDepartments = EXTRA_DEPARTMENTS, designations: extraDesignations = [] } = {}) {
  if (typeof resetPasswords !== "boolean") throw new TypeError("resetPasswords must be true or false");
  // A login a demo signs in as is listed with its role: one with no role yet can only be an HR case.
  if (staffList.some((s) => s.role === null && !s.hidePassword)) throw new TypeError("A demo login with no role must be an HR case (hidePassword)");
  const at = now();
  const today = hospitalDate(at);
  const hr = await actorOf(prisma, HR_MAKER, ["hr.staff.read", "hr.staff.manage"], at);
  const it = await actorOf(prisma, IT_ADMIN, ["platform.users.read", "platform.users.manage", "platform.roles.manage"], at);
  const approvals = createApprovals();
  approvals.registerKind(privilegedAccessKind);
  approvals.module(); // freezes the registry: this instance only requests

  await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    for (const d of extraDepartments) await tx.department.upsert({ where: { code: d.code }, create: d, update: {}, select: { id: true } });
    for (const d of extraDesignations) await tx.designation.upsert({ where: { code: d.code }, create: d, update: {}, select: { id: true } });
  });
  const [designations, departments, roles] = await Promise.all([
    prisma.designation.findMany({ select: { id: true, code: true } }),
    prisma.department.findMany({ select: { id: true, code: true } }),
    prisma.role.findMany({ select: { id: true, code: true } }),
  ]);
  const idOf = (rows, code) => {
    const row = rows.find((r) => r.code === code);
    if (!row) throw new Error(`The demo staff seed needs ${code}: the platform seed runs first`);
    return row.id;
  };

  // 1-2. The staff records (HR) and their logins (IT).
  const staffReport = [];
  const staffIds = new Map();
  const userIds = new Map();
  const loginsMadeNow = new Set();
  for (const s of staffList) {
    let staff = await prisma.staff.findUnique({ where: { employeeNo: s.employeeNo }, select: { id: true, status: true } });
    let outcome = "kept";
    if (!staff) {
      const body = createStaffRequest.parse({
        employeeNo: s.employeeNo,
        fullName: s.fullName,
        designationId: idOf(designations, s.designation),
        departmentId: idOf(departments, s.department),
        joinedOn: addDays(today, -s.joinedDaysAgo),
      });
      const created = await createStaff({ prisma, ctx: hr, idem: idemOf(CREATE_STAFF_SCOPE, body), body, withLogin: false });
      staff = { id: created.staff.id, status: created.staff.status };
      outcome = "created";
    }
    staffIds.set(s.employeeNo, staff.id);
    let user = await prisma.user.findUnique({ where: { username: s.username }, select: { id: true, staffId: true } });
    if (!user) {
      const body = { staffId: staff.id, username: s.username };
      const made = await createLogin({ prisma, ctx: it, ip: null, idem: idemOf(CREATE_LOGIN_SCOPE, body), body, now, config: LOGIN_CONFIG });
      user = { id: made.user.id, staffId: staff.id };
      loginsMadeNow.add(s.username);
    } else if (user.staffId !== staff.id) {
      throw new Error(`A login named ${s.username} exists but is not the login of ${s.employeeNo}; not touched`);
    }
    userIds.set(s.username, user.id);
    staffReport.push(Object.freeze({ username: s.username, outcome }));
  }

  // 3. Registrations: HR enters, the HR manager verifies (Dr Sameer Kandari's stays waiting).
  const registrations = await seedDemoRegistrations(prisma, { now, registrations: registrationList });

  // 4. Roles (IT): the doctor role only now that the registration is verified; it_admin is proposed and left waiting.
  const grants = [];
  const units = new Map((await prisma.unit.findMany({ select: { id: true, code: true } })).map((u) => [u.code, u.id]));
  for (const s of staffList) {
    if (s.role === null) continue;
    const userId = userIds.get(s.username);
    const roleId = idOf(roles, s.role);
    // One grant for each unit of `units` (a ward nurse of two wards), else one for `unit`, else a hospital-wide one.
    for (const unitCode of s.units ?? [s.unit ?? null]) {
      const unitId = unitCode ? (units.get(unitCode) ?? null) : null;
      if (unitCode && unitId === null) throw new Error(`The demo staff seed needs the unit ${unitCode}: the platform seed runs first`);
      const held = await prisma.userRole.count({ where: { userId, roleId, unitId, revokedAt: null } });
      if (held > 0) {
        grants.push(Object.freeze({ username: s.username, role: s.role, outcome: "kept" }));
        continue;
      }
      const waiting = await adminRepo.findPendingPrivilegedRequest(prisma, { targetUserId: userId, action: PRIVILEGED_ACTION.GRANT_ROLE });
      if (waiting) {
        grants.push(Object.freeze({ username: s.username, role: s.role, outcome: "waiting" }));
        continue;
      }
      const body = { roleId, unitId, expiresAt: null };
      const out = await grantRole({ prisma, auth: WITHOUT_CACHE, ctx: it, ip: null, idem: idemOf(GRANT_SCOPE, { userId, ...body }), userId, body, now, approvals });
      grants.push(Object.freeze({ username: s.username, role: s.role, outcome: out.status === 202 ? "waiting" : "granted" }));
    }
  }

  // 5. Statuses (HR, the staff edit path): one on notice, one suspended.
  for (const s of staffList) {
    if (!s.status) continue;
    const current = await prisma.staff.findUniqueOrThrow({ where: { employeeNo: s.employeeNo }, select: { id: true, status: true, version: true } });
    if (current.status === s.status) continue;
    await updateStaff({ prisma, auth: WITHOUT_CACHE, ctx: hr, id: current.id, body: { version: current.version, status: s.status }, now, withLogin: false });
  }

  // 6. Demo passwords: a login made now gets one, and with resetPasswords every one does; an HR case never does.
  const signsIn = staffList.filter((s) => !s.hidePassword);
  const given = await setDemoPasswords(
    prisma,
    signsIn
      .filter((s) => loginsMadeNow.has(s.username) || resetPasswords)
      .map((s) => ({ username: s.username, employeeNo: s.employeeNo, role: s.role, outcome: loginsMadeNow.has(s.username) ? "created" : "reset" })),
    { password, now },
  );
  const givenTo = new Map(given.map((l) => [l.username, l]));
  const logins = signsIn.map((s) => givenTo.get(s.username) ?? Object.freeze({ username: s.username, role: s.role, outcome: "kept" }));
  return Object.freeze({ staff: Object.freeze(staffReport), registrations, grants: Object.freeze(grants), logins: Object.freeze(logins) });
}
