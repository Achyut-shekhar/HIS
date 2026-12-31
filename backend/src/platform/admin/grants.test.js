// Role grants under /admin/users/:id/grants (spec section 4, Admin): a role
// hospital-wide or for one unit, optionally until a time, once per
// Idempotency-Key; revoking a grant; with separation of duties (D1), nobody
// granting or revoking their own roles (D2) and clinical roles allowed (D12)
// with a current verified registration. The access change applies at once.
// The last IT administrator (D3), the NOTIFY (D5) and the registration rules
// (clinical-grants.test.js) have their own files.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestRole, eventsOf } from "#test/admin-fixtures.js";
import { addVerifiedRegistration, asSystem, createTestContext, createUnit, liveGrantIds, loginAs, setGrantExpiry } from "#test/helpers.js";

const URL = "/api/v1/admin/users";
const DAY = 24 * 60 * 60_000;
const key = () => ({ "Idempotency-Key": randomUUID() });

let ctx;
let admin;
let roleIds;
beforeAll(async () => {
  ctx = await createTestContext();
  admin = await loginAs(ctx, { roles: ["it_admin"] });
  const rows = await ctx.prisma.role.findMany({ select: { id: true, code: true } });
  roleIds = Object.fromEntries(rows.map((r) => [r.code, r.id]));
});
afterAll(async () => {
  await ctx.close();
});

const target = () => loginAs(ctx, { roles: ["cashier"] });
const grant = (who, userId, body, headers = key()) => who.browser.post(`${URL}/${userId}/grants`, body, headers);
const revoke = (who, userId, grantId) => who.browser.post(`${URL}/${userId}/grants/${grantId}/revoke`, {});
const openGrants = (userId) =>
  ctx.prisma.userRole.findMany({ where: { userId, revokedAt: null }, select: { id: true, roleId: true, unitId: true, expiresAt: true } });

describe("POST /admin/users/:id/grants", () => {
  it("grants a role hospital-wide: 201 { grant }, it applies at once, and it is a security event", async () => {
    const who = await target();
    const hrRead = await createTestRole(ctx.prisma, ["hr.staff.read"]);
    expect((await who.browser.get("/api/v1/hr/staff")).status).toBe(403);
    const res = await grant(admin, who.user.id, { roleId: hrRead.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({
      grant: {
        id: expect.any(String),
        role: { id: hrRead.id, code: hrRead.code, name: expect.any(String), requiresTwoFactor: false, clinical: false, requiredProfession: null },
        unit: null,
        expiresAt: null,
        expired: false,
        notInEffect: null,
        revokedAt: null,
        grantedAt: expect.any(String),
        grantedBy: { id: admin.user.id, username: admin.user.username, displayName: `Test ${admin.user.username}` },
      },
    });
    const [row] = await ctx.prisma.$queryRaw`SELECT created_by_id::text AS by FROM user_role WHERE id = ${res.body.grant.id}::uuid`;
    expect(row.by).toBe(admin.user.id);
    // The cashier's next request already has the new role.
    expect((await who.browser.get("/api/v1/hr/staff")).status).toBe(200);
    const events = (await eventsOf(ctx.prisma, who.user.id, new Date(0))).filter((e) => e.kind === "role_granted");
    expect(events).toEqual([
      {
        kind: "role_granted",
        detail: { by: admin.user.id, grant: res.body.grant.id, role: hrRead.id, unit: null },
        sessionId: expect.any(String),
      },
    ]);
    const detail = await admin.browser.get(`${URL}/${who.user.id}`);
    expect(detail.body.user.grants.map((g) => g.role.code).sort()).toEqual(["cashier", hrRead.code].sort());
  });

  it("grants a role for one unit, and the same role for another unit; the same role and unit again is 409 grant_exists", async () => {
    const who = await target();
    const ward = await createUnit(ctx.prisma, { kind: "WARD" });
    const opd = await createUnit(ctx.prisma);
    const first = await grant(admin, who.user.id, { roleId: roleIds.front_office, unitId: ward.id });
    expect(first.status).toBe(201);
    expect(first.body.grant.unit).toEqual({ id: ward.id, code: ward.code, name: `Test unit ${ward.code}` });
    expect((await grant(admin, who.user.id, { roleId: roleIds.front_office, unitId: opd.id })).status).toBe(201);
    expect((await grant(admin, who.user.id, { roleId: roleIds.front_office })).status).toBe(201); // hospital-wide is a third place
    const again = await grant(admin, who.user.id, { roleId: roleIds.front_office, unitId: ward.id });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("grant_exists");
    const twice = await grant(admin, who.user.id, { roleId: roleIds.cashier, expiresAt: new Date(ctx.clock.now().getTime() + DAY).toISOString() });
    expect(twice.body.code).toBe("grant_exists"); // a live grant is revoked first, never quietly changed
    expect(await openGrants(who.user.id)).toHaveLength(4);
  });

  it("an end time: in the future only; once passed, the grant shows expired and the same role can be granted again", async () => {
    const who = await target();
    const until = new Date(ctx.clock.now().getTime() + DAY);
    const res = await grant(admin, who.user.id, { roleId: roleIds.billing_executive, expiresAt: until.toISOString() });
    expect(res.status).toBe(201);
    expect(res.body.grant).toMatchObject({ expiresAt: until.toISOString(), expired: false });
    for (const expiresAt of [new Date(ctx.clock.now().getTime() - 1000).toISOString(), ctx.clock.now().toISOString()]) {
      const past = await grant(admin, who.user.id, { roleId: roleIds.front_office, expiresAt });
      expect(past.status, expiresAt).toBe(422);
      expect(past.body.errors.map((e) => e.field)).toEqual(["expiresAt"]);
    }

    // The grant's end passes without anyone revoking it.
    await setGrantExpiry(res.body.grant.id, new Date(ctx.clock.now().getTime() - 60_000));
    const shown = (await admin.browser.get(`${URL}/${who.user.id}`)).body.user;
    expect(shown.grants.find((g) => g.id === res.body.grant.id)).toMatchObject({ expired: true, revokedAt: null });
    expect(shown.roles.map((r) => r.code)).toEqual(["cashier"]);
    const renewed = await grant(admin, who.user.id, { roleId: roleIds.billing_executive });
    expect(renewed.status).toBe(201);
    const old = await ctx.prisma.userRole.findUniqueOrThrow({ where: { id: res.body.grant.id }, select: { revokedAt: true } });
    expect(old.revokedAt).not.toBeNull();
    const ev = (await eventsOf(ctx.prisma, who.user.id, new Date(0))).filter((e) => e.kind === "role_granted").at(-1);
    expect(ev.detail).toEqual({ by: admin.user.id, grant: renewed.body.grant.id, role: roleIds.billing_executive, unit: null, replaced: res.body.grant.id });
  });

  it("422 for an unknown role, an unknown or inactive unit, a malformed body; 404 for an unknown login", async () => {
    const who = await target();
    const gone = await createUnit(ctx.prisma);
    await asSystem(ctx.prisma, (tx) => tx.unit.update({ where: { id: gone.id }, data: { active: false } }));
    const cases = [
      [{ roleId: randomUUID() }, ["roleId"]],
      [{ roleId: roleIds.front_office, unitId: randomUUID() }, ["unitId"]],
      [{ roleId: roleIds.front_office, unitId: gone.id }, ["unitId"]],
      [{ roleId: randomUUID(), unitId: randomUUID() }, ["roleId", "unitId"]],
      [{ roleId: "front_office" }, ["roleId"]],
      [{ roleId: roleIds.front_office, expiresAt: "tomorrow" }, ["expiresAt"]],
      [{ roleId: roleIds.front_office, note: "x" }, null],
    ];
    for (const [body, fields] of cases) {
      const res = await grant(admin, who.user.id, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      if (fields) expect(res.body.errors.map((e) => e.field), JSON.stringify(body)).toEqual(fields);
    }
    expect((await grant(admin, randomUUID(), { roleId: roleIds.front_office })).status).toBe(404);
    expect(await openGrants(who.user.id)).toHaveLength(1);
  });

  it("clinical roles can be granted with a current registration, and say so (D12); a role that needs two-step login stops the login until it is set up", async () => {
    const who = await target();
    const { staffId } = await ctx.prisma.user.findUniqueOrThrow({ where: { id: who.user.id }, select: { staffId: true } });
    await addVerifiedRegistration(ctx.prisma, staffId, "MEDICAL");
    const doctor = await grant(admin, who.user.id, { roleId: roleIds.doctor });
    expect(doctor.status, JSON.stringify(doctor.body)).toBe(201);
    expect(doctor.body.grant).toMatchObject({ role: { code: "doctor", clinical: true, requiredProfession: "MEDICAL" }, notInEffect: null });
    const twoStep = await createTestRole(ctx.prisma, ["hr.staff.read"], { requiresTwoFactor: true });
    const granted = await grant(admin, who.user.id, { roleId: twoStep.id });
    expect(granted.status).toBe(201);
    expect(granted.body.grant.role.requiresTwoFactor).toBe(true);
    const next = await who.browser.get("/api/v1/hr/designations");
    expect(next.status).toBe(403);
    expect(next.body.code).toBe("mfa_enrolment_required");
    expect((await admin.browser.get(`${URL}/${who.user.id}`)).body.user.mfa).toEqual({ enrolled: false, required: true });
  });

  it("once per Idempotency-Key: a repeat answers the same grant; the key with another login is 422; no key is 400", async () => {
    const who = await target();
    const other = await target();
    const k = key();
    const body = { roleId: roleIds.front_office };
    const first = await grant(admin, who.user.id, body, k);
    const again = await grant(admin, who.user.id, body, k);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body).toEqual(first.body);
    const elsewhere = await grant(admin, other.user.id, body, k);
    expect(elsewhere.status).toBe(422);
    expect(elsewhere.body.code).toBe("idempotency_key_reused");
    const none = await grant(admin, other.user.id, body, {});
    expect(none.status).toBe(400);
    expect(none.body.code).toBe("idempotency_key_required");
    expect(await openGrants(who.user.id)).toHaveLength(2);
    expect(await openGrants(other.user.id)).toHaveLength(1);
  });
});

describe("POST /admin/users/:id/grants/:grantId/revoke", () => {
  it("the grant stops at once and stays on record; a repeat changes nothing; another login's grant is 404", async () => {
    const who = await target();
    const hrRead = await createTestRole(ctx.prisma, ["hr.staff.read"]);
    const given = await grant(admin, who.user.id, { roleId: hrRead.id });
    expect((await who.browser.get("/api/v1/hr/staff")).status).toBe(200);
    const res = await revoke(admin, who.user.id, given.body.grant.id);
    expect(res.status).toBe(200);
    expect(res.body.grant).toMatchObject({ id: given.body.grant.id, role: { code: hrRead.code }, revokedAt: expect.any(String) });
    expect((await who.browser.get("/api/v1/hr/staff")).status).toBe(403);
    expect(await ctx.prisma.userRole.count({ where: { id: given.body.grant.id } })).toBe(1);
    const repeat = await revoke(admin, who.user.id, given.body.grant.id);
    expect(repeat.status).toBe(200);
    expect(repeat.body.grant.revokedAt).toBe(res.body.grant.revokedAt);
    const revoked = (await eventsOf(ctx.prisma, who.user.id, new Date(0))).filter((e) => e.kind === "role_revoked");
    expect(revoked.map((e) => e.detail)).toEqual([{ by: admin.user.id, grant: given.body.grant.id, role: hrRead.id, unit: null }]);

    const other = await target();
    const [theirs] = await liveGrantIds(ctx.prisma, other.user.id);
    expect((await revoke(admin, who.user.id, theirs)).status).toBe(404);
    expect((await revoke(admin, who.user.id, randomUUID())).status).toBe(404);
    expect((await revoke(admin, who.user.id, "nope")).status).toBe(422);
    expect(await liveGrantIds(ctx.prisma, other.user.id)).toEqual([theirs]);
  });
});

describe("D1: who may grant", () => {
  it("HR, and a login administrator without platform.roles.manage, may not grant or revoke", async () => {
    const who = await target();
    const [cashierGrant] = await liveGrantIds(ctx.prisma, who.user.id);
    const hr = await loginAs(ctx, { roles: ["hr_manager"] });
    const role = await createTestRole(ctx.prisma, ["platform.users.read", "platform.users.manage"]);
    const loginsOnly = await loginAs(ctx, { roles: [role.code] });
    for (const actor of [hr, loginsOnly]) {
      const g = await grant(actor, who.user.id, { roleId: roleIds.front_office });
      expect(g.status).toBe(403);
      expect(g.body.code).toBe("forbidden");
      expect((await revoke(actor, who.user.id, cashierGrant)).status).toBe(403);
    }
    expect(await liveGrantIds(ctx.prisma, who.user.id)).toEqual([cashierGrant]);
  });

  it("no login both keeps staff records and gives out access: 409 separation_of_duties, either way round, for any unit", async () => {
    const staffRecords = await createTestRole(ctx.prisma, ["hr.staff.manage"]);
    const logins = await createTestRole(ctx.prisma, ["platform.users.manage"]);
    const roles = await createTestRole(ctx.prisma, ["platform.roles.manage"]);
    const unit = await createUnit(ctx.prisma);
    const refused = async (userId, body) => {
      const res = await grant(admin, userId, body);
      expect(res.status, JSON.stringify(body)).toBe(409);
      expect(res.body.code).toBe("separation_of_duties");
    };

    // Another IT administrator cannot be made HR (who could then invent an employee and give them a login).
    const otherAdmin = await loginAs(ctx, { roles: ["it_admin"] });
    await refused(otherAdmin.user.id, { roleId: roleIds.hr_executive });
    await refused(otherAdmin.user.id, { roleId: staffRecords.id, unitId: unit.id });
    // Nor HR an administrator of logins or roles.
    const hr = await loginAs(ctx, { roles: ["hr_executive"] });
    for (const roleId of [roleIds.it_admin, logins.id, roles.id]) await refused(hr.user.id, { roleId });
    const unitHr = await target();
    expect((await grant(admin, unitHr.user.id, { roleId: staffRecords.id, unitId: unit.id })).status).toBe(201);
    await refused(unitHr.user.id, { roleId: logins.id });

    for (const [who, codes] of [
      [otherAdmin, ["it_admin"]],
      [hr, ["hr_executive"]],
    ]) {
      const open = await openGrants(who.user.id);
      expect(open.map((g) => g.roleId)).toEqual(codes.map((c) => roleIds[c]));
    }
    // Refused before anything is sent for approval (hr_executive and it_admin need a second IT administrator).
    expect(await ctx.prisma.privilegedAccessRequest.count({ where: { targetUserId: { in: [otherAdmin.user.id, hr.user.id] } } })).toBe(0);

    // A revoked grant does not count.
    const [staffGrant] = (await openGrants(unitHr.user.id)).filter((g) => g.roleId === staffRecords.id);
    expect((await revoke(admin, unitHr.user.id, staffGrant.id)).status).toBe(200);
    expect((await grant(admin, unitHr.user.id, { roleId: logins.id })).status).toBe(201);
  });
});

describe("D2: nobody grants or revokes their own roles", () => {
  it("403 self_change_forbidden for a grant and a revoke on your own login; nothing changes", async () => {
    const me = await loginAs(ctx, { roles: ["it_admin"] });
    const [mine] = await liveGrantIds(ctx.prisma, me.user.id);
    for (const body of [{ roleId: roleIds.front_office }, { roleId: roleIds.doctor, unitId: (await createUnit(ctx.prisma)).id }]) {
      const res = await grant(me, me.user.id, body);
      expect(res.status, JSON.stringify(body)).toBe(403);
      expect(res.body.code).toBe("self_change_forbidden");
    }
    const res = await revoke(me, me.user.id, mine);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("self_change_forbidden");
    expect(await liveGrantIds(ctx.prisma, me.user.id)).toEqual([mine]);
    expect((await eventsOf(ctx.prisma, me.user.id, new Date(0))).filter((e) => e.kind.startsWith("role_"))).toEqual([]);
  });
});
