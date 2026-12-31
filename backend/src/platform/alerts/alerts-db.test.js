// The alert engine's database rules (slice 34, E6, SQLSTATE HIS42), tried in raw SQL as the app role: the alert's states and levels, who may acknowledge, the recipients, the insert-only
// timeline and acknowledgement times, the shape checks. Every try is rolled back. Synthetic data.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createStaffUser, createTestContext, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";

let ctx;
let app;
let a; // a doctor who is told of the alert
let b; // a member of staff who is not
let ms; // the medical superintendent: holds alerts.settings.manage
let gone; // staff who have left
const NOW = () => new Date();

beforeAll(async () => {
  ctx = await createTestContext();
  const mk = async (opts) => {
    const u = await createStaffUser(ctx.prisma, opts);
    return { userId: u.id, staffId: await staffIdOf(u.id) };
  };
  a = await mk({ roles: [] });
  b = await mk({ roles: [] });
  gone = await mk({ roles: [], staffStatus: "EXITED" });
  ms = await mk({ roles: ["medical_superintendent"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 120_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
});

/** Runs fn as the app role acting as `userId` in a transaction that is always rolled back; resolves to the SQLSTATE of the first failure, or null. */
async function tryAs(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn();
    return null;
  } catch (e) {
    return e.code;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
const insertAlert = (over = {}) => {
  const r = { kind: "lab.critical_value", severity: "CRITICAL", level: 1, status: "OPEN", ...over };
  return app.query(
    `INSERT INTO alert (id, kind, severity, source_kind, source_id, title, raised_at, level, level_started_at, status)
     VALUES ($1::uuid, $2, $3, 'lab_critical_entry', $4::uuid, 'Critical value: Test', $5::timestamptz, $6::int, $5::timestamptz, $7) RETURNING id`,
    [r.id ?? randomUUID(), r.kind, r.severity, randomUUID(), r.at ?? NOW(), r.level, r.status],
  );
};
const withAlert = async (userId, fn) => {
  const id = randomUUID();
  return tryAs(userId, async () => {
    await insertAlert({ id });
    await app.query("INSERT INTO alert_recipient (alert_id, level, staff_id, added_at) VALUES ($1::uuid, 1, $2::uuid, now())", [id, a.staffId]);
    await fn(id);
  });
};

describe("the alert guard", () => {
  it("an alert is raised OPEN at level 1 and untouched, never deleted", async () => {
    expect(await tryAs(a.userId, () => insertAlert())).toBeNull();
    expect(await tryAs(a.userId, () => insertAlert({ level: 2 }))).toBe("HIS42");
    expect(await tryAs(a.userId, () => insertAlert({ status: "SETTLED" }))).toBe("HIS42");
    expect(await tryAs(a.userId, () => insertAlert({ status: "ACKNOWLEDGED" }))).toBe("HIS42");
    expect(await tryAs(a.userId, () => app.query("INSERT INTO alert (kind, severity, source_kind, source_id, title, raised_at, level_started_at) VALUES ('lab.critical_value', 'CRITICAL', 'x', $1::uuid, 'T', now(), now() + interval '1 second')", [randomUUID()]))).toBe("HIS42");
    expect(await tryAs(a.userId, () => app.query("INSERT INTO alert (kind, severity, source_kind, source_id, title, raised_at, level_started_at) VALUES ('Bad Kind', 'CRITICAL', 'x', $1::uuid, 'T', now(), now())", [randomUUID()]))).toBe("23514");
    expect(await withAlert(a.userId, (id) => app.query("DELETE FROM alert WHERE id = $1::uuid", [id]))).toBe("42501");
  });

  it("one open alert per kind and source", async () => {
    const source = randomUUID();
    const ins = () => app.query("INSERT INTO alert (kind, severity, source_kind, source_id, title, raised_at, level_started_at) VALUES ('lab.critical_value', 'CRITICAL', 'lab_critical_entry', $1::uuid, 'T', now(), now())", [source]);
    expect(await tryAs(a.userId, async () => { await ins(); await ins(); })).toBe("23505");
  });

  it("moves up one level at a time, never down, and what it is about never changes", async () => {
    expect(await withAlert(a.userId, (id) => app.query("UPDATE alert SET level = 2, level_started_at = now(), version = version + 1 WHERE id = $1::uuid", [id]))).toBeNull();
    expect(await withAlert(a.userId, (id) => app.query("UPDATE alert SET level = 3, level_started_at = now() WHERE id = $1::uuid", [id]))).toBe("HIS42");
    expect(await withAlert(a.userId, (id) => app.query("UPDATE alert SET level = 1 WHERE id = $1::uuid", [id]))).toBe("HIS42");
    expect(await withAlert(a.userId, async (id) => {
      await app.query("UPDATE alert SET level = 2, level_started_at = now() WHERE id = $1::uuid", [id]);
      await app.query("UPDATE alert SET level = 2 WHERE id = $1::uuid", [id]);
    })).toBe("HIS42"); // staying put is not moving up
    for (const col of ["kind", "title", "patient_id", "named_staff_id", "raised_at"]) {
      expect(await withAlert(a.userId, (id) => app.query(`UPDATE alert SET ${col} = ${col} WHERE id = $1::uuid`, [id])), col).toBe("42501"); // no grant to change them at all
    }
  });

  it("acknowledging needs a recipient of a level reached who is the signed-in person; it then ends all change", async () => {
    const ack = (id, staff) => app.query("UPDATE alert SET status = 'ACKNOWLEDGED', acknowledged_by_staff_id = $2::uuid, acknowledged_at = now() WHERE id = $1::uuid", [id, staff]);
    expect(await withAlert(a.userId, (id) => ack(id, a.staffId))).toBeNull();
    expect(await withAlert(b.userId, (id) => ack(id, b.staffId))).toBe("HIS42"); // not told
    expect(await withAlert(b.userId, (id) => ack(id, a.staffId))).toBe("HIS42"); // naming the recipient
    expect(await withAlert(a.userId, (id) => ack(id, b.staffId))).toBe("HIS42");
    expect(await tryAs(SYSTEM_USER_ID, async () => {
      const id = randomUUID();
      await insertAlert({ id });
      await app.query("INSERT INTO alert_recipient (alert_id, level, staff_id, added_at) VALUES ($1::uuid, 1, $2::uuid, now())", [id, a.staffId]);
      await ack(id, a.staffId);
    })).toBe("HIS42"); // the system is nobody's staff record
    // A recipient of level 2 is not told yet at level 1: acknowledging then is refused.
    expect(await tryAs(a.userId, async () => {
      const id = randomUUID();
      await insertAlert({ id });
      await app.query("INSERT INTO alert_recipient (alert_id, level, staff_id, added_at) VALUES ($1::uuid, 1, $2::uuid, now())", [id, b.staffId]);
      await ack(id, a.staffId);
    })).toBe("HIS42");
    expect(await withAlert(a.userId, async (id) => {
      await ack(id, a.staffId);
      await app.query("UPDATE alert SET ack_note = 'again' WHERE id = $1::uuid", [id]);
    })).toBe("HIS42");
    expect(await withAlert(a.userId, async (id) => {
      await ack(id, a.staffId);
      await app.query("UPDATE alert SET status = 'SETTLED', acknowledged_by_staff_id = NULL, acknowledged_at = NULL, settled_at = now(), settled_reason = 'SOURCE_CLOSED' WHERE id = $1::uuid", [id]);
    })).toBe("HIS42");
  });

  it("settling is by anyone who closes the source, with a reason; a settled alert never changes", async () => {
    const settle = (id) => app.query("UPDATE alert SET status = 'SETTLED', settled_at = now(), settled_reason = 'SOURCE_CLOSED' WHERE id = $1::uuid", [id]);
    expect(await withAlert(b.userId, (id) => settle(id))).toBeNull();
    expect(await withAlert(b.userId, (id) => app.query("UPDATE alert SET status = 'SETTLED', settled_at = now() WHERE id = $1::uuid", [id]))).toBe("23514"); // a reason
    expect(await withAlert(b.userId, async (id) => { await settle(id); await app.query("UPDATE alert SET level = 2 WHERE id = $1::uuid", [id]); })).toBe("HIS42");
    expect(await withAlert(b.userId, async (id) => { await settle(id); await settle(id); })).toBe("HIS42");
    expect(await withAlert(b.userId, (id) => app.query("UPDATE alert SET status = 'SETTLED', settled_at = now(), settled_reason = 'SOURCE_CLOSED', level = 2, level_started_at = now() WHERE id = $1::uuid", [id]))).toBe("HIS42"); // not while moving
  });
});

describe("the recipients, the timeline and the acknowledgement times", () => {
  it("a recipient is added once, for the level an open alert is at, a member of staff who has not left; never changed or removed", async () => {
    const add = (id, staff, level = 1) => app.query("INSERT INTO alert_recipient (alert_id, level, staff_id, added_at) VALUES ($1::uuid, $2::int, $3::uuid, now())", [id, level, staff]);
    expect(await tryAs(a.userId, async () => { const id = randomUUID(); await insertAlert({ id }); await add(id, b.staffId); })).toBeNull();
    expect(await tryAs(a.userId, async () => { const id = randomUUID(); await insertAlert({ id }); await add(id, b.staffId, 2); })).toBe("HIS42"); // not the level it is at
    expect(await tryAs(a.userId, async () => { const id = randomUUID(); await insertAlert({ id }); await add(id, gone.staffId); })).toBe("HIS42");
    expect(await tryAs(a.userId, async () => { const id = randomUUID(); await insertAlert({ id }); await add(id, b.staffId); await add(id, b.staffId); })).toBe("23505");
    expect(await tryAs(a.userId, async () => {
      const id = randomUUID();
      await insertAlert({ id });
      await app.query("UPDATE alert SET status = 'SETTLED', settled_at = now(), settled_reason = 'SOURCE_CLOSED' WHERE id = $1::uuid", [id]);
      await add(id, b.staffId);
    })).toBe("HIS42"); // only for an open alert
    expect(await withAlert(a.userId, (id) => app.query("UPDATE alert_recipient SET staff_id = $2::uuid WHERE alert_id = $1::uuid", [id, b.staffId]))).toBe("42501");
    expect(await withAlert(a.userId, (id) => app.query("DELETE FROM alert_recipient WHERE alert_id = $1::uuid", [id]))).toBe("42501");
  });

  it("the timeline and the acknowledgement times are insert-only (the app role has no grant; the owner meets the guard)", async () => {
    const owner = await ownerClient();
    try {
      const id = randomUUID();
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [a.userId]);
      await owner.query("INSERT INTO alert (id, kind, severity, source_kind, source_id, title, raised_at, level_started_at) VALUES ($1::uuid, 'lab.critical_value', 'CRITICAL', 'lab_critical_entry', $2::uuid, 'T', now(), now())", [id, randomUUID()]);
      await owner.query("INSERT INTO alert_event (alert_id, kind, level, at) VALUES ($1::uuid, 'RAISED', 1, now())", [id]);
      await owner.query("SAVEPOINT s1");
      await expect(owner.query("UPDATE alert_event SET note = 'x' WHERE alert_id = $1::uuid", [id])).rejects.toMatchObject({ code: "HIS42" });
      await owner.query("ROLLBACK TO SAVEPOINT s1");
      await expect(owner.query("DELETE FROM alert_event WHERE alert_id = $1::uuid", [id])).rejects.toMatchObject({ code: "HIS42" });
      await owner.query("ROLLBACK TO SAVEPOINT s1");
      await expect(owner.query("UPDATE alert_ack_setting SET minutes = 10 WHERE kind = 'lab.critical_value' AND level = 1")).rejects.toMatchObject({ code: "HIS42" });
      await owner.query("ROLLBACK TO SAVEPOINT s1");
      await expect(owner.query("DELETE FROM alert_ack_setting")).rejects.toMatchObject({ code: "HIS42" });
      await owner.query("ROLLBACK");
    } finally {
      await owner.end();
    }
    expect(await tryAs(a.userId, () => app.query("UPDATE alert_event SET note = 'x'"))).toBe("42501");
    expect(await tryAs(a.userId, () => app.query("DELETE FROM alert_event"))).toBe("42501");
    expect(await tryAs(a.userId, () => app.query("UPDATE alert_ack_setting SET minutes = 10"))).toBe("42501");
    expect(await tryAs(a.userId, () => app.query("DELETE FROM alert_ack_setting"))).toBe("42501");
  });

  it("an acknowledgement time is set by the signed-in person from now on, 5 to 1440 in steps of 5, with a reason", async () => {
    const set = (staff, minutes, from = "now()", reason = "A reason") =>
      app.query("INSERT INTO alert_ack_setting (kind, level, minutes, effective_from, reason, set_by_staff_id) VALUES ('lab.critical_value', 1, $1::int, " + from + ", $2, $3::uuid)", [minutes, reason, staff]);
    expect(await tryAs(ms.userId, () => set(ms.staffId, 45))).toBeNull();
    expect(await tryAs(ms.userId, () => set(ms.staffId, 45, "now() + interval '1 day'"))).toBeNull();
    expect(await tryAs(ms.userId, () => set(ms.staffId, 45, "now() - interval '1 day'"))).toBe("HIS42"); // not in the past
    expect(await tryAs(ms.userId, () => set(b.staffId, 45))).toBe("HIS42"); // not as someone else
    expect(await tryAs(ms.userId, () => set(null, 45))).toBe("HIS42"); // not as no one
    for (const minutes of [0, 4, 7, 1445]) expect(await tryAs(ms.userId, () => set(ms.staffId, minutes)), `minutes ${minutes}`).toBe("23514");
    expect(await tryAs(ms.userId, () => set(ms.staffId, 45, "now()", "  "))).toBe("23514");
    expect(await tryAs(ms.userId, () => app.query("INSERT INTO alert_ack_setting (kind, level, minutes, effective_from, reason, set_by_staff_id) VALUES ('lab.critical_value', 10, 30, now(), 'r', $1::uuid)", [ms.staffId]))).toBe("23514");
    // not by a login without alerts.settings.manage, even as themselves
    expect(await tryAs(a.userId, () => set(a.staffId, 1440))).toBe("HIS42");
  });

  it("starting values are seeded once per kind and level with a deadline, set by no one, in force from the start of time", async () => {
    const { rows } = await ownerExec("SELECT kind, level, minutes, set_by_staff_id, effective_from FROM alert_ack_setting WHERE set_by_staff_id IS NULL ORDER BY kind, level");
    expect(rows.map((r) => `${r.kind}:${r.level}:${r.minutes}`)).toEqual(["lab.critical_value:1:30", "lab.critical_value:2:15", "quality.complaint:1:1440", "quality.serious_incident:1:30", "radiology.critical_finding:1:30", "radiology.critical_finding:2:15"]);
    for (const r of rows) expect(r.effective_from.getTime()).toBe(0);
  });
});
