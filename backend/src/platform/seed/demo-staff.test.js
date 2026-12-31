// Demo logins: created once, kept on a re-run, replaced (ending their sessions)
// only when asked, and never taken over from an unrelated account. A shared
// password (DEMO_PASSWORD) is checked against the rule for a new password
// before anything is read, set on the logins created or reset (each its own
// argon2id hash), and never returned.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@his/shared/contracts/auth";
import { addVerifiedRegistration, Browser, createStaffUser, createTestContext, liveGrantIds, ownerExec, setGrantExpiry, testDb } from "#test/helpers.js";
import { verifyPassword } from "../auth/passwords.js";
import { AUTH_CHANNEL } from "../auth/session-cache.js";
import { createPrisma } from "../db/client.js";
import { SYSTEM_USER_ID, withTx } from "../db/tx.js";
import { SEED_DESIGNATIONS } from "./platform-seed.js";
import {
  DEMO_DEPARTMENTS,
  DEMO_DESIGNATIONS,
  DEMO_PASSWORD_ENV,
  DEMO_PASSWORD_RESET,
  DEMO_STAFF,
  demoPasswordFrom,
  grantDemoClinicalRoles,
  newDemoPassword,
  seedDemoStaff,
  setDemoPasswords,
} from "./demo-staff.js";

let ctx;
// The owner, for fixtures the app role may not write (renaming or unlinking a login).
let ownerPrisma;

beforeAll(async () => {
  ctx = await createTestContext();
  ownerPrisma = createPrisma({ url: testDb().ownerUrl, poolMax: 1 });
});

afterAll(async () => {
  await ctx.close();
  await ownerPrisma.$disconnect();
});

/** Sets a login's username or staff link, as the owner. */
const ownerSetUser = (id, column, value) => ownerExec(`UPDATE app_user SET ${column} = $2 WHERE id = $1`, [id, value]);

const byUser = (report) => Object.fromEntries(report.map((r) => [r.username, r]));
const DEMO_USERNAMES = DEMO_STAFF.map((s) => s.username);
/** The clinical roles (role.required_profession): granted only after a verified registration. */
const CLINICAL = new Map([["doctor", "MEDICAL"], ["opd_nurse", "NURSING"], ["pharmacist", "PHARMACY"], ["pathologist", "MEDICAL"], ["radiologist", "MEDICAL"]]);

// Test values are made at run time: never a fixed, real-looking password in the source.
const sharedPassword = () => `${newDemoPassword()}-${newDemoPassword()}`;
const tooShort = () => newDemoPassword().slice(0, PASSWORD_MIN_LENGTH - 1);
const BAD_PASSWORDS = [["too short", tooShort], ["empty", () => ""], ["too long", () => "x".repeat(PASSWORD_MAX_LENGTH + 1)]];

/** A client on `tx` whose $transaction runs its callback inline, in `tx` (so seedDemoStaff's withTx nests and rolls back with it). */
function inline(tx) {
  const client = new Proxy(tx, {
    get(target, prop) {
      if (prop === "$transaction") return (fn) => fn(client);
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return client;
}

/** The client, recording every property read from it. */
function recording(client) {
  const used = [];
  const proxy = new Proxy(client, {
    get(target, prop) {
      if (typeof prop === "string") used.push(prop);
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { proxy, used };
}

/** username -> { id, passwordHash, tokenVersion, mustChangePassword, staff employeeNo, hospital-wide role codes } */
async function demoLogins() {
  const users = await ctx.prisma.user.findMany({
    where: { username: { in: DEMO_STAFF.map((s) => s.username) } },
    select: {
      id: true,
      username: true,
      passwordHash: true,
      tokenVersion: true,
      mustChangePassword: true,
      staff: { select: { employeeNo: true, designation: { select: { code: true } }, department: { select: { code: true } } } },
      userRoles: { where: { revokedAt: null }, select: { unitId: true, role: { select: { code: true } } } },
    },
  });
  return Object.fromEntries(users.map((u) => [u.username, u]));
}

async function loginOk(username, password) {
  const browser = new Browser(ctx.app);
  const res = await browser.login(username, password);
  return { ok: res.status === 200, browser };
}

describe("seedDemoStaff", () => {
  const first = {};

  it("creates the eighteen demo logins, each with its role hospital-wide (a clinical one waits for its registration) and a one-time random password", async () => {
    const report = await seedDemoStaff(ctx.prisma);
    expect(report.map((r) => r.username)).toEqual([
      "kavita.rawat", "rohit.bisht", "anil.joshi", "neha.negi", "amit.thapa", "sunita.pant", "meenakshi.dobhal", "vikas.chauhan", "pooja.bhatt", "sarita.uniyal", "manoj.rautela",
      "suresh.kunwar", "kiran.mamgain", "shalini.raturi", "mahesh.dangwal", "lalit.badoni", "hemant.pundir", "ritu.kothiyal",
    ]);
    expect(report.map((r) => r.role)).toEqual([
      "front_office", "cashier", "doctor", "pharmacist", "billing_executive", "billing_head", "hr_manager", "it_admin", "hr_executive", "opd_nurse", "admission_desk",
      "phlebotomist", "lab_technician", "pathologist", "medical_superintendent", "radiology_desk", "radiographer", "radiologist",
    ]);
    for (const r of report) {
      expect(r.outcome, r.username).toBe("created");
      expect(r.password, r.username).toMatch(/^[A-Za-z0-9_-]{20}$/);
      first[r.username] = r.password;
    }
    expect(new Set(report.map((r) => r.password)).size).toBe(DEMO_STAFF.length);

    const db = await demoLogins();
    for (const s of DEMO_STAFF) {
      const u = db[s.username];
      expect(u.mustChangePassword, s.username).toBe(false);
      expect(u.passwordHash, s.username).toMatch(/^\$argon2id\$/);
      expect(u.passwordHash).not.toContain(first[s.username]);
      expect(u.staff, s.username).toEqual({ employeeNo: s.employeeNo, designation: { code: s.designation }, department: { code: s.department } });
      // The database refuses a clinical grant without a current registration (HIS10): grantDemoClinicalRoles makes it later.
      expect(u.userRoles, s.username).toEqual(CLINICAL.has(s.role) ? [] : [{ unitId: null, role: { code: s.role } }]);
    }
    const codes = (rows) => rows.map((r) => r.code).sort();
    expect(codes(await ctx.prisma.designation.findMany({ where: { code: { in: DEMO_DESIGNATIONS.map((d) => d.code) } } }))).toEqual(
      DEMO_DESIGNATIONS.map((d) => d.code).sort(),
    );
    expect(codes(await ctx.prisma.department.findMany({ where: { code: { in: DEMO_DEPARTMENTS.map((d) => d.code) } } }))).toEqual(
      DEMO_DEPARTMENTS.map((d) => d.code).sort(),
    );
  });

  it("the doctor and pharmacist get their clinical roles only once each holds a current verified registration; a re-run keeps them", async () => {
    await expect(grantDemoClinicalRoles(ctx.prisma)).rejects.toThrow(
      /^The demo login anil.joshi has no current verified professional registration, so it cannot be given doctor$/,
    );
    const db = await demoLogins();
    expect(db["anil.joshi"].userRoles).toEqual([]);
    // The hr module's demo seed enters and verifies them (src/demo-seed.js); here, the test fixture.
    for (const s of DEMO_STAFF.filter((x) => CLINICAL.has(x.role))) {
      const { staffId } = await ctx.prisma.user.findUniqueOrThrow({ where: { username: s.username }, select: { staffId: true } });
      await addVerifiedRegistration(ctx.prisma, staffId, CLINICAL.get(s.role));
    }
    expect(await grantDemoClinicalRoles(ctx.prisma)).toEqual([
      { username: "anil.joshi", role: "doctor", outcome: "granted" },
      { username: "neha.negi", role: "pharmacist", outcome: "granted" },
      { username: "sarita.uniyal", role: "opd_nurse", outcome: "granted" },
      { username: "shalini.raturi", role: "pathologist", outcome: "granted" },
      { username: "ritu.kothiyal", role: "radiologist", outcome: "granted" },
    ]);
    const after = await demoLogins();
    for (const s of DEMO_STAFF) expect(after[s.username].userRoles, s.username).toEqual([{ unitId: null, role: { code: s.role } }]);
    expect((await grantDemoClinicalRoles(ctx.prisma)).map((r) => r.outcome)).toEqual(["kept", "kept", "kept", "kept", "kept"]);
    expect(await demoLogins()).toEqual(after);
  });

  it("the HR executive is EMP-1009 in HR and holds hr_executive hospital-wide: enters registrations, never verifies them", async () => {
    expect(DEMO_STAFF.find((s) => s.username === "pooja.bhatt")).toEqual({
      employeeNo: "EMP-1009", username: "pooja.bhatt", fullName: "Pooja Bhatt", role: "hr_executive", designation: "HR_EXEC", department: "HR",
    });
    const { ok, browser } = await loginOk("pooja.bhatt", first["pooja.bhatt"]);
    expect(ok).toBe(true);
    const codes = (await browser.me()).body.permissions.map((p) => `${p.code} ${p.units}`);
    expect(codes).toEqual(["hr.attendance.import all", "hr.exit.clear all", "hr.exit.manage all", "hr.exit.read all", "hr.leave.record all", "hr.renewal.read all", "hr.staff.manage all", "hr.staff.read all", "hr.training.manage all", "hr.training.read all"]);
  });

  it("the clerk can log in at once and holds the three patient permissions hospital-wide", async () => {
    const { ok, browser } = await loginOk("kavita.rawat", first["kavita.rawat"]);
    expect(ok).toBe(true);
    const me = await browser.me();
    expect(me.body.user.mustChangePassword).toBe(false);
    expect(me.body.permissions.filter((p) => p.code.startsWith("patients."))).toEqual([
      { code: "patients.merge.propose", units: "all" },
      { code: "patients.merge.read", units: "all" },
      { code: "patients.patient.read", units: "all" },
      { code: "patients.patient.register", units: "all" },
      { code: "patients.patient.update", units: "all" },
    ]);
    const cashier = await loginOk("rohit.bisht", first["rohit.bisht"]);
    expect((await cashier.browser.me()).body.permissions.filter((p) => p.code.startsWith("patients."))).toEqual([
      { code: "patients.patient.read", units: "all" },
    ]);
  });

  it("the billing executive proposes and the billing head approves, each hospital-wide; neither holds both", async () => {
    const billing = async (username) => {
      const { ok, browser } = await loginOk(username, first[username]);
      expect(ok, username).toBe(true);
      return (await browser.me()).body.permissions.filter((p) => p.code.startsWith("billing."));
    };
    expect(await billing("amit.thapa")).toEqual([
      { code: "billing.approval_limit.read", units: "all" }, // slice 28
      { code: "billing.catalogue.propose", units: "all" },
      { code: "billing.charge.read", units: "all" },
      { code: "billing.claim.close.propose", units: "all" }, // slice 27
      { code: "billing.concession.propose", units: "all" }, // slice 28
      { code: "billing.concession.read", units: "all" },
      { code: "billing.deposit.read", units: "all" },
      { code: "billing.discharge_credit.propose", units: "all" }, // slice 24
      { code: "billing.discount.propose", units: "all" },
      { code: "billing.discount.read", units: "all" },
      { code: "billing.dues.read", units: "all" }, // slice 25
      { code: "billing.exception.price", units: "all" },
      { code: "billing.insurance.read", units: "all" }, // slice 27
      { code: "billing.insurance.write", units: "all" },
      { code: "billing.ip_bill.make", units: "all" },
      { code: "billing.ip_bill.read", units: "all" },
      { code: "billing.not_billed.read", units: "all" }, // slice 28
      { code: "billing.package.attach.propose", units: "all" },
      { code: "billing.package.change.propose", units: "all" },
      { code: "billing.package.read", units: "all" },
      { code: "billing.payer.change.propose", units: "all" },
      { code: "billing.payer.read", units: "all" },
      { code: "billing.refund.propose", units: "all" },
      { code: "billing.refund.read", units: "all" },
      { code: "billing.tariff.propose", units: "all" },
      { code: "billing.tariff.read", units: "all" },
    ]);
    expect(await billing("sunita.pant")).toEqual([
      { code: "billing.approval_limit.change.propose", units: "all" }, // slice 28
      { code: "billing.approval_limit.read", units: "all" },
      { code: "billing.catalogue.approve", units: "all" },
      { code: "billing.charge.read", units: "all" },
      { code: "billing.claim.close.approve", units: "all" }, // slice 27
      { code: "billing.concession.approve", units: "all" }, // slice 28
      { code: "billing.concession.read", units: "all" },
      { code: "billing.day_close", units: "all" },
      { code: "billing.deposit.read", units: "all" },
      { code: "billing.discharge_credit.approve", units: "all" }, // slice 24
      { code: "billing.discount.approve", units: "all" },
      { code: "billing.discount.read", units: "all" },
      { code: "billing.dues.read", units: "all" }, // slice 25
      { code: "billing.insurance.read", units: "all" }, // slice 27
      { code: "billing.insurance.rules", units: "all" },
      { code: "billing.ip_bill.make", units: "all" },
      { code: "billing.ip_bill.read", units: "all" },
      { code: "billing.not_billed.read", units: "all" }, // slice 28
      { code: "billing.package.attach.approve", units: "all" },
      { code: "billing.package.change.approve", units: "all" },
      { code: "billing.package.read", units: "all" },
      { code: "billing.payer.change.approve", units: "all" },
      { code: "billing.payer.read", units: "all" },
      { code: "billing.refund.approve", units: "all" },
      { code: "billing.refund.read", units: "all" },
      { code: "billing.tariff.approve", units: "all" },
      { code: "billing.tariff.read", units: "all" },
    ]);
    expect(await billing("rohit.bisht")).toEqual([
      { code: "billing.concession.read", units: "all" }, // slice 28
      { code: "billing.deposit.collect", units: "all" },
      { code: "billing.deposit.read", units: "all" },
      { code: "billing.dues.read", units: "all" }, // slice 25
      { code: "billing.insurance.read", units: "all" }, // slice 27
      { code: "billing.ip_bill.read", units: "all" }, // slice 24
      { code: "billing.package.read", units: "all" },
      { code: "billing.payer.read", units: "all" },
      { code: "billing.payment.collect", units: "all" },
      { code: "billing.refund.read", units: "all" },
      { code: "billing.settlement.collect", units: "all" },
      { code: "billing.tariff.read", units: "all" },
    ]);
    const accounts = DEMO_STAFF.filter((s) => ["amit.thapa", "sunita.pant"].includes(s.username));
    expect(accounts.map((s) => [s.employeeNo, s.designation, s.department])).toEqual([
      ["EMP-1005", "BILLING_EXEC", "ACCOUNTS"],
      ["EMP-1006", "BILLING_HEAD", "ACCOUNTS"],
    ]);
  });

  it("the HR manager is EMP-1007 in HR, holds hr_manager hospital-wide, and can read and manage staff but no patient", async () => {
    expect(DEMO_STAFF.find((s) => s.username === "meenakshi.dobhal")).toEqual({
      employeeNo: "EMP-1007", username: "meenakshi.dobhal", fullName: "Meenakshi Dobhal", role: "hr_manager", designation: "HR_MGR", department: "HR",
    });
    const { ok, browser } = await loginOk("meenakshi.dobhal", first["meenakshi.dobhal"]);
    expect(ok).toBe(true);
    const codes = (await browser.me()).body.permissions.map((p) => `${p.code} ${p.units}`);
    expect(codes).toEqual(["hr.attendance.import all", "hr.attendance.mark all", "hr.attendance.read all", "hr.exit.clear all", "hr.exit.manage all", "hr.exit.read all", "hr.leave.approve all", "hr.leave.record all", "hr.registration.verify all", "hr.renewal.read all", "hr.roster.read all", "hr.staff.manage all", "hr.staff.read all", "hr.training.manage all", "hr.training.read all", "platform.users.read all"]);
  });

  it("the second IT admin is EMP-1008 in IT and holds it_admin hospital-wide", async () => {
    expect(DEMO_STAFF.find((s) => s.username === "vikas.chauhan")).toEqual({
      employeeNo: "EMP-1008", username: "vikas.chauhan", fullName: "Vikas Chauhan", role: "it_admin", designation: "IT_ADMIN", department: "IT",
    });
    const browser = new Browser(ctx.app);
    const res = await browser.login("vikas.chauhan", first["vikas.chauhan"], { secondStep: false });
    expect(res.status).toBe(200);
    expect((await browser.get("/api/v1/hr/designations")).body.code).toBe("mfa_enrolment_required");
  });

  it("the demo designations are the platform seed's own, so names cannot drift", () => {
    expect(new Set(DEMO_DESIGNATIONS.map((d) => d.code))).toEqual(new Set(DEMO_STAFF.map((s) => s.designation)));
    for (const d of DEMO_DESIGNATIONS) expect(d, d.code).toEqual(SEED_DESIGNATIONS.find((x) => x.code === d.code));
  });

  it("a re-run keeps every login, its password and its single grant", async () => {
    const before = await demoLogins();
    const report = await seedDemoStaff(ctx.prisma);
    for (const r of report) {
      expect(r.outcome, r.username).toBe("kept");
      expect(r, r.username).not.toHaveProperty("password");
    }
    expect(await demoLogins()).toEqual(before);
    expect((await loginOk("anil.joshi", first["anil.joshi"])).ok).toBe(true);
  });

  it("a re-run replaces an expired grant: the old one is revoked (one live grant per role), a new one made", async () => {
    const { id } = await ctx.prisma.user.findUniqueOrThrow({ where: { username: "meenakshi.dobhal" }, select: { id: true } });
    const [old] = await liveGrantIds(ctx.prisma, id);
    await setGrantExpiry(old, new Date(Date.now() - 60_000));
    const report = byUser(await seedDemoStaff(ctx.prisma));
    expect(report["meenakshi.dobhal"].outcome).toBe("kept");
    const grants = await ctx.prisma.userRole.findMany({ where: { userId: id }, select: { id: true, revokedAt: true, expiresAt: true } });
    expect(grants.find((g) => g.id === old).revokedAt).toBeInstanceOf(Date);
    expect(grants.filter((g) => g.revokedAt === null)).toEqual([{ id: expect.any(String), revokedAt: null, expiresAt: null }]);
    expect((await loginOk("meenakshi.dobhal", first["meenakshi.dobhal"])).ok).toBe(true);
    // Run again: the new grant is live, so nothing changes.
    await seedDemoStaff(ctx.prisma);
    expect(await ctx.prisma.userRole.count({ where: { userId: id } })).toBe(2);
  });

  it("with resetPasswords, gives new passwords and ends every session the demo logins held", async () => {
    const before = await demoLogins();
    const { browser } = await loginOk("neha.negi", first["neha.negi"]);
    expect((await browser.me()).status).toBe(200);

    const listener = new pg.Client({ connectionString: testDb().appUrl });
    await listener.connect();
    const notified = [];
    listener.on("notification", (n) => notified.push(`${n.channel} ${n.payload}`));
    await listener.query(`LISTEN ${AUTH_CHANNEL}`);
    let report;
    try {
      report = byUser(await seedDemoStaff(ctx.prisma, { resetPasswords: true }));
      await expect.poll(() => notified.length).toBe(DEMO_STAFF.length);
    } finally {
      await listener.end();
    }
    const after = await demoLogins();
    // Every API process drops its cached sessions of these users.
    expect(notified.sort()).toEqual(DEMO_STAFF.map((s) => `${AUTH_CHANNEL} u:${after[s.username].id}`).sort());
    for (const s of DEMO_STAFF) {
      expect(report[s.username].outcome).toBe("reset");
      expect(report[s.username].password).not.toBe(first[s.username]);
      expect(after[s.username].tokenVersion).toBe(before[s.username].tokenVersion + 1);
      expect(after[s.username].mustChangePassword).toBe(false);
      expect(after[s.username].userRoles).toEqual(before[s.username].userRoles);
    }
    // The seed runs in another process; its NOTIFY reaches the API's listener,
    // which the test app does not start. Clearing the cache stands in for it.
    ctx.auth.cache.clear();
    expect((await browser.me()).status).toBe(401);
    expect((await loginOk("neha.negi", first["neha.negi"])).ok).toBe(false);
    expect((await loginOk("neha.negi", report["neha.negi"].password)).ok).toBe(true);

    const events = await ctx.prisma.securityEvent.findMany({
      where: { kind: DEMO_PASSWORD_RESET, userId: after["neha.negi"].id },
      select: { detail: true },
    });
    expect(events).toEqual([{ detail: { by: "seed_demo" } }]);
    const open = await ctx.prisma.session.count({ where: { userId: after["kavita.rawat"].id, revokedAt: null } });
    expect(open).toBe(0);
  });

  it("with a shared password, every demo login it creates gets that password, each with its own hash, and the report never holds it", async () => {
    const shared = sharedPassword();
    class Rollback extends Error {}
    let report;
    let stored;
    await expect(
      withTx(
        ownerPrisma, // the owner: the app role may not rename or unlink a login
        { userId: SYSTEM_USER_ID },
        async (tx) => {
          // Any demo logins already here step aside (renamed, unlinked), so the seed creates all seven; all of it rolls back.
          for (const u of await tx.user.findMany({ where: { username: { in: DEMO_USERNAMES } }, select: { id: true, username: true } })) {
            await tx.user.update({ where: { id: u.id }, data: { username: `${u.username}_aside`, staffId: null } });
          }
          report = await seedDemoStaff(inline(tx), { password: shared });
          stored = await tx.user.findMany({ where: { username: { in: DEMO_USERNAMES } }, select: { username: true, passwordHash: true } });
          throw new Rollback();
        },
        { timeoutMs: 60_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);

    expect(report.map((r) => r.username)).toEqual(DEMO_USERNAMES);
    for (const r of report) expect(r, r.username).toEqual({ username: r.username, role: r.role, outcome: "created", sharedPassword: true });
    expect(JSON.stringify(report)).not.toContain(shared);
    expect(stored).toHaveLength(DEMO_STAFF.length);
    for (const u of stored) {
      expect(u.passwordHash, u.username).toMatch(/^\$argon2id\$/);
      expect(await verifyPassword(u.passwordHash, shared), u.username).toBe(true);
      expect(await verifyPassword(u.passwordHash, `${shared}x`), u.username).toBe(false);
    }
    expect(new Set(stored.map((u) => u.passwordHash)).size).toBe(DEMO_STAFF.length); // one salt per login
  });

  it("with a shared password, a run keeps existing passwords; with resetPasswords every demo login gets it; no other login is touched", async () => {
    const shared = sharedPassword();
    const otherLogins = () =>
      ctx.prisma.user.findMany({
        where: { username: { notIn: DEMO_USERNAMES } },
        select: { id: true, username: true, passwordHash: true, tokenVersion: true, passwordChangedAt: true },
        orderBy: { id: "asc" },
      });
    const others = await otherLogins();
    const before = await demoLogins();

    const kept = await seedDemoStaff(ctx.prisma, { password: shared });
    for (const r of kept) expect(r, r.username).toEqual({ username: r.username, role: r.role, outcome: "kept" });
    expect(await demoLogins()).toEqual(before);

    const report = byUser(await seedDemoStaff(ctx.prisma, { resetPasswords: true, password: shared }));
    expect(JSON.stringify(report)).not.toContain(shared);
    const after = await demoLogins();
    for (const s of DEMO_STAFF) {
      expect(report[s.username], s.username).toEqual({ username: s.username, role: s.role, outcome: "reset", sharedPassword: true });
      expect(await verifyPassword(after[s.username].passwordHash, shared), s.username).toBe(true);
      expect(after[s.username].tokenVersion, s.username).toBe(before[s.username].tokenVersion + 1);
    }
    expect(new Set(DEMO_STAFF.map((s) => after[s.username].passwordHash)).size).toBe(DEMO_STAFF.length);
    expect(await otherLogins()).toEqual(others);
    ctx.auth.cache.clear();
    expect((await loginOk("sunita.pant", shared)).ok).toBe(true);
  });

  it.each(BAD_PASSWORDS)("refuses a shared password that is %s before reading or writing anything", async (_label, make) => {
    const { proxy, used } = recording(ctx.prisma);
    await expect(seedDemoStaff(proxy, { resetPasswords: true, password: make() })).rejects.toThrow(/^The shared demo password must have 12 to 256 characters$/);
    await expect(seedDemoStaff(proxy, { password: 123456789012345 })).rejects.toThrow(/^The shared demo password must have 12 to 256 characters$/);
    expect(used).toEqual([]);
  });

  it("refuses to touch a login with a demo username that is not linked to its demo staff record", async () => {
    const { id, staffId } = await ctx.prisma.user.findUniqueOrThrow({ where: { username: "neha.negi" }, select: { id: true, staffId: true } });
    await ownerSetUser(id, "staff_id", null);
    try {
      const before = await demoLogins();
      await expect(seedDemoStaff(ctx.prisma, { resetPasswords: true })).rejects.toThrow(/neha.negi exists but is not the demo login of EMP-1004/);
      expect(await demoLogins()).toEqual(before); // nothing written, the other three included
    } finally {
      await ownerSetUser(id, "staff_id", staffId);
    }
  });

  it("refuses to give a demo staff record a second login", async () => {
    const { id } = await ctx.prisma.user.findUniqueOrThrow({ where: { username: "rohit.bisht" }, select: { id: true } });
    await ownerSetUser(id, "username", "rohit.bisht_renamed");
    try {
      await expect(seedDemoStaff(ctx.prisma)).rejects.toThrow(/Demo staff EMP-1002 already has another login/);
      expect(await ctx.prisma.user.count({ where: { username: "rohit.bisht" } })).toBe(0);
    } finally {
      await ownerSetUser(id, "username", "rohit.bisht");
    }
  });

  it("checks its options before writing", async () => {
    await expect(seedDemoStaff(ctx.prisma, { resetPasswords: "yes" })).rejects.toThrow(TypeError);
    const before = await demoLogins();
    await expect(seedDemoStaff(ctx.prisma, { resetPasswords: true, makePassword: () => "short" })).rejects.toThrow(/must have 12 to 256 characters/);
    expect(await demoLogins()).toEqual(before);
  });

  it("newDemoPassword is 15 random bytes as base64url", () => {
    const seen = new Set(Array.from({ length: 50 }, newDemoPassword));
    expect(seen.size).toBe(50);
    for (const p of seen) expect(p).toMatch(/^[A-Za-z0-9_-]{20}$/);
  });
});

describe("setDemoPasswords", () => {
  /** A staff record with a login, as IT's createLogin leaves one (by default: a password to change at the next login). */
  async function staffLogin({ mustChangePassword = true } = {}) {
    const u = await createStaffUser(ctx.prisma, { roles: ["front_office"], mustChangePassword });
    const { staff } = await ctx.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { staff: { select: { employeeNo: true } } } });
    return { ...u, employeeNo: staff.employeeNo };
  }
  const stateOf = (id) => ctx.prisma.user.findUniqueOrThrow({ where: { id }, select: { passwordHash: true, tokenVersion: true, mustChangePassword: true } });
  const entry = (who, outcome, employeeNo = who.employeeNo) => ({ username: who.username, employeeNo, role: "front_office", outcome });

  it("gives each login a random password usable at once, ends every session it held, and reports each password once", async () => {
    const fresh = await staffLogin();
    const busy = await staffLogin({ mustChangePassword: false });
    const { browser } = await loginOk(busy.username, busy.password);
    expect((await browser.me()).status).toBe(200);
    const before = { [fresh.id]: await stateOf(fresh.id), [busy.id]: await stateOf(busy.id) };

    const report = await setDemoPasswords(ctx.prisma, [entry(fresh, "created"), entry(busy, "reset")]);
    expect(report).toEqual([
      { username: fresh.username, role: "front_office", outcome: "created", password: expect.stringMatching(/^[A-Za-z0-9_-]{20}$/) },
      { username: busy.username, role: "front_office", outcome: "reset", password: expect.stringMatching(/^[A-Za-z0-9_-]{20}$/) },
    ]);
    expect(report[0].password).not.toBe(report[1].password);
    for (const [who, given] of [[fresh, report[0]], [busy, report[1]]]) {
      const after = await stateOf(who.id);
      expect(after.mustChangePassword, who.username).toBe(false);
      expect(after.tokenVersion, who.username).toBe(before[who.id].tokenVersion + 1);
      expect(after.passwordHash).not.toContain(given.password);
      expect(await verifyPassword(after.passwordHash, given.password), who.username).toBe(true);
    }
    // The seed's NOTIFY reaches the API's listener, which the test app does not start: clearing the cache stands in for it.
    ctx.auth.cache.clear();
    expect((await browser.me()).status).toBe(401);
    expect(await ctx.prisma.session.count({ where: { userId: busy.id, revokedAt: null } })).toBe(0);
    expect((await loginOk(busy.username, busy.password)).ok).toBe(false);
    expect((await loginOk(busy.username, report[1].password)).ok).toBe(true);
    expect((await loginOk(fresh.username, report[0].password)).ok).toBe(true);
    const events = await ctx.prisma.securityEvent.findMany({ where: { kind: DEMO_PASSWORD_RESET, userId: { in: [fresh.id, busy.id] } }, select: { detail: true } });
    expect(events).toEqual([{ detail: { by: "seed_demo" } }, { detail: { by: "seed_demo" } }]);
  });

  it("with a shared password, each login gets it under its own hash, and the report never holds it", async () => {
    const shared = sharedPassword();
    const a = await staffLogin();
    const b = await staffLogin();
    const report = await setDemoPasswords(ctx.prisma, [entry(a, "created"), entry(b, "reset")], { password: shared });
    expect(report).toEqual([
      { username: a.username, role: "front_office", outcome: "created", sharedPassword: true },
      { username: b.username, role: "front_office", outcome: "reset", sharedPassword: true },
    ]);
    expect(JSON.stringify(report)).not.toContain(shared);
    const [ha, hb] = [(await stateOf(a.id)).passwordHash, (await stateOf(b.id)).passwordHash];
    expect(ha).not.toBe(hb);
    expect(await verifyPassword(ha, shared)).toBe(true);
    expect(await verifyPassword(hb, shared)).toBe(true);
  });

  it("refuses, writing nothing, a login that is not linked to the named staff record, or is missing", async () => {
    const a = await staffLogin();
    const b = await staffLogin();
    const before = [await stateOf(a.id), await stateOf(b.id)];
    // b's login named with a's staff record: the whole run is refused, a's change included (one transaction).
    await expect(setDemoPasswords(ctx.prisma, [entry(a, "reset"), entry(b, "reset", a.employeeNo)])).rejects.toThrow(
      `A login named ${b.username} exists but is not the demo login of ${a.employeeNo}; not touched`,
    );
    expect([await stateOf(a.id), await stateOf(b.id)]).toEqual(before);
    await expect(setDemoPasswords(ctx.prisma, [{ username: "no.such.login", employeeNo: "EMP-0000", role: "front_office", outcome: "created" }])).rejects.toThrow(
      /^The demo login no.such.login is missing/,
    );
  });

  it("checks its input before reading or writing anything; an empty list does nothing", async () => {
    const { proxy, used } = recording(ctx.prisma);
    expect(await setDemoPasswords(proxy, [])).toEqual([]);
    await expect(setDemoPasswords(proxy, [], { password: tooShort() })).rejects.toThrow(/^The shared demo password must have 12 to 256 characters$/);
    await expect(setDemoPasswords(proxy, [{ username: "x", employeeNo: "EMP-0000", role: "front_office", outcome: "kept" }])).rejects.toThrow(TypeError);
    await expect(setDemoPasswords(proxy, "x")).rejects.toThrow(TypeError);
    expect(used).toEqual([]);
  });
});

describe("demoPasswordFrom", () => {
  it("is null when DEMO_PASSWORD is not set, and the value when it passes the rule for a new password", () => {
    expect(DEMO_PASSWORD_ENV).toBe("DEMO_PASSWORD");
    expect(demoPasswordFrom({})).toBeNull();
    expect(demoPasswordFrom({ NODE_ENV: "development" })).toBeNull();
    const value = sharedPassword();
    expect(demoPasswordFrom({ DEMO_PASSWORD: value })).toBe(value);
    expect(demoPasswordFrom({ DEMO_PASSWORD: "a".repeat(PASSWORD_MIN_LENGTH) })).toHaveLength(PASSWORD_MIN_LENGTH);
  });

  it.each(BAD_PASSWORDS)("refuses a value that is %s, naming the rule, never the value", (_label, make) => {
    const value = make();
    let message;
    try {
      demoPasswordFrom({ DEMO_PASSWORD: value });
    } catch (err) {
      message = err.message;
    }
    expect(message).toBe("DEMO_PASSWORD must have 12 to 256 characters, the rule for a new password");
    if (value) expect(message).not.toContain(value);
  });

  it("needs the environment", () => {
    expect(() => demoPasswordFrom()).toThrow(TypeError);
    expect(() => demoPasswordFrom(null)).toThrow(TypeError);
  });
});
