// The billing settings (slice 28, E6, BL9): who reads and who changes N, the recent re-authentication, the range, a stale version, the audit row, and the database's own guard (HIS36) tried in SQL as the app
// role. Synthetic data. N is put back to 7 at the end (the interim job's tests and the demo read it).
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";

const URL = "/api/v1/billing/settings";
let ctx;
let head;
let exec;
let ms;
let cashier;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "silent" }), config: { ACCESS_TOKEN_TTL_SEC: 3600, SESSION_IDLE_SEC: 3600, SESSION_MAX_SEC: 3600 } });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  cashier = await loginAs(ctx, { roles: ["cashier"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 120_000);
afterAll(async () => {
  // back to the default, as the owner with the guard off
  const { ownerClient } = await import("#test/helpers.js");
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await c.query("ALTER TABLE billing_setting DISABLE TRIGGER USER");
    await c.query("UPDATE billing_setting SET interim_every_days = 7");
    await c.query("ALTER TABLE billing_setting ENABLE TRIGGER USER");
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const get = async (who = head) => (await who.browser.get(URL)).body.settings;
const put = (who, body) => who.browser.put(URL, body);

/** Runs fn as the user in a transaction that is always rolled back: the error's SQLSTATE, or null when it succeeded. */
async function rawAs(user, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [user.user.id]);
    await fn();
    return null;
  } catch (e) {
    return e.code;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}

describe("who reads and who changes the settings", () => {
  it("the billing executive, the billing head and the medical superintendent read them; the cashier does not", async () => {
    for (const who of [exec, head, ms]) {
      const res = await who.browser.get(URL);
      expect(res.status).toBe(200);
      expect(res.body.settings).toMatchObject({ interimEveryDays: expect.any(Number), version: expect.any(Number) });
    }
    expect((await cashier.browser.get(URL)).status).toBe(403);
  });

  it("only the billing head changes them, after a recent re-authentication", async () => {
    const before = await get();
    for (const who of [exec, ms, cashier]) expect((await put(who, { interimEveryDays: 10, version: before.version })).status, who.user.username).toBe(403);
    let done;
    ctx.clock.advance(6 * 60_000); // the sign-in is older than 5 minutes
    try {
      const stale = await put(head, { interimEveryDays: 10, version: before.version });
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe("reauth_required");
      expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
      done = await put(head, { interimEveryDays: 10, version: before.version });
    } finally {
      ctx.clock.set(new Date());
    }
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.settings).toMatchObject({ interimEveryDays: 10, version: before.version + 1, changedBy: { fullName: expect.any(String) }, changedAt: expect.any(String) });
    expect(await get(exec)).toMatchObject({ interimEveryDays: 10 });
  });

  it("refuses a value outside 2 to 30, a stale version and an unknown field", async () => {
    expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
    const cur = await get();
    for (const bad of [1, 31, 0, -7, 7.5, "7", null]) {
      const res = await put(head, { interimEveryDays: bad, version: cur.version });
      expect([400, 422], String(bad)).toContain(res.status);
    }
    expect((await put(head, { interimEveryDays: 8, version: cur.version, extra: 1 })).status).toBe(422);
    expect((await put(head, { interimEveryDays: 8, version: cur.version + 5 })).status).toBe(409);
    expect((await put(head, { interimEveryDays: 2, version: cur.version })).status).toBe(200);
    expect((await put(head, { interimEveryDays: 30, version: cur.version + 1 })).status).toBe(200);
    expect(await get()).toMatchObject({ interimEveryDays: 30 });
  });

  it("every change is audited with who made it", async () => {
    expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
    const cur = await get();
    expect((await put(head, { interimEveryDays: 9, version: cur.version })).status).toBe(200);
    const rows = (await ownerExec("SELECT action, user_id::text AS uid, changed_fields FROM audit_event WHERE table_name = 'billing_setting' ORDER BY occurred_at DESC LIMIT 1")).rows;
    expect(rows[0]).toMatchObject({ action: "UPDATE", uid: head.user.id });
    expect(rows[0].changed_fields).toEqual(expect.arrayContaining(["interim_every_days"]));
  });
});

describe("the database's own guard (HIS36), as the app role", () => {
  it("refuses a change by a user who is not the billing head, a version that does not move by one, and any insert or delete", async () => {
    const cur = await get();
    expect(await rawAs(exec, () => app.query("UPDATE billing_setting SET interim_every_days = 5, version = version + 1"))).toBe("HIS36");
    expect(await rawAs(head, () => app.query("UPDATE billing_setting SET interim_every_days = 5, version = version + 2"))).toBe("HIS36");
    expect(await rawAs(head, () => app.query("UPDATE billing_setting SET interim_every_days = 5"))).toBe("HIS36");
    expect(await rawAs(head, () => app.query("UPDATE billing_setting SET interim_every_days = 1, version = version + 1"))).toBe("23514");
    expect(await rawAs(head, () => app.query("UPDATE billing_setting SET interim_every_days = 31, version = version + 1"))).toBe("23514");
    expect(await rawAs(head, () => app.query("INSERT INTO billing_setting (singleton, interim_every_days) VALUES (true, 7)"))).toBe("42501"); // no INSERT grant
    expect(await rawAs(head, () => app.query("DELETE FROM billing_setting"))).toBe("42501");
    expect(await rawAs(head, () => app.query("UPDATE billing_setting SET singleton = false"))).toBe("42501"); // only the value and the version are grantable
    expect(await rawAs(head, () => app.query("UPDATE billing_setting SET interim_every_days = 5, version = version + 1"))).toBeNull(); // rolled back: the head may
    expect(await get()).toMatchObject({ version: cur.version });
  });

  it("the owner cannot add a second row or remove the row either (the guard is on the table, not the role)", async () => {
    const err = await ownerExec("INSERT INTO billing_setting (singleton, interim_every_days) VALUES (true, 7)").catch((e) => e);
    expect(err.code).toBe("HIS36");
    const err2 = await ownerExec("DELETE FROM billing_setting").catch((e) => e);
    expect(err2.code).toBe("HIS36");
  });
});
