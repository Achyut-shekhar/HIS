// The red flags' and the digest's database rules (slice 36, E9, SQLSTATE HIS44), tried in raw SQL: as the app role (no UPDATE or DELETE grant at all: 42501) and as the owner (every right: the guard trigger
// itself raises HIS44, the backstop for a role with more rights). Rule versions, frozen daily numbers, restatements, audience settings, digests and digest flags. Every try is rolled back. Synthetic data.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createStaffUser, createTestContext, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";

let ctx;
let app;
let owner;
let ms; // a medical superintendent: { userId, staffId }
let other; // another member of staff
let gone; // staff who have left
const CODE = "quality.review_overdue";

beforeAll(async () => {
  ctx = await createTestContext();
  const mk = async (opts) => {
    const u = await createStaffUser(ctx.prisma, opts);
    return { userId: u.id, staffId: await staffIdOf(u.id) };
  };
  ms = await mk({ roles: ["medical_superintendent"] });
  other = await mk({ roles: [] });
  gone = await mk({ roles: [], staffStatus: "EXITED" });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  owner = await ownerClient();
}, 120_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await ctx?.close();
});

/** Runs fn on `client` acting as `userId` in a transaction that is always rolled back; resolves to the SQLSTATE of the first failure, or null. */
async function tryOn(client, userId, fn) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn();
    return null;
  } catch (e) {
    return e.code;
  } finally {
    await client.query("ROLLBACK").catch(() => {});
  }
}
const asApp = (userId, fn) => tryOn(app, userId, fn);
const asOwner = (fn) => tryOn(owner, SYSTEM_USER_ID, fn);

const nextVersion = async () => Number((await owner.query("SELECT coalesce(max(version), 0) + 1 AS n FROM mis_red_flag_rule_version WHERE code = $1", [CODE])).rows[0].n);
const ruleSql = `INSERT INTO mis_red_flag_rule_version (code, version, threshold, severity, owner_kind, owner_role_code, owner_staff_id, enabled, valid_from, reason, set_by_staff_id)
                 VALUES ($1, $2::int, $3::int, $4, $5, $6, $7::uuid, true, $8::timestamptz, $9, $10::uuid)`;
/** A new version by the MS, valid now, with overrides: [code, version, threshold, severity, ownerKind, roleCode, staffId, validFrom, reason, setBy]. */
async function ruleArgs(over = {}) {
  const base = { code: CODE, version: await nextVersion(), threshold: 9, severity: "HIGH", kind: "ROLE", role: "quality_team", staff: null, validFrom: new Date(), reason: "Raised after the review of the first month", setBy: ms.staffId, ...over };
  return [base.code, base.version, base.threshold, base.severity, base.kind, base.role, base.staff, base.validFrom, base.reason, base.setBy];
}
const insertRule = async (as, over) => as.query(ruleSql, await ruleArgs(over));

describe("rule versions", () => {
  it("a person adds the next version, valid from now, with a reason", async () => {
    expect(await asApp(ms.userId, async () => insertRule(app))).toBeNull();
  });

  it("the version follows the one before: no gap, no repeat", async () => {
    const n = await nextVersion();
    expect(await asApp(ms.userId, async () => insertRule(app, { version: n + 1 }))).toBe("HIS44");
    expect(await asApp(ms.userId, async () => insertRule(app, { version: n - 1, reason: "Raised after the review" }))).toBe("HIS44");
  });

  it("version 1 is made by the system only (the platform seed), with no reason and no person", async () => {
    expect(await asApp(ms.userId, async () => insertRule(app, { code: "zz.never", version: 1, reason: null, setBy: null }))).toBe("HIS44");
    expect(await asApp(SYSTEM_USER_ID, async () => insertRule(app, { code: "zz.never", version: 1, reason: null, setBy: null }))).toBeNull();
    expect(await asApp(SYSTEM_USER_ID, async () => insertRule(app, { code: "zz.never", version: 1, reason: "a reason" }))).toBe("23514");
  });

  it("a later version has a reason of 5 to 300 characters and the person who made it, who is the signed-in person", async () => {
    expect(await asApp(ms.userId, async () => insertRule(app, { reason: "no" }))).toBe("23514");
    expect(await asApp(ms.userId, async () => insertRule(app, { reason: null }))).toBe("23514");
    expect(await asApp(ms.userId, async () => insertRule(app, { reason: "x".repeat(301) }))).toBe("22001"); // longer than the column
    expect(await asApp(ms.userId, async () => insertRule(app, { setBy: null }))).toBe("HIS44"); // the guard runs before the CHECKs
    expect(await asApp(ms.userId, async () => insertRule(app, { setBy: other.staffId }))).toBe("HIS44");
  });

  it("a person's version is valid from now, never in the past or ahead; the system may date one freely, but never before the one it follows", async () => {
    expect(await asApp(ms.userId, async () => insertRule(app, { validFrom: new Date(Date.now() - 10 * 60_000) }))).toBe("HIS44");
    expect(await asApp(ms.userId, async () => insertRule(app, { validFrom: new Date(Date.now() + 10 * 60_000) }))).toBe("HIS44");
    expect(await asApp(SYSTEM_USER_ID, async () => insertRule(app, { validFrom: new Date(Date.now() + 10 * 60_000), setBy: ms.staffId }))).toBeNull();
    expect(await asApp(SYSTEM_USER_ID, async () => insertRule(app, { validFrom: new Date("1969-01-01T00:00:00Z"), setBy: ms.staffId }))).toBe("HIS44");
  });

  it("an owner is a role that exists or a member of staff who has not left, and exactly one of them", async () => {
    expect(await asApp(ms.userId, async () => insertRule(app, { role: "no_such_role" }))).toBe("HIS44");
    expect(await asApp(ms.userId, async () => insertRule(app, { kind: "STAFF", role: null, staff: gone.staffId }))).toBe("HIS44");
    expect(await asApp(ms.userId, async () => insertRule(app, { kind: "STAFF", role: null, staff: other.staffId }))).toBeNull();
    expect(await asApp(ms.userId, async () => insertRule(app, { kind: "STAFF", role: "quality_team", staff: other.staffId }))).toBe("23514");
    expect(await asApp(ms.userId, async () => insertRule(app, { kind: "ROLE", role: null }))).toBe("HIS44"); // no role of that code (the guard runs before the CHECKs)
    expect(await asApp(ms.userId, async () => insertRule(app, { kind: "TEAM" }))).toBe("23514");
  });

  it("severity and threshold have their shape", async () => {
    expect(await asApp(ms.userId, async () => insertRule(app, { severity: "URGENT" }))).toBe("23514");
    expect(await asApp(ms.userId, async () => insertRule(app, { threshold: -1 }))).toBe("23514");
    expect(await asApp(ms.userId, async () => insertRule(app, { threshold: 1001 }))).toBe("23514");
  });

  it("no change, no delete: the app has no grant; the guard refuses even the owner (HIS44)", async () => {
    const upd = "UPDATE mis_red_flag_rule_version SET threshold = threshold + 1 WHERE code = $1";
    const del = "DELETE FROM mis_red_flag_rule_version WHERE code = $1";
    expect(await asApp(ms.userId, () => app.query(upd, [CODE]))).toBe("42501");
    expect(await asApp(ms.userId, () => app.query(del, [CODE]))).toBe("42501");
    expect(await asOwner(() => owner.query(upd, [CODE]))).toBe("HIS44");
    expect(await asOwner(() => owner.query(del, [CODE]))).toBe("HIS44");
  });

  it("the platform seed made version 1 of every signal, set by no one", async () => {
    const { rows } = await owner.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE reason IS NULL AND set_by_staff_id IS NULL AND valid_from < '1971-01-01') AS ok FROM mis_red_flag_rule_version WHERE version = 1");
    expect(Number(rows[0].n)).toBeGreaterThanOrEqual(12);
    expect(Number(rows[0].ok)).toBe(Number(rows[0].n));
  });
});

describe("frozen daily numbers", () => {
  const ins = (date, code, value) => app.query("INSERT INTO mis_daily_value (date, measure_code, value, frozen_at) VALUES ($1::date, $2, $3::bigint, now())", [date, code, value]);
  it("a value is inserted once for a date and a measure; null is a value; a negative is not", async () => {
    expect(await asApp(ms.userId, () => ins("2040-01-01", "opd.visits", 120))).toBeNull();
    expect(await asApp(ms.userId, () => ins("2040-01-01", "ipd.beds_occupied", null))).toBeNull();
    expect(await asApp(ms.userId, async () => { await ins("2040-01-01", "opd.visits", 1); await ins("2040-01-01", "opd.visits", 2); })).toBe("23505");
    expect(await asApp(ms.userId, () => ins("2040-01-01", "opd.visits", -1))).toBe("23514");
    expect(await asApp(ms.userId, () => ins("2040-01-01", "Bad Code", 1))).toBe("23514");
  });
  it("it never changes: no grant for the app, HIS44 for the owner", async () => {
    const seed = async () => ins("2040-01-02", "opd.visits", 5);
    expect(await asApp(ms.userId, async () => { await seed(); await app.query("UPDATE mis_daily_value SET value = 6 WHERE date = '2040-01-02'"); })).toBe("42501");
    expect(await asApp(ms.userId, async () => { await seed(); await app.query("DELETE FROM mis_daily_value WHERE date = '2040-01-02'"); })).toBe("42501");
    expect(await asOwner(async () => { await owner.query("INSERT INTO mis_daily_value (date, measure_code, value, frozen_at) VALUES ('2040-01-02', 'opd.visits', 5, now())"); await owner.query("UPDATE mis_daily_value SET value = 6 WHERE date = '2040-01-02'"); })).toBe("HIS44");
    expect(await asOwner(async () => { await owner.query("INSERT INTO mis_daily_value (date, measure_code, value, frozen_at) VALUES ('2040-01-02', 'opd.visits', 5, now())"); await owner.query("DELETE FROM mis_daily_value WHERE date = '2040-01-02'"); })).toBe("HIS44");
  });
  it("a write without a signed-in user fails (the audit stamp needs one)", async () => {
    await app.query("BEGIN");
    try {
      await expect(ins("2040-01-03", "opd.visits", 1)).rejects.toThrow();
    } finally {
      await app.query("ROLLBACK");
    }
  });
});

describe("restatements", () => {
  const frozen = (value) => app.query("INSERT INTO mis_daily_value (date, measure_code, value, frozen_at) VALUES ('2040-02-01', 'opd.visits', $1::bigint, now())", [value]);
  const restate = (over = {}) => {
    const r = { date: "2040-02-01", code: "opd.visits", was: 10, now: 12, found: "2040-02-02", ...over };
    return app.query("INSERT INTO mis_restatement (date, measure_code, frozen_value, new_value, found_on) VALUES ($1::date, $2, $3::bigint, $4::bigint, $5::date)", [r.date, r.code, r.was, r.now, r.found]);
  };
  it("restates a frozen number: the value named is the frozen one, the new one differs, the recount came after the day", async () => {
    expect(await asApp(ms.userId, async () => { await frozen(10); await restate(); })).toBeNull();
    expect(await asApp(ms.userId, async () => { await frozen(null); await restate({ was: null, now: 3 }); })).toBeNull();
    expect(await asApp(ms.userId, async () => { await frozen(10); await restate({ was: 11 }); })).toBe("HIS44");
    expect(await asApp(ms.userId, async () => restate())).toBe("HIS44"); // nothing frozen for that date
    expect(await asApp(ms.userId, async () => { await frozen(10); await restate({ now: 10 }); })).toBe("23514");
    expect(await asApp(ms.userId, async () => { await frozen(10); await restate({ found: "2040-02-01" }); })).toBe("23514");
    expect(await asApp(ms.userId, async () => { await frozen(10); await restate(); await restate({ now: 13 }); })).toBe("23505"); // once per day found
    expect(await asApp(ms.userId, async () => { await frozen(10); await restate(); await restate({ now: 13, found: "2040-02-03" }); })).toBeNull();
  });
  it("it never changes: no grant for the app, HIS44 for the owner", async () => {
    expect(await asApp(ms.userId, async () => { await frozen(10); await restate(); await app.query("UPDATE mis_restatement SET new_value = 99"); })).toBe("42501");
    expect(await asApp(ms.userId, async () => { await frozen(10); await restate(); await app.query("DELETE FROM mis_restatement"); })).toBe("42501");
    const plant = async () => {
      await owner.query("INSERT INTO mis_daily_value (date, measure_code, value, frozen_at) VALUES ('2040-02-01', 'opd.visits', 10, now())");
      await owner.query("INSERT INTO mis_restatement (date, measure_code, frozen_value, new_value, found_on) VALUES ('2040-02-01', 'opd.visits', 10, 12, '2040-02-02')");
    };
    expect(await asOwner(async () => { await plant(); await owner.query("UPDATE mis_restatement SET new_value = 99"); })).toBe("HIS44");
    expect(await asOwner(async () => { await plant(); await owner.query("DELETE FROM mis_restatement"); })).toBe("HIS44");
  });
});

describe("the digest audience setting", () => {
  const set = (as, over = {}) => {
    const s = { liveFrom: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), reason: "Two weeks of shadow are done", setAt: new Date(), setBy: ms.staffId, ...over };
    return as.query("INSERT INTO mis_digest_setting (live_from, reason, set_at, set_by_staff_id) VALUES ($1::date, $2, $3::timestamptz, $4::uuid)", [s.liveFrom, s.reason, s.setAt, s.setBy]);
  };
  it("a person sets a date from today on, as themselves, now", async () => {
    expect(await asApp(ms.userId, () => set(app))).toBeNull();
    expect(await asApp(ms.userId, () => set(app, { liveFrom: new Date().toISOString().slice(0, 10) }))).toBeNull();
    expect(await asApp(ms.userId, () => set(app, { liveFrom: "2020-01-01" }))).toBe("HIS44");
    expect(await asApp(ms.userId, () => set(app, { setBy: other.staffId }))).toBe("HIS44");
    expect(await asApp(ms.userId, () => set(app, { setAt: new Date(Date.now() - 10 * 60_000) }))).toBe("HIS44");
    expect(await asApp(ms.userId, () => set(app, { reason: "no" }))).toBe("23514");
  });
  it("the system user (the demo seed) may date a setting in the past, but its date is still not before the day it is set", async () => {
    const past = new Date(Date.now() - 20 * 86_400_000);
    const day = past.toISOString().slice(0, 10);
    expect(await asApp(SYSTEM_USER_ID, () => set(app, { setAt: past, liveFrom: day }))).toBeNull();
    expect(await asApp(SYSTEM_USER_ID, () => set(app, { setAt: past, liveFrom: "2000-01-01" }))).toBe("HIS44");
  });
  it("it never changes: no grant for the app, HIS44 for the owner", async () => {
    expect(await asApp(ms.userId, async () => { await set(app); await app.query("UPDATE mis_digest_setting SET reason = 'changed again'"); })).toBe("42501");
    expect(await asApp(ms.userId, async () => { await set(app); await app.query("DELETE FROM mis_digest_setting"); })).toBe("42501");
    const plant = () => owner.query("INSERT INTO mis_digest_setting (live_from, reason, set_at, set_by_staff_id) VALUES (current_date + 1, 'planted by a test', now(), $1::uuid)", [ms.staffId]);
    expect(await asOwner(async () => { await plant(); await owner.query("UPDATE mis_digest_setting SET reason = 'changed again'"); })).toBe("HIS44");
    expect(await asOwner(async () => { await plant(); await owner.query("DELETE FROM mis_digest_setting"); })).toBe("HIS44");
  });
});

describe("digests and their flags", () => {
  const ruleOf = async (code) => (await owner.query("SELECT id::text AS id FROM mis_red_flag_rule_version WHERE code = $1 AND version = 1", [code])).rows[0].id;
  const digest = async (as, date = "2040-03-01", audience = "SHADOW") => (await as.query("INSERT INTO mis_digest (date, built_at, audience, late, numbers, restatements) VALUES ($1::date, now(), $2, false, '[]', '[]') RETURNING id::text AS id", [date, audience])).rows[0].id;
  const flag = async (as, digestId, over = {}) => {
    const f = { code: CODE, rule: await ruleOf(over.ruleOf ?? CODE), severity: "HIGH", count: 3, items: "[]", owner: '{"kind":"ROLE","roleCode":"quality_team","roleName":"Quality team","holders":[]}', createdAt: null, ...over };
    return as.query(
      `INSERT INTO mis_digest_flag (digest_id, signal_code, rule_version_id, severity, owner, count, items${f.createdAt ? ", created_at" : ""}) VALUES ($1::uuid, $2, $3::uuid, $4, $5::jsonb, $6::int, $7::jsonb${f.createdAt ? ", $8::timestamptz" : ""})`,
      [digestId, f.code, f.rule, f.severity, f.owner, f.count, f.items, ...(f.createdAt ? [f.createdAt] : [])],
    );
  };
  it("a digest has its date once and an audience of SHADOW or LIVE", async () => {
    expect(await asApp(ms.userId, async () => { await digest(app); })).toBeNull();
    expect(await asApp(ms.userId, async () => { await digest(app); await digest(app); })).toBe("23505");
    expect(await asApp(ms.userId, async () => { await digest(app, "2040-03-01", "ALL"); })).toBe("23514");
    expect(await asApp(ms.userId, () => app.query("INSERT INTO mis_digest (date, built_at, audience, late, numbers, restatements) VALUES ('2040-03-02', now(), 'LIVE', false, '{}', '[]')"))).toBe("23514");
  });
  it("a flag is written with its digest, names a rule version of its own signal, has a count and at most 50 items", async () => {
    expect(await asApp(ms.userId, async () => { await flag(app, await digest(app)); })).toBeNull();
    expect(await asApp(ms.userId, async () => { await flag(app, await digest(app), { ruleOf: "quality.complaint_overdue" }); })).toBe("HIS44"); // another signal's version
    // A flag added to a digest an earlier transaction wrote is refused (the audit stamp sets created_at to the transaction's own time, so the two differ).
    const earlier = (await ownerExec("INSERT INTO mis_digest (date, built_at, audience, late, numbers, restatements) VALUES ('2040-03-09', now(), 'SHADOW', false, '[]', '[]') RETURNING id::text AS id")).rows[0].id;
    expect(await asApp(ms.userId, async () => { await flag(app, earlier); })).toBe("HIS44");
    expect(await asApp(ms.userId, async () => { await flag(app, await digest(app), { count: 0 }); })).toBe("23514");
    expect(await asApp(ms.userId, async () => { await flag(app, await digest(app), { items: JSON.stringify(Array.from({ length: 51 }, (_, i) => ({ ref: `R${i}` }))) }); })).toBe("23514");
    expect(await asApp(ms.userId, async () => { await flag(app, await digest(app), { severity: "URGENT" }); })).toBe("23514");
    expect(await asApp(ms.userId, async () => { const id = await digest(app); await flag(app, id); await flag(app, id); })).toBe("23505"); // one flag per signal
  });
  it("a digest and its flags never change: no grant for the app, HIS44 for the owner", async () => {
    for (const sql of ["UPDATE mis_digest SET late = true", "DELETE FROM mis_digest", "UPDATE mis_digest_flag SET count = 9", "DELETE FROM mis_digest_flag"]) {
      expect(await asApp(ms.userId, async () => { await flag(app, await digest(app)); await app.query(sql); }), sql).toBe("42501");
    }
    const plant = async () => {
      const d = (await owner.query("INSERT INTO mis_digest (date, built_at, audience, late, numbers, restatements) VALUES ('2040-03-05', now(), 'SHADOW', false, '[]', '[]') RETURNING id::text AS id")).rows[0].id;
      await owner.query("INSERT INTO mis_digest_flag (digest_id, signal_code, rule_version_id, severity, owner, count, items) VALUES ($1::uuid, $2, $3::uuid, 'HIGH', '{}', 1, '[]')", [d, CODE, await ruleOf(CODE)]);
    };
    for (const sql of ["UPDATE mis_digest SET late = true", "DELETE FROM mis_digest", "UPDATE mis_digest_flag SET count = 9", "DELETE FROM mis_digest_flag"]) {
      expect(await asOwner(async () => { await plant(); await owner.query(sql); }), sql).toBe("HIS44");
    }
  });
});

describe("privileges", () => {
  const can = async (role, table, priv) => (await owner.query("SELECT has_table_privilege($1, $2, $3) AS ok", [role, `public.${table}`, priv])).rows[0].ok;
  const tables = ["mis_red_flag_rule_version", "mis_daily_value", "mis_restatement", "mis_digest_setting", "mis_digest", "mis_digest_flag"];
  it("the app can read and insert, never update or delete; no role can truncate or add triggers", async () => {
    for (const t of tables) {
      expect(await can("his_app", t, "SELECT"), t).toBe(true);
      expect(await can("his_app", t, "INSERT"), t).toBe(true);
      for (const p of ["UPDATE", "DELETE", "TRUNCATE", "TRIGGER", "REFERENCES"]) expect(await can("his_app", t, p), `${p} ${t}`).toBe(false);
    }
  });
  it("reports read the aggregate numbers only: the daily values and restatements, nothing else of the slice", async () => {
    for (const t of ["mis_daily_value", "mis_restatement"]) expect(await can("his_report", t, "SELECT"), t).toBe(true);
    for (const t of ["mis_red_flag_rule_version", "mis_digest_setting", "mis_digest", "mis_digest_flag"]) expect(await can("his_report", t, "SELECT"), t).toBe(false);
    for (const t of tables) for (const p of ["INSERT", "UPDATE", "DELETE"]) expect(await can("his_report", t, p), `${p} ${t}`).toBe(false);
  });
  it("every table is audited (stamp)", async () => {
    for (const t of tables) {
      const { rows } = await owner.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = $1::regclass AND NOT tgisinternal", [`public.${t}`]);
      expect(rows[0].n, t).toBeGreaterThanOrEqual(2); // the stamp and the guard
    }
  });
});
