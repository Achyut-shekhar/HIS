// The feedback database rules (slice 35, E4, E8, SQLSTATE HIS43), tried in raw SQL: what the patient page's login (his_patient) may do (exactly two functions, nothing else), the two functions
// (state, strict answers, one submit of a link, two at once, expired, used, void), the guards of the link, the response and the complaint (who may take each step) and that the SQL rules agree
// with shared/src/feedback-rules.js at their edges. Every guard try is rolled back. The hospital date is frozen for the file (movableDbToday); every other date is relative to it. Synthetic data.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, financialYearLabel } from "@his/shared/dates";
import {
  COMPLAINT_TRANSITIONS,
  FEEDBACK_ASPECT_KEYS,
  FEEDBACK_ASPECTS,
  SLIP_WINDOW_DAYS,
  complaintFromAnswers,
  dueDateProblem,
  linkState,
  slipRefusal,
} from "@his/shared/feedback-rules";
import { Browser, createTestContext, ownerClient, testDb } from "#test/helpers.js";
import { movableDbToday } from "#test/db-today.js";
import { FB, answers, completedVisit, endedStay, feedbackWorld, hospitalToday, key, plantVisitDate, rows, sha256, newToken } from "#test/feedback-fixtures.js";
import { PATIENT_PAGE_USER_ID } from "#modules/quality/index.js";

let ctx;
let fw;
let dbToday;
let today;
let patient; // a pg client as his_patient
let app; // a pg client as his_app

beforeAll(async () => {
  dbToday = await movableDbToday();
  today = await hospitalToday();
  await dbToday.set(today);
  ctx = await createTestContext();
  fw = await feedbackWorld(ctx);
  const url = testDb().patientUrl;
  if (!url) throw new Error("HIS_PATIENT_PASSWORD is not in backend/.env: run npm run db:bootstrap");
  patient = new pg.Client({ connectionString: url });
  await patient.connect();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 240_000);
afterAll(async () => {
  await patient?.end();
  await app?.end();
  await ctx?.close();
  await dbToday?.restore();
});

const opd = (v) => ({ kind: "OPD_VISIT", encounterId: v.id });
const staffOfUser = async (userId) => (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [userId]))[0].id;

/** A completed visit with an OPEN link printed by front office: { visit, patient, token, linkId }. */
async function visitWithLink() {
  const c = await completedVisit(ctx, fw);
  const res = await fw.front.browser.post(`${FB}/links`, { source: opd(c.visit) }, key());
  if (res.status !== 201) throw new Error(`link ${res.status} ${JSON.stringify(res.body)}`);
  return { ...c, token: new URL(res.body.url).hash.slice(3), linkId: res.body.linkId };
}
const open = (client, token) => client.query("SELECT * FROM his_feedback_open($1)", [sha256(token)]).then((r) => r.rows);
const submit = (client, token, a) => client.query("SELECT his_feedback_submit($1, $2::jsonb) AS number", [sha256(token), JSON.stringify(a)]);
/** The code and message of a failed query (the patient server maps the message). */
const failure = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return { code: e.code, message: e.message };
  }
};

describe("what the patient page's login may do (E4)", () => {
  it("has no privilege on any table, view, sequence or column, no TEMP, no CREATE; and reaches only the two functions", async () => {
    const found = await rows(`
      SELECT n.nspname || '.' || c.relname AS name
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
         AND ((c.relkind IN ('r', 'p', 'v', 'm', 'f') AND (has_table_privilege('his_patient', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege('his_patient', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')))
              OR (c.relkind = 'S' AND has_sequence_privilege('his_patient', c.oid, 'USAGE,SELECT,UPDATE')))`);
    expect(found).toEqual([]);
    expect((await rows("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')"))[0].n).toBeGreaterThan(100);
    const db = (await rows("SELECT has_database_privilege('his_patient', current_database(), 'CONNECT') AS c, has_database_privilege('his_patient', current_database(), 'TEMP') AS t, has_database_privilege('his_patient', current_database(), 'CREATE') AS cr, has_schema_privilege('his_patient', 'public', 'CREATE') AS sc"))[0];
    expect(db).toEqual({ c: true, t: false, cr: false, sc: false });
    // Every SECURITY DEFINER function outside the system and extensions that it may EXECUTE: exactly these two.
    const secdef = await rows(`
      SELECT n.nspname || '.' || p.proname AS fn
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
         AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
         AND has_function_privilege('his_patient', p.oid, 'EXECUTE')
       ORDER BY 1`);
    expect(secdef.map((r) => r.fn)).toEqual(["public.his_feedback_open", "public.his_feedback_submit"]);
    // The two are owned by his_owner with a pinned path; the helpers and the other rule functions are not callable by it.
    const two = await rows(`SELECT p.proname::text AS fn, pg_get_userbyid(p.proowner)::text AS owner, p.proconfig, EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0) AS public_execute,
                                   has_function_privilege('his_app', p.oid, 'EXECUTE') AS app, has_function_privilege('his_report', p.oid, 'EXECUTE') AS report
                              FROM pg_proc p WHERE p.proname IN ('his_feedback_open', 'his_feedback_submit') ORDER BY 1`);
    expect(two).toEqual(["his_feedback_open", "his_feedback_submit"].map((fn) => ({ fn, owner: "his_owner", proconfig: ["search_path=pg_catalog, public"], public_execute: false, app: false, report: false })));
    for (const f of ["qa_feedback_source_of(uuid, uuid)", "his_financial_year_label(date)", "ipd_pharmacist_may(uuid, text)", "his_user_staff_id(uuid)"]) {
      const r = await rows("SELECT has_function_privilege('his_patient', to_regprocedure($1), 'EXECUTE') AS ok", [f]);
      expect(r[0].ok, f).toBe(false);
    }
  });

  it("cannot read or write any table: every statement is refused (42501), including the feedback tables and the audit trail", async () => {
    for (const sql of [
      "SELECT 1 FROM qa_feedback_link",
      "SELECT token_hash FROM qa_feedback_link LIMIT 1",
      "SELECT 1 FROM qa_complaint",
      "SELECT 1 FROM patient",
      "SELECT 1 FROM audit_event",
      "SELECT 1 FROM app_user",
      "INSERT INTO qa_feedback_response (kind) VALUES ('OPD_VISIT')",
      "UPDATE qa_feedback_link SET status = 'VOID'",
      "DELETE FROM qa_feedback_link",
      "TRUNCATE qa_feedback_link",
      "SELECT public.his_user_staff_id(gen_random_uuid())",
      "SELECT public.qa_feedback_source_of(gen_random_uuid(), NULL)",
      "SELECT public.his_financial_year_label(current_date)",
      "CREATE TEMP TABLE x (a int)",
    ]) {
      const f = await failure(patient.query(sql));
      expect(f?.code, sql).toBe("42501");
    }
  });

  it("can call his_feedback_open and his_feedback_submit: an unknown token is no row and feedback_link_not_found (HIS43)", async () => {
    expect(await open(patient, newToken())).toEqual([]);
    const f = await failure(submit(patient, newToken(), answers()));
    expect(f).toMatchObject({ code: "HIS43", message: "feedback_link_not_found" });
    expect(await open(patient, "short")).toEqual([]); // any token that matches no link is no row
    const short = await failure(patient.query("SELECT his_feedback_submit('\\x00'::bytea, '{}'::jsonb)"));
    expect(short).toMatchObject({ code: "HIS43", message: "feedback_link_not_found" });
  });
});

describe("opening a link", () => {
  it("answers the state, the kind, the department and the dates and nothing about the patient; a void link is no row; opening writes nothing", async () => {
    const v = await visitWithLink();
    const [row] = await open(patient, v.token);
    expect(Object.keys(row).sort()).toEqual(["department_name", "expires_on", "kind", "service_date", "state"]);
    expect(row).toMatchObject({ state: "OPEN", kind: "OPD_VISIT", department_name: fw.w.o.department.name });
    expect(String(row.service_date).length).toBeGreaterThan(0);
    const before = (await rows("SELECT updated_at::text AS u, status FROM qa_feedback_link WHERE id = $1::uuid", [v.linkId]))[0];
    await open(patient, v.token);
    expect((await rows("SELECT updated_at::text AS u, status FROM qa_feedback_link WHERE id = $1::uuid", [v.linkId]))[0]).toEqual(before);
    // A reprint voids it.
    const again = await fw.front.browser.post(`${FB}/links`, { source: opd(v.visit) }, key());
    expect(again.status).toBe(201);
    expect(await open(patient, v.token)).toEqual([]);
    expect(await failure(submit(patient, v.token, answers()))).toMatchObject({ code: "HIS43", message: "feedback_link_not_found" });
    expect((await open(patient, new URL(again.body.url).hash.slice(3)))[0].state).toBe("OPEN");
  });

  it("the state follows the shared rule at the edge of its date: the link works through expires_on and is EXPIRED the next day", async () => {
    const v = await visitWithLink();
    const [{ expires_on: expiresOn }] = await rows("SELECT expires_on::text AS expires_on FROM qa_feedback_link WHERE id = $1::uuid", [v.linkId]);
    for (const d of [today, addDays(expiresOn, -1), expiresOn, addDays(expiresOn, 1), addDays(expiresOn, 5)]) {
      await dbToday.set(d);
      const [row] = await open(patient, v.token);
      expect(row.state, d).toBe(linkState({ status: "OPEN", expiresOn }, d));
    }
    await dbToday.set(addDays(expiresOn, 1));
    expect(await failure(submit(patient, v.token, answers()))).toMatchObject({ code: "HIS43", message: "feedback_link_expired" });
    await dbToday.set(expiresOn); // on the last day it still works
    expect((await submit(patient, v.token, answers())).rows[0].number).toBeNull();
    await dbToday.set(today);
    expect((await open(patient, v.token))[0].state).toBe("ANSWERED");
  });
});

describe("submitting", () => {
  it("one answer per link: the response, the used link and no complaint for a good score; a second submit is feedback_already_answered", async () => {
    const v = await visitWithLink();
    const a = answers({ overall: 4, aspects: { doctorCare: 5, waitingTime: 4, frontDesk: 3, cleanliness: 5 }, comment: "Good care.", wantsContact: true });
    const res = await submit(patient, v.token, a);
    expect(res.rows[0].number).toBeNull();
    const [r] = await rows("SELECT channel, overall, doctor_care, waiting_time, front_desk, cleanliness, nursing_care, comment, wants_contact, received_on::text AS received_on, link_id::text AS link_id, entered_by_id::text AS entered_by, created_by_id::text AS created_by, patient_id::text AS patient_id, doctor_staff_id::text AS doctor FROM qa_feedback_response WHERE link_id = $1::uuid", [v.linkId]);
    expect(r).toMatchObject({ channel: "ONLINE", overall: 4, doctor_care: 5, waiting_time: 4, front_desk: 3, cleanliness: 5, nursing_care: null, comment: "Good care.", wants_contact: true, received_on: today, link_id: v.linkId, entered_by: PATIENT_PAGE_USER_ID, created_by: PATIENT_PAGE_USER_ID, patient_id: v.patient.id, doctor: v.doctor.staffId });
    expect((await rows("SELECT status, used_at IS NOT NULL AS used FROM qa_feedback_link WHERE id = $1::uuid", [v.linkId]))[0]).toEqual({ status: "USED", used: true });
    expect((await open(patient, v.token))[0].state).toBe("ANSWERED");
    expect(await failure(submit(patient, v.token, a))).toMatchObject({ code: "HIS43", message: "feedback_already_answered" });
    expect((await rows("SELECT count(*)::int AS n FROM qa_feedback_response WHERE encounter_id = $1::uuid", [v.visit.id]))[0].n).toBe(1);
    // The session's acting user is not left set to the patient page.
    expect((await patient.query("SELECT coalesce(current_setting('app.user_id', true), '') AS u")).rows[0].u).toBe("");
    // The staff screen now says answered.
    const st = await fw.front.browser.post(`${FB}/sources/status`, { source: opd(v.visit) });
    expect(st.body).toMatchObject({ state: "ANSWERED", response: { channel: "ONLINE", receivedOn: today } });
  });

  it("two submits of one link at once make one response (the second finds it used)", async () => {
    const v = await visitWithLink();
    const second = new pg.Client({ connectionString: testDb().patientUrl });
    await second.connect();
    try {
      const out = await Promise.all([failure(submit(patient, v.token, answers({ overall: 5 }))), failure(submit(second, v.token, answers({ overall: 3 })))]);
      expect(out.filter((x) => x === null)).toHaveLength(1);
      expect(out.filter((x) => x !== null)).toEqual([{ code: "HIS43", message: "feedback_already_answered" }]);
      expect((await rows("SELECT count(*)::int AS n FROM qa_feedback_response WHERE encounter_id = $1::uuid", [v.visit.id]))[0].n).toBe(1);
    } finally {
      await second.end();
    }
  });

  it("a low score opens a LOW_SCORE complaint, a ticked box a PATIENT_FORM one, both together one: as complaintFromAnswers says, numbered CP-<FY>-<6 digits>, with a RECEIVED event and no alert", async () => {
    const cases = [
      answers({ overall: 2, comment: "Waited a long time.", wantsContact: true }),
      answers({ overall: 1 }),
      answers({ overall: 5, complaint: true, complaintText: "The nurse at the desk shouted at us." }),
      answers({ overall: 1, comment: "Bad.", complaint: true, complaintText: "Nobody told us where to go for the test." }),
    ];
    const numbers = [];
    for (const a of cases) {
      const v = await visitWithLink();
      const out = (await submit(patient, v.token, a)).rows[0].number;
      const want = complaintFromAnswers(a, "ONLINE");
      expect(out, JSON.stringify(a)).toMatch(new RegExp(`^CP-${financialYearLabel(today)}-P\\d{6}$`));
      const [c] = await rows("SELECT id::text AS id, source, received_via, category, text, wants_contact, status, version, received_on::text AS received_on, reply_due_on::text AS reply_due_on, department_id::text AS department_id, recorded_by_staff_id, created_by_id::text AS created_by FROM qa_complaint WHERE number = $1", [out]);
      expect(c).toMatchObject({ source: want.source, received_via: want.receivedVia, category: want.category, text: want.text, wants_contact: a.wantsContact, status: "OPEN", version: 0, received_on: today, reply_due_on: addDays(today, 7), department_id: fw.w.o.department.id, recorded_by_staff_id: null, created_by: PATIENT_PAGE_USER_ID });
      const ev = await rows("SELECT kind, by_staff_id FROM qa_complaint_event WHERE complaint_id = $1::uuid", [c.id]);
      expect(ev).toEqual([{ kind: "RECEIVED", by_staff_id: null }]);
      expect((await rows("SELECT count(*)::int AS n FROM alert WHERE source_id = $1::uuid", [c.id]))[0].n).toBe(0); // the intake job raises it
      numbers.push(Number(out.slice(-6)));
    }
    expect(new Set(numbers).size).toBe(4);
    const v = await visitWithLink();
    expect((await submit(patient, v.token, answers({ overall: 3 }))).rows[0].number).toBeNull();
    expect(complaintFromAnswers(answers({ overall: 3 }), "ONLINE")).toBeNull();
  });

  it("the answers are validated strictly: only known keys, whole scores 1 to 5, the link's own aspects, clean text of the right length; a refusal leaves the link open", async () => {
    const v = await visitWithLink();
    const bad = [
      { ...answers(), extra: 1 },
      answers({ overall: 0 }),
      answers({ overall: 6 }),
      answers({ overall: 3.5 }),
      answers({ overall: "3" }),
      answers({ overall: null }),
      { aspects: {}, wantsContact: false, complaint: false },
      answers({ aspects: { doctorCare: 0 } }),
      answers({ aspects: { doctorCare: "5" } }),
      answers({ aspects: { unknownAspect: 3 } }),
      answers({ aspects: [] }),
      answers({ comment: "x".repeat(1001) }),
      answers({ comment: "" }),
      answers({ comment: " padded " }),
      answers({ comment: "bad\u0007text" }),
      answers({ comment: 5 }),
      answers({ wantsContact: "yes" }),
      answers({ complaint: "yes" }),
      answers({ complaint: true }),
      answers({ complaint: true, complaintText: "short" }),
      answers({ complaint: true, complaintText: "y".repeat(2001) }),
      answers({ complaint: false, complaintText: "A complaint without the tick" }),
    ];
    for (const a of bad) expect(await failure(submit(patient, v.token, a)), JSON.stringify(a)).toMatchObject({ code: "HIS43", message: "feedback_answers_invalid" });
    expect(await failure(patient.query("SELECT his_feedback_submit($1, '[]'::jsonb)", [sha256(v.token)]))).toMatchObject({ message: "feedback_answers_invalid" });
    expect(await failure(patient.query("SELECT his_feedback_submit($1, NULL)", [sha256(v.token)]))).toMatchObject({ message: "feedback_answers_invalid" });
    expect((await open(patient, v.token))[0].state).toBe("OPEN");
    // At the limits it is accepted: a 1000-character comment, a 10-character complaint text.
    const edge = await submit(patient, v.token, answers({ overall: 5, comment: "c".repeat(1000), complaint: true, complaintText: "ten chars!" }));
    expect(edge.rows[0].number).toMatch(/^CP-/);
  });

  it("the aspects accepted are exactly the shared ones of the link's kind (a visit's four, a stay's five)", async () => {
    const v = await visitWithLink();
    for (const k of FEEDBACK_ASPECT_KEYS) {
      if (FEEDBACK_ASPECTS.OPD_VISIT.includes(k)) continue;
      expect(await failure(submit(patient, v.token, answers({ aspects: { [k]: 3 } }))), k).toMatchObject({ message: "feedback_answers_invalid" });
    }
    const all = Object.fromEntries(FEEDBACK_ASPECTS.OPD_VISIT.map((k, i) => [k, 1 + (i % 5)]));
    expect((await submit(patient, v.token, answers({ aspects: all }))).rows[0].number).toBeNull();
    const { admission } = await endedStay(ctx, fw, "LAMA");
    const l = await fw.front.browser.post(`${FB}/links`, { source: { kind: "DISCHARGE", admissionId: admission.id } }, key());
    expect(l.status, JSON.stringify(l.body)).toBe(201);
    const token = new URL(l.body.url).hash.slice(3);
    expect((await open(patient, token))[0]).toMatchObject({ kind: "DISCHARGE", state: "OPEN" });
    for (const k of FEEDBACK_ASPECT_KEYS) {
      if (FEEDBACK_ASPECTS.DISCHARGE.includes(k)) continue;
      expect(await failure(submit(patient, token, answers({ aspects: { [k]: 3 } }))), k).toMatchObject({ message: "feedback_answers_invalid" });
    }
    const allStay = Object.fromEntries(FEEDBACK_ASPECTS.DISCHARGE.map((k, i) => [k, 5 - (i % 5)]));
    expect((await submit(patient, token, answers({ aspects: allStay }))).rows[0].number).toBeNull();
    const [r] = await rows("SELECT kind, doctor_care, nursing_care, food, cleanliness, billing_discharge, waiting_time, front_desk FROM qa_feedback_response WHERE admission_id = $1::uuid", [admission.id]);
    expect(r).toMatchObject({ kind: "DISCHARGE", doctor_care: 5, nursing_care: 4, food: 3, cleanliness: 2, billing_discharge: 1, waiting_time: null, front_desk: null });
  });

  it("a paper form voids the open link, which then no longer opens or submits; and an answered visit gets no new link in the database either", async () => {
    const v = await visitWithLink();
    const p = await fw.front.browser.post(`${FB}/paper`, { source: opd(v.visit), answers: answers({ overall: 4 }), receivedOn: today }, key());
    expect(p.status).toBe(201);
    expect(await open(patient, v.token)).toEqual([]);
    expect(await failure(submit(patient, v.token, answers()))).toMatchObject({ message: "feedback_link_not_found" });
    const staff = await staffOfUser(fw.front.user.id);
    const f = await tryAsApp(fw.front.user.id, () =>
      app.query("INSERT INTO qa_feedback_link (token_hash, kind, encounter_id, patient_id, department_id, doctor_staff_id, service_date, expires_on, made_by_staff_id) VALUES ($1, 'OPD_VISIT', $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, $7::date, $8::uuid)", [sha256(newToken()), v.visit.id, v.patient.id, fw.w.o.department.id, v.doctor.staffId, today, addDays(today, 14), staff]),
    );
    expect(f).toBe("HIS43");
  });
});

/** Runs fn as the app role acting as `userId` in a transaction that is always rolled back; resolves to the SQLSTATE of the first failure, or null. */
async function tryAsApp(userId, fn) {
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

describe("the link guard", () => {
  it("the slip window in SQL is the shared rule at its edges: a visit up to 7 days old gets a link, 8 days does not (and a future date is fine)", async () => {
    const c = await completedVisit(ctx, fw);
    const staff = await staffOfUser(fw.front.user.id);
    const insert = (expires = addDays(today, 14)) => async () => {
      const [e] = (await app.query("SELECT service_date::text AS d FROM encounter WHERE id = $1::uuid", [c.visit.id])).rows;
      await app.query("INSERT INTO qa_feedback_link (token_hash, kind, encounter_id, patient_id, department_id, doctor_staff_id, service_date, expires_on, made_by_staff_id) VALUES ($1, 'OPD_VISIT', $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, $7::date, $8::uuid)", [sha256(newToken()), c.visit.id, c.patient.id, fw.w.o.department.id, c.doctor.staffId, e.d, expires, staff]);
    };
    for (const days of [0, 1, 6, 7, 8, 9, 30]) {
      await plantVisitDate(c.visit.id, days);
      const want = slipRefusal({ kind: "OPD_VISIT", status: "COMPLETED", serviceDate: addDays(today, -days) }, { today, answered: false });
      expect(await tryAsApp(fw.front.user.id, insert()), `${days} days`).toBe(want === null ? null : "HIS43");
      expect(want === null, `${days} days`).toBe(days <= SLIP_WINDOW_DAYS);
    }
    await plantVisitDate(c.visit.id, 0);
    // The link's life is exactly 14 days from the day it is made, not 13 or 15.
    for (const [offset, ok] of [[13, false], [14, true], [15, false]]) expect(await tryAsApp(fw.front.user.id, insert(addDays(today, offset))), `expires +${offset}`).toBe(ok ? null : "HIS43");
    // Only a member of staff makes one, and only as themself.
    expect(await tryAsApp(PATIENT_PAGE_USER_ID, insert())).toBe("HIS43");
    expect(await tryAsApp(fw.cashier.user.id, insert())).toBe("HIS43"); // made_by is not the signed-in cashier
  });

  it("a used or void link never changes; a link is used only by the patient page, and voided only by staff; nothing is deleted", async () => {
    const v = await visitWithLink();
    const upd = (sql) => () => app.query(sql, [v.linkId]);
    expect(await tryAsApp(fw.front.user.id, upd("UPDATE qa_feedback_link SET status = 'USED', used_at = now() WHERE id = $1::uuid"))).toBe("HIS43"); // not the patient page, and no response
    expect(await tryAsApp(PATIENT_PAGE_USER_ID, upd("UPDATE qa_feedback_link SET status = 'USED', used_at = now() WHERE id = $1::uuid"))).toBe("HIS43"); // no response yet
    expect(await tryAsApp(fw.front.user.id, upd("UPDATE qa_feedback_link SET status = 'VOID', void_reason = 'REPRINTED', voided_at = now() WHERE id = $1::uuid"))).toBeNull();
    expect(await tryAsApp(PATIENT_PAGE_USER_ID, upd("UPDATE qa_feedback_link SET status = 'VOID', void_reason = 'REPRINTED', voided_at = now() WHERE id = $1::uuid"))).toBe("HIS43");
    expect(await tryAsApp(fw.front.user.id, upd("DELETE FROM qa_feedback_link WHERE id = $1::uuid"))).toBe("42501"); // no DELETE grant at all
    expect(await tryAsApp(fw.front.user.id, upd("UPDATE qa_feedback_link SET expires_on = expires_on + 30 WHERE id = $1::uuid"))).toBe("42501"); // no column grant
    const used = await visitWithLink();
    await submit(patient, used.token, answers());
    for (const set of ["status = 'OPEN', used_at = NULL", "status = 'VOID', void_reason = 'REPRINTED', voided_at = now(), used_at = NULL"]) {
      expect(await tryAsApp(fw.front.user.id, () => app.query(`UPDATE qa_feedback_link SET ${set} WHERE id = $1::uuid`, [used.linkId])), set).toBe("HIS43");
    }
    // Direct, as the owner with a real login: the guard itself answers (the owner has every grant).
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [fw.front.user.id]);
      const e = await owner.query("DELETE FROM qa_feedback_link WHERE id = $1::uuid", [used.linkId]).catch((x) => x);
      expect(e.code).toBe("HIS43");
    } finally {
      await owner.query("ROLLBACK").catch(() => {});
      await owner.end();
    }
  });

  it("one OPEN link per source and one response per source (unique), and a response is never changed", async () => {
    const v = await visitWithLink();
    const staff = await staffOfUser(fw.front.user.id);
    const second = () =>
      app.query("INSERT INTO qa_feedback_link (token_hash, kind, encounter_id, patient_id, department_id, doctor_staff_id, service_date, expires_on, made_by_staff_id) VALUES ($1, 'OPD_VISIT', $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, $7::date, $8::uuid)", [sha256(newToken()), v.visit.id, v.patient.id, fw.w.o.department.id, v.doctor.staffId, today, addDays(today, 14), staff]);
    expect(await tryAsApp(fw.front.user.id, second)).toBe("23505");
    await submit(patient, v.token, answers({ overall: 5 }));
    expect(await tryAsApp(fw.front.user.id, () => app.query("UPDATE qa_feedback_response SET overall = 1 WHERE encounter_id = $1::uuid", [v.visit.id]))).toBe("42501");
    expect(await tryAsApp(fw.front.user.id, () => app.query("DELETE FROM qa_feedback_response WHERE encounter_id = $1::uuid", [v.visit.id]))).toBe("42501");
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [fw.front.user.id]);
      expect((await owner.query("UPDATE qa_feedback_response SET overall = 1 WHERE encounter_id = $1::uuid", [v.visit.id]).catch((x) => x)).code).toBe("HIS43");
      await owner.query("ROLLBACK");
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [fw.front.user.id]);
      expect((await owner.query("DELETE FROM qa_feedback_response WHERE encounter_id = $1::uuid", [v.visit.id]).catch((x) => x)).code).toBe("HIS43");
    } finally {
      await owner.query("ROLLBACK").catch(() => {});
      await owner.end();
    }
  });
});

describe("the response guard", () => {
  it("a paper response needs a staff login, never a future date, no OPEN link left, and the source's own patient and department; an online one only the patient page, for its own OPEN link, today", async () => {
    const v = await visitWithLink();
    const staffId = await staffOfUser(fw.front.user.id);
    const ins = (over = {}) => {
      const o = { channel: "PAPER", link: null, patient: v.patient.id, department: fw.w.o.department.id, received: today, entered: fw.front.user.id, ...over };
      return () =>
        app.query("INSERT INTO qa_feedback_response (link_id, kind, encounter_id, patient_id, department_id, doctor_staff_id, service_date, channel, overall, received_on, entered_by_id) VALUES ($1::uuid, 'OPD_VISIT', $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::date, $7, 3, $8::date, $9::uuid)", [o.link, v.visit.id, o.patient, o.department, v.doctor.staffId, today, o.channel, o.received, o.entered]);
    };
    expect(staffId).toBeTruthy();
    expect(await tryAsApp(fw.front.user.id, ins())).toBe("HIS43"); // the link is still OPEN: void it first
    await app.query("BEGIN");
    await app.query("SELECT set_config('app.user_id', $1, true)", [fw.front.user.id]);
    await app.query("UPDATE qa_feedback_link SET status = 'VOID', void_reason = 'PAPER_ENTERED', voided_at = now() WHERE id = $1::uuid", [v.linkId]);
    const results = {};
    for (const [name, over] of Object.entries({
      ok: {},
      future: { received: addDays(today, 1) },
      beforeTheVisit: { received: addDays(today, -40) }, // before the visit's date (FC-M1)
      wrongPatient: { patient: randomUUID() },
      wrongDepartment: { department: fw.w.otherDepartment.id },
      notEnteredByTheUser: { entered: fw.cashier.user.id },
      patientPageDoingPaper: { entered: PATIENT_PAGE_USER_ID },
      online: { channel: "ONLINE", link: v.linkId },
    })) {
      await app.query("SAVEPOINT s");
      try {
        await ins(over)();
        results[name] = null;
      } catch (e) {
        results[name] = e.code;
      }
      await app.query("ROLLBACK TO SAVEPOINT s");
    }
    await app.query("ROLLBACK");
    expect(results).toEqual({ ok: null, future: "HIS43", beforeTheVisit: "HIS43", wrongPatient: "HIS43", wrongDepartment: "HIS43", notEnteredByTheUser: "HIS43", patientPageDoingPaper: "HIS43", online: "HIS43" });
  });
});

describe("the complaint guard", () => {
  /** A complaint opened from a low-score paper form by front office: { number, id, version, department }. */
  async function paperComplaint(over = {}) {
    const c = await completedVisit(ctx, fw);
    const res = await fw.front.browser.post(`${FB}/paper`, { source: opd(c.visit), answers: answers({ overall: 1, comment: "Very bad.", wantsContact: true, ...over }), receivedOn: today }, key());
    if (res.status !== 201) throw new Error(`paper ${res.status} ${JSON.stringify(res.body)}`);
    const [r] = await rows("SELECT id::text AS id, version FROM qa_complaint WHERE number = $1", [res.body.complaintNumber]);
    return { ...r, number: res.body.complaintNumber };
  }
  const step = (id, set, params = []) => () => app.query(`UPDATE qa_complaint SET ${set}, version = version + 1 WHERE id = $1::uuid`, [id, ...params]);

  it("reply and close: by a head of the complaint's department or a manager only; reply once; close from OPEN only when contact was not wanted; nothing after CLOSED or WITHDRAWN", async () => {
    const cm = await paperComplaint();
    const headA = fw.w.hod; // head of the visit's department
    const headB = fw.w.hodOther;
    const quality = fw.quality;
    const staff = (l) => staffOfUser(l.user.id);
    const reply = (who) => async () => app.query("UPDATE qa_complaint SET status = 'REPLIED', replied_by_staff_id = $2::uuid, reply_method = 'PHONE', reply_text = 'We called and apologised.', version = version + 1 WHERE id = $1::uuid", [cm.id, await staff(who)]);
    expect(await tryAsApp(headB.user.id, reply(headB))).toBe("HIS43"); // another department's head
    expect(await tryAsApp(fw.front.user.id, reply(fw.front))).toBe("HIS43"); // not a handler
    expect(await tryAsApp(headA.user.id, async () => app.query("UPDATE qa_complaint SET status = 'REPLIED', replied_by_staff_id = $2::uuid, reply_method = 'PHONE', reply_text = 'We called and apologised.', version = version + 1 WHERE id = $1::uuid", [cm.id, await staff(quality)]))).toBe("HIS43"); // someone else's name
    expect(await tryAsApp(headA.user.id, reply(headA))).toBeNull();
    expect(await tryAsApp(quality.user.id, reply(quality))).toBeNull();
    // Close from OPEN: the patient wanted contact, so reply first.
    const close = (who) => async () => app.query("UPDATE qa_complaint SET status = 'CLOSED', closed_by_staff_id = $2::uuid, outcome = 'UPHELD', close_note = 'Apologised and explained.', version = version + 1 WHERE id = $1::uuid", [cm.id, await staff(who)]);
    expect(await tryAsApp(headA.user.id, close(headA))).toBe("HIS43");
    // Without contact wanted, a close from OPEN is allowed (FC12).
    const nc = await paperComplaint({ wantsContact: false });
    expect(await tryAsApp(headA.user.id, async () => app.query("UPDATE qa_complaint SET status = 'CLOSED', closed_by_staff_id = $2::uuid, outcome = 'NOT_UPHELD', close_note = 'No contact was wanted.', version = version + 1 WHERE id = $1::uuid", [nc.id, await staff(headA)]))).toBeNull();
    expect(await tryAsApp(headB.user.id, async () => app.query("UPDATE qa_complaint SET status = 'CLOSED', closed_by_staff_id = $2::uuid, outcome = 'NOT_UPHELD', close_note = 'No contact was wanted.', version = version + 1 WHERE id = $1::uuid", [nc.id, await staff(headB)]))).toBe("HIS43");
    // The version moves by one; a reply twice; a change after CLOSED.
    expect(await tryAsApp(headA.user.id, async () => app.query("UPDATE qa_complaint SET status = 'REPLIED', replied_by_staff_id = $2::uuid, reply_method = 'PHONE', reply_text = 'We called and apologised.', version = version + 2 WHERE id = $1::uuid", [cm.id, await staff(headA)]))).toBe("HIS43");
    await app.query("BEGIN");
    await app.query("SELECT set_config('app.user_id', $1, true)", [headA.user.id]);
    const sid = await staff(headA);
    await app.query("UPDATE qa_complaint SET status = 'REPLIED', replied_by_staff_id = $2::uuid, reply_method = 'PHONE', reply_text = 'We called and apologised.', version = version + 1 WHERE id = $1::uuid", [cm.id, sid]);
    const results = {};
    const tries = {
      secondReply: "UPDATE qa_complaint SET status = 'REPLIED', replied_by_staff_id = $2::uuid, reply_method = 'EMAIL', reply_text = 'Another reply here.', version = version + 1 WHERE id = $1::uuid",
      textChanged: "UPDATE qa_complaint SET version = version + 1, status = 'REPLIED' WHERE id = $1::uuid AND $2::uuid IS NOT NULL",
      closeOk: "UPDATE qa_complaint SET status = 'CLOSED', closed_by_staff_id = $2::uuid, outcome = 'PARTLY_UPHELD', close_note = 'Explained to the family.', version = version + 1 WHERE id = $1::uuid",
    };
    for (const [name, sql] of Object.entries(tries)) {
      await app.query("SAVEPOINT s");
      try {
        await app.query(sql, [cm.id, sid]);
        results[name] = null;
      } catch (e) {
        results[name] = e.code;
      }
      await app.query("ROLLBACK TO SAVEPOINT s");
    }
    expect(results).toEqual({ secondReply: "HIS43", textChanged: "HIS43", closeOk: null });
    await app.query("UPDATE qa_complaint SET status = 'CLOSED', closed_by_staff_id = $2::uuid, outcome = 'UPHELD', close_note = 'Explained to the family.', version = version + 1 WHERE id = $1::uuid", [cm.id, sid]);
    for (const sql of ["UPDATE qa_complaint SET version = version + 1, outcome = 'NOT_UPHELD' WHERE id = $1::uuid", "UPDATE qa_complaint SET version = version + 1, reply_due_on = reply_due_on + 1 WHERE id = $1::uuid"]) {
      await app.query("SAVEPOINT s");
      const code = await app.query(sql, [cm.id]).then(() => null, (e) => e.code);
      await app.query("ROLLBACK TO SAVEPOINT s");
      expect(code, sql).toBe("HIS43");
    }
    await app.query("ROLLBACK");
  });

  it("reassign, change the due date and withdraw: a manager only (a head, a recorder never); the due date from the day received to 30 days after, as dueDateProblem says; only while OPEN", async () => {
    const cm = await paperComplaint();
    const [{ received_on: receivedOn }] = await rows("SELECT received_on::text AS received_on FROM qa_complaint WHERE id = $1::uuid", [cm.id]);
    const manager = fw.quality;
    const head = fw.w.hod;
    const due = (offset) => step(cm.id, "reply_due_on = $2::date", [addDays(receivedOn, offset)]);
    for (const offset of [-1, 0, 1, 8, 29, 30, 31, 45]) {
      const want = dueDateProblem(receivedOn, addDays(receivedOn, offset));
      expect(await tryAsApp(manager.user.id, due(offset)), `due ${offset}`).toBe(want === null ? null : "HIS43");
    }
    expect(await tryAsApp(head.user.id, due(10))).toBe("HIS43");
    expect(await tryAsApp(fw.front.user.id, due(10))).toBe("HIS43");
    expect(await tryAsApp(manager.user.id, step(cm.id, "department_id = $2::uuid", [fw.w.otherDepartment.id]))).toBeNull();
    expect(await tryAsApp(head.user.id, step(cm.id, "department_id = $2::uuid", [fw.w.otherDepartment.id]))).toBe("HIS43");
    expect(await tryAsApp(manager.user.id, step(cm.id, "reply_due_on = reply_due_on"))).toBe("HIS43"); // nothing changes
    const withdraw = (who) => async () => app.query("UPDATE qa_complaint SET status = 'WITHDRAWN', withdrawn_by_staff_id = $2::uuid, withdrawn_reason = 'The patient asked to withdraw it.', version = version + 1 WHERE id = $1::uuid", [cm.id, await staffOfUser(who.user.id)]);
    expect(await tryAsApp(head.user.id, withdraw(head))).toBe("HIS43");
    expect(await tryAsApp(manager.user.id, withdraw(manager))).toBeNull();
    // The arrows of the machine are the shared ones: every status the guard moves to is in COMPLAINT_TRANSITIONS.
    expect(COMPLAINT_TRANSITIONS.OPEN).toEqual(["REPLIED", "CLOSED", "WITHDRAWN"]);
    expect(COMPLAINT_TRANSITIONS.REPLIED).toEqual(["CLOSED", "WITHDRAWN"]);
  });

  it("what was received never changes; a recorded complaint is written by the signed-in staff; the timeline is insert-only; a complaint is never deleted", async () => {
    const cm = await paperComplaint();
    expect(await tryAsApp(fw.quality.user.id, () => app.query("UPDATE qa_complaint SET text = 'changed text here', version = version + 1 WHERE id = $1::uuid", [cm.id]))).toBe("42501");
    const owner = await ownerClient();
    try {
      const tryOwner = async (userId, sql, params) => {
        await owner.query("BEGIN");
        try {
          await owner.query("SELECT set_config('app.user_id', $1, true)", [userId]);
          await owner.query(sql, params);
          return null;
        } catch (e) {
          return e.code;
        } finally {
          await owner.query("ROLLBACK");
        }
      };
      const q = fw.quality.user.id;
      expect(await tryOwner(q, "UPDATE qa_complaint SET text = 'changed text here', version = version + 1 WHERE id = $1::uuid", [cm.id])).toBe("HIS43");
      expect(await tryOwner(q, "UPDATE qa_complaint SET patient_id = NULL, version = version + 1 WHERE id = $1::uuid", [cm.id])).toBe("HIS43");
      expect(await tryOwner(q, "DELETE FROM qa_complaint WHERE id = $1::uuid", [cm.id])).toBe("HIS43");
      expect(await tryOwner(q, "UPDATE qa_complaint_event SET note = 'x' WHERE complaint_id = $1::uuid", [cm.id])).toBe("HIS43");
      expect(await tryOwner(q, "DELETE FROM qa_complaint_event WHERE complaint_id = $1::uuid", [cm.id])).toBe("HIS43");
    } finally {
      await owner.end();
    }
    // A note as staff is accepted, written as themself; as someone else, or as the patient page with a staff id, it is not.
    const sid = await staffOfUser(fw.quality.user.id);
    const note = (by) => () => app.query("INSERT INTO qa_complaint_event (complaint_id, kind, by_staff_id, note) VALUES ($1::uuid, 'NOTE_ADDED', $2::uuid, 'Spoke to the ward sister.')", [cm.id, by]);
    expect(await tryAsApp(fw.quality.user.id, note(sid))).toBeNull();
    expect(await tryAsApp(fw.quality.user.id, note(await staffOfUser(fw.front.user.id)))).toBe("HIS43");
    expect(await tryAsApp(fw.quality.user.id, note(null))).toBe("HIS43");
    expect(await tryAsApp(PATIENT_PAGE_USER_ID, note(sid))).toBe("HIS43");
    // A recorded complaint needs the signed-in staff as recorder and the right words.
    // The number is the counter's value in the writing transaction (FC-M3): the counter is taken first, as the service does.
    const rec = (recorder, via = "PHONE", source = "RECORDED") => async () => {
      await app.query("INSERT INTO number_series_counter (series, period, last_value) VALUES ('quality.complaint', $1, 1) ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1", [financialYearLabel(today)]);
      await app.query(
        `INSERT INTO qa_complaint (number, source, received_via, department_id, category, text, wants_contact, recorded_by_staff_id, received_on, reply_due_on)
         SELECT 'CP-' || c.period || '-' || lpad(c.last_value::text, 6, '0'), $1, $2, $3::uuid, 'WAITING', 'The queue was far too long today.', true, $4::uuid, $5::date, $6::date
           FROM number_series_counter c WHERE c.series = 'quality.complaint' AND c.period = $7`,
        [source, via, fw.w.o.department.id, recorder, today, addDays(today, 7), financialYearLabel(today)],
      );
    };
    expect(await tryAsApp(fw.front.user.id, rec(await staffOfUser(fw.front.user.id)))).toBeNull();
    expect(await tryAsApp(fw.front.user.id, rec(await staffOfUser(fw.quality.user.id)))).toBe("HIS43");
    expect(await tryAsApp(fw.front.user.id, rec(null))).toBe("HIS43");
    expect(await tryAsApp(fw.front.user.id, rec(await staffOfUser(fw.front.user.id), "ONLINE_FORM"))).toBe("HIS43"); // the guard refuses first: an online complaint takes the online counter (FC-V1)
    expect(await tryAsApp(fw.front.user.id, rec(await staffOfUser(fw.front.user.id), "PAPER_FORM", "PATIENT_FORM"))).toBe("23514");
    expect(await tryAsApp(PATIENT_PAGE_USER_ID, rec(null))).toBe("HIS43");
  });
});

describe("the financial year, numbering and the report views", () => {
  it("his_financial_year_label agrees with the shared financialYearLabel across the year ends", async () => {
    for (const d of ["2026-03-31", "2026-04-01", "2026-12-31", "2027-01-01", "2027-03-31", "2027-04-01", "2099-03-31", "2099-04-01", "2000-01-01"]) {
      expect((await rows("SELECT his_financial_year_label($1::date) AS l", [d]))[0].l, d).toBe(financialYearLabel(d));
    }
  });

  it("the report role cannot read the feedback tables or the complaint counter, nor their audit rows", async () => {
    for (const t of ["qa_feedback_link", "qa_feedback_response", "qa_complaint", "qa_complaint_event"]) {
      expect((await rows("SELECT has_table_privilege('his_report', $1, 'SELECT') AS t, has_any_column_privilege('his_report', $1, 'SELECT') AS c", [`public.${t}`]))[0], t).toEqual({ t: false, c: false });
    }
    const v = await visitWithLink();
    const n = (await submit(patient, v.token, answers({ overall: 1 }))).rows[0].number;
    expect(n).toBeTruthy();
    expect((await rows("SELECT count(*)::int AS n FROM report_number_series_counter WHERE series IN ('quality.complaint', 'quality.complaint.online')"))[0].n).toBe(0);
    expect((await rows("SELECT count(*)::int AS n FROM number_series_counter WHERE series = 'quality.complaint.online'"))[0].n).toBeGreaterThan(0);
    expect((await rows("SELECT count(*)::int AS n FROM report_audit_event WHERE table_name IN ('qa_feedback_link', 'qa_feedback_response', 'qa_complaint', 'qa_complaint_event') OR row_id LIKE 'quality.complaint:%' OR row_id LIKE 'quality.complaint.online:%'"))[0].n).toBe(0);
    expect((await rows("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'qa_complaint'"))[0].n).toBeGreaterThan(0);
  });

  it("the system user of the patient page exists, is SYSTEM, has no password and cannot log in", async () => {
    const [u] = await rows("SELECT kind::text AS kind, password_hash, staff_id, username FROM app_user WHERE id = $1::uuid", [PATIENT_PAGE_USER_ID]);
    expect(u).toEqual({ kind: "SYSTEM", password_hash: null, staff_id: null, username: "patient_feedback_page" });
    const res = await new Browser(ctx.app).login("patient_feedback_page", "whatever-password-1");
    expect(res.status).toBe(401);
  });
});
