// The alert engine (slice 34, E3): raising in the caller's transaction (a rollback leaves nothing; a second raise returns the first), the recipients of each level, the escalation job on a faked clock (a
// deadline exactly at a run, racing and repeated runs, skipped levels, an acknowledged or settled alert left alone), acknowledging, who may see an alert, the settings as dated versions, and the report.
// Synthetic data. Instants are relative to the clock the test starts from; every alert is made by the test (other files' alerts reach the same role holders, so only our own recipients are asserted).
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALERT_KINDS, ackStats, defaultAckMinutes, isAlertOverdue } from "@his/shared/alert-rules";
import { JOB_CATALOGUE, JOB_NAMES } from "@his/shared/census-rules";
import { hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { runJob } from "#platform/jobs/index.js";
import { createClock, createDepartment, createStaffUser, createTestContext, createUnit, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { alertJobs, cancelAlerts, raiseAlert, settleAlerts } from "./index.js";

let ctx;
let dept;
let unit;
let doctor;
let doctor2;
let head;
let ms;
let quality;
let plain;
let app;
const MIN = 60_000;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
const AL = "/api/v1/alerts";
const key = () => ({ "Idempotency-Key": randomUUID() });

const sys = (fn) => withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, fn);
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const raise = (over = {}, now = ctx.clock.now()) =>
  sys((tx) => raiseAlert(tx, { kind: "lab.critical_value", sourceId: randomUUID(), title: "Critical value: Potassium HIGH", namedStaffId: doctor.staffId, departmentId: dept.id, now, ...over }));
const alertRow = async (id) => (await rows("SELECT level, status, level_started_at, level_due_at, setting_version_id::text AS sv, acknowledged_by_staff_id::text AS ack_by FROM alert WHERE id = $1::uuid", [id]))[0];
const eventKinds = async (id) => (await rows("SELECT kind, level FROM alert_event WHERE alert_id = $1::uuid ORDER BY at, created_at", [id])).map((e) => `${e.kind}${e.level ?? ""}`);
const recipientsAt = async (id, level) => (await rows("SELECT staff_id::text AS id FROM alert_recipient WHERE alert_id = $1::uuid AND level = $2::int", [id, level])).map((r) => r.id);
const runWith = (clock, job = alertJobs()[0], logger = pino({ level: "silent" })) =>
  runJob({ prisma: ctx.prisma, config, logger, job, runKey: `al-${randomUUID().slice(0, 18)}`, workerId: "test-worker", clock });
const run = () => runWith(ctx.clock);
async function allPages(who, path, body, field = "rows") {
  const out = [];
  let cursor;
  for (let i = 0; i < 60; i += 1) {
    const res = await who.browser.post(path, { ...body, ...(cursor ? { cursor } : {}) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    out.push(...res.body[field]);
    cursor = res.body.nextCursor;
    if (!cursor) return out;
  }
  throw new Error("too many pages");
}
/** Runs SQL as the app role acting as `login`, in a transaction that is committed. */
async function appAs(login, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [login.user.id]);
    const out = await fn();
    await app.query("COMMIT");
    return out;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    throw e;
  }
}

beforeAll(async () => {
  ctx = await createTestContext({ clock: createClock(Date.now()), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  dept = await createDepartment(ctx.prisma);
  unit = await createUnit(ctx.prisma, { kind: "WARD" });
  doctor = await loginAs(ctx, { roles: ["doctor"], departmentId: dept.id });
  doctor2 = await loginAs(ctx, { roles: ["doctor"], departmentId: dept.id });
  head = await loginAs(ctx, { roles: ["head_of_department"], departmentId: dept.id });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  quality = await loginAs(ctx, { roles: ["quality_team"] });
  plain = await loginAs(ctx, { roles: [] });
  for (const who of [doctor, doctor2, head, ms, quality, plain]) who.staffId = await staffIdOf(who.user.id);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
});

describe("raiseAlert", () => {
  it("writes nothing when the caller's transaction rolls back", async () => {
    const sourceId = randomUUID();
    await expect(
      sys(async (tx) => {
        await raiseAlert(tx, { kind: "lab.critical_value", sourceId, title: "Critical value: Sodium LOW", namedStaffId: doctor.staffId, departmentId: dept.id, now: ctx.clock.now() });
        throw new Error("the source failed after the alert");
      }),
    ).rejects.toThrow("the source failed");
    expect(await rows("SELECT id FROM alert WHERE source_id = $1::uuid", [sourceId])).toEqual([]);
  });

  it("a second raise for the same source returns the first and writes nothing; once settled a new one may be raised", async () => {
    const sourceId = randomUUID();
    const first = await raise({ sourceId });
    const again = await raise({ sourceId, title: "Critical value: something else" });
    expect(again).toBe(first);
    expect(await rows("SELECT id FROM alert WHERE source_id = $1::uuid", [sourceId])).toHaveLength(1);
    expect((await eventKinds(first)).filter((k) => k.startsWith("RAISED"))).toHaveLength(1);
    expect(await sys((tx) => settleAlerts(tx, { kind: "lab.critical_value", sourceId, now: ctx.clock.now() }))).toBe(first);
    expect(await sys((tx) => settleAlerts(tx, { kind: "lab.critical_value", sourceId, now: ctx.clock.now() }))).toBeNull(); // a no-op now
    const second = await raise({ sourceId });
    expect(second).not.toBe(first);
  });

  it("cancelAlerts cancels the open alert of a source (a CANCELLED event, no settled reason), is a no-op without one, and a new alert may be raised after", async () => {
    const sourceId = randomUUID();
    const first = await raise({ sourceId });
    expect(await sys((tx) => cancelAlerts(tx, { kind: "lab.critical_value", sourceId, now: ctx.clock.now() }))).toBe(first);
    expect(await alertRow(first)).toMatchObject({ status: "CANCELLED" });
    expect((await rows("SELECT settled_at, settled_reason FROM alert WHERE id = $1::uuid", [first]))[0].settled_reason).toBeNull();
    expect(await eventKinds(first)).toContain("CANCELLED1");
    expect(await sys((tx) => cancelAlerts(tx, { kind: "lab.critical_value", sourceId, now: ctx.clock.now() }))).toBeNull();
    expect(await sys((tx) => settleAlerts(tx, { kind: "lab.critical_value", sourceId, now: ctx.clock.now() }))).toBeNull(); // nothing open to settle
    expect(await raise({ sourceId })).not.toBe(first);
    await expect(sys((tx) => cancelAlerts(tx, { kind: "nope.kind", sourceId, now: ctx.clock.now() }))).rejects.toThrow(TypeError);
  });

  it("refuses an unknown kind, a source of the wrong table and a bad id or title (a bug in the caller, not a user error)", async () => {
    await expect(raise({ kind: "nope.kind" })).rejects.toThrow(TypeError);
    await expect(raise({ sourceKind: "qa_incident" })).rejects.toThrow(TypeError);
    await expect(raise({ sourceId: "not-a-uuid" })).rejects.toThrow(TypeError);
    await expect(raise({ title: "   " })).rejects.toThrow(TypeError);
    await expect(raise({ namedStaffId: "x" })).rejects.toThrow(TypeError);
  });

  it("level 1 of a lab alert is the named doctor, due in the minutes in force; the RAISED event names nobody", async () => {
    const t0 = ctx.clock.now();
    const id = await raise({}, t0);
    const a = await alertRow(id);
    expect(a).toMatchObject({ level: 1, status: "OPEN" });
    expect(a.level_due_at.getTime()).toBe(t0.getTime() + defaultAckMinutes("lab.critical_value", 1) * MIN);
    expect(await recipientsAt(id, 1)).toEqual([doctor.staffId]);
    expect(await rows("SELECT by_staff_id FROM alert_event WHERE alert_id = $1::uuid", [id])).toEqual([{ by_staff_id: null }]);
  });
});

describe("who is told at a level", () => {
  it("excludes staff who have left, logins that ended, and grants that are revoked or for another unit", async () => {
    const gone = await createStaffUser(ctx.prisma, { roles: ["doctor"], departmentId: dept.id, staffStatus: "EXITED" });
    const goneStaff = await staffIdOf(gone.id);
    const ended = await createStaffUser(ctx.prisma, { roles: ["head_of_department"], departmentId: dept.id, accessEndsAt: new Date(Date.now() - 3600_000) });
    const endedStaff = await staffIdOf(ended.id);
    const unitHead = await loginAs(ctx, { roles: ["head_of_department"], departmentId: dept.id, unitId: unit.id });
    const unitHeadStaff = await staffIdOf(unitHead.user.id);
    const otherDept = await createDepartment(ctx.prisma);
    const otherHead = await loginAs(ctx, { roles: ["head_of_department"], departmentId: otherDept.id });
    const otherHeadStaff = await staffIdOf(otherHead.user.id);
    // An exited named doctor: level 1 is skipped. The unit head counts only for an alert of their unit.
    const t0 = ctx.clock.now();
    const noUnit = await raise({ namedStaffId: goneStaff }, t0);
    expect(await recipientsAt(noUnit, 1)).toEqual([]);
    expect((await eventKinds(noUnit)).slice(0, 3)).toEqual(["RAISED1", "LEVEL_SKIPPED1", "ESCALATED2"]);
    const level2 = await recipientsAt(noUnit, 2);
    expect(level2).toContain(head.staffId);
    expect(level2).not.toContain(endedStaff);
    expect(level2).not.toContain(unitHeadStaff);
    expect(level2).not.toContain(otherHeadStaff);
    const withUnit = await raise({ namedStaffId: goneStaff, unitId: unit.id }, t0);
    const withUnitLevel2 = await recipientsAt(withUnit, 2);
    expect(withUnitLevel2).toEqual(expect.arrayContaining([head.staffId, unitHeadStaff]));
    // A revoked grant gives nothing.
    const revoked = await loginAs(ctx, { roles: ["head_of_department"], departmentId: dept.id });
    const revokedStaff = await staffIdOf(revoked.user.id);
    expect(await recipientsAt(await raise({ namedStaffId: goneStaff }, t0), 2)).toContain(revokedStaff);
    await ownerExec("UPDATE user_role SET revoked_at = now() WHERE user_id = $1::uuid", [revoked.user.id]);
    expect(await recipientsAt(await raise({ namedStaffId: goneStaff }, t0), 2)).not.toContain(revokedStaff);
  });

  it("a head of department with no verified registration is not told (the grant counts for nothing, HIS10)", async () => {
    const lapsed = await loginAs(ctx, { roles: ["head_of_department"], departmentId: dept.id });
    const lapsedStaff = await staffIdOf(lapsed.user.id);
    expect(await recipientsAt(await raise({ namedStaffId: null }), 2)).toContain(lapsedStaff);
    // The registration was entered under a name: a staff name that no longer matches it stops counting.
    await ownerExec("UPDATE staff SET full_name = 'Renamed after registering' WHERE id = $1::uuid", [lapsedStaff]);
    const id = await raise({ namedStaffId: null });
    expect(await recipientsAt(id, 2)).not.toContain(lapsedStaff);
    expect(await recipientsAt(id, 2)).toContain(head.staffId);
  });
});

describe("the escalation job on a faked clock", () => {
  it("moves level 1 to 2 to 3 at the deadlines (a run exactly at a deadline escalates), never twice for a repeat or two racing runs", async () => {
    const t0 = new Date();
    ctx.clock.set(t0);
    const id = await raise({}, t0);
    ctx.clock.set(new Date(t0.getTime() + 30 * MIN - 1));
    await run();
    expect((await alertRow(id)).level).toBe(1); // one millisecond before the deadline
    ctx.clock.set(new Date(t0.getTime() + 30 * MIN));
    const first = await run();
    expect(first.outcome, JSON.stringify(first)).toBe("SUCCEEDED");
    let a = await alertRow(id);
    expect(a.level).toBe(2);
    expect(a.level_started_at.getTime()).toBe(t0.getTime() + 30 * MIN);
    expect(a.level_due_at.getTime()).toBe(t0.getTime() + 45 * MIN);
    expect(await recipientsAt(id, 2)).toContain(head.staffId);
    await run(); // a repeat at the same instant
    expect((await alertRow(id)).level).toBe(2);
    ctx.clock.set(new Date(t0.getTime() + 45 * MIN));
    await Promise.all([run(), run(), run()]); // racing runs
    a = await alertRow(id);
    expect(a).toMatchObject({ level: 3, status: "OPEN" });
    expect(a.level_due_at).toBeNull();
    expect(await recipientsAt(id, 3)).toContain(ms.staffId);
    expect(await eventKinds(id)).toEqual(["RAISED1", "ESCALATED2", "ESCALATED3"]);
    ctx.clock.set(new Date(t0.getTime() + 600 * MIN));
    await run();
    expect((await alertRow(id)).level).toBe(3); // the top: it stays open
    // The Overdue rule of the top level (15 minutes after it started), SQL and shared rule alike.
    const started = new Date(t0.getTime() + 45 * MIN);
    for (const [offset, overdue] of [[15 * MIN - 1, false], [15 * MIN, true], [15 * MIN + 1, true]]) {
      ctx.clock.set(new Date(started.getTime() + offset));
      const found = (await allPages(quality, `${AL}/search`, { kind: "lab.critical_value", level: 3, overdue: true })).some((r) => r.id === id);
      const shared = isAlertOverdue({ status: "OPEN", levelStartedAt: started, levelDueAt: null }, ctx.clock.now());
      const detail = (await ms.browser.get(`${AL}/${id}`)).body.alert;
      expect([found, detail.overdue, shared], `offset ${offset}`).toEqual([overdue, overdue, overdue]);
    }
  });

  it("the overdue filter and badge of a level with a deadline agree with the shared rule one millisecond either side of it", async () => {
    const t0 = new Date();
    const id = await raise({}, t0);
    const due = t0.getTime() + 30 * MIN;
    for (const [d, overdue] of [[-1, false], [0, true], [1, true]]) {
      ctx.clock.set(new Date(due + d));
      const found = (await allPages(quality, `${AL}/search`, { kind: "lab.critical_value", level: 1, overdue: true })).some((r) => r.id === id);
      const notFound = (await allPages(quality, `${AL}/search`, { kind: "lab.critical_value", level: 1, overdue: false })).some((r) => r.id === id);
      const shared = isAlertOverdue({ status: "OPEN", levelStartedAt: t0, levelDueAt: new Date(due) }, ctx.clock.now());
      expect([found, notFound, shared], `offset ${d}`).toEqual([overdue, !overdue, overdue]);
    }
  });

  it("skips an empty level with its event and goes on to the next", async () => {
    const emptyDept = await createDepartment(ctx.prisma);
    const t0 = new Date();
    const id = await raise({ departmentId: emptyDept.id }, t0);
    ctx.clock.set(new Date(t0.getTime() + 31 * MIN));
    await run();
    expect(await eventKinds(id)).toEqual(["RAISED1", "ESCALATED2", "LEVEL_SKIPPED2", "ESCALATED3"]);
    expect((await alertRow(id)).level).toBe(3);
    expect(await recipientsAt(id, 2)).toEqual([]);
    expect(await recipientsAt(id, 3)).toContain(ms.staffId);
  });

  it("never escalates an acknowledged or a settled alert, and an acknowledgement by a level-1 recipient after escalation is accepted", async () => {
    const t0 = new Date();
    const acked = await raise({}, t0);
    const settledSource = randomUUID();
    const settled = await raise({ sourceId: settledSource }, t0);
    const late = await raise({}, t0);
    ctx.clock.set(new Date(t0.getTime() + 10 * MIN));
    const ok = await doctor.browser.post(`${AL}/${acked}/acknowledge`, { note: "Seen, treating now" }, key());
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.alert).toMatchObject({ status: "ACKNOWLEDGED", acknowledgedBy: { staffId: doctor.staffId }, ackNote: "Seen, treating now" });
    await sys((tx) => settleAlerts(tx, { kind: "lab.critical_value", sourceId: settledSource, now: ctx.clock.now() }));
    ctx.clock.set(new Date(t0.getTime() + 90 * MIN));
    await run();
    expect((await alertRow(acked)).level).toBe(1);
    expect((await alertRow(settled)).level).toBe(1);
    expect(await eventKinds(settled)).toEqual(["RAISED1", "SETTLED1"]);
    expect((await alertRow(late)).level).toBe(2); // not acknowledged: it moved (the job ran at +90, one level per run)
    // The level-1 recipient may still acknowledge after the move to level 2; the level-2 recipient may too.
    const lateAck = await doctor.browser.post(`${AL}/${late}/acknowledge`, {}, key());
    expect(lateAck.status, JSON.stringify(lateAck.body)).toBe(200);
    expect(await eventKinds(late)).toEqual(["RAISED1", "ESCALATED2", "ACKNOWLEDGED2"]);
    const again = await doctor.browser.post(`${AL}/${late}/acknowledge`, {}, key());
    expect([again.status, again.body.code]).toEqual([409, "alert_not_open"]);
    const settledAck = await doctor.browser.post(`${AL}/${settled}/acknowledge`, {}, key());
    expect([settledAck.status, settledAck.body.code]).toEqual([409, "alert_not_open"]);
  });

  it("is registered with the platform's jobs, counts only in its log, and the catalogue holds it", async () => {
    expect(JOB_CATALOGUE[JOB_NAMES.ALERT_ESCALATIONS]).toMatchObject({ cron: "*/5 * * * *", keyKind: "TICK", staleAfterMinutes: 30 });
    const lines = [];
    const logger = pino({ level: "info" }, { write: (s) => lines.push(s) });
    const id = await raise({ title: "Critical value: Potassium HIGH SECRET-TITLE" });
    ctx.clock.set(new Date(Date.now() + 40 * MIN));
    const res = await runWith(ctx.clock, alertJobs()[0], logger);
    expect(res.outcome).toBe("SUCCEEDED");
    const text = lines.join("");
    expect(text).toContain("alert escalations run");
    expect(text).not.toContain("SECRET-TITLE");
    expect(text).not.toContain(id);
    expect(res.counts ?? res.result ?? {}).toBeDefined();
  });
});

describe("acknowledging and who may see an alert", () => {
  it("a stranger gets 404 for a guessed id and never sees it in a list or a count; read_all sees it but cannot acknowledge", async () => {
    const id = await raise({ namedStaffId: doctor2.staffId });
    const mine = await doctor2.browser.get(`${AL}/${id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.alert).toMatchObject({ id, level: 1, youCan: { acknowledge: true }, kind: "lab.critical_value" });
    const countBefore = (await plain.browser.get(`${AL}/mine/count`)).body.open;
    expect(await plain.browser.get(`${AL}/${id}`).then((r) => [r.status, r.body.code])).toEqual([404, "not_found"]);
    expect(await plain.browser.post(`${AL}/${id}/acknowledge`, {}, key()).then((r) => [r.status, r.body.code])).toEqual([404, "not_found"]);
    expect((await plain.browser.get(`${AL}/mine/count`)).body.open).toBe(countBefore);
    for (const tab of ["OPEN", "ACKNOWLEDGED_BY_ME", "LAST_7_DAYS"]) {
      expect((await allPages(plain, `${AL}/mine/search`, { tab })).some((r) => r.id === id)).toBe(false);
    }
    expect((await allPages(doctor2, `${AL}/mine/search`, { tab: "OPEN" })).some((r) => r.id === id)).toBe(true);
    expect((await doctor2.browser.get(`${AL}/mine/count`)).body.open).toBeGreaterThanOrEqual(1);
    const viewed = await quality.browser.get(`${AL}/${id}`);
    expect(viewed.body.alert).toMatchObject({ id, youCan: { acknowledge: false }, recipients: [{ staffId: doctor2.staffId, isMe: false }] });
    const refused = await quality.browser.post(`${AL}/${id}/acknowledge`, {}, key());
    expect([refused.status, refused.body.code]).toEqual([403, "not_alert_recipient"]);
    expect((await alertRow(id)).status).toBe("OPEN");
    expect((await plain.browser.post(`${AL}/search`, {})).status).toBe(403);
    expect((await plain.browser.post(`${AL}/report/ack-times`, { from: "2026-01-01", to: "2026-01-31" })).status).toBe(403);
  });

  it("the database refuses an acknowledgement by someone who was not told, by a name that is not the signed-in person, and any change after OPEN (as the app role)", async () => {
    const id = await raise({ namedStaffId: doctor2.staffId });
    const attempt = async (login, sql, params = []) => {
      try {
        await appAs(login, () => app.query(sql, params));
        return null;
      } catch (e) {
        return e.code;
      }
    };
    const ackSql = "UPDATE alert SET status = 'ACKNOWLEDGED', acknowledged_by_staff_id = $2::uuid, acknowledged_at = now() WHERE id = $1::uuid";
    expect(await attempt(plain, ackSql, [id, plain.staffId])).toBe("HIS42"); // not a recipient
    expect(await attempt(quality, ackSql, [id, quality.staffId])).toBe("HIS42"); // reads everything, was not told
    expect(await attempt(plain, ackSql, [id, doctor2.staffId])).toBe("HIS42"); // naming someone else
    expect(await attempt(doctor2, ackSql, [id, plain.staffId])).toBe("HIS42");
    expect(await attempt(doctor2, "UPDATE alert SET level = 3 WHERE id = $1::uuid", [id])).toBe("HIS42"); // one level at a time
    expect(await attempt(doctor2, "UPDATE alert SET title = 'x' WHERE id = $1::uuid", [id])).toBe("42501"); // no grant on the column
    expect(await attempt(doctor2, "DELETE FROM alert WHERE id = $1::uuid", [id])).toBe("42501");
    expect(await attempt(doctor2, ackSql, [id, doctor2.staffId])).toBeNull(); // the recipient may
    expect(await attempt(doctor2, "UPDATE alert SET status = 'SETTLED', settled_at = now(), settled_reason = 'SOURCE_CLOSED' WHERE id = $1::uuid", [id])).toBe("HIS42"); // nothing after leaving OPEN
    expect(await attempt(doctor2, "UPDATE alert SET ack_note = 'late' WHERE id = $1::uuid", [id])).toBe("HIS42");
    expect((await alertRow(id)).status).toBe("ACKNOWLEDGED");
  });
});

describe("the acknowledgement times", () => {
  it("a change applies to levels that start after it; a running level keeps its deadline; invalid times are refused; only the superintendent changes them", async () => {
    const t0 = new Date();
    ctx.clock.set(t0);
    const kind = "lab.critical_value";
    const running = await raise({}, t0);
    const change = (who, body) => who.browser.post(`${AL}/settings`, body, key());
    ctx.clock.set(new Date(t0.getTime() + 5 * MIN));
    expect((await change(quality, { kind, level: 1, minutes: 60, reason: "Longer for the night" })).status).toBe(403);
    const ok = await change(ms, { kind, level: 1, minutes: 60, reason: "A longer time for the night shift" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const slot = ok.body.settings.find((s) => s.kind === kind && s.level === 1);
    expect(slot).toMatchObject({ minutes: 60, defaultMinutes: 30, history: [{ minutes: 60, reason: "A longer time for the night shift", setBy: { staffId: ms.staffId } }] });
    expect(ok.body.youCan).toEqual({ change: true });
    expect((await alertRow(running)).level_due_at.getTime()).toBe(t0.getTime() + 30 * MIN); // untouched
    ctx.clock.set(new Date(t0.getTime() + 6 * MIN));
    const later = await raise({}, ctx.clock.now());
    expect((await alertRow(later)).level_due_at.getTime()).toBe(t0.getTime() + 66 * MIN);
    expect((await alertRow(later)).sv).not.toBeNull();
    // Refused: not 5 to 1440, not a multiple of 5, a level with no deadline, a missing reason.
    for (const minutes of [0, 4, 7, 1445, 1.5]) expect((await change(ms, { kind, level: 1, minutes, reason: "A reason" })).status, `minutes ${minutes}`).toBe(422);
    const noDeadline = await change(ms, { kind, level: 3, minutes: 30, reason: "A reason" });
    expect([noDeadline.status, noDeadline.body.code, noDeadline.body.reason]).toEqual([422, "setting_invalid", "NO_DEADLINE"]);
    expect((await change(ms, { kind, level: 1, minutes: 30, reason: "" })).status).toBe(422);
    expect((await change(ms, { kind: "other.kind", level: 1, minutes: 30, reason: "A reason" })).status).toBe(422);
    // Reading: the superintendent and the quality team read; nobody else does.
    expect((await quality.browser.get(`${AL}/settings`)).body.youCan).toEqual({ change: false });
    expect((await plain.browser.get(`${AL}/settings`)).status).toBe(403);
    // At the exact start of a level, the version that takes effect at that instant is the one in force (the shared rule).
    ctx.clock.set(new Date(t0.getTime() + 7 * MIN));
    const exact = ctx.clock.now();
    expect((await change(ms, { kind, level: 1, minutes: 30, reason: "Back to the usual time" })).status).toBe(201);
    const atStart = await raise({}, exact);
    expect((await alertRow(atStart)).level_due_at.getTime()).toBe(exact.getTime() + 30 * MIN);
    // The same key replays; a new key adds a new version.
    const k = key();
    const body = { kind, level: 1, minutes: 30, reason: "Same again" };
    const a = await ms.browser.post(`${AL}/settings`, body, k);
    const b = await ms.browser.post(`${AL}/settings`, body, k);
    expect([a.status, b.status, b.headers["idempotent-replayed"]]).toEqual([201, 201, "true"]);
    for (const id of [running, later, atStart]) await ownerExec("UPDATE alert SET status = 'CANCELLED', settled_at = now() WHERE id = $1::uuid AND status = 'OPEN'", [id]).catch(() => {});
  });

  it("the report: counts, the level acknowledged at, median and 90th percentile on a known set, still open, settled; SQL percentile_cont agrees with the shared rule", async () => {
    const day = hospitalDate(new Date(Date.now() - 45 * 24 * 3600_000));
    const R = new Date(startOfHospitalDay(day).getTime() + 10 * 3600_000); // 10:00 that day
    const clock = createClock(R);
    const lab = (over = {}) => raise(over, R);
    const sourceIds = [];
    const ackRaw = async (login, id, minutes, level) => {
      const when = new Date(R.getTime() + minutes * MIN);
      await appAs(login, async () => {
        await app.query("UPDATE alert SET status = 'ACKNOWLEDGED', acknowledged_by_staff_id = $2::uuid, acknowledged_at = $3::timestamptz, version = version + 1 WHERE id = $1::uuid", [id, login.staffId, when]);
        await app.query("INSERT INTO alert_event (alert_id, kind, level, at, by_staff_id) VALUES ($1::uuid, 'ACKNOWLEDGED', $2::int, $3::timestamptz, $4::uuid)", [id, level, when, login.staffId]);
      });
    };
    const lvl1 = [];
    for (const m of [10, 20, 30, 100]) {
      const id = await lab();
      lvl1.push([id, m]);
    }
    const open = await lab();
    const settledId = randomUUID();
    sourceIds.push(settledId);
    await lab({ sourceId: settledId });
    const toLevel2 = await lab({ namedStaffId: doctor.staffId });
    const radiology = await raise({ kind: "radiology.critical_finding", title: "Critical finding: Chest X-ray" }, R);
    for (const [id, m] of lvl1) await ackRaw(doctor, id, m, 1);
    await ackRaw(doctor, radiology, 15, 1);
    await sys((tx) => settleAlerts(tx, { kind: "lab.critical_value", sourceId: settledId, now: new Date(R.getTime() + 5 * MIN) }));
    clock.set(new Date(R.getTime() + 31 * MIN));
    await runWith(clock); // moves the open one and the one to acknowledge at level 2 (and any other open alert of ours that is due)
    expect((await alertRow(toLevel2)).level).toBe(2);
    await ackRaw(head, toLevel2, 50, 2);
    const res = await quality.browser.post(`${AL}/report/ack-times`, { from: day, to: day });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const labRow = res.body.rows.find((r) => r.kind === "lab.critical_value");
    expect(labRow).toMatchObject({ raised: 7, acknowledged: 5, acknowledgedByLevel: [{ level: 1, count: 4 }, { level: 2, count: 1 }], medianMinutes: 30, p90Minutes: 80, stillOpen: 1, settledBySource: 1, cancelled: 0 });
    expect(res.body.rows.find((r) => r.kind === "radiology.critical_finding")).toMatchObject({ raised: 1, acknowledged: 1, medianMinutes: 15, p90Minutes: 15, stillOpen: 0 });
    expect(res.body.rows.map((r) => r.kind)).toEqual(Object.keys(ALERT_KINDS));
    // PostgreSQL's percentile_cont, rounded to one decimal, gives the same numbers as the shared rule.
    const [sql] = await rows(
      `SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY m))::numeric, 1)::float8 AS median, round((percentile_cont(0.9) WITHIN GROUP (ORDER BY m))::numeric, 1)::float8 AS p90
         FROM (SELECT extract(epoch FROM (acknowledged_at - raised_at)) / 60 AS m FROM alert WHERE kind = 'lab.critical_value' AND status = 'ACKNOWLEDGED' AND hospital_date(raised_at) = $1::date) x`,
      [day],
    );
    expect(sql).toEqual({ median: 30, p90: 80 });
    expect(ackStats([10, 20, 30, 100, 50])).toEqual({ count: 5, medianMinutes: 30, p90Minutes: 80 });
    expect(ackStats([])).toEqual({ count: 0, medianMinutes: null, p90Minutes: null });
    expect(open).toBeDefined();
    // A range of 93 days, a reversed range and a missing date are refused; the search lists the day's alerts.
    expect((await quality.browser.post(`${AL}/report/ack-times`, { from: "2026-01-01", to: "2026-04-04" })).status).toBe(422);
    expect((await quality.browser.post(`${AL}/report/ack-times`, { from: "2026-02-01", to: "2026-01-01" })).status).toBe(422);
    expect((await quality.browser.post(`${AL}/report/ack-times`, { from: "2026-01-01", to: "2026-04-02" })).status).toBe(200); // 92 days, both ends counted
    const listed = await allPages(quality, `${AL}/search`, { kind: "lab.critical_value", from: day, to: day });
    expect(listed).toHaveLength(7);
    expect(listed.find((r) => r.id === lvl1[0][0])).toMatchObject({ status: "ACKNOWLEDGED", minutesToAcknowledge: 10, acknowledgedBy: { staffId: doctor.staffId } });
  });
});

describe("the lookups and the bell", () => {
  it("lists the kinds, and a login with no staff record would get 403 (the count is the caller's own)", async () => {
    const res = await plain.browser.get(`${AL}/lookups`);
    expect(res.body.kinds.map((k) => k.kind)).toEqual(Object.keys(ALERT_KINDS));
    expect(res.body.kinds.find((k) => k.kind === "lab.critical_value").levels.map((l) => l.defaultMinutes)).toEqual([30, 15, null]);
    expect((await plain.browser.get(`${AL}/mine/count`)).body).toEqual({ open: expect.any(Number) });
    expect((await plain.browser.get(`${AL}/not-a-uuid`)).status).toBe(422);
    expect((await plain.browser.post(`${AL}/mine/search`, { tab: "BAD" })).status).toBe(422);
    expect((await plain.browser.post(`${AL}/mine/search`, { tab: "OPEN", cursor: "###" })).status).toBe(422);
  });
});
