// The demo seed at start-up (decision 0043): each gate stops it before anything is written, the steps run in order once
// they all hold, and the two-step logins end up with a password that is not the public one. The seeds themselves are
// faked here (the real demo seed has its own tests); the guard, the lock and the password change are real.
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyPassword } from "#platform/auth/passwords.js";
import { UTC_SESSION } from "#platform/db/client.js";
import { createStaffUser, createTestContext, ORIGIN, TEST_TOTP_ENC_KEY, testDb } from "#test/helpers.js";
import { loadConfig } from "./config.js";
import { DEMO_SEED_LOCK, lockTwoStepLogins, seedDemoOnStart } from "./demo-seed-on-start.js";

const silent = pino({ level: "silent" });
const DEMO = "a demo pass phrase";
const PRESENTER = "the presenter's own phrase";

let ctx;
beforeAll(async () => {
  ctx = await createTestContext({ modules: [] });
});
afterAll(() => ctx.close());

/** Fakes that record the order they ran in. */
function recorder() {
  const calls = [];
  return {
    calls,
    guard: async () => calls.push("guard"),
    base: async (prisma, opts) => calls.push(["base", opts]),
    runSeed: async ({ env }) => calls.push(["seed", env.NODE_ENV]),
    lockLogins: async (prisma, opts) => (calls.push(["lock", opts]), 3),
  };
}

const on = (extra = {}) => ({ ...ctx.config, DEMO_SEED_ON_START: true, DEMO_PASSWORD: DEMO, ...extra });

describe("seedDemoOnStart", () => {
  it("does nothing, and asks nothing, unless DEMO_SEED_ON_START is set", async () => {
    const r = recorder();
    expect(await seedDemoOnStart({ prisma: ctx.prisma, config: ctx.config, logger: silent, ...r })).toEqual({ outcome: "off" });
    expect(r.calls).toEqual([]);
  });

  it("asks the demo seed's own guard first: on a database that is not his_dev it refuses before writing anything", async () => {
    const r = recorder();
    const rest = { base: r.base, runSeed: r.runSeed, lockLogins: r.lockLogins }; // the real guard
    await expect(seedDemoOnStart({ prisma: ctx.prisma, config: on(), logger: silent, env: { NODE_ENV: "test" }, ...rest })).rejects.toThrow(/Refusing to seed demo data into "his_test/);
    await expect(seedDemoOnStart({ prisma: ctx.prisma, config: on(), logger: silent, env: { NODE_ENV: "production" }, ...rest })).rejects.toThrow(/NODE_ENV/);
    expect(r.calls).toEqual([]);
  });

  it("does nothing when the demo is already there (its first login exists)", async () => {
    const present = await createStaffUser(ctx.prisma, { roles: ["front_office"] });
    const r = recorder();
    expect(await seedDemoOnStart({ prisma: ctx.prisma, config: on(), logger: silent, marker: present.username, ...r })).toEqual({ outcome: "present" });
    expect(r.calls).toEqual(["guard"]);
  });

  it("does nothing while another process holds the seeding lock", async () => {
    const other = new pg.Client({ connectionString: ctx.config.DATABASE_URL, options: UTC_SESSION });
    await other.connect();
    try {
      await other.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [DEMO_SEED_LOCK]);
      const r = recorder();
      expect(await seedDemoOnStart({ prisma: ctx.prisma, config: on(), logger: silent, marker: "nobody.here", ...r })).toEqual({ outcome: "busy" });
      expect(r.calls).toEqual(["guard"]);
    } finally {
      await other.end();
    }
  });

  it("on an empty demo copy: the base seed, the demo seed, then the two-step logins, with the presenter's password; and the lock is let go", async () => {
    const r = recorder();
    const result = await seedDemoOnStart({ prisma: ctx.prisma, config: on({ PRESENTER_PASSWORD: PRESENTER }), logger: silent, env: { NODE_ENV: "development" }, marker: "nobody.here", ...r });
    expect(result).toEqual({ outcome: "seeded", twoStepLogins: 3 });
    expect(r.calls).toEqual(["guard", ["base", { presenterPassword: PRESENTER }], ["seed", "development"], ["lock", { password: PRESENTER }]]);
    // Without a presenter password the two-step logins get one nobody sees.
    const again = recorder();
    await seedDemoOnStart({ prisma: ctx.prisma, config: on(), logger: silent, marker: "nobody.here", ...again });
    expect(again.calls.at(-1)).toEqual(["lock", { password: null }]);
  });
});

describe("lockTwoStepLogins", () => {
  it("changes the password of a login whose role needs two-step login and who has not set it up, and leaves every other login alone", async () => {
    const shared = "the public demo phrase";
    const notSetUp = await createStaffUser(ctx.prisma, { roles: ["it_admin"], mfa: false, password: shared });
    const setUp = await createStaffUser(ctx.prisma, { roles: ["it_admin"], mfa: true, password: shared });
    const plain = await createStaffUser(ctx.prisma, { roles: ["front_office"], password: shared });
    const usernames = [notSetUp.username, setUp.username, plain.username];
    const before = await ctx.prisma.user.findMany({ where: { username: { in: usernames } }, select: { username: true, passwordHash: true, tokenVersion: true } });

    expect(await lockTwoStepLogins(ctx.prisma, { password: PRESENTER, usernames })).toBe(1);

    const after = new Map((await ctx.prisma.user.findMany({ where: { username: { in: usernames } }, select: { username: true, passwordHash: true, tokenVersion: true, mustChangePassword: true } })).map((u) => [u.username, u]));
    const was = new Map(before.map((u) => [u.username, u]));
    const changed = after.get(notSetUp.username);
    expect(await verifyPassword(changed.passwordHash, shared)).toBe(false);
    expect(await verifyPassword(changed.passwordHash, PRESENTER)).toBe(true);
    expect(changed.tokenVersion).toBe(was.get(notSetUp.username).tokenVersion + 1);
    expect(changed.mustChangePassword).toBe(false);
    expect(after.get(setUp.username).passwordHash).toBe(was.get(setUp.username).passwordHash);
    expect(after.get(plain.username).passwordHash).toBe(was.get(plain.username).passwordHash);
  });

  it("without a password, gives one nobody sees", async () => {
    const shared = "the public demo phrase";
    const login = await createStaffUser(ctx.prisma, { roles: ["it_admin"], mfa: false, password: shared });
    expect(await lockTwoStepLogins(ctx.prisma, { usernames: [login.username] })).toBe(1);
    const { passwordHash } = await ctx.prisma.user.findUniqueOrThrow({ where: { id: login.id }, select: { passwordHash: true } });
    expect(await verifyPassword(passwordHash, shared)).toBe(false);
  });
});

describe("config", () => {
  // The environment testConfig parses, so one setting can change at a time.
  const withEnv = (extra) => loadConfig({ ...process.env, NODE_ENV: "test", DATABASE_URL: testDb().appUrl, APP_ORIGINS: ORIGIN, TOTP_ENC_KEY: TEST_TOTP_ENC_KEY, ...extra });

  it("refuses DEMO_SEED_ON_START without DEMO_PASSWORD, and a presenter password equal to the public one; never echoes a value", () => {
    expect(() => withEnv({ DEMO_SEED_ON_START: "true", DEMO_PASSWORD: "" })).toThrow(/DEMO_SEED_ON_START \(needs DEMO_PASSWORD/);
    let message = "";
    try {
      withEnv({ DEMO_PASSWORD: DEMO, PRESENTER_PASSWORD: DEMO });
    } catch (err) {
      message = err.message;
    }
    expect(message).toMatch(/PRESENTER_PASSWORD \(must differ from DEMO_PASSWORD/);
    expect(message).not.toContain(DEMO);
    expect(withEnv({ DEMO_SEED_ON_START: "true", DEMO_PASSWORD: DEMO, PRESENTER_PASSWORD: PRESENTER }).DEMO_SEED_ON_START).toBe(true);
    expect(withEnv({ DEMO_SEED_ON_START: "" }).DEMO_SEED_ON_START).toBe(false);
    expect(withEnv({}).DEMO_SEED_ON_START).toBe(false);
    expect(() => withEnv({ DEMO_SEED_ON_START: "yes" })).toThrow(/DEMO_SEED_ON_START \(must be true or false\)/);
  });
});
