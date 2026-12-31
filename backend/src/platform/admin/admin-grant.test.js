// Server-side CLI admin:grant (spec section 10): runs only with owner
// credentials (MIGRATION_DATABASE_URL), refuses non-HUMAN logins and
// separation-of-duties conflicts, writes privileged_grant_by_command security
// event and sends NOTIFY.
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createNonHumanLogin, eventsOf, listenAuth } from "#test/admin-fixtures.js";
import { createPrisma } from "#platform/db/client.js";
import { createStaffUser, createTestContext, liveGrantIds, testDb } from "#test/helpers.js";
import { grantRoleByCommand, PRIVILEGED_GRANT_BY_COMMAND } from "./admin-grant.js";

const runFile = promisify(execFile);
const CLI = path.resolve(import.meta.dirname, "../../../scripts/admin-grant.js");

let ctx;
let ownerPrisma;

beforeAll(async () => {
  ctx = await createTestContext();
  ownerPrisma = createPrisma({ url: testDb().ownerUrl, poolMax: 2 });
});

afterAll(async () => {
  await ownerPrisma?.$disconnect();
  await ctx?.close();
});

describe("grantRoleByCommand (admin:grant)", () => {
  it("grants it_admin hospital-wide as the owner, writes privileged_grant_by_command, sends NOTIFY, and is idempotent", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["cashier"] });
    const listener = await listenAuth();
    try {
      const res = await grantRoleByCommand(ownerPrisma, { username: user.username.toUpperCase(), roleCode: "it_admin" });
      expect(res).toEqual({ outcome: "granted", userId: user.id, username: user.username, roleCode: "it_admin", grantId: expect.any(String) });
      expect(await listener.waitFor(`u:${user.id}`)).toBe(true);

      const grants = await liveGrantIds(ctx.prisma, user.id);
      expect(grants).toContain(res.grantId);
      const ev = (await eventsOf(ctx.prisma, user.id, new Date(0))).filter((e) => e.kind === PRIVILEGED_GRANT_BY_COMMAND);
      expect(ev).toHaveLength(1);
      expect(ev[0].detail).toMatchObject({ by: "admin:grant", grant: res.grantId, roleCode: "it_admin" });

      const again = await grantRoleByCommand(ownerPrisma, { username: user.username, roleCode: "it_admin" });
      expect(again).toEqual({ outcome: "already_held", userId: user.id, username: user.username, roleCode: "it_admin" });
    } finally {
      await listener.close();
    }
  });

  it("refuses his_app (non-owner) credentials", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["cashier"] });
    await expect(grantRoleByCommand(ctx.prisma, { username: user.username, roleCode: "it_admin" })).rejects.toThrow(/owner credentials/i);
  });

  it("refuses non-HUMAN logins", async () => {
    const service = await createNonHumanLogin("SERVICE");
    await expect(grantRoleByCommand(ownerPrisma, { username: service.username, roleCode: "it_admin" })).rejects.toThrow(/HUMAN/);
  });

  it("refuses separation of duties (hr_manager + it_admin)", async () => {
    const hr = await createStaffUser(ctx.prisma, { roles: ["hr_manager"] });
    await expect(grantRoleByCommand(ownerPrisma, { username: hr.username, roleCode: "it_admin" })).rejects.toThrow(/separation of duties/i);
  });

  /** Runs the command with MIGRATION_DATABASE_URL = url: { code, out } (exit code; stdout and stderr together). */
  async function cli(url, args) {
    try {
      const { stdout, stderr } = await runFile(process.execPath, [CLI, ...args], { env: { ...process.env, MIGRATION_DATABASE_URL: url } });
      return { code: 0, out: stdout + stderr };
    } catch (err) {
      return { code: err.code, out: String(err.stdout ?? "") + String(err.stderr ?? "") };
    }
  }
  const passwordOf = (url) => decodeURIComponent(new URL(url).password);

  it("CLI refuses without MIGRATION_DATABASE_URL or with app-role credentials, grants nothing and prints no credential", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["cashier"] });
    const args = ["--username", user.username, "--role", "it_admin"];
    const none = await cli("", args);
    expect(none.code).toBe(1);
    expect(none.out).toContain("MIGRATION_DATABASE_URL is not set");
    const asApp = await cli(testDb().appUrl, args);
    expect(asApp.code).toBe(1);
    expect(asApp.out).toContain("requires database owner credentials");
    expect(asApp.out).not.toContain(passwordOf(testDb().appUrl));
    const unreachable = await cli("postgresql://his_owner:Zq-not-a-real-secret-7@127.0.0.1:9/nowhere", args);
    expect(unreachable.code).toBe(1);
    expect(unreachable.out).not.toContain("Zq-not-a-real-secret-7");
    expect(await liveGrantIds(ctx.prisma, user.id)).toHaveLength(1); // the cashier grant only
  });

  it("CLI with owner credentials grants it_admin, says so in one line, and prints no credential", async () => {
    const user = await createStaffUser(ctx.prisma, { roles: ["cashier"] });
    const run = await cli(testDb().ownerUrl, ["--username", user.username, "--role", "it_admin"]);
    expect(run.code, run.out).toBe(0);
    expect(run.out.trim()).toBe(`Granted it_admin hospital-wide to ${user.username}.`);
    expect(run.out).not.toContain(passwordOf(testDb().ownerUrl));
    expect(await liveGrantIds(ctx.prisma, user.id)).toHaveLength(2);
    expect((await cli(testDb().ownerUrl, ["--username", user.username])).code).toBe(2); // usage
  });
});
