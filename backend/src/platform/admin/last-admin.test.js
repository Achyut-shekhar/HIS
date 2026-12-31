// D3, the last IT administrator: the last login that can administer logins
// (HUMAN, ACTIVE, with a password, staff ACTIVE or NOTICE, access not ended,
// a live hospital-wide it_admin grant) cannot be disabled, have that grant
// revoked, have its two-step login reset, or have its staff record
// suspended. The count and the change run under the platform.admins named
// lock, so two administrators disabling each other at the same moment
// leaves exactly one of them.
//
// The actors here hold the admin permissions through a test role, without
// being IT administrators themselves, so the target is the only one.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createNonHumanLogin, createTestRole, grantAsSystem, keepOnlyAdmins } from "#test/admin-fixtures.js";
import { createStaffUser, createTestContext, createUnit, liveGrantIds, loginAs, ownerClient, ownerExec, setGrantExpiry } from "#test/helpers.js";

const URL = "/api/v1/admin/users";
const act = (who, id, path, body = {}) => who.browser.post(`${URL}/${id}/${path}`, body);

let ctx;
let manager; // platform.users.read/manage and platform.roles.manage, not an IT administrator
let hr;
let itAdminRole;
beforeAll(async () => {
  ctx = await createTestContext();
  const role = await createTestRole(ctx.prisma, ["platform.users.read", "platform.users.manage", "platform.roles.manage"]);
  manager = await loginAs(ctx, { roles: [role.code] });
  hr = await loginAs(ctx, { roles: ["hr_manager"] });
  itAdminRole = await ctx.prisma.role.findUniqueOrThrow({ where: { code: "it_admin" }, select: { id: true } });
});
afterAll(async () => {
  await ctx.close();
});

/** An IT administrator (not logged in), made the only one in the hospital unless `alongside` names others to keep. */
async function lastAdmin(alongside = []) {
  const u = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
  await keepOnlyAdmins([u.id, ...alongside]);
  return u;
}

async function adminGrant(userId) {
  const [g] = await ctx.prisma.userRole.findMany({ where: { userId, revokedAt: null, unitId: null, role: { code: "it_admin" } }, select: { id: true } });
  return g.id;
}

async function staffOf(userId) {
  const [row] = await ctx.prisma.$queryRaw`SELECT s.id::text AS id, s.version FROM app_user u JOIN staff s ON s.id = u.staff_id WHERE u.id = ${userId}::uuid`;
  return row;
}

const userState = (id) => ctx.prisma.user.findUniqueOrThrow({ where: { id }, select: { status: true, version: true, tokenVersion: true } });

/** Waits until `n` transactions of the test database wait for a lock (pg_locks, not granted): true, or false after `ms`. */
async function waitForLockWaits(client, n, ms = 2000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const { rows } = await client.query(
      "SELECT count(DISTINCT pid)::int AS n FROM pg_locks WHERE NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())",
    );
    if (rows[0].n >= n) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe("D3: the last IT administrator is protected", () => {
  it("disable: 409 last_admin and nothing changes; with a second administrator (staff on NOTICE counts) it is allowed", async () => {
    const last = await lastAdmin();
    const before = await userState(last.id);
    const res = await act(manager, last.id, "disable", { reason: "OTHER" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("last_admin");
    expect(await userState(last.id)).toEqual(before);
    expect(await ctx.prisma.securityEvent.count({ where: { userId: last.id, kind: "user_disabled" } })).toBe(0);

    const second = await createStaffUser(ctx.prisma, { roles: ["it_admin"], staffStatus: "NOTICE" });
    expect((await act(manager, last.id, "disable", { reason: "OTHER" })).status).toBe(200);
    // Now the second one is the last.
    const again = await act(manager, second.id, "disable", { reason: "OTHER" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("last_admin");
  });

  it("only a login that can really administer counts as another administrator", async () => {
    const unit = await createUnit(ctx.prisma);
    const almost = {
      disabled: await createStaffUser(ctx.prisma, { roles: ["it_admin"], userStatus: "DISABLED" }),
      locked: await createStaffUser(ctx.prisma, { roles: ["it_admin"], userStatus: "LOCKED" }),
      suspended: await createStaffUser(ctx.prisma, { roles: ["it_admin"], staffStatus: "SUSPENDED" }),
      accessEnded: await createStaffUser(ctx.prisma, { roles: ["it_admin"], accessEndsAt: new Date(ctx.clock.now().getTime() - 60_000) }),
      noPassword: await createStaffUser(ctx.prisma, { roles: ["it_admin"] }),
      expiredGrant: await createStaffUser(ctx.prisma, { roles: ["it_admin"] }),
      unitOnly: await createStaffUser(ctx.prisma, { roles: ["it_admin"], unitId: unit.id }),
    };
    await ownerExec("UPDATE app_user SET password_hash = NULL WHERE id = $1", [almost.noPassword.id]);
    await setGrantExpiry(await liveGrantIds(ctx.prisma, almost.expiredGrant.id), new Date(ctx.clock.now().getTime() - 60_000));
    const service = await createNonHumanLogin("SERVICE");
    const serviceGrant = await grantAsSystem(ctx.prisma, service.id, itAdminRole.id).catch(() => null); // the database may refuse it outright
    const last = await lastAdmin([...Object.values(almost).map((u) => u.id), service.id]);

    const res = await act(manager, last.id, "disable", { reason: "OTHER" });
    expect(res.status, `serviceGrant ${serviceGrant ? "made" : "refused"}`).toBe(409);
    expect(res.body.code).toBe("last_admin");
  });

  it("an administrator whose grant ends does not count as another: they cannot remove the last permanent one, who can remove them", async () => {
    const inAWeek = new Date(ctx.clock.now().getTime() + 7 * 24 * 60 * 60_000);
    const permanent = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const temporary = await loginAs(ctx, { roles: ["it_admin"] });
    await keepOnlyAdmins([permanent.id, temporary.user.id]);
    await setGrantExpiry(await adminGrant(temporary.user.id), inAWeek);

    for (const res of [
      await act(temporary, permanent.id, "disable", { reason: "OTHER" }),
      await act(temporary, permanent.id, `grants/${await adminGrant(permanent.id)}/revoke`),
      await act(manager, permanent.id, "disable", { reason: "OTHER" }),
    ]) {
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.code).toBe("last_admin");
    }
    expect((await userState(permanent.id)).status).toBe("ACTIVE");
    expect((await act(manager, temporary.user.id, "disable", { reason: "OTHER" })).status).toBe(200);

    // A temporary administrator who is the only one left is still protected.
    const alone = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    await keepOnlyAdmins([alone.id]);
    await setGrantExpiry(await adminGrant(alone.id), inAWeek);
    expect((await act(manager, alone.id, "disable", { reason: "OTHER" })).body.code).toBe("last_admin");
  });

  it("revoke: the last administrator's hospital-wide it_admin grant stays (409); their other grants can go", async () => {
    const unit = await createUnit(ctx.prisma);
    const last = await lastAdmin();
    const unitGrant = await grantAsSystem(ctx.prisma, last.id, itAdminRole.id, { unitId: unit.id });
    const cashier = await ctx.prisma.role.findUniqueOrThrow({ where: { code: "cashier" }, select: { id: true } });
    const cashierGrant = await grantAsSystem(ctx.prisma, last.id, cashier.id);
    const grant = await adminGrant(last.id);
    const res = await act(manager, last.id, `grants/${grant}/revoke`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("last_admin");
    expect(await liveGrantIds(ctx.prisma, last.id)).toContain(grant);
    expect((await act(manager, last.id, `grants/${unitGrant}/revoke`)).status).toBe(200);
    expect((await act(manager, last.id, `grants/${cashierGrant}/revoke`)).status).toBe(200);
    // With another administrator it can go too.
    await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    expect((await act(manager, last.id, `grants/${grant}/revoke`)).status).toBe(200);
  });

  it("reset-mfa: 409 for the last administrator, whose two-step login stays set up", async () => {
    const last = await lastAdmin();
    const res = await act(manager, last.id, "reset-mfa");
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("last_admin");
    const mfa = await ctx.prisma.userMfa.findUniqueOrThrow({ where: { userId: last.id }, select: { enabledAt: true } });
    expect(mfa.enabledAt).not.toBeNull();
    await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const req = await act(manager, last.id, "reset-mfa");
    expect(req.status).toBe(202);
    expect(req.body.approval).toMatchObject({ id: expect.any(String), status: "PENDING" });
  });

  it("HR suspending the last administrator's staff record: 409; NOTICE and a name change are fine", async () => {
    const last = await lastAdmin();
    const staffUrl = `/api/v1/hr/staff/${(await staffOf(last.id)).id}`;
    const patch = async (body) => hr.browser.patch(staffUrl, { ...body, version: (await staffOf(last.id)).version });
    const res = await patch({ status: "SUSPENDED" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("last_admin");
    expect((await patch({ status: "NOTICE" })).status).toBe(200);
    expect((await patch({ fullName: "Renamed Person" })).status).toBe(200);
    const stillNotice = await patch({ status: "SUSPENDED" });
    expect(stillNotice.body.code).toBe("last_admin");
    await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const ok = await patch({ status: "SUSPENDED" });
    expect(ok.status).toBe(200);
    expect(ok.body.staff.status).toBe("SUSPENDED");
  });

  it("each of these waits for the platform.admins named lock", async () => {
    const last = await lastAdmin();
    const second = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    const owner = await ownerClient();
    try {
      for (const [name, send] of [
        ["disable", () => act(manager, second.id, "disable", { reason: "OTHER" })],
        ["reset-mfa", () => act(manager, last.id, "reset-mfa")],
        ["revoke", async () => act(manager, last.id, `grants/${await adminGrant(last.id)}/revoke`)],
        ["staff status", async () => hr.browser.patch(`/api/v1/hr/staff/${(await staffOf(last.id)).id}`, { status: "NOTICE", version: (await staffOf(last.id)).version })],
      ]) {
        await owner.query("BEGIN");
        await owner.query("SELECT pg_advisory_xact_lock(hashtextextended('platform.admins', 0))");
        let pending;
        let waited;
        try {
          pending = send();
          waited = await waitForLockWaits(owner, 1);
        } finally {
          await owner.query("ROLLBACK");
        }
        const res = await pending;
        expect(waited, `${name} waited for platform.admins`).toBe(true);
        expect(res.status, `${name}: ${JSON.stringify(res.body)}`).toBe(name === "disable" || name === "staff status" ? 200 : 409);
        if (res.status === 409) expect(res.body.code).toBe("last_admin");
      }
    } finally {
      await owner.end();
    }
  });

  it("two administrators disabling each other at the same moment: exactly one succeeds", async () => {
    const a = await loginAs(ctx, { roles: ["it_admin"] });
    const b = await loginAs(ctx, { roles: ["it_admin"] });
    await keepOnlyAdmins([a.user.id, b.user.id]);
    expect((await a.browser.get(`${URL}/${b.user.id}`)).status).toBe(200);
    expect((await b.browser.get(`${URL}/${a.user.id}`)).status).toBe(200);
    // Both changes are held just before they write their security event, after
    // counting the administrators, so without one lock around the count and the
    // change both would count the other as still there.
    const owner = await ownerClient();
    let pending;
    let waited;
    try {
      await owner.query("BEGIN");
      await owner.query("LOCK TABLE security_event IN SHARE MODE");
      try {
        pending = [act(a, b.user.id, "disable", { reason: "OTHER" }), act(b, a.user.id, "disable", { reason: "OTHER" })];
        waited = await waitForLockWaits(owner, 2);
      } finally {
        await owner.query("ROLLBACK");
      }
    } finally {
      await owner.end();
    }
    const [toB, toA] = await Promise.all(pending);
    expect(waited, "both changes reached the held table at once").toBe(true);
    expect([toB.status, toA.status].sort()).toEqual([200, 409]);
    expect([toB, toA].find((r) => r.status === 409).body.code).toBe("last_admin");
    const states = await ctx.prisma.user.findMany({ where: { id: { in: [a.user.id, b.user.id] } }, select: { status: true } });
    expect(states.map((s) => s.status).sort()).toEqual(["ACTIVE", "DISABLED"]);
    const disabledEvents = await ctx.prisma.securityEvent.count({ where: { userId: { in: [a.user.id, b.user.id] }, kind: "user_disabled" } });
    expect(disabledEvents).toBe(1);
  });

  it("an unknown login is still 404, and D2 still comes first", async () => {
    const last = await lastAdmin();
    expect((await act(manager, randomUUID(), "disable", { reason: "OTHER" })).status).toBe(404);
    // The last administrator, logged in, acting on themself: self_change_forbidden, not last_admin.
    const me = await loginAs(ctx, { roles: ["it_admin"] });
    await keepOnlyAdmins([me.user.id]);
    const res = await act(me, me.user.id, "disable", { reason: "OTHER" });
    expect(res.body.code).toBe("self_change_forbidden");
    expect((await userState(last.id)).status).toBe("ACTIVE");
  });
});
