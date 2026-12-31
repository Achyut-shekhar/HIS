// Who may work as a doctor (billing's doctor-specific prices, slice 2 spec
// section 3.3; OPD visits, slice 3 decision S3): loadDoctorFacts on real rows, doctorProblem's reasons in order, and the parity with
// userAccessProblem, so "a working login" means the same here as at login,
// and with his_user_may_hold_role, so "a doctor" means a doctor role that
// counts (a current verified medical registration, under the current name).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { userAccessProblem } from "#platform/auth/auth.policy.js";
import { createPrisma } from "#platform/db/client.js";
import { DOCTOR_INELIGIBLE_REASONS } from "@his/shared/contracts/billing";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { addVerifiedRegistration, asSystem, createDepartment, createDoctor, createUnit, liveGrantIds, ownerExec, setGrantExpiry, testDb } from "#test/helpers.js";
import { DOCTOR_REASON, doctorProblem, loadDoctorFacts } from "./doctors.js";

const DAY = 86_400_000;
let prisma;

beforeAll(() => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 2 });
});
afterAll(() => prisma.$disconnect());

const factsOf = async (staffId, now = new Date()) => (await loadDoctorFacts(prisma, { staffIds: [staffId], now }))[0];

/** A staff member with no login at all. */
async function staffWithoutLogin() {
  return asSystem(prisma, async (tx) => {
    const designation = await tx.designation.findUniqueOrThrow({ where: { code: "IT_ADMIN" }, select: { id: true } });
    const staff = await tx.staff.create({
      data: { employeeNo: `E-${randomUUID().slice(0, 8)}`, fullName: "Test no login", designationId: designation.id, joinedOn: new Date(Date.UTC(2026, 0, 1)) },
      select: { id: true, employeeNo: true },
    });
    return { staffId: staff.id, employeeNo: staff.employeeNo, userId: null };
  });
}

const changeUser = (userId, data) => asSystem(prisma, (tx) => tx.user.update({ where: { id: userId }, data, select: { id: true } }));
const changeGrants = (userId, data) => asSystem(prisma, (tx) => tx.userRole.updateMany({ where: { userId }, data }));
// The app role may not change a grant's expiry or a login's kind: the owner does, for these fixtures.
const expireGrants = async (userId, expiresAt) => setGrantExpiry(await liveGrantIds(prisma, userId), expiresAt);

/** Revokes the staff member's verified registrations (of `profession`, or all), as the system user. */
const revokeRegistrationsOf = (staffId, profession = null) =>
  asSystem(
    prisma,
    (tx) => tx.$executeRaw`UPDATE professional_registration SET revoked_at = now(), revoked_by_id = ${SYSTEM_USER_ID}::uuid, revoke_reason = 'ENTERED_IN_ERROR'
                            WHERE staff_id = ${staffId}::uuid AND verified_at IS NOT NULL AND revoked_at IS NULL
                              AND (${profession}::hr_profession IS NULL OR profession = ${profession}::hr_profession)`,
  );

// Each state the spec lists, with the reason it must give (null: eligible).
const STATES = [
  ["an active doctor", null, () => createDoctor(prisma)],
  ["staff on NOTICE with a working login", null, () => createDoctor(prisma, { staffStatus: "NOTICE" })],
  ["a doctor role granted for one unit only", null, async () => createDoctor(prisma, { unitId: (await createUnit(prisma)).id })],
  ["access ending in the future", null, () => createDoctor(prisma, { accessEndsAt: new Date(Date.now() + DAY) })],
  ["staff SUSPENDED", DOCTOR_REASON.STAFF_NOT_ACTIVE, () => createDoctor(prisma, { staffStatus: "SUSPENDED" })],
  ["staff EXITED", DOCTOR_REASON.STAFF_NOT_ACTIVE, () => createDoctor(prisma, { staffStatus: "EXITED" })],
  ["staff EXITED whose login is also locked (the staff status is reported first)", DOCTOR_REASON.STAFF_NOT_ACTIVE, () => createDoctor(prisma, { staffStatus: "EXITED", userStatus: "LOCKED" })],
  ["staff with no login", DOCTOR_REASON.NO_ACTIVE_LOGIN, staffWithoutLogin],
  ["a LOCKED login", DOCTOR_REASON.NO_ACTIVE_LOGIN, () => createDoctor(prisma, { userStatus: "LOCKED" })],
  ["a DISABLED login", DOCTOR_REASON.NO_ACTIVE_LOGIN, () => createDoctor(prisma, { userStatus: "DISABLED" })],
  [
    "a login without a password",
    DOCTOR_REASON.NO_ACTIVE_LOGIN,
    async () => {
      const d = await createDoctor(prisma);
      await changeUser(d.userId, { passwordHash: null });
      return d;
    },
  ],
  ["access that ended", DOCTOR_REASON.NO_ACTIVE_LOGIN, () => createDoctor(prisma, { accessEndsAt: new Date(Date.now() - 60_000) })],
  [
    "a login that is not a staff login (a machine account)",
    DOCTOR_REASON.NO_ACTIVE_LOGIN,
    async () => {
      const d = await createDoctor(prisma);
      await ownerExec("UPDATE app_user SET kind = 'SERVICE' WHERE id = $1", [d.userId]);
      return d;
    },
  ],
  ["a login without the doctor role", DOCTOR_REASON.NOT_A_DOCTOR, () => createDoctor(prisma, { roles: ["front_office"] })],
  [
    "the doctor role revoked",
    DOCTOR_REASON.NOT_A_DOCTOR,
    async () => {
      const d = await createDoctor(prisma);
      await changeGrants(d.userId, { revokedAt: new Date() });
      return d;
    },
  ],
  [
    "the doctor role expired",
    DOCTOR_REASON.NOT_A_DOCTOR,
    async () => {
      const d = await createDoctor(prisma);
      await expireGrants(d.userId, new Date(Date.now() - 60_000));
      return d;
    },
  ],
  [
    "the doctor role, its medical registration revoked",
    DOCTOR_REASON.NO_CURRENT_REGISTRATION,
    async () => {
      const d = await createDoctor(prisma);
      await revokeRegistrationsOf(d.staffId);
      return d;
    },
  ],
  [
    "the doctor role, the staff member renamed since the registration was entered",
    DOCTOR_REASON.NO_CURRENT_REGISTRATION,
    async () => {
      const d = await createDoctor(prisma);
      await asSystem(prisma, (tx) => tx.$executeRaw`UPDATE staff SET full_name = full_name || ' Kumar' WHERE id = ${d.staffId}::uuid`);
      return d;
    },
  ],
  [
    "the doctor role, its registration revoked and a renewal verified",
    null,
    async () => {
      const d = await createDoctor(prisma);
      await revokeRegistrationsOf(d.staffId);
      await addVerifiedRegistration(prisma, d.staffId, "MEDICAL");
      return d;
    },
  ],
  [
    "the doctor role with only a pharmacy registration left",
    DOCTOR_REASON.NO_CURRENT_REGISTRATION,
    async () => {
      const d = await createDoctor(prisma);
      await addVerifiedRegistration(prisma, d.staffId, "PHARMACY");
      await revokeRegistrationsOf(d.staffId, "MEDICAL");
      return d;
    },
  ],
  [
    "no doctor role and no registration: the role is reported first",
    DOCTOR_REASON.NOT_A_DOCTOR,
    async () => {
      const d = await createDoctor(prisma);
      await changeGrants(d.userId, { revokedAt: new Date() });
      await revokeRegistrationsOf(d.staffId);
      return d;
    },
  ],
];

describe("doctorProblem on real rows", () => {
  it.each(STATES)("%s: %s", async (_, reason, make) => {
    const d = await make();
    const now = new Date();
    const facts = await factsOf(d.staffId, now);
    expect(facts.staffId).toBe(d.staffId);
    expect(doctorProblem(facts, now)).toBe(reason);
    // The same facts by employee number (exact match).
    const [byNo] = await loadDoctorFacts(prisma, { employeeNos: [d.employeeNo], now });
    expect(byNo).toEqual(facts);
  });

  it("facts carry no password hash, only whether one is set", async () => {
    const d = await createDoctor(prisma);
    const facts = await factsOf(d.staffId);
    expect(facts).toEqual({
      staffId: d.staffId,
      employeeNo: d.employeeNo,
      fullName: expect.any(String),
      staffStatus: "ACTIVE",
      departmentId: null,
      login: { kind: "HUMAN", status: "ACTIVE", hasPassword: true, accessEndsAt: null },
      doctorRole: true,
      registered: true,
    });
    expect(JSON.stringify(facts)).not.toMatch(/argon2/);
  });

  it("access_ends_at and the role's expiry are judged at the app clock's now, not the database's", async () => {
    const ends = await createDoctor(prisma, { accessEndsAt: new Date(Date.now() + DAY) });
    const expires = await createDoctor(prisma);
    await expireGrants(expires.userId, new Date(Date.now() + DAY));
    const later = new Date(Date.now() + 2 * DAY);
    expect(doctorProblem(await factsOf(ends.staffId), new Date())).toBeNull();
    expect(doctorProblem(await factsOf(ends.staffId, later), later)).toBe(DOCTOR_REASON.NO_ACTIVE_LOGIN);
    expect(doctorProblem(await factsOf(expires.staffId), new Date())).toBeNull();
    expect(doctorProblem(await factsOf(expires.staffId, later), later)).toBe(DOCTOR_REASON.NOT_A_DOCTOR);
  });

  it("unknown employee numbers and staff ids are simply absent; an empty list reads nothing; bad arguments throw", async () => {
    const now = new Date();
    expect(await loadDoctorFacts(prisma, { employeeNos: [`NOPE-${randomUUID().slice(0, 8)}`], now })).toEqual([]);
    expect(await loadDoctorFacts(prisma, { staffIds: [randomUUID()], now })).toEqual([]);
    expect(await loadDoctorFacts(prisma, { staffIds: [], now })).toEqual([]);
    await expect(loadDoctorFacts(prisma, { staffIds: [], employeeNos: [], now })).rejects.toThrow(TypeError);
    await expect(loadDoctorFacts(prisma, { staffIds: [], departmentId: randomUUID(), now })).rejects.toThrow(TypeError);
    await expect(loadDoctorFacts(prisma, { departmentId: 42, now })).rejects.toThrow(TypeError);
    await expect(loadDoctorFacts(prisma, { staffIds: [] })).rejects.toThrow(TypeError);
    expect(() => doctorProblem(null, now)).toThrow(TypeError);
  });
});

describe("by department", () => {
  it("reads every staff member of the department, by name, each with its department; none of another", async () => {
    const dept = await createDepartment(prisma);
    const other = await createDepartment(prisma);
    const b = await createDoctor(prisma, { departmentId: dept.id, fullName: "B Doctor" });
    const a = await createDoctor(prisma, { departmentId: dept.id, fullName: "A Doctor", staffStatus: "SUSPENDED" });
    await createDoctor(prisma, { departmentId: other.id });
    const facts = await loadDoctorFacts(prisma, { departmentId: dept.id, now: new Date() });
    expect(facts.map((f) => [f.staffId, f.departmentId])).toEqual([
      [a.staffId, dept.id],
      [b.staffId, dept.id],
    ]);
    expect(facts.map((f) => doctorProblem(f, new Date()))).toEqual([DOCTOR_REASON.STAFF_NOT_ACTIVE, null]);
    expect((await factsOf(b.staffId)).departmentId).toBe(dept.id);
    expect((await factsOf((await createDoctor(prisma)).staffId)).departmentId).toBeNull();
    expect(await loadDoctorFacts(prisma, { departmentId: randomUUID(), now: new Date() })).toEqual([]);
  });
});

describe("the reasons", () => {
  it("are the shared contract's, in the order they are tested", () => {
    expect(Object.values(DOCTOR_REASON)).toEqual(DOCTOR_INELIGIBLE_REASONS);
  });
});

describe("parity with his_user_may_hold_role", () => {
  it.each(STATES)("%s: NO_CURRENT_REGISTRATION exactly when the database would refuse the doctor role to a login that holds it", async (_, reason, make) => {
    const d = await make();
    if (!d.userId) return; // no login: nothing to hold
    const now = new Date();
    const [{ may }] = await prisma.$queryRaw`SELECT public.his_user_may_hold_role(${d.userId}::uuid, (SELECT id FROM role WHERE code = 'doctor')) AS may`;
    const facts = await factsOf(d.staffId, now);
    expect(facts.registered).toBe(may);
    if (reason === DOCTOR_REASON.NO_CURRENT_REGISTRATION) expect(may).toBe(false);
    if (reason === null) expect(may).toBe(true);
  });
});

describe("parity with userAccessProblem", () => {
  it.each(STATES)("%s: the login is refused at sign-in exactly when doctorProblem says STAFF_NOT_ACTIVE or NO_ACTIVE_LOGIN", async (_, _reason, make) => {
    const d = await make();
    const now = new Date();
    const user = await prisma.user.findUnique({
      where: { staffId: d.staffId },
      select: { kind: true, status: true, passwordHash: true, accessEndsAt: true, staff: { select: { status: true } } },
    });
    const refusedAtLogin = userAccessProblem(user, now) !== null;
    const reason = doctorProblem(await factsOf(d.staffId, now), now);
    expect(refusedAtLogin).toBe(reason === DOCTOR_REASON.STAFF_NOT_ACTIVE || reason === DOCTOR_REASON.NO_ACTIVE_LOGIN);
  });
});
