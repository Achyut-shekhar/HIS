// D5, access changes apply at once: every write that changes what a user may
// do (login status, grants, password reset, two-step reset, ending sessions,
// the staff status, the staff name: a professional registration counts only
// under the name it was entered with) sends NOTIFY his_auth 'u:<user id>' in its transaction,
// proved here with a real LISTEN; ending one session sends 's:<session id>'.
// A refused or empty change sends nothing. And the effect: another API
// process, with the user's session cached, applies the change on the user's
// very next request.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStaffRecord, createTestRole, grantAsSystem, keepOnlyAdmins, listenAuth } from "#test/admin-fixtures.js";
import { Browser, createStaffUser, createTestContext, liveGrantIds, loginAs, resetLoginLimits } from "#test/helpers.js";

const URL = "/api/v1/admin/users";
const key = () => ({ "Idempotency-Key": randomUUID() });

let ctx;
let admin;
let hr;
let listener;
let roleIds;
beforeAll(async () => {
  ctx = await createTestContext();
  admin = await loginAs(ctx, { roles: ["it_admin"] });
  hr = await loginAs(ctx, { roles: ["hr_manager"] });
  listener = await listenAuth();
  const rows = await ctx.prisma.role.findMany({ select: { id: true, code: true } });
  roleIds = Object.fromEntries(rows.map((r) => [r.code, r.id]));
});
afterAll(async () => {
  await listener?.close();
  await ctx?.close();
});

const act = (who, id, path, body = {}) => who.browser.post(`${URL}/${id}/${path}`, body);
const staffOf = async (userId) =>
  (await ctx.prisma.$queryRaw`SELECT s.id::text AS id, s.version FROM app_user u JOIN staff s ON s.id = u.staff_id WHERE u.id = ${userId}::uuid`)[0];

/** Runs `send` and resolves to the notifications that arrived during it (and a flush after it), and its response. */
async function heard(send) {
  const from = listener.payloads.length;
  const res = await send();
  await listener.flush();
  return { res, payloads: listener.payloads.slice(from) };
}

describe("D5: NOTIFY his_auth for every access change", () => {
  it("each login action and each grant change sends u:<user id> once it commits", async () => {
    await resetLoginLimits(ctx.prisma);
    const who = await createStaffUser(ctx.prisma, { roles: ["cashier"] });
    const u = `u:${who.id}`;
    const steps = [
      ["reset-password", () => act(admin, who.id, "reset-password")],
      ["end-sessions", () => act(admin, who.id, "end-sessions")],
      ["unlock", () => act(admin, who.id, "unlock")],
      ["reset-mfa", () => act(admin, who.id, "reset-mfa")],
      ["disable", () => act(admin, who.id, "disable", { reason: "OTHER" })],
      ["enable", () => act(admin, who.id, "enable")],
      ["grant", () => admin.browser.post(`${URL}/${who.id}/grants`, { roleId: roleIds.front_office }, key())],
      [
        "revoke",
        async () => {
          const grant = await ctx.prisma.userRole.findFirstOrThrow({ where: { userId: who.id, revokedAt: null, roleId: roleIds.front_office }, select: { id: true } });
          return act(admin, who.id, `grants/${grant.id}/revoke`);
        },
      ],
    ];
    for (const [name, send] of steps) {
      const { res, payloads } = await heard(send);
      expect(res.status, `${name}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
      expect(payloads, name).toContain(u);
    }
  });

  it("ending one session sends s:<session id> (the other sessions stay)", async () => {
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const [{ id: session }] = await ctx.prisma.$queryRaw`SELECT id::text AS id FROM session WHERE user_id = ${who.user.id}::uuid`;
    const { res, payloads } = await heard(() => act(admin, who.user.id, `sessions/${session}/end`));
    expect(res.status).toBe(200);
    expect(payloads).toContain(`s:${session}`);
    expect(payloads).not.toContain(`u:${who.user.id}`);
  });

  it("HR changing a staff status or name sends u:<the login's id>; a designation change, or a record without a login, sends nothing", async () => {
    const who = await createStaffUser(ctx.prisma, { roles: ["cashier"] });
    const staff = await staffOf(who.id);
    const url = `/api/v1/hr/staff/${staff.id}`;
    const status = await heard(() => hr.browser.patch(url, { status: "SUSPENDED", version: staff.version }));
    expect(status.res.status).toBe(200);
    expect(status.payloads).toContain(`u:${who.id}`);
    const name = await heard(async () => hr.browser.patch(url, { fullName: "Another Name", version: (await staffOf(who.id)).version }));
    expect(name.res.status).toBe(200);
    expect(name.payloads).toContain(`u:${who.id}`);
    const designation = await ctx.prisma.designation.findUniqueOrThrow({ where: { code: "CASHIER" }, select: { id: true } });
    const moved = await heard(async () => hr.browser.patch(url, { designationId: designation.id, version: (await staffOf(who.id)).version }));
    expect(moved.res.status, JSON.stringify(moved.res.body)).toBe(200);
    expect(moved.payloads).not.toContain(`u:${who.id}`);
    const loose = await createStaffRecord(ctx.prisma);
    const [{ version }] = await ctx.prisma.staff.findMany({ where: { id: loose.id }, select: { version: true } });
    const noLogin = await heard(() => hr.browser.patch(`/api/v1/hr/staff/${loose.id}`, { status: "NOTICE", fullName: "Loose Renamed", version }));
    expect(noLogin.res.status).toBe(200);
    expect(noLogin.payloads.filter((p) => p.startsWith("u:"))).toEqual([]);
  });

  it("a refused change or one that changes nothing sends nothing", async () => {
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const u = `u:${who.user.id}`;
    const [grant] = await liveGrantIds(ctx.prisma, who.user.id);
    const refusals = [
      ["self", () => act(who, who.user.id, "end-sessions")], // 403 (who has no permission at all)
      ["self-change", () => act(admin, admin.user.id, "end-sessions")],
      ["grant_exists", () => admin.browser.post(`${URL}/${who.user.id}/grants`, { roleId: roleIds.cashier }, key())],
      ["unknown role", () => admin.browser.post(`${URL}/${who.user.id}/grants`, { roleId: randomUUID() }, key())],
      ["enable an active login", () => act(admin, who.user.id, "enable")],
    ];
    for (const [name, send] of refusals) {
      const { payloads } = await heard(send);
      expect(payloads, name).not.toContain(u);
      expect(payloads, name).not.toContain(`u:${admin.user.id}`);
    }
    expect((await act(admin, who.user.id, `grants/${grant}/revoke`)).status).toBe(200);
    const again = await heard(() => act(admin, who.user.id, `grants/${grant}/revoke`));
    expect(again.res.status).toBe(200);
    expect(again.payloads, "revoke a revoked grant").not.toContain(u);
    await act(admin, who.user.id, "disable", { reason: "OTHER" });
    const twice = await heard(() => act(admin, who.user.id, "disable", { reason: "OTHER" }));
    expect(twice.payloads, "disable a disabled login").not.toContain(u);

    // The last administrator's staff record: 409 last_admin, rolled back, nothing announced.
    const last = await createStaffUser(ctx.prisma, { roles: ["it_admin"] });
    await keepOnlyAdmins([last.id]);
    try {
      const staff = await staffOf(last.id);
      const suspended = await heard(() => hr.browser.patch(`/api/v1/hr/staff/${staff.id}`, { status: "SUSPENDED", version: staff.version }));
      expect(suspended.res.body.code).toBe("last_admin");
      expect(suspended.payloads).not.toContain(`u:${last.id}`);
    } finally {
      await grantAsSystem(ctx.prisma, admin.user.id, roleIds.it_admin); // this file's administrator again
    }
  });
});

describe("D5: another API process applies the change on the next request", () => {
  let other; // a second app on the same database, listening, like a second API process

  beforeAll(async () => {
    other = await createTestContext();
    await other.auth.startListener().ready;
  });
  afterAll(async () => {
    await other?.close();
  });

  /** A cashier logged in on the other process, with their session checked (and cached) there. */
  async function cashierElsewhere() {
    const user = await createStaffUser(ctx.prisma, { roles: ["cashier"] });
    const browser = new Browser(other.app);
    expect((await browser.login(user.username, user.password)).status).toBe(200);
    expect((await browser.get("/api/v1/hr/staff")).status).toBe(403);
    return { user, browser };
  }

  /** Waits up to `ms` for `check` to resolve true; resolves whether it did. */
  async function soon(check, ms = 2000) {
    const deadline = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > deadline) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
    return true;
  }

  it("a grant made here is in force there at once, and so is its revoke", async () => {
    const who = await cashierElsewhere();
    const hrRead = await createTestRole(ctx.prisma, ["hr.staff.read"]);
    const res = await admin.browser.post(`${URL}/${who.user.id}/grants`, { roleId: hrRead.id }, key());
    expect(res.status).toBe(201);
    expect(await listener.waitFor(`u:${who.user.id}`)).toBe(true);
    expect(await soon(async () => (await who.browser.get("/api/v1/hr/staff")).status === 200)).toBe(true);
    const from = listener.payloads.length;
    expect((await act(admin, who.user.id, `grants/${res.body.grant.id}/revoke`)).status).toBe(200);
    expect(await soon(async () => listener.payloads.slice(from).includes(`u:${who.user.id}`))).toBe(true);
    expect(await soon(async () => (await who.browser.get("/api/v1/hr/staff")).status === 403)).toBe(true);
  });

  it("a login disabled here is refused there at once", async () => {
    const who = await cashierElsewhere();
    expect((await who.browser.get("/api/v1/auth/me")).status).toBe(200);
    expect((await act(admin, who.user.id, "disable", { reason: "OTHER" })).status).toBe(200);
    expect(await soon(async () => (await who.browser.get("/api/v1/auth/me")).status === 401)).toBe(true);
  });

  it("a doctor renamed here loses the clinical role there on the next request (the registration was entered under the old name)", async () => {
    const doctor = await createStaffUser(ctx.prisma, { roles: ["doctor"] });
    const browser = new Browser(other.app);
    expect((await browser.login(doctor.username, doctor.password)).status).toBe(200);
    const permissions = async () => (await browser.get("/api/v1/auth/me")).body.permissions.map((p) => p.code);
    expect(await permissions()).toEqual([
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
    ]); // and cached there
    const staff = await staffOf(doctor.id);
    const from = listener.payloads.length;
    const fullName = (await ctx.prisma.staff.findUniqueOrThrow({ where: { id: staff.id }, select: { fullName: true } })).fullName;
    expect((await hr.browser.patch(`/api/v1/hr/staff/${staff.id}`, { fullName: `${fullName} Kumar`, version: staff.version })).status).toBe(200);
    expect(await soon(async () => listener.payloads.slice(from).includes(`u:${doctor.id}`))).toBe(true);
    expect(await soon(async () => (await permissions()).length === 0)).toBe(true);
    expect((await browser.get("/api/v1/auth/me")).status).toBe(200); // the login itself still works
  });

  it("a staff record suspended here stops the login there at once", async () => {
    const who = await cashierElsewhere();
    expect((await who.browser.get("/api/v1/auth/me")).status).toBe(200);
    const staff = await staffOf(who.user.id);
    expect((await hr.browser.patch(`/api/v1/hr/staff/${staff.id}`, { status: "SUSPENDED", version: staff.version })).status).toBe(200);
    expect(await soon(async () => (await who.browser.get("/api/v1/auth/me")).status === 401)).toBe(true);
  });
});

describe("a staff record that loses access ends the login's sessions", () => {
  const tokenVersionOf = async (id) => (await ctx.prisma.user.findUniqueOrThrow({ where: { id }, select: { tokenVersion: true } })).tokenVersion;
  const liveSessions = (userId) => ctx.prisma.session.count({ where: { userId, revokedAt: null } });

  it("suspended then restored: the sessions from before stay ended; the person logs in again", async () => {
    await resetLoginLimits(ctx.prisma);
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const before = await tokenVersionOf(who.user.id);
    const staff = await staffOf(who.user.id);
    const suspended = await heard(() => hr.browser.patch(`/api/v1/hr/staff/${staff.id}`, { status: "SUSPENDED", version: staff.version }));
    expect(suspended.res.status, JSON.stringify(suspended.res.body)).toBe(200);
    expect(suspended.payloads).toContain(`u:${who.user.id}`);
    expect(await tokenVersionOf(who.user.id)).toBe(before + 1);
    expect(await liveSessions(who.user.id)).toBe(0);
    const [ended] = await ctx.prisma.session.findMany({ where: { userId: who.user.id }, select: { revokedReason: true } });
    expect(ended.revokedReason).toBe("staff_status");

    const restored = await hr.browser.patch(`/api/v1/hr/staff/${staff.id}`, { status: "ACTIVE", version: staff.version + 1 });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect((await who.browser.get("/api/v1/auth/me")).status).toBe(401);
    expect((await new Browser(ctx.app).login(who.user.username, who.user.password)).status).toBe(200);
  });

  it("NOTICE, a move back to ACTIVE and a name change leave the sessions alone", async () => {
    const who = await loginAs(ctx, { roles: ["cashier"] });
    const before = await tokenVersionOf(who.user.id);
    const staff = await staffOf(who.user.id);
    const url = `/api/v1/hr/staff/${staff.id}`;
    expect((await hr.browser.patch(url, { status: "NOTICE", version: staff.version })).status).toBe(200);
    expect((await hr.browser.patch(url, { status: "ACTIVE", version: staff.version + 1 })).status).toBe(200);
    expect((await hr.browser.patch(url, { fullName: "Renamed Person", version: staff.version + 2 })).status).toBe(200);
    expect(await tokenVersionOf(who.user.id)).toBe(before);
    expect(await liveSessions(who.user.id)).toBe(1);
    expect((await who.browser.get("/api/v1/auth/me")).status).toBe(200);
  });
});
