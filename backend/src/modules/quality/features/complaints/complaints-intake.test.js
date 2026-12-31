// The complaint intake job (slice 35, E5): quality.complaint_intake raises the department head's alert for every complaint the patient page made (written inside his_feedback_submit, which cannot call
// the alert engine), once per complaint, even when runs race; a complaint closed or reassigned before the job ran gets no second alert; a department without a head goes to level 2 with a LEVEL_SKIPPED
// event. The job runs on a faked clock; the patient page's complaints are made through the real path (a slip, then his_feedback_submit as the his_patient login). Synthetic data.
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOB_CATALOGUE, JOB_NAMES } from "@his/shared/census-rules";
import { runJob } from "#platform/jobs/index.js";
import { createClock, createDepartment, createTestContext, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { FB, answers, completedVisit, feedbackWorld, key, planted, sha256 } from "#test/feedback-fixtures.js";
import { complaintIntakeJob } from "./complaints.job.js";

const CP = "/api/v1/quality/complaints";
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };

let ctx;
let fw;
let patientPool;
let clock;
let quality;
let head;
let deptId;
const lines = [];
const sink = new Writable({
  write(chunk, _enc, cb) {
    lines.push(chunk.toString());
    cb();
  },
});

const runOnce = () =>
  runJob({ prisma: ctx.prisma, config, logger: pino({ level: "info" }, sink), job: complaintIntakeJob(), runKey: `ci-${randomUUID().slice(0, 18)}`, workerId: "test-worker", clock });

/** A completed visit, its slip, and the patient page's answer: the complaint's id and number. */
async function patientComplaint(a) {
  const { visit } = await completedVisit(ctx, fw);
  const made = await fw.front.browser.post(`${FB}/links`, { source: { kind: "OPD_VISIT", encounterId: visit.id } }, key());
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const token = new URL(made.body.url).hash.replace(/^#t=/, "");
  const { rows: out } = await patientPool.query("SELECT his_feedback_submit($1::bytea, $2::jsonb) AS number", [sha256(token), JSON.stringify(a)]);
  expect(out[0].number).toMatch(/^CP-\d{4}-P?\d{6,}$/);
  const [c] = await rows("SELECT id::text AS id, number, department_id::text AS dept FROM qa_complaint WHERE number = $1", [out[0].number]);
  return c;
}
const alerts = (id) => rows("SELECT id::text AS id, status, level, patient_id, department_id::text AS dept FROM alert WHERE kind = 'quality.complaint' AND source_id = $1::uuid ORDER BY raised_at", [id]);
const raisedEvents = async (id) => (await rows("SELECT count(*)::int AS n FROM qa_complaint_event WHERE complaint_id = $1::uuid AND kind = 'ALERT_RAISED'", [id]))[0].n;
const recipients = async (alertId) => (await rows("SELECT staff_id::text AS id, level FROM alert_recipient WHERE alert_id = $1::uuid", [alertId])).map((r) => r.id);

beforeAll(async () => {
  ctx = await createTestContext();
  fw = await feedbackWorld(ctx);
  quality = fw.quality;
  quality.staffId = await staffIdOf(quality.user.id);
  const url = testDb().patientUrl;
  if (!url) throw new Error("no his_patient url: run npm run db:bootstrap");
  patientPool = new pg.Client({ connectionString: url });
  await patientPool.connect();
  clock = createClock(Date.now());
}, 300_000);
afterAll(async () => {
  await patientPool?.end();
  await ctx?.close();
});

describe("the job is registered", () => {
  it("is in the job names and the catalogue as a TICK job every 5 minutes, stale after 30", () => {
    expect(JOB_NAMES.QUALITY_COMPLAINT_INTAKE).toBe("quality.complaint_intake");
    expect(JOB_CATALOGUE[JOB_NAMES.QUALITY_COMPLAINT_INTAKE]).toMatchObject({ cron: "*/5 * * * *", keyKind: "TICK", staleAfterMinutes: 30 });
    expect(complaintIntakeJob().name).toBe(JOB_NAMES.QUALITY_COMPLAINT_INTAKE);
  });
});

describe("the intake", () => {
  it("a department with no head goes straight to level 2 with a LEVEL_SKIPPED event; the patient page made no alert itself", async () => {
    const c = await patientComplaint(answers({ overall: 1, comment: "Waited three hours and nobody told us why." }));
    deptId = c.dept; // the department every visit of this world is in
    // The visit's department has a head in this world: plant the complaint in a department that has none (the owner, the guard off for this one statement).
    const noHead = await createDepartment(ctx.prisma);
    await planted("qa_complaint", ["qa_complaint_guard"], (client) => client.query("UPDATE qa_complaint SET department_id = $2::uuid WHERE id = $1::uuid", [c.id, noHead.id]));
    c.dept = noHead.id;
    expect(await alerts(c.id)).toEqual([]);
    expect(await raisedEvents(c.id)).toBe(0);
    const res = await runOnce();
    expect(res.outcome).toBe("SUCCEEDED");
    const [a] = await alerts(c.id);
    expect(a).toMatchObject({ status: "OPEN", level: 2, patient_id: null, dept: c.dept });
    expect((await rows("SELECT kind FROM alert_event WHERE alert_id = $1::uuid", [a.id])).map((e) => e.kind)).toContain("LEVEL_SKIPPED");
    expect(await recipients(a.id)).toContain(quality.staffId);
    expect(await raisedEvents(c.id)).toBe(1);
    expect(await runOnce()).toMatchObject({ outcome: "SUCCEEDED" }); // a repeat finds nothing to do
    expect(await alerts(c.id)).toHaveLength(1);
    expect(await raisedEvents(c.id)).toBe(1);
  });

  it("with a head of the department: one alert per complaint to that head even when three runs race; counts only in the log", async () => {
    head = await loginAs(ctx, { roles: ["head_of_department"], departmentId: deptId });
    head.staffId = await staffIdOf(head.user.id);
    const c1 = await patientComplaint(answers({ overall: 2, comment: "The ward was dirty." }));
    const c2 = await patientComplaint(answers({ overall: 4, complaint: true, complaintText: "The bill had a charge we never agreed to.", wantsContact: true }));
    const c3 = await patientComplaint(answers({ overall: 1 }));
    expect(c1.dept).toBe(deptId);
    lines.length = 0;
    const results = await Promise.all([runOnce(), runOnce(), runOnce()]);
    expect(results.map((r) => r.outcome)).toEqual(["SUCCEEDED", "SUCCEEDED", "SUCCEEDED"]);
    for (const c of [c1, c2, c3]) {
      const a = await alerts(c.id);
      expect(a, c.number).toHaveLength(1);
      expect(a[0]).toMatchObject({ status: "OPEN", level: 1, patient_id: null, dept: deptId });
      expect(await recipients(a[0].id)).toContain(head.staffId);
      expect(await raisedEvents(c.id)).toBe(1);
    }
    // no complaint number, comment or name reaches the log; the job logs counts
    expect(lines.some((l) => [c1, c2, c3].some((c) => l.includes(c.number)))).toBe(false);
    expect(lines.some((l) => l.includes("complaint intake run"))).toBe(true);
    // the head reads it through the alert's open path, and closes the one whose patient did not want contact
    expect((await head.browser.get(`${CP}/${c1.id}`)).status).toBe(200);
    const closed = await head.browser.post(`${CP}/${c3.id}/close`, { version: 0, outcome: "NOT_UPHELD", note: "The patient did not want contact." });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect((await alerts(c3.id))[0].status).toBe("SETTLED");
  });

  it("a complaint closed or reassigned before the job ran gets no second alert", async () => {
    const closedFirst = await patientComplaint(answers({ overall: 1 }));
    const moved = await patientComplaint(answers({ overall: 2, comment: "Rude front desk staff." }));
    const other = await createDepartment(ctx.prisma);
    const res1 = await head.browser.post(`${CP}/${closedFirst.id}/close`, { version: 0, outcome: "UPHELD", note: "Closed before the job ran." });
    expect(res1.status, JSON.stringify(res1.body)).toBe(200);
    const res2 = await quality.browser.post(`${CP}/${moved.id}/reassign`, { version: 0, departmentId: other.id, reason: "It is about another department" });
    expect(res2.status, JSON.stringify(res2.body)).toBe(200);
    await runOnce();
    expect(await alerts(closedFirst.id)).toEqual([]);
    const a = await alerts(moved.id);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ status: "OPEN", dept: other.id });
    expect(await raisedEvents(moved.id)).toBe(1);
  });
});
