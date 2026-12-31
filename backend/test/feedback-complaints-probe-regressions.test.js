// Regressions for the slice 35 probe findings on feedback and complaints (backend). Synthetic data throughout; every date is relative to the database's hospital date or to
// the service date of the visit or stay under test; every raw statement is rolled back.
//  FC-M1  a paper form is never dated before the visit or the end of the stay it answers (the route and the response guard, HIS43).
//  FC-M2  the response guard refuses a paper response for a visit or stay that gets no slip (not completed, a death or an absconding, past the 7-day window).
//  FC-M3  the complaint guard checks the number (the counter's value in the writing transaction), the reply due date (7 days) and the received date (at most 30 days back).
//  FC-M4  a timeline takes no note after the close, and no ALERT_RAISED entry without an open alert (the intake job's marker).
//  FC-M5  a slip and a paper response written at once for one visit: the second writer is refused (the guards serialise on the source).
//  FC-P1  recording a complaint by UHID is not a patient lookup for a role that may not read patients: the view carries no registered mobile number.
//  FC-P2  his_patient cannot take advisory locks or create large objects (needs the bootstrap's his_base template: run `npm run db:bootstrap` once).
//  FC-P3  a client refused by its own limit does not use up the overall budget of the patient server.
//  FC-P4  the patient server's body limit fits every answer the contract allows, in Hindi too.
//  FC-P5  addresses of one IPv6 /64 share one client window.
//  FC-V1  a transaction the patient login leaves open after a submit does not block staff complaints (online complaints take their own counter, CP-<FY>-P<6 digits>).
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { complaintAnswer } from "@his/shared/contracts/complaints";
import { FEEDBACK_LIMITS } from "@his/shared/feedback-rules";
import { submitRequest } from "@his/shared/contracts/patient-feedback";
import { lockByName } from "#platform/db/locks.js";
import { pgCode, SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { createDepartment, createTestContext, loginAs, testDb } from "#test/helpers.js";
import { FB, answers, completedVisit, endedStay, feedbackWorld, key, plantVisitDate, rows, sha256 } from "#test/feedback-fixtures.js";
import { createPatient, consultVisit } from "#test/opd-fixtures.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { createPatientApp } from "../src/patient/app.js";
import { createPool } from "../src/patient/db.js";
import { createLimits, LIMITS } from "../src/patient/limits.js";

const ORIGIN = "http://localhost:5175";
const CP = "/api/v1/quality/complaints";
const EVENT = "INSERT INTO qa_complaint_event (complaint_id, kind, by_staff_id, note) VALUES ($1::uuid, $2, $3::uuid, $4)";
const patientConfig = { NODE_ENV: "test", PATIENT_DATABASE_URL: "postgresql://x", PATIENT_PORT: 4200, PATIENT_ORIGINS: [ORIGIN], PATIENT_TRUST_PROXY: "loopback" };
const silent = pino({ level: "silent" });

let ctx;
let fw;
let app; // his_app
let a; // his_app, two sessions for the race
let b;
let patientPool;
let patientApp;
let patientClient; // his_patient
let frontStaffId;
let dept;
beforeAll(async () => {
  ctx = await createTestContext();
  fw = await feedbackWorld(ctx);
  frontStaffId = await staffIdOf(fw.front.user.id);
  fw.front.staffId = frontStaffId;
  fw.quality.staffId = await staffIdOf(fw.quality.user.id);
  dept = await createDepartment(ctx.prisma);
  const connect = async (url) => {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    return c;
  };
  app = await connect(testDb().appUrl);
  a = await connect(testDb().appUrl);
  b = await connect(testDb().appUrl);
  const url = testDb().patientUrl;
  if (!url) throw new Error("backend/.env has no HIS_PATIENT_PASSWORD: run `npm run db:bootstrap`");
  patientClient = await connect(url);
  patientPool = createPool({ url, logger: silent });
  patientApp = createPatientApp({
    config: patientConfig,
    pool: patientPool,
    logger: silent,
    limits: createLimits({ limits: { ...LIMITS, clientRequests: 1e6, clientSubmits: 1e6, overallRequests: 1e6 } }),
  });
}, 300_000);
afterAll(async () => {
  await patientClient?.query("SELECT pg_advisory_unlock_all()").catch(() => {});
  for (const c of [app, a, b, patientClient]) await c?.end();
  await patientPool?.end();
  await ctx?.close();
});

/** Runs the statements ([sql, params] each) as his_app acting as `login` in one transaction and rolls back: null when the database accepted them all, else the SQLSTATE. */
async function triedAs(login, ...statements) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [login.user.id]);
    for (const [sql, params = []] of statements) await app.query(sql, params);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await app.query("ROLLBACK");
  }
}

// ---- FC-M1 and FC-M2: the paper response
const PAPER_BEFORE_SERVICE = `
  INSERT INTO qa_feedback_response (link_id, kind, encounter_id, patient_id, department_id, doctor_staff_id, service_date, channel, overall, received_on)
  SELECT NULL, 'OPD_VISIT', $1::uuid, s.patient_id, s.department_id, s.doctor_staff_id, s.service_date, 'PAPER', 4, s.service_date - $2::int
    FROM qa_feedback_source_of($1::uuid, NULL) s`;
const PAPER = `
  INSERT INTO qa_feedback_response (link_id, kind, encounter_id, admission_id, patient_id, department_id, doctor_staff_id, service_date, channel, overall, received_on)
  SELECT NULL, $1, $2::uuid, $3::uuid, s.patient_id, s.department_id, s.doctor_staff_id, s.service_date, 'PAPER', 1, hospital_today()
    FROM qa_feedback_source_of($2::uuid, $3::uuid) s`;
const ofVisit = (encounterId) => ["OPD_VISIT", encounterId, null];
const ofStay = (admissionId) => ["DISCHARGE", null, admissionId];

describe("FC-M1: a paper form is never dated before the visit or the end of the stay it answers", () => {
  it("the paper route refuses a form dated before the visit, though it is within 30 days of today", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const [{ d: serviceDate }] = await rows("SELECT service_date::text AS d FROM encounter WHERE id = $1::uuid", [visit.id]);
    const res = await fw.front.browser.post(`${FB}/paper`, { source: { kind: "OPD_VISIT", encounterId: visit.id }, answers: answers({ overall: 4 }), receivedOn: addDays(serviceDate, -10) }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.code).toBe("feedback_date_not_allowed");
    const ok = await fw.front.browser.post(`${FB}/paper`, { source: { kind: "OPD_VISIT", encounterId: visit.id }, answers: answers({ overall: 4 }), receivedOn: serviceDate }, key());
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });

  it("the paper route refuses a form dated before the stay ended", async () => {
    const { admission } = await endedStay(ctx, fw, "LAMA");
    const [{ d: endedOn }] = await rows("SELECT hospital_date(ended_at)::text AS d FROM admission_end WHERE admission_id = $1::uuid", [admission.id]);
    const res = await fw.desk.browser.post(`${FB}/paper`, { source: { kind: "DISCHARGE", admissionId: admission.id }, answers: answers({ overall: 3 }), receivedOn: addDays(endedOn, -20) }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.code).toBe("feedback_date_not_allowed");
  });

  it("the database refuses a paper response dated before its service date", async () => {
    const { visit } = await completedVisit(ctx, fw);
    expect(await triedAs(fw.front, [PAPER_BEFORE_SERVICE, [visit.id, 0]])).toBeNull(); // the control: dated on the visit's day
    expect(await triedAs(fw.front, [PAPER_BEFORE_SERVICE, [visit.id, 1]])).toBe("HIS43");
  });
});

describe("FC-M2: the database refuses a paper response for a visit or stay that gets no slip (FC1, FC2)", () => {
  it("accepts one for a completed visit inside the window (the control), and refuses one for a visit that is not completed", async () => {
    const done = await completedVisit(ctx, fw);
    expect(await triedAs(fw.front, [PAPER, ofVisit(done.visit.id)])).toBeNull();
    const open = await consultVisit(ctx, fw.w.o, { review: false });
    expect((await rows("SELECT status::text AS s FROM encounter WHERE id = $1::uuid", [open.visit.id]))[0].s).not.toBe("COMPLETED");
    expect(await triedAs(fw.front, [PAPER, ofVisit(open.visit.id)])).toBe("HIS43");
  });

  it("refuses one for a stay that ended in a death or an absconding", async () => {
    const lama = await endedStay(ctx, fw, "LAMA");
    expect(await triedAs(fw.front, [PAPER, ofStay(lama.admission.id)])).toBeNull(); // the control
    for (const kind of ["DEATH", "ABSCONDED"]) {
      const { admission } = await endedStay(ctx, fw, kind);
      expect(await triedAs(fw.front, [PAPER, ofStay(admission.id)]), kind).toBe("HIS43");
    }
  });

  it("refuses one for a visit past the 7-day window", async () => {
    const { visit } = await completedVisit(ctx, fw);
    await plantVisitDate(visit.id, 8);
    expect(await triedAs(fw.front, [PAPER, ofVisit(visit.id)])).toBe("HIS43");
  });
});

// ---- FC-M3: the complaint's number, due date and received date
const TAKE = [
  `INSERT INTO number_series_counter (series, period, last_value) VALUES ('quality.complaint', his_financial_year_label(hospital_today()), 1)
   ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1`,
];
const COUNTER_NUMBER = `(SELECT 'CP-' || c.period || '-' || lpad(c.last_value::text, 6, '0') FROM number_series_counter c
                          WHERE c.series = 'quality.complaint' AND c.period = his_financial_year_label(hospital_today()))`;
const NEXT_NUMBER = `(SELECT 'CP-' || l.label || '-' || lpad((coalesce(c.last_value, 0) + 1)::text, 6, '0')
                        FROM (SELECT his_financial_year_label(hospital_today()) AS label) l
                        LEFT JOIN number_series_counter c ON c.series = 'quality.complaint' AND c.period = l.label)`;
const recorded = ({ number = COUNTER_NUMBER, back = 0, due = 7 } = {}) => [
  `INSERT INTO qa_complaint (number, source, received_via, department_id, category, text, wants_contact, recorded_by_staff_id, received_on, reply_due_on)
   VALUES (${number}, 'RECORDED', 'IN_PERSON', $1::uuid, 'OTHER', 'The waiting hall had no drinking water.', false, $2::uuid,
           hospital_today() - $3::int, hospital_today() - $3::int + $4::int)`,
  [dept.id, frontStaffId, back, due],
];

describe("FC-M3: the complaint guard checks the number, the reply due date and the received date it is opened with", () => {
  it("accepts a recorded complaint carrying the number just taken, received today and due in 7 days (the control)", async () => {
    expect(await triedAs(fw.front, TAKE, recorded())).toBeNull();
  });
  it("refuses the next number when the counter was not taken (it would block every later complaint of the year)", async () => {
    expect(await triedAs(fw.front, recorded({ number: NEXT_NUMBER }))).toBe("HIS43");
  });
  it("refuses a recorder who opens it with the reply due 30 days out", async () => {
    expect(await triedAs(fw.front, TAKE, recorded({ due: 30 }))).toBe("HIS43");
  });
  it("refuses one received more than 30 days back", async () => {
    expect(await triedAs(fw.front, TAKE, recorded({ back: 400 }))).toBe("HIS43");
  });
});

// ---- FC-M4: the timeline
describe("FC-M4: the timeline of a complaint", () => {
  it("takes no note once the complaint is closed", async () => {
    const made = await fw.front.browser.post(CP, { departmentId: dept.id, category: "FOOD", receivedVia: "IN_PERSON", text: "The dinner came cold three nights running.", wantsContact: false }, { "Idempotency-Key": randomUUID() });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.complaint.id;
    expect(await triedAs(fw.quality, [EVENT, [id, "NOTE_ADDED", fw.quality.staffId, "Written while it is open."]])).toBeNull(); // the control
    const closed = await fw.quality.browser.post(`${CP}/${id}/close`, { version: 0, outcome: "NOT_UPHELD", note: "Checked with the kitchen log." });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(await triedAs(fw.quality, [EVENT, [id, "NOTE_ADDED", fw.quality.staffId, "Written after the close."]])).toBe("HIS43");
  });

  it("takes no ALERT_RAISED entry without an open alert for the complaint", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const link = await fw.front.browser.post(`${FB}/links`, { source: { kind: "OPD_VISIT", encounterId: visit.id } }, key());
    expect(link.status, JSON.stringify(link.body)).toBe(201);
    const token = new URL(link.body.url).hash.replace(/^#t=/, "");
    const sent = await request(patientApp).post("/papi/v1/feedback/submit").set("Origin", ORIGIN).send({ token, answers: answers({ overall: 1, comment: "Nobody came when we rang the bell." }) });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const [{ id }] = await rows("SELECT id::text AS id FROM qa_complaint WHERE number = $1", [sent.body.complaintNumber]);
    expect(await rows("SELECT 1 FROM alert WHERE kind = 'quality.complaint' AND source_id = $1::uuid", [id])).toEqual([]); // the intake job has not run
    expect(await triedAs(fw.front, [EVENT, [id, "ALERT_RAISED", fw.front.staffId, null]])).toBe("HIS43");
  });
});

// ---- FC-M5: a slip and a paper response at once
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function begin(client, userId) {
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
  await client.query("SET LOCAL lock_timeout = '10s'");
}
const PAPER_SQL = `
  INSERT INTO qa_feedback_response (link_id, kind, encounter_id, patient_id, department_id, doctor_staff_id, service_date, channel, overall, received_on)
  SELECT NULL, 'OPD_VISIT', $1::uuid, s.patient_id, s.department_id, s.doctor_staff_id, s.service_date, 'PAPER', 4, hospital_today()
    FROM qa_feedback_source_of($1::uuid, NULL) s`;
const LINK_SQL = `
  INSERT INTO qa_feedback_link (token_hash, kind, encounter_id, patient_id, department_id, doctor_staff_id, service_date, expires_on, made_by_staff_id)
  SELECT $2::bytea, 'OPD_VISIT', $1::uuid, s.patient_id, s.department_id, s.doctor_staff_id, s.service_date, hospital_today() + 14, $3::uuid
    FROM qa_feedback_source_of($1::uuid, NULL) s`;
const stateOf = async (encounterId) =>
  (
    await rows(
      `SELECT (SELECT count(*) FROM qa_feedback_response WHERE encounter_id = $1::uuid)::int AS responses,
              (SELECT count(*) FROM qa_feedback_link WHERE encounter_id = $1::uuid AND status = 'OPEN')::int AS "openLinks"`,
      [encounterId],
    )
  )[0];

/** `first` is written and left uncommitted in session a; `second` in session b; then a commits, and b commits if its statement was accepted. b's SQLSTATE or null. */
async function race([firstSql, firstParams], [secondSql, secondParams]) {
  await begin(a, fw.front.user.id);
  await begin(b, fw.front.user.id);
  try {
    await a.query(firstSql, firstParams);
    const pending = b.query(secondSql, secondParams).then(
      () => null,
      (e) => e.code ?? String(e),
    );
    await pause(1000); // b waits for a (a guard that serialises on the source) or does not
    await a.query("COMMIT");
    const refused = await pending;
    await b.query(refused ? "ROLLBACK" : "COMMIT");
    return refused;
  } catch (e) {
    await a.query("ROLLBACK").catch(() => {});
    await b.query("ROLLBACK").catch(() => {});
    throw e;
  }
}

describe("FC-M5: a slip and a paper form written at once for one visit", () => {
  it("a paper response first, a slip at the same time: the slip is refused", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const refused = await race([PAPER_SQL, [visit.id]], [LINK_SQL, [visit.id, randomBytes(32), frontStaffId]]);
    expect(await stateOf(visit.id)).toEqual({ responses: 1, openLinks: 0 });
    expect(refused).toBe("HIS43");
  });
  it("a slip first, a paper response at the same time: the paper response is refused", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const refused = await race([LINK_SQL, [visit.id, randomBytes(32), frontStaffId]], [PAPER_SQL, [visit.id]]);
    expect(await stateOf(visit.id)).toEqual({ responses: 0, openLinks: 1 });
    expect(refused).toBe("HIS43");
  });
});

// ---- FC-P1
describe("FC-P1: recording a complaint by UHID is not a patient lookup", () => {
  it("a quality team member cannot learn a patient's mobile number from a UHID by recording a complaint about it and opening it", async () => {
    const quality = await loginAs(ctx, { roles: ["quality_team"] });
    const mobile = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    const patient = await createPatient(ctx.prisma, { mobile });
    expect((await quality.browser.get(`/api/v1/patients/${patient.id}`)).status).toBe(403);
    const made = await quality.browser.post(
      CP,
      { departmentId: dept.id, uhid: patient.uhid, category: "OTHER", receivedVia: "PHONE", text: "Somebody phoned about the waiting area.", wantsContact: true },
      { "Idempotency-Key": randomUUID() },
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const opened = await quality.browser.get(`${CP}/${made.body.complaint.id}`);
    expect(opened.status).toBe(200);
    complaintAnswer.parse(opened.body);
    expect(JSON.stringify(opened.body)).not.toContain(mobile);
  });
});

// ---- FC-P2
describe("FC-P2: his_patient may not use built-ins that act on the shared database", () => {
  const NEEDS = "his_patient can still use advisory locks or large objects: run `npm run db:bootstrap` once (it makes the restricted base template his_base and restricts his_dev), then HIS_TEST_REBUILD=1";
  it("may not take an advisory lock or create a large object", async () => {
    const lock = await patientClient.query("SELECT pg_try_advisory_xact_lock(hashtextextended('patients.register', 0))").catch((e) => e);
    expect(lock, NEEDS).toMatchObject({ code: "42501" });
    const made = await patientClient.query("SELECT lo_from_bytea(0, '\\x00'::bytea) AS oid").catch((e) => e);
    if (!(made instanceof Error)) await patientClient.query("SELECT lo_unlink($1)", [made.rows[0].oid]);
    expect(made, NEEDS).toMatchObject({ code: "42501" });
  });

  it("a lock held from the patient login does not stop patient registration's named lock", async () => {
    await patientClient.query("SELECT pg_advisory_lock(hashtextextended('patients.register', 0))").catch(() => {}); // refused once restricted
    try {
      const out = await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
        await tx.$executeRaw`SELECT set_config('lock_timeout', '2s', true)`;
        await lockByName(tx, "patients.register");
        return "locked";
      }).catch((e) => `refused ${pgCode(e)}`);
      expect(out, NEEDS).toBe("locked");
    } finally {
      await patientClient.query("SELECT pg_advisory_unlock_all()").catch(() => {});
    }
  });

  it("the staff logins still take named locks", async () => {
    const out = await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
      await lockByName(tx, "patients.register");
      return "locked";
    });
    expect(out).toBe("locked");
  });
});

// ---- FC-P3, FC-P4, FC-P5: the patient server's limits
describe("the patient server's limits and body size", () => {
  it("FC-P3: a client refused by its own limit does not use up the overall budget every other patient shares", () => {
    const t = 9_000_000;
    const limits = createLimits({ now: () => t });
    let refusedOwn = 0;
    for (let i = 0; i < LIMITS.overallRequests; i += 1) if (!limits.request("203.0.113.9").ok) refusedOwn += 1;
    expect(refusedOwn).toBe(LIMITS.overallRequests - LIMITS.clientRequests);
    expect(limits.request("198.51.100.7").ok).toBe(true);
  });

  it("FC-P4: answers within the contract's limits, written in Hindi, are accepted (not 413)", async () => {
    const hindi = (n) => "डॉक्टर ने दवाइयों के बारे में कुछ नहीं बताया और हमें बहुत देर तक इंतज़ार करना पड़ा। ".repeat(Math.ceil(n / 40)).slice(0, n).trim();
    const pool = { query: async () => ({ rows: [{ number: "CP-2627-000001" }] }) };
    const server = createPatientApp({ config: patientConfig, pool, logger: silent, limits: createLimits() });
    const body = {
      token: randomBytes(32).toString("base64url"),
      answers: { overall: 1, aspects: {}, comment: hindi(FEEDBACK_LIMITS.commentMax), wantsContact: true, complaint: true, complaintText: hindi(FEEDBACK_LIMITS.complaintTextMax) },
    };
    expect(submitRequest.safeParse(body).success).toBe(true);
    const res = await request(server).post("/papi/v1/feedback/submit").set("Origin", ORIGIN).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  });

  it("FC-P5: addresses of one IPv6 /64 share one client window: the 31st request in 10 minutes is 429", async () => {
    const server = createPatientApp({ config: patientConfig, pool: { query: async () => ({ rows: [] }) }, logger: silent, limits: createLimits({ now: () => 1_000_000 }) });
    const statuses = [];
    for (let i = 1; i <= LIMITS.clientRequests + 1; i += 1) {
      const res = await request(server)
        .post("/papi/v1/feedback/open")
        .set("Origin", ORIGIN)
        .set("X-Forwarded-For", `2001:db8:4a:7:${i.toString(16)}::1`)
        .send({ token: randomBytes(32).toString("base64url") });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, LIMITS.clientRequests).every((s) => s === 404)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe("FC-V1: the patient login never holds a row that staff complaints wait on", () => {
  it("staff can record a complaint while a patient-login transaction is left open after a submit; the online complaint carries the P form", async () => {
    const { visit } = await completedVisit(ctx, fw);
    const link = await fw.front.browser.post(`${FB}/links`, { source: { kind: "OPD_VISIT", encounterId: visit.id } }, key());
    expect(link.status, JSON.stringify(link.body)).toBe(201);
    const token = new URL(link.body.url).hash.replace(/^#t=/, "");
    const patient = new pg.Client({ connectionString: testDb().patientUrl });
    await patient.connect();
    try {
      await patient.query("BEGIN");
      const out = (await patient.query("SELECT his_feedback_submit($1::bytea, $2::jsonb) AS number", [sha256(token), JSON.stringify(answers({ overall: 1 }))])).rows[0].number;
      expect(out).toMatch(/^CP-\d{4}-P\d{6}$/);
      const res = await fw.front.browser.post(CP, { departmentId: dept.id, category: "FOOD", receivedVia: "IN_PERSON", text: "The tea at the canteen was served cold.", wantsContact: false }, key());
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.complaint.number).toMatch(/^CP-\d{4}-\d{6}$/);
    } finally {
      await patient.query("ROLLBACK").catch(() => {});
      await patient.end();
    }
  }, 60_000);
});
