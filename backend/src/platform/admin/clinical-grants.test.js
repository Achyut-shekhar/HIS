// Clinical roles and professional registrations, from the access side
// (docs/decisions/0005-professional-registration.md, R9 to R11):
// - the admin API refuses a clinical grant without a current verified
//   registration (409 registration_required { profession }), before anything
//   is written or sent for approval; the platform.privileged_access apply
//   and the admin:grant command refuse it too;
// - a login's page lists the staff member's current registrations
//   (profession and last valid day only) and marks a clinical grant without
//   one "not in effect", and so does the list of logins (each role);
// - the permission loader (and /auth/me) counts a clinical grant only while
//   its registration is current: dropped when it is revoked (at once) or
//   runs out (at midnight hospital time), counted again once renewed.
// HR's side (entering, verifying, revoking) is in the hr module's
// registrations.test.js; the database's own rules in test/registration-db.test.js.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createTestRole, eventsOf } from "#test/admin-fixtures.js";
import {
  addVerifiedRegistration,
  asSystem,
  Browser,
  createClock,
  createStaffUser,
  createTestContext,
  liveGrantIds,
  loginAs,
  testDb,
} from "#test/helpers.js";
import { createPrisma } from "../db/client.js";
import { pgCode, SYSTEM_USER_ID } from "../db/tx.js";
import { classifyError, errorForLog } from "../http/problem.js";
import { AdminGrantRefused, grantRoleByCommand } from "./admin-grant.js";

const URL = "/api/v1/admin/users";
const APPROVALS_URL = "/api/v1/approvals";
const key = () => ({ "Idempotency-Key": randomUUID() });

let ctx;
let admin; // it_admin
let admin2; // a second IT administrator (privileged approvals)
let roleIds;

beforeAll(async () => {
  ctx = await createTestContext();
  [admin, admin2] = await Promise.all([loginAs(ctx, { roles: ["it_admin"] }), loginAs(ctx, { roles: ["it_admin"] })]);
  roleIds = Object.fromEntries((await ctx.prisma.role.findMany({ select: { id: true, code: true } })).map((r) => [r.code, r.id]));
});
afterAll(async () => {
  await ctx.close();
});

const grant = (userId, roleId, headers = key()) => admin.browser.post(`${URL}/${userId}/grants`, { roleId }, headers);
const detail = async (userId) => (await admin.browser.get(`${URL}/${userId}`)).body.user;
const staffOf = async (userId) => (await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { staffId: true } })).staffId;
/** A staff login with no role: { id, username, password, staffId }. */
async function person() {
  const u = await createStaffUser(ctx.prisma, { roles: [] });
  return { ...u, staffId: await staffOf(u.id) };
}
/** Revokes registration `id` as the system user (the HR API's path is tested in the hr module). */
const revokeRegistration = (id) =>
  asSystem(ctx.prisma, (tx) =>
    tx.$executeRaw`UPDATE professional_registration SET revoked_at = now(), revoked_by_id = ${SYSTEM_USER_ID}::uuid, revoke_reason = 'ENTERED_IN_ERROR' WHERE id = ${id}::uuid`,
  );

describe("POST /admin/users/:id/grants: a clinical role needs a current verified registration (R9)", () => {
  it("409 registration_required { profession } without one: nothing written, no security event", async () => {
    const p = await person();
    for (const [code, profession] of [["doctor", "MEDICAL"], ["opd_nurse", "NURSING"], ["pharmacist", "PHARMACY"]]) {
      const res = await grant(p.id, roleIds[code]);
      expect(res.status, code).toBe(409);
      expect(res.body).toMatchObject({ code: "registration_required", profession });
    }
    expect(await liveGrantIds(ctx.prisma, p.id)).toEqual([]);
    expect((await eventsOf(ctx.prisma, p.id, new Date(0))).filter((e) => e.kind.startsWith("role_"))).toEqual([]);
  });

  it("the database refuses what the API would (HIS10): a 500 logged by its SQLSTATE only, never reached through the API", async () => {
    const p = await person();
    const err = await asSystem(ctx.prisma, (tx) => tx.userRole.create({ data: { userId: p.id, roleId: roleIds.doctor } })).then(
      () => null,
      (e) => e,
    );
    expect(pgCode(err)).toBe("HIS10");
    expect(classifyError(err)).toMatchObject({ status: 500, code: "internal", level: "error" });
    expect(errorForLog(err)).toMatchObject({ sqlState: "HIS10" });
  });

  it("a revoked or other-profession registration does not do; a current one (on its last valid day too) does: 201, in effect", async () => {
    const p = await person();
    const today = hospitalDate(ctx.clock.now());
    await addVerifiedRegistration(ctx.prisma, p.staffId, "PHARMACY");
    const { registrationId } = await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL");
    await revokeRegistration(registrationId);
    expect((await grant(p.id, roleIds.doctor)).body.code).toBe("registration_required");

    await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL", { validUntil: today });
    const res = await grant(p.id, roleIds.doctor);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.grant).toMatchObject({ role: { code: "doctor", clinical: true, requiredProfession: "MEDICAL" }, notInEffect: null });
  });

  it("a privileged clinical role: refused before a platform.privileged_access request is made", async () => {
    const role = await privilegedClinicalRole();
    const p = await person();
    const before = await ctx.prisma.approvalRequest.count();
    const res = await grant(p.id, role.id);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "registration_required", profession: "MEDICAL" });
    expect(await ctx.prisma.approvalRequest.count()).toBe(before);
    expect(await ctx.prisma.privilegedAccessRequest.count({ where: { targetUserId: p.id } })).toBe(0);
  });
});

/** A test role that needs MEDICAL and a second IT administrator's approval: { id, code }. */
async function privilegedClinicalRole() {
  const code = `pc_${randomUUID().slice(0, 8).replaceAll(/[0-9]/g, (d) => "ghijklmnop"[d])}`;
  return asSystem(ctx.prisma, async (tx) => {
    const role = await tx.role.create({
      data: { code, name: `Privileged clinical ${code}`, grantNeedsApproval: true, requiredProfession: "MEDICAL" },
      select: { id: true, code: true },
    });
    await tx.rolePermission.create({ data: { roleId: role.id, permission: "patients.patient.read" } });
    return role;
  });
}

describe("platform.privileged_access: the approval checks the registration again", () => {
  it("blockedBy registration_required once it is revoked, and approving is 409 registration_required; the request stays waiting", async () => {
    const role = await privilegedClinicalRole();
    const p = await person();
    const { registrationId } = await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL");
    const res = await grant(p.id, role.id);
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    const approvalId = res.body.approval.id;
    expect((await admin2.browser.get(`${APPROVALS_URL}/${approvalId}`)).body.request.detail.role).toMatchObject({ clinical: true, requiredProfession: "MEDICAL" });

    await revokeRegistration(registrationId);
    const shown = await admin2.browser.get(`${APPROVALS_URL}/${approvalId}`);
    expect(shown.body.request.blockedBy).toBe("registration_required");
    expect(shown.body.request.detail.blockedBy).toBe("registration_required");
    const out = await admin2.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, { expectedPayloadHash: shown.body.request.payloadHash });
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ code: "registration_required", profession: "MEDICAL" });
    expect((await admin2.browser.get(`${APPROVALS_URL}/${approvalId}`)).body.request.status).toBe("PENDING");
    expect(await liveGrantIds(ctx.prisma, p.id)).toEqual([]);

    // Renewed: it may be approved.
    await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL");
    const again = await admin2.browser.get(`${APPROVALS_URL}/${approvalId}`);
    expect(again.body.request.blockedBy).toBeNull();
    const ok = await admin2.browser.post(`${APPROVALS_URL}/${approvalId}/approve`, { expectedPayloadHash: again.body.request.payloadHash });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await liveGrantIds(ctx.prisma, p.id)).toHaveLength(1);
  });
});

describe("GET /admin/users/:id: registrations (R11) and grants not in effect (R10)", () => {
  it("lists only current registrations, by profession and last valid day, never the council or the number", async () => {
    const p = await person();
    const today = hospitalDate(ctx.clock.now());
    await addVerifiedRegistration(ctx.prisma, p.staffId, "PHARMACY", { validUntil: addDays(today, 100) });
    await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL", { validUntil: addDays(today, 10) });
    await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL"); // no last valid day: listed first
    await addVerifiedRegistration(ctx.prisma, p.staffId, "NURSING", { validUntil: addDays(today, -1) }); // expired
    await revokeRegistration((await addVerifiedRegistration(ctx.prisma, p.staffId, "NURSING")).registrationId);
    expect((await detail(p.id)).registrations).toEqual([
      { profession: "MEDICAL", validUntil: null },
      { profession: "MEDICAL", validUntil: addDays(today, 10) },
      { profession: "PHARMACY", validUntil: addDays(today, 100) },
    ]);
  });

  it("a clinical grant whose registration was revoked shows notInEffect: registration; other grants null", async () => {
    const p = await person();
    const { registrationId } = await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL");
    expect((await grant(p.id, roleIds.doctor)).status).toBe(201);
    expect((await grant(p.id, roleIds.cashier)).status).toBe(201);
    const inEffect = (g) => Object.fromEntries(g.map((x) => [x.role.code, x.notInEffect]));
    expect(inEffect((await detail(p.id)).grants)).toEqual({ doctor: null, cashier: null });
    await revokeRegistration(registrationId);
    const u = await detail(p.id);
    expect(inEffect(u.grants)).toEqual({ doctor: "registration", cashier: null });
    expect(u.registrations).toEqual([]);
  });
});

describe("GET /admin/users: each role says whether it is in effect (R10), as the login's page does", () => {
  const listed = async (who, browser = admin.browser) => {
    const res = await browser.get(`${URL}?${new URLSearchParams({ q: who.username })}`);
    expect(res.status).toBe(200);
    const [row] = res.body.data.filter((u) => u.id === who.id);
    return Object.fromEntries(row.roles.map((r) => [r.code, r.notInEffect]));
  };
  const onPage = async (who, browser = admin.browser) => {
    const u = (await browser.get(`${URL}/${who.id}`)).body.user;
    return { grants: Object.fromEntries(u.grants.map((g) => [g.role.code, g.notInEffect])), roles: Object.fromEntries(u.roles.map((r) => [r.code, r.notInEffect])) };
  };

  it("a clinical role is in effect with a current registration, not once it is revoked or the staff member is renamed; other roles always are", async () => {
    const p = await person();
    const { registrationId } = await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL");
    expect((await grant(p.id, roleIds.doctor)).status).toBe(201);
    expect((await grant(p.id, roleIds.cashier)).status).toBe(201);
    expect(await listed(p)).toEqual({ doctor: null, cashier: null });
    expect(await onPage(p)).toEqual({ grants: { doctor: null, cashier: null }, roles: { doctor: null, cashier: null } });

    await revokeRegistration(registrationId);
    expect(await listed(p)).toEqual({ doctor: "registration", cashier: null });
    expect(await onPage(p)).toEqual({ grants: { doctor: "registration", cashier: null }, roles: { doctor: "registration", cashier: null } });

    await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL");
    expect(await listed(p)).toEqual({ doctor: null, cashier: null });
    await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE staff SET full_name = full_name || ' Kumar' WHERE id = ${p.staffId}::uuid`);
    expect(await listed(p)).toEqual({ doctor: "registration", cashier: null });
  });

  it("each login on a page is judged on its own registrations; a pharmacy registration does not back the doctor role", async () => {
    const mark = `Pg${randomUUID().slice(0, 8).replaceAll(/[0-9-]/g, "x")}`;
    const people = [];
    for (const [i, profession] of ["MEDICAL", "MEDICAL", "PHARMACY"].entries()) {
      const p = await person();
      // Named first (a registration counts under the name it is entered with), so one search finds all three.
      await asSystem(ctx.prisma, (tx) => tx.$executeRaw`UPDATE staff SET full_name = ${`${mark} Person ${"ABC"[i]}`} WHERE id = ${p.staffId}::uuid`);
      await addVerifiedRegistration(ctx.prisma, p.staffId, profession);
      people.push(p);
    }
    const [a, b, c] = people;
    for (const who of [a, b]) expect((await grant(who.id, roleIds.doctor)).status).toBe(201);
    expect((await grant(c.id, roleIds.pharmacist)).status).toBe(201);
    await asSystem(
      ctx.prisma,
      (tx) =>
        tx.$executeRaw`UPDATE professional_registration SET revoked_at = now(), revoked_by_id = ${SYSTEM_USER_ID}::uuid, revoke_reason = 'ENTERED_IN_ERROR' WHERE staff_id = ${b.staffId}::uuid`,
    );
    const res = await admin.browser.get(`${URL}?${new URLSearchParams({ q: mark })}`);
    expect(res.status).toBe(200);
    const byId = new Map(res.body.data.map((u) => [u.id, Object.fromEntries(u.roles.map((r) => [r.code, r.notInEffect]))]));
    expect([byId.get(a.id), byId.get(b.id), byId.get(c.id)]).toEqual([{ doctor: null }, { doctor: "registration" }, { pharmacist: null }]);
  });

  it("judged on the app's hospital date, as the login's page: in effect through the last valid day, not after", async () => {
    const lastDay = addDays(hospitalDate(new Date()), 3);
    const p = await person();
    await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL", { validUntil: lastDay });
    expect((await grant(p.id, roleIds.doctor)).status).toBe(201);
    const clock = createClock(`${lastDay}T18:29:59.000Z`);
    const late = await createTestContext({ clock });
    try {
      // A reader of logins without two-step login (an IT administrator's codes follow the real clock).
      const reader = await createTestRole(ctx.prisma, ["platform.users.read"]);
      const it2 = await loginAs(late, { roles: [reader.code] });
      expect(await listed(p, it2.browser)).toEqual({ doctor: null });
      clock.set(`${lastDay}T18:30:00.000Z`);
      late.auth.cache.clear();
      expect(await listed(p, it2.browser)).toEqual({ doctor: "registration" });
      expect((await onPage(p, it2.browser)).grants).toEqual({ doctor: "registration" });
    } finally {
      await late.close();
    }
  });
});

describe("the permission loader counts a clinical grant only with a current registration (R10)", () => {
  /** A login holding only doctor (patients.patient.read), registered until `validUntil`. */
  async function doctorUntil(validUntil) {
    const p = await person();
    const { registrationId } = await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL", { validUntil });
    expect((await grant(p.id, roleIds.doctor)).status).toBe(201);
    return { ...p, registrationId };
  }
  const meOf = async (browser) => {
    const me = await browser.me();
    return { roles: me.body.roles.map((r) => r.code), permissions: me.body.permissions.map((x) => x.code) };
  };

  const DOC_PERMS = [
    "inpatient.admission.read",
    "inpatient.bed.read",
    "inpatient.chart.read",
    "inpatient.death.certify",
    "inpatient.death.record",
    "inpatient.death.void.propose",
    "inpatient.device.record",
    "inpatient.discharge.advise", // slice 24
    "inpatient.discharge.read",
    "inpatient.discharge.summary.sign",
    "inpatient.discharge.summary.write",
    "inpatient.ews.review",
    "inpatient.lama.record",
    "inpatient.medication.order",
    "inpatient.order.place",
    "inpatient.referral_out.record",
    "inpatient.round.write",
    "inpatient.stay_end.read", // slice 25
    "inpatient.transfer.request",
    "lab.report.read",
    "mis.scorecard.own",
    "opd.appointment.mine",
    "opd.consult.note",
    "opd.consult.queue",
    "opd.note.read",
    "opd.order.place",
    "opd.order.read",
    "opd.outcome.read",
    "opd.outcome.write",
    "opd.prescription.read",
    "opd.prescription.write",
    "opd.schedule.read",
    "opd.visit.read",
    "opd.vitals.read",
    "opd.vitals.record",
    "ot.booking.write",
    "ot.operation_note.write",
    "ot.schedule.read",
    "patients.allergy.read",
    "patients.allergy.record",
    "patients.patient.read",
    "pharmacy.formulary.read",
    "pharmacy.master.read",
    "pharmacy.non_formulary.request", // slice 29
    "radiology.report.read",
    "records.deficiency.read", // slice 26
  ];

  it("kept while current; dropped at the next request once it is revoked (no wait); counted again once renewed", async () => {
    const p = await doctorUntil(null);
    const browser = new Browser(ctx.app);
    expect((await browser.login(p.username, p.password)).status).toBe(200);
    expect(await meOf(browser)).toEqual({ roles: ["doctor"], permissions: DOC_PERMS });

    await revokeRegistration(p.registrationId);
    ctx.auth.cache.invalidateUser(p.id); // what HR's revoke does after commit (the hr module tests the NOTIFY)
    expect(await meOf(browser)).toEqual({ roles: [], permissions: [] });
    expect((await browser.post("/api/v1/patients/search", { by: "mobile", mobile: "6123456789" })).status).toBe(403);

    await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL");
    ctx.auth.cache.invalidateUser(p.id);
    expect(await meOf(browser)).toEqual({ roles: ["doctor"], permissions: DOC_PERMS });
    expect(await liveGrantIds(ctx.prisma, p.id)).toHaveLength(1); // the same grant throughout
  });

  it("valid through its last valid day in hospital time: kept at 18:29:59 UTC, dropped at 18:30:00 UTC (midnight IST)", async () => {
    // A last valid day ahead of the database's today, so the grant can be made now.
    const lastDay = addDays(hospitalDate(new Date()), 3);
    const p = await doctorUntil(lastDay);
    const clock = createClock(`${lastDay}T18:29:59.000Z`);
    const late = await createTestContext({ clock });
    try {
      const browser = new Browser(late.app);
      expect((await browser.login(p.username, p.password)).status).toBe(200);
      expect(await meOf(browser)).toEqual({ roles: ["doctor"], permissions: DOC_PERMS });
      clock.set(`${lastDay}T18:30:00.000Z`);
      late.auth.cache.clear(); // the cache keeps a check up to 30 s
      expect(await meOf(browser)).toEqual({ roles: [], permissions: [] });
      clock.set(`${lastDay}T18:29:59.000Z`);
      late.auth.cache.clear();
      expect((await meOf(browser)).roles).toEqual(["doctor"]);
    } finally {
      await late.close();
    }
  });

  it("two-step login stays required by a clinical grant that is not in effect (D7 counts every live grant)", async () => {
    const role = await asSystem(ctx.prisma, (tx) =>
      tx.role.create({ data: { code: `tc_${randomUUID().slice(0, 8).replaceAll(/[0-9]/g, (d) => "ghijklmnop"[d])}`, name: "Two-step clinical", requiresTwoFactor: true, requiredProfession: "PHARMACY" }, select: { id: true } }),
    );
    const p = await person();
    const { registrationId } = await addVerifiedRegistration(ctx.prisma, p.staffId, "PHARMACY");
    expect((await grant(p.id, role.id)).status).toBe(201);
    await revokeRegistration(registrationId);
    expect((await detail(p.id)).mfa).toEqual({ enrolled: false, required: true });
    const browser = new Browser(ctx.app);
    expect((await browser.login(p.username, p.password)).status).toBe(200);
    expect((await browser.get("/api/v1/hr/designations")).body.code).toBe("mfa_enrolment_required");
  });
});

describe("admin:grant (the console command) explains the refusal", () => {
  let ownerPrisma;
  beforeAll(() => {
    ownerPrisma = createPrisma({ url: testDb().ownerUrl, poolMax: 1 });
  });
  afterAll(async () => {
    await ownerPrisma.$disconnect();
  });

  it("refuses doctor without a current registration (AdminGrantRefused), grants it with one", async () => {
    const p = await person();
    const refused = grantRoleByCommand(ownerPrisma, { username: p.username, roleCode: "doctor" });
    await expect(refused).rejects.toBeInstanceOf(AdminGrantRefused);
    await expect(grantRoleByCommand(ownerPrisma, { username: p.username, roleCode: "doctor" })).rejects.toThrow(/needs a current verified MEDICAL registration/);
    await addVerifiedRegistration(ctx.prisma, p.staffId, "MEDICAL");
    expect(await grantRoleByCommand(ownerPrisma, { username: p.username, roleCode: "doctor" })).toMatchObject({ outcome: "granted" });
  });
});
