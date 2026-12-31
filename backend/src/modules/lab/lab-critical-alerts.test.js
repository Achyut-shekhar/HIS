// The alert of a lab critical value (slice 34, E4): one alert to the ordering doctor when the critical result is verified, settled by the technician's communication, the doctor's acknowledgement,
// nothing left by a rolled-back verification, and the escalation job on a faked clock (the head of the doctor's department at 30 minutes, the medical superintendent 15 minutes later; a department
// with no head goes straight to the medical superintendent with a LEVEL_SKIPPED event). Synthetic data; every case makes its own result, and only our own recipients are asserted.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CRITICAL_ESCALATION_MINUTES } from "@his/shared/lab-rules";
import { runJob } from "#platform/jobs/index.js";
import { alertJobs } from "#platform/alerts/index.js";
import { createClock, createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { box, key, L, labWorld, orderLab, save, toReceived, verifyTest } from "#test/lab-fixtures.js";
import { staffIdOf } from "#test/roster-fixtures.js";

const MIN = 60_000;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
let ctx;
let o;
let lw;
let head;
let ms;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 90 * 86400, SESSION_IDLE_SEC: 90 * 86400 } });
  o = await opdWorld(ctx);
  lw = await labWorld(ctx, o);
  head = await loginAs(ctx, { roles: ["head_of_department"], departmentId: o.department.id });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  for (const who of [head, ms]) who.staffId = await staffIdOf(who.user.id);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
}, 120_000);
afterAll(() => ctx?.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
/** Verifies a critical haemoglobin for `doctor`: { criticalId, ...ordered }. */
async function criticalCbc(world = { o, lw }) {
  const t = await orderLab(ctx, world.o, world.lw, ["cbc"]);
  await toReceived(world.lw, t.visit, [box("cbc", t.items.cbc)]);
  const saved = await save(world.lw.tech.browser, t.items.cbc, [{ parameter: "HB", value: "6.1" }, { parameter: "PLT", value: "240" }]);
  const v = await verifyTest(world.lw.tech.browser, t.items.cbc, saved.body.test.version);
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return { ...t, criticalId: v.body.critical.id };
}
const alertsOf = (id) => rows("SELECT id::text AS id, kind, status::text AS status, level, title, named_staff_id::text AS named, department_id::text AS dept, patient_id::text AS patient, settled_reason FROM alert WHERE source_id = $1::uuid ORDER BY raised_at", [id]);
const recipients = async (alertId, level) => (await rows("SELECT staff_id::text AS id FROM alert_recipient WHERE alert_id = $1::uuid AND level = $2::int", [alertId, level])).map((r) => r.id);
const events = async (alertId) => (await rows("SELECT kind, level FROM alert_event WHERE alert_id = $1::uuid ORDER BY at, created_at", [alertId])).map((e) => `${e.kind}${e.level ?? ""}`);
const runAt = (clock) => runJob({ prisma: ctx.prisma, config, logger: pino({ level: "silent" }), job: alertJobs()[0], runKey: `lq-${randomUUID().slice(0, 18)}`, workerId: "test-worker", clock });
const later = (minutes) => createClock(Date.now() + minutes * MIN);

describe("raising", () => {
  it("verifying a critical result raises one alert to the ordering doctor, with no patient name in its title", async () => {
    const c = await criticalCbc();
    const [a, ...rest] = await alertsOf(c.criticalId);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ kind: "lab.critical_value", status: "OPEN", level: 1, named: o.doctor.staffId, dept: o.department.id, patient: c.patient.id });
    expect(a.title).toMatch(/^Critical value: .+ critical low$/);
    expect(a.title).not.toContain(c.patient.fullName ?? "\u0000");
    expect(await recipients(a.id, 1)).toEqual([o.doctor.staffId]);
  });

  it("leaves no alert (and no entry) when the verification is rolled back", async () => {
    const t = await orderLab(ctx, o, lw, ["cbc"]);
    await toReceived(lw, t.visit, [box("cbc", t.items.cbc)]);
    const saved = await save(lw.tech.browser, t.items.cbc, [{ parameter: "HB", value: "6.1" }, { parameter: "PLT", value: "240" }]);
    // A probe makes the recipient insert fail: the entry and the alert are made in the verification's own transaction.
    await ownerExec("CREATE OR REPLACE FUNCTION his_probe_qg3() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'probe'; END $$");
    await ownerExec("CREATE TRIGGER his_probe_qg3 BEFORE INSERT ON alert_recipient FOR EACH ROW WHEN (NEW.staff_id = '" + o.doctor.staffId + "'::uuid) EXECUTE FUNCTION his_probe_qg3()");
    try {
      const v = await verifyTest(lw.tech.browser, t.items.cbc, saved.body.test.version);
      expect(v.status).toBe(500);
    } finally {
      await ownerExec("DROP TRIGGER his_probe_qg3 ON alert_recipient");
      await ownerExec("DROP FUNCTION his_probe_qg3()");
    }
    expect(await rows("SELECT 1 FROM lab_critical_entry WHERE patient_id = $1::uuid", [t.patient.id])).toEqual([]);
    expect(await rows("SELECT 1 FROM alert WHERE patient_id = $1::uuid", [t.patient.id])).toEqual([]);
    expect((await rows("SELECT r.status::text AS s FROM lab_result r JOIN clinical_order_item i ON i.id = r.order_item_id WHERE i.id = $1::uuid", [t.items.cbc.id]))[0].s).toBe("RESULTED");
  });
});

describe("the Open button (QG-A1)", () => {
  it("the ordering doctor, who holds no critical permission, is sent to the visit; the medical superintendent to the critical list", async () => {
    const c = await criticalCbc();
    const [a] = await alertsOf(c.criticalId);
    const mine = await o.doctor.browser.get("/api/v1/alerts/" + a.id);
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body.alert.openPath).toBe("/opd/visits/" + c.visit.id);
    const overseer = await ms.browser.get("/api/v1/alerts/" + a.id);
    expect(overseer.body.alert.openPath).toBe("/lab/critical");
  });
});

describe("settling", () => {
  it("recording who was told settles it", async () => {
    const c = await criticalCbc();
    const res = await lw.tech.browser.post(`${L}/critical/${c.criticalId}/communication`, { toName: "Dr Test", toRole: "Ordering doctor", how: "PHONE", readBack: true }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const [a] = await alertsOf(c.criticalId);
    expect(a).toMatchObject({ status: "SETTLED", settled_reason: "SOURCE_CLOSED" });
  });

  it("the doctor's acknowledgement settles it", async () => {
    const c = await criticalCbc();
    const res = await o.doctor.browser.post(`${L}/critical/${c.criticalId}/acknowledge`, {}, key());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await alertsOf(c.criticalId))[0]).toMatchObject({ status: "SETTLED", settled_reason: "SOURCE_CLOSED" });
  });

  it("an entry with no alert (opened before the slice) still closes", async () => {
    const c = await criticalCbc();
    const tables = ["alert", "alert_recipient", "alert_event"];
    for (const t of tables) await ownerExec(`ALTER TABLE ${t} DISABLE TRIGGER USER`);
    try {
      await ownerExec("DELETE FROM alert_recipient WHERE alert_id IN (SELECT id FROM alert WHERE source_id = $1::uuid)", [c.criticalId]);
      await ownerExec("DELETE FROM alert_event WHERE alert_id IN (SELECT id FROM alert WHERE source_id = $1::uuid)", [c.criticalId]);
      await ownerExec("DELETE FROM alert WHERE source_id = $1::uuid", [c.criticalId]);
    } finally {
      for (const t of tables) await ownerExec(`ALTER TABLE ${t} ENABLE TRIGGER USER`);
    }
    const res = await lw.tech.browser.post(`${L}/critical/${c.criticalId}/communication`, { toName: "Dr Test", toRole: "Ordering doctor", how: "PHONE", readBack: true }, key());
    expect(res.status).toBe(201);
  });
});

describe("escalation", () => {
  it("an unacknowledged value goes to the head of the doctor's department at the limit, then to the medical superintendent", async () => {
    const c = await criticalCbc();
    const [a] = await alertsOf(c.criticalId);
    await runAt(later(CRITICAL_ESCALATION_MINUTES - 1));
    expect((await alertsOf(c.criticalId))[0]).toMatchObject({ level: 1 });
    await runAt(later(CRITICAL_ESCALATION_MINUTES + 1));
    expect((await alertsOf(c.criticalId))[0]).toMatchObject({ level: 2, status: "OPEN" });
    expect(await recipients(a.id, 2)).toContain(head.staffId);
    await runAt(later(CRITICAL_ESCALATION_MINUTES + 17));
    expect((await alertsOf(c.criticalId))[0]).toMatchObject({ level: 3, status: "OPEN" });
    expect(await recipients(a.id, 3)).toContain(ms.staffId);
    expect(await events(a.id)).toEqual(["RAISED1", "ESCALATED2", "ESCALATED3"]);
  });

  it("a doctor whose department has no head goes straight to the medical superintendent with a LEVEL_SKIPPED event", async () => {
    // A second OPD world has a department of its own, and no head of department in it.
    const o2 = await opdWorld(ctx);
    const lw2 = await labWorld(ctx, o2);
    expect((await openSession(o2.cashier.browser)).status).toBe(201);
    const c = await criticalCbc({ o: o2, lw: lw2 });
    const dept = o2.department;
    const [a] = await alertsOf(c.criticalId);
    expect(a.dept).toBe(dept.id);
    await runAt(later(CRITICAL_ESCALATION_MINUTES + 1));
    expect((await alertsOf(c.criticalId))[0]).toMatchObject({ level: 3 });
    expect(await recipients(a.id, 3)).toContain(ms.staffId);
    expect(await events(a.id)).toEqual(["RAISED1", "ESCALATED2", "LEVEL_SKIPPED2", "ESCALATED3"]);
  });

  it("an acknowledged value is not escalated", async () => {
    const c = await criticalCbc();
    expect((await o.doctor.browser.post(`${L}/critical/${c.criticalId}/acknowledge`, {}, key())).status).toBe(200);
    await runAt(later(CRITICAL_ESCALATION_MINUTES + 20));
    expect((await alertsOf(c.criticalId))[0]).toMatchObject({ level: 1, status: "SETTLED" });
  });
});
