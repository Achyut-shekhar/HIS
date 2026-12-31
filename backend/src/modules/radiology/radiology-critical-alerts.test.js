// The alert of a radiology critical finding (slice 34, E4): one alert to the ordering doctor when a critical report is released (or amended again after the first entry closed), settled by the
// radiologist's communication and the doctor's acknowledgement, nothing left by a rolled-back release, and the escalation job on a faked clock (the head of the doctor's department, then the
// medical superintendent). Synthetic data; every case makes its own study, and only our own recipients are asserted.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CRITICAL_ESCALATION_MINUTES } from "@his/shared/contracts/radiology";
import { alertJobs } from "#platform/alerts/index.js";
import { runJob } from "#platform/jobs/index.js";
import { createClock, createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { amendReport, booked, key, newMachine, orderImaging, R, radWorld, releaseReport, reportText, saveReportDraft, stamp, toReleased, toStage, today } from "#test/radiology-fixtures.js";

const MIN = 60_000;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
const told = (over = {}) => ({ toName: "Dr Test Doctor", toRole: "Ordering doctor", how: "PHONE", readBack: true, ...over });
let ctx;
let o;
let rw;
let head;
let ms;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 90 * 86400, SESSION_IDLE_SEC: 90 * 86400 } });
  o = await opdWorld(ctx);
  rw = await radWorld(ctx, o, { lab: false });
  head = await loginAs(ctx, { roles: ["head_of_department"], departmentId: o.department.id });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  for (const who of [head, ms]) who.staffId = await staffIdOf(who.user.id);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
}, 120_000);
afterAll(() => ctx?.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const critical = async () => {
  const r = await toReleased(rw, o, ctx, "ct", reportText({ critical: true, impression: "Acute haemorrhage." }));
  return { ...r, entryId: r.released.critical.id };
};
const alertsOf = (id) => rows("SELECT id::text AS id, kind, status::text AS status, level, title, named_staff_id::text AS named, department_id::text AS dept, patient_id::text AS patient, settled_reason FROM alert WHERE source_id = $1::uuid ORDER BY raised_at", [id]);
const recipients = async (alertId, level) => (await rows("SELECT staff_id::text AS id FROM alert_recipient WHERE alert_id = $1::uuid AND level = $2::int", [alertId, level])).map((r) => r.id);
const events = async (alertId) => (await rows("SELECT kind, level FROM alert_event WHERE alert_id = $1::uuid ORDER BY at, created_at", [alertId])).map((e) => `${e.kind}${e.level ?? ""}`);
const runAt = (clock) => runJob({ prisma: ctx.prisma, config, logger: pino({ level: "silent" }), job: alertJobs()[0], runKey: `rq-${randomUUID().slice(0, 18)}`, workerId: "test-worker", clock });
const later = (minutes) => createClock(Date.now() + minutes * MIN);

describe("raising", () => {
  it("releasing a critical report raises one alert to the ordering doctor, titled by the study and not the patient", async () => {
    const c = await critical();
    const [a, ...rest] = await alertsOf(c.entryId);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ kind: "radiology.critical_finding", status: "OPEN", level: 1, named: o.doctor.staffId, dept: o.department.id, patient: c.patient.id });
    expect(a.title).toMatch(/^Critical finding: .+/);
    expect(await recipients(a.id, 1)).toEqual([o.doctor.staffId]);
  });

  it("a report that is not critical raises nothing", async () => {
    const r = await toReleased(rw, o, ctx, "xray", reportText());
    expect(await rows("SELECT 1 FROM alert WHERE patient_id = $1::uuid", [r.patient.id])).toEqual([]);
  });

  it("an amendment that is critical again after the first entry closed raises a new alert", async () => {
    const c = await critical();
    expect((await rw.radiologist.browser.post(`${R}/critical/${c.entryId}/communication`, told(), key())).status).toBe(201);
    const am = await amendReport(rw.radiologist.browser, c.booking.id, 1, "Larger bleed on review", reportText({ critical: true, impression: "Large haemorrhage." }));
    expect(am.status, JSON.stringify(am.body)).toBe(201);
    expect(await alertsOf(am.body.critical.id)).toHaveLength(1);
  });

  it("leaves no alert (and no entry) when the release is rolled back", async () => {
    const machine = await newMachine(rw, "CT");
    const t = await orderImaging(ctx, o, rw, "ct");
    const b = await toStage(rw, await booked(rw, t, machine, stamp(today(), "10:00")), "finished");
    const saved = await saveReportDraft(rw.radiologist.browser, b.id, 0, reportText({ critical: true, impression: "Acute haemorrhage." }));
    expect(saved.status).toBe(200);
    await ownerExec("CREATE OR REPLACE FUNCTION his_probe_qg3r() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'probe'; END $$");
    await ownerExec("CREATE TRIGGER his_probe_qg3r BEFORE INSERT ON alert_recipient FOR EACH ROW WHEN (NEW.staff_id = '" + o.doctor.staffId + "'::uuid) EXECUTE FUNCTION his_probe_qg3r()");
    try {
      expect((await releaseReport(rw.radiologist.browser, b.id, saved.body.draft.version)).status).toBe(500);
    } finally {
      await ownerExec("DROP TRIGGER his_probe_qg3r ON alert_recipient");
      await ownerExec("DROP FUNCTION his_probe_qg3r()");
    }
    expect(await rows("SELECT 1 FROM rad_critical_entry WHERE booking_id = $1::uuid", [b.id])).toEqual([]);
    expect(await rows("SELECT 1 FROM rad_report_version WHERE booking_id = $1::uuid", [b.id])).toEqual([]);
    expect(await rows("SELECT 1 FROM alert WHERE patient_id = $1::uuid", [t.patient.id])).toEqual([]);
  });
});

describe("settling", () => {
  it("recording who was told settles it", async () => {
    const c = await critical();
    expect((await rw.radiologist.browser.post(`${R}/critical/${c.entryId}/communication`, told(), key())).status).toBe(201);
    expect((await alertsOf(c.entryId))[0]).toMatchObject({ status: "SETTLED", settled_reason: "SOURCE_CLOSED" });
  });

  it("the doctor's acknowledgement settles it", async () => {
    const c = await critical();
    expect((await c.doctor.browser.post(`${R}/critical/${c.entryId}/acknowledge`, {})).status).toBe(200);
    expect((await alertsOf(c.entryId))[0]).toMatchObject({ status: "SETTLED", settled_reason: "SOURCE_CLOSED" });
  });
});

describe("escalation", () => {
  it("an unacknowledged finding goes to the head of the doctor's department, then to the medical superintendent", async () => {
    const c = await critical();
    const [a] = await alertsOf(c.entryId);
    await runAt(later(CRITICAL_ESCALATION_MINUTES - 1));
    expect((await alertsOf(c.entryId))[0]).toMatchObject({ level: 1 });
    await runAt(later(CRITICAL_ESCALATION_MINUTES + 1));
    expect((await alertsOf(c.entryId))[0]).toMatchObject({ level: 2, status: "OPEN" });
    expect(await recipients(a.id, 2)).toContain(head.staffId);
    await runAt(later(CRITICAL_ESCALATION_MINUTES + 17));
    expect(await recipients(a.id, 3)).toContain(ms.staffId);
    expect(await events(a.id)).toEqual(["RAISED1", "ESCALATED2", "ESCALATED3"]);
  });
});
