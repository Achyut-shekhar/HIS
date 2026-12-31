// Regressions for the slice 34 review findings (backend), each proven by a probe that failed before the fix. Synthetic data; no fixed instant is compared with the real clock.
//   QG-M1  overlapping incident steps in SQL: a close against an action being added, a decline against an action marked done (migration 20261230230000: the action guard locks the incident row)
//   QG-M2  a level that adds nobody new (the ordering doctor is the only head of their department) is skipped at once, so the medical superintendent is told at the first deadline
//   QG-M3  only someone the alert reached acknowledges it: no login writes itself in as a recipient or moves the alert up a level
//   QG-M4  an acknowledgement time is set only by a holder of alerts.settings.manage
//   QG-P1  an investigator who is not on the quality team learns nothing about the reporter (naming the reporter as an action owner answers like naming anyone)
//   QG-P2  the report role reads no reporter login, patient or free text through the audit view or the alert tables
//   QG-P3  the investigator may load the owner picker (name, designation and department only)
//   QG-V1  the Open path of a critical-value alert is a page the viewer may open (visit path only with opd.visit.read hospital-wide)
//   QG-V2  the report role reads no reporter login through the incident-number counter (migration 20261230235000)
//   QG-P4  the answer to a report carries no patient, even for a reporter on the quality team
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { CRITICAL_ESCALATION_MINUTES } from "@his/shared/lab-rules";
import { alertJobs, raiseAlert } from "#platform/alerts/index.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { runJob } from "#platform/jobs/index.js";
import { createClock, createDepartment, createTestContext, loginAs, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { Q, addAction, gradedIncident, incidentWorld, recordFindings, reportIncident } from "#test/incident-fixtures.js";
import { box, labWorld, orderLab, save, toReceived, verifyTest } from "#test/lab-fixtures.js";
import { createPatient, opdWorld, openSession } from "#test/opd-fixtures.js";
import { staffIdOf } from "#test/roster-fixtures.js";

const MIN = 60_000;
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
let ctx;
let w;
let a;
let b;
let ms;
let plain;
let doctor;
let dept;

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const pause = (ms2) => new Promise((r) => setTimeout(r, ms2));

beforeAll(async () => {
  ctx = await createTestContext();
  w = await incidentWorld(ctx);
  a = new pg.Client({ connectionString: testDb().appUrl });
  b = new pg.Client({ connectionString: testDb().appUrl });
  await a.connect();
  await b.connect();
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  plain = await loginAs(ctx, { roles: [] });
  dept = await createDepartment(ctx.prisma);
  doctor = await loginAs(ctx, { roles: ["doctor"], departmentId: dept.id });
  for (const who of [ms, plain, doctor]) who.staffId = await staffIdOf(who.user.id);
}, 240_000);
afterAll(async () => {
  await a?.end();
  await b?.end();
  await ctx?.close();
});

// ---- QG-M1
async function findingsRecorded() {
  const inc = await gradedIncident(ctx, w);
  const f = await recordFindings(w.investigator, inc);
  if (f.status !== 200) throw new Error(`findings ${f.status} ${JSON.stringify(f.body)}`);
  return f.body.incident;
}
async function begin(client, userId) {
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
  await client.query("SET LOCAL lock_timeout = '10s'");
}
/** Commits when the statement succeeded (null), rolls back when it failed (its SQLSTATE). */
const finish = (statement, client) =>
  statement.then(
    async () => {
      await client.query("COMMIT");
      return null;
    },
    async (e) => {
      await client.query("ROLLBACK").catch(() => {});
      return e.code ?? String(e.message);
    },
  );
const ADD = "INSERT INTO qa_incident_action (incident_id, description, owner_staff_id, due_on) VALUES ($1::uuid, 'Put a wet floor sign out after cleaning', $2::uuid, hospital_today() + 5)";
const CLOSE =
  "UPDATE qa_incident SET status = 'CLOSED', version = version + 1, closure_note = 'Closed after the findings were shared', closed_by_staff_id = $2::uuid, closed_at = now() WHERE id = $1::uuid";
const stateOf = async (id) =>
  (await rows(`SELECT i.status, (SELECT count(*)::int FROM qa_incident_action x WHERE x.incident_id = i.id AND x.status = 'OPEN') AS "openActions" FROM qa_incident i WHERE i.id = $1::uuid`, [id]))[0];

describe("QG-M1: closing an incident while an action is added (E6, HIS42)", () => {
  it("an action added first (not yet committed), then a close: never CLOSED with an OPEN action", async () => {
    const inc = await findingsRecorded();
    await begin(a, w.investigator.userId);
    await a.query(ADD, [inc.id, w.owner.staffId]);
    await begin(b, w.quality.userId);
    const closing = finish(b.query(CLOSE, [inc.id, w.quality.staffId]), b);
    await pause(500);
    const adding = finish(Promise.resolve(), a);
    const [addError, closeError] = await Promise.all([adding, closing]);
    const s = await stateOf(inc.id);
    expect(s.status === "CLOSED" && s.openActions > 0, JSON.stringify({ s, addError, closeError })).toBe(false);
  });

  it("a close first (not yet committed), then an action: never CLOSED with an OPEN action", async () => {
    const inc = await findingsRecorded();
    await begin(b, w.quality.userId);
    await b.query(CLOSE, [inc.id, w.quality.staffId]);
    await begin(a, w.investigator.userId);
    const adding = finish(a.query(ADD, [inc.id, w.owner.staffId]), a);
    await pause(500);
    const closing = finish(Promise.resolve(), b);
    const [closeError, addError] = await Promise.all([closing, adding]);
    const s = await stateOf(inc.id);
    expect(s.status === "CLOSED" && s.openActions > 0, JSON.stringify({ s, addError, closeError })).toBe(false);
  });

  it("a decline first (not yet committed), then the owner marks an action done: the action of a declined incident does not change", async () => {
    const inc = await gradedIncident(ctx, w);
    const added = await addAction(w.investigator, inc, w.owner.staffId);
    if (added.status !== 201) throw new Error(`action ${added.status} ${JSON.stringify(added.body)}`);
    const actionId = added.body.incident.actions[0].id;
    await begin(b, w.quality.userId);
    await b.query("UPDATE qa_incident SET status = 'DECLINED', version = version + 1, declined_reason = 'Not an incident after all' WHERE id = $1::uuid", [inc.id]);
    await begin(a, w.owner.userId);
    const marking = finish(a.query("UPDATE qa_incident_action SET status = 'DONE', version = version + 1, done_note = 'Finished it now', done_at = now() WHERE id = $1::uuid", [actionId]), a);
    await pause(500);
    const declining = finish(Promise.resolve(), b);
    const [declineError, doneError] = await Promise.all([declining, marking]);
    const [row] = await rows("SELECT i.status AS incident, x.status AS action FROM qa_incident_action x JOIN qa_incident i ON i.id = x.incident_id WHERE x.id = $1::uuid", [actionId]);
    expect({ ...row, declineError, doneError }).toMatchObject({ incident: "DECLINED", action: "OPEN", declineError: null, doneError: "HIS42" });
  });
});

// ---- QG-M2
const recipientsAt = async (id, level) => (await rows("SELECT staff_id::text AS id FROM alert_recipient WHERE alert_id = $1::uuid AND level = $2::int", [id, level])).map((r) => r.id);
const eventKinds = async (id) => (await rows("SELECT kind, level FROM alert_event WHERE alert_id = $1::uuid ORDER BY at, created_at", [id])).map((e) => `${e.kind}${e.level ?? ""}`);
const runAt = (at) => runJob({ prisma: ctx.prisma, config, logger: pino({ level: "silent" }), job: alertJobs()[0], runKey: `qh-${randomUUID().slice(0, 18)}`, workerId: "test-worker", clock: createClock(at) });

describe("QG-M2: a level that reaches nobody new (QG10, QG12)", () => {
  it("the ordering doctor who is the only head of their department: level 2 is skipped and the medical superintendent is told at the first deadline", async () => {
    const solo = await createDepartment(ctx.prisma);
    const docHead = await loginAs(ctx, { roles: ["doctor", "head_of_department"], departmentId: solo.id });
    docHead.staffId = await staffIdOf(docHead.user.id);
    const t0 = new Date();
    const id = await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      raiseAlert(tx, { kind: "lab.critical_value", sourceId: randomUUID(), title: "Critical value: Potassium high", namedStaffId: docHead.staffId, departmentId: solo.id, now: t0 }),
    );
    expect(await recipientsAt(id, 1)).toEqual([docHead.staffId]);
    const res = await runAt(new Date(t0.getTime() + 31 * MIN));
    expect(res.outcome, JSON.stringify(res)).toBe("SUCCEEDED");
    const events = await eventKinds(id);
    expect(await recipientsAt(id, 2), JSON.stringify(events)).toEqual([]);
    expect(await recipientsAt(id, 3), JSON.stringify(events)).toContain(ms.staffId);
    expect(events).toEqual(["RAISED1", "ESCALATED2", "LEVEL_SKIPPED2", "ESCALATED3"]);
  });
});

// ---- QG-M3, QG-M4
/** Runs fn as the app role acting as `login` in a transaction that is ALWAYS rolled back; the SQLSTATE of the first failure, or null. */
async function tryAs(login, fn) {
  await a.query("BEGIN");
  try {
    await a.query("SELECT set_config('app.user_id', $1, true)", [login.user.id]);
    await fn();
    return null;
  } catch (e) {
    return e.code;
  } finally {
    await a.query("ROLLBACK").catch(() => {});
  }
}
const raise = () =>
  withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) =>
    raiseAlert(tx, { kind: "lab.critical_value", sourceId: randomUUID(), title: "Critical value: Potassium high", namedStaffId: doctor.staffId, departmentId: dept.id, now: new Date() }),
  );
const ACK = "UPDATE alert SET status = 'ACKNOWLEDGED', acknowledged_by_staff_id = $2::uuid, acknowledged_at = now(), version = version + 1 WHERE id = $1::uuid";

describe("QG-M3: only someone the alert reached acknowledges it (E6, HIS42)", () => {
  it("a login that was never told cannot write itself in as a recipient and then acknowledge", async () => {
    const id = await raise();
    const code = await tryAs(plain, async () => {
      await a.query("INSERT INTO alert_recipient (alert_id, level, staff_id, added_at) VALUES ($1::uuid, 1, $2::uuid, now())", [id, plain.staffId]);
      await a.query(ACK, [id, plain.staffId]);
    });
    expect(code).toBe("HIS42");
  });

  it("nor by first moving the alert up a level and joining that level", async () => {
    const id = await raise();
    const code = await tryAs(plain, async () => {
      await a.query("UPDATE alert SET level = level + 1, level_started_at = now(), level_due_at = NULL, version = version + 1 WHERE id = $1::uuid", [id]);
      await a.query("INSERT INTO alert_recipient (alert_id, level, staff_id, added_at) VALUES ($1::uuid, 2, $2::uuid, now())", [id, plain.staffId]);
      await a.query(ACK, [id, plain.staffId]);
    });
    expect(code).toBe("HIS42");
  });

  it("controls: the recipient the engine wrote may acknowledge; the stranger without a recipient row may not", async () => {
    const id = await raise();
    expect(await tryAs(plain, () => a.query(ACK, [id, plain.staffId]))).toBe("HIS42");
    expect(await tryAs(doctor, () => a.query(ACK, [id, doctor.staffId]))).toBeNull();
    expect((await rows("SELECT status FROM alert WHERE id = $1::uuid", [id]))[0].status).toBe("OPEN"); // rolled back
  });
});

describe("QG-M4: an acknowledgement time is set only by a holder of alerts.settings.manage (HIS42)", () => {
  const SET = "INSERT INTO alert_ack_setting (kind, level, minutes, effective_from, reason, set_by_staff_id) VALUES ('lab.critical_value', 1, $2::int, now(), 'A changed time', $1::uuid)";
  it("a login without the permission cannot add a version; the medical superintendent can (control)", async () => {
    expect(await tryAs(plain, () => a.query(SET, [plain.staffId, 1440]))).toBe("HIS42");
    expect(await tryAs(ms, () => a.query(SET, [ms.staffId, 30]))).toBeNull();
  });
});

// ---- QG-P1, QG-P3
const view = async (who, id) => {
  const res = await who.browser.get(`${Q}/incidents/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.incident;
};

describe("QG-P1: the reporter stays confidential to an investigator who is not on the quality team", () => {
  it("naming the reporter as an action owner answers the investigator exactly as naming anyone else does", async () => {
    const inc = await gradedIncident(ctx, w);
    expect((await view(w.investigator, inc.id)).reporter).toBe("Confidential");
    ctx.clock.set(new Date());
    const today = hospitalDate(new Date());
    const pastReporter = await addAction(w.investigator, inc, w.reporter.staffId, { dueOn: addDays(today, -1) });
    const pastOther = await addAction(w.investigator, inc, w.owner.staffId, { dueOn: addDays(today, -1) });
    const shape = (r) => ({ status: r.status, code: r.body.code, reason: r.body.reason });
    expect(shape(pastReporter)).toEqual(shape(pastOther));
    const okOther = await addAction(w.investigator, inc, w.owner.staffId, { dueOn: addDays(today, 5) });
    expect(okOther.status).toBe(201);
    const okReporter = await addAction(w.investigator, inc, w.reporter.staffId, { dueOn: addDays(today, 6) });
    expect(okReporter.status, JSON.stringify(okReporter.body)).toBe(201);
    expect(JSON.stringify(okReporter.body)).not.toContain("IS_REPORTER");
  });

  it("an action the reporter owns and marks done is not tied to the reporter's Confidential timeline entries", async () => {
    const inc = await gradedIncident(ctx, w);
    ctx.clock.set(new Date());
    const today = hospitalDate(new Date());
    const added = await addAction(w.investigator, inc, w.reporter.staffId, { dueOn: addDays(today, 5) });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const mine = (await view(w.reporter, inc.id)).myActions[0];
    const done = await w.reporter.browser.post(`${Q}/incident-actions/${mine.id}/done`, { version: mine.version, note: "Signs are now put out." });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const seen = await view(w.investigator, inc.id);
    expect(seen.reporter).toBe("Confidential");
    const doneEvent = seen.timeline.find((e) => e.kind === "ACTION_DONE");
    expect(doneEvent.by.fullName).not.toBe("Confidential");
  });
});

describe("QG-P3: an investigator who may add actions can choose the owner", () => {
  it("the owner picker answers the investigator, with name, designation and department only", async () => {
    const inc = await gradedIncident(ctx, w);
    const seen = await w.investigator.browser.get(`${Q}/incidents/${inc.id}`);
    expect(seen.body.incident.youCan.addAction).toBe(true);
    const res = await w.investigator.browser.get(`${Q}/incident-people`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.staff.some((p) => p.staffId === w.owner.staffId)).toBe(true);
    for (const p of res.body.staff) expect(Object.keys(p).sort()).toEqual(["department", "designation", "fullName", "staffId"]);
  });

  it("a login that investigates nothing and holds no quality permission still gets 403", async () => {
    expect((await w.stranger.browser.get(`${Q}/incident-people`)).status).toBe(403);
  });
});

// ---- QG-P2
const can = async (table, column) => (await rows("SELECT has_column_privilege('his_report', $1, $2, 'SELECT') AS ok", [`public.${table}`, column]))[0].ok;

describe("QG-P2: the report role and incident reporting", () => {
  it("his_report finds no trace of the reporter's login in the audit view or the alert tables", async () => {
    const r = await reportIncident(ctx, w, w.reporter2, { reporterHarm: "SEVERE", category: "MEDICATION_ERROR", description: "A dose was given twice in the ward." });
    const [alert] = await rows("SELECT id::text AS id FROM alert WHERE kind = 'quality.serious_incident' AND source_id = $1::uuid", [r.id]);
    expect(alert).toBeDefined();
    const ids = [w.reporter2.userId, w.reporter2.staffId];
    expect((await rows("SELECT has_table_privilege('his_report', 'public.report_audit_event', 'SELECT') AS ok"))[0].ok).toBe(true);
    const audit = await rows(
      `SELECT table_name, action, user_id::text AS user_id FROM report_audit_event
        WHERE row_id IN (SELECT $1::text UNION ALL SELECT id::text FROM qa_incident_event WHERE incident_id = $1::uuid
                         UNION ALL SELECT $2::text UNION ALL SELECT id::text FROM alert_event WHERE alert_id = $2::uuid UNION ALL SELECT id::text FROM alert_recipient WHERE alert_id = $2::uuid)`,
      [r.id, alert.id],
    );
    expect(audit.filter((x) => ids.includes(x.user_id))).toEqual([]);
    for (const [table, where] of [
      ["alert", "id = $1::uuid"],
      ["alert_event", "alert_id = $1::uuid"],
      ["alert_recipient", "alert_id = $1::uuid"],
    ]) {
      const readable = (
        await rows(
          "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND has_column_privilege('his_report', format('public.%I', table_name), column_name, 'SELECT') ORDER BY ordinal_position",
          [table],
        )
      ).map((c) => c.column_name);
      if (readable.length === 0) continue;
      const values = await rows(`SELECT ${readable.map((c) => `"${c}"::text`).join(", ")} FROM ${table} WHERE ${where}`, [alert.id]);
      expect(JSON.stringify(values), `${table}: ${readable.join(",")}`).not.toMatch(new RegExp(ids.join("|")));
    }
  }, 60_000);

  it("his_report cannot read a person's critical value or the free text of an alert", async () => {
    expect((await can("alert", "patient_id")) && (await can("alert", "title")), "alert.patient_id with alert.title").toBe(false);
    for (const [t, c] of [["alert", "ack_note"], ["alert_event", "note"], ["alert_ack_setting", "reason"]]) expect(await can(t, c), `${t}.${c}`).toBe(false);
  });
});

// ---- QG-P4
describe("QG-P4: the answer to a report", () => {
  it("carries no patient and no UHID when the reporter is on the quality team", async () => {
    const p = await createPatient(ctx.prisma);
    const r = await reportIncident(ctx, w, w.quality2, { uhid: p.uhid, description: "A patient was given the wrong wristband." });
    expect(r).not.toHaveProperty("patient");
    expect(r).not.toHaveProperty("patientUhidEntered");
    const body = JSON.stringify(r);
    expect(body).not.toContain(p.fullName);
    expect(body).not.toContain(p.uhid);
  });
});

// ---- QG-V1, QG-V2
describe("QG-V1: the Open path of a critical-value alert", () => {
  it("is never a page that refuses the viewer (head of department, quality team); the ordering doctor goes to the visit", async () => {
    await resetRateLimits(ctx.prisma);
    const o = await opdWorld(ctx);
    const lw = await labWorld(ctx, o);
    const head = await loginAs(ctx, { roles: ["head_of_department"], departmentId: o.department.id });
    head.staffId = await staffIdOf(head.user.id);
    expect((await openSession(o.cashier.browser)).status).toBe(201);
    const t = await orderLab(ctx, o, lw, ["cbc"]);
    await toReceived(lw, t.visit, [box("cbc", t.items.cbc)]);
    const saved = await save(lw.tech.browser, t.items.cbc, [{ parameter: "HB", value: "6.1" }, { parameter: "PLT", value: "240" }]);
    const v = await verifyTest(lw.tech.browser, t.items.cbc, saved.body.test.version);
    expect(v.status).toBe(200);
    const [al] = await rows("SELECT id::text AS id FROM alert WHERE source_id = $1::uuid", [v.body.critical.id]);
    const run = await runJob({ prisma: ctx.prisma, config, logger: pino({ level: "silent" }), job: alertJobs()[0], runKey: `qv-${randomUUID().slice(0, 18)}`, workerId: "test-worker", clock: createClock(Date.now() + (CRITICAL_ESCALATION_MINUTES + 1) * MIN) });
    expect(run.outcome).toBe("SUCCEEDED");
    const told = (await rows("SELECT staff_id::text AS id FROM alert_recipient WHERE alert_id = $1::uuid AND level = 2", [al.id])).map((r) => r.id);
    expect(told).toContain(head.staffId);
    const doctorPath = (await o.doctor.browser.get(`/api/v1/alerts/${al.id}`)).body.alert.openPath;
    expect(doctorPath).toBe(`/opd/visits/${t.visit.id}`);
    expect((await o.doctor.browser.get(`/api/v1${doctorPath}`)).status).toBe(200);
    for (const who of [head, w.quality]) {
      const seen = await who.browser.get(`/api/v1/alerts/${al.id}`);
      expect(seen.status).toBe(200);
      const path = seen.body.alert.openPath;
      const target = path === "/lab/critical" ? null : (await who.browser.get(`/api/v1${path}`)).status;
      expect(target === null || target === 200).toBe(true);
    }
  }, 120_000);
});

describe("QG-V2: the incident-number counter", () => {
  it("shows the report role no reporter login, through the audit view or the counter view", async () => {
    const r = await reportIncident(ctx, w, w.reporter2, { reporterHarm: "SEVERE", category: "MEDICATION_ERROR", description: "A dose was given twice in the ward." });
    expect(r.id).toBeDefined();
    const priv = await rows("SELECT has_table_privilege('his_report', 'public.report_audit_event', 'SELECT') AS audit, has_table_privilege('his_report', 'public.report_number_series_counter', 'SELECT') AS counter");
    expect(priv[0]).toEqual({ audit: true, counter: true });
    const audit = await rows("SELECT 1 FROM report_audit_event WHERE table_name = 'number_series_counter' AND (row_id LIKE 'quality.incident:%' OR row_id LIKE 'ed.mlc:%') AND user_id = $1::uuid", [w.reporter2.userId]);
    const counter = await rows("SELECT 1 FROM report_number_series_counter WHERE series IN ('quality.incident', 'ed.mlc') AND (updated_by_id = $1::uuid OR created_by_id = $1::uuid)", [w.reporter2.userId]);
    expect({ audit: audit.length, counter: counter.length }).toEqual({ audit: 0, counter: 0 });
  }, 60_000);
});
