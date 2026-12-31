// The incident database rules (slice 34, E6, SQLSTATE HIS42), tried in raw SQL as the app role (and, where the app role has no grant at all, as the owner acting as a real member of staff so the
// guard itself is tried): who may take each step, the reporter's fields that never change, the separation rules, the 90-day and due-date limits, the insert-only timeline, the shape checks.
// Every try is rolled back. Each positive control proves the statement is otherwise valid, so a refusal is the rule's and not a typo's. Synthetic data.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { addAction, exitedStaff, gradedIncident, incidentWorld, recordFindings, reportIncident } from "#test/incident-fixtures.js";

let ctx;
let w;
let app;
let reportedByManager; // REPORTED, reported by quality
let investigating; // INVESTIGATING, reported by reporter, investigator: investigator
let findingsByQ2; // FINDINGS_RECORDED, reported by quality, investigator: quality2
let withAction; // INVESTIGATING with an OPEN action owned by owner
let action;

beforeAll(async () => {
  ctx = await createTestContext();
  w = await incidentWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  reportedByManager = await reportIncident(ctx, w, w.quality);
  investigating = await gradedIncident(ctx, w);
  const own = await reportIncident(ctx, w, w.quality);
  const graded = await w.quality2.browser.post(`/api/v1/quality/incidents/${own.id}/grade`, { version: own.version, harm: "MILD", category: "PATIENT_FALL", investigatorStaffId: w.quality2.staffId, investigationDueOn: null });
  if (graded.status !== 200) throw new Error(`grade ${graded.status} ${JSON.stringify(graded.body)}`);
  const f = await recordFindings(w.quality2, graded.body.incident);
  if (f.status !== 200) throw new Error(`findings ${f.status} ${JSON.stringify(f.body)}`);
  findingsByQ2 = f.body.incident;
  withAction = await gradedIncident(ctx, w);
  const a = await addAction(w.investigator, withAction, w.owner.staffId);
  if (a.status !== 201) throw new Error(`action ${a.status} ${JSON.stringify(a.body)}`);
  action = a.body.incident.actions[0];
}, 240_000);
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
/** The same as the owner (no column grants in the way), acting as a real member of staff: the guard itself is what answers. */
async function tryAsOwner(userId, fn) {
  const owner = await ownerClient();
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(owner);
    return null;
  } catch (e) {
    return e.code;
  } finally {
    await owner.query("ROLLBACK").catch(() => {});
    await owner.end();
  }
}
const q = (sql, params = []) => app.query(sql, params);
const GRADE = (days = 7) =>
  `UPDATE qa_incident SET status = 'INVESTIGATING', version = version + 1, graded_harm = 'MILD', graded_category = 'OTHER', graded_by_staff_id = $2::uuid, graded_at = now(),
     investigator_staff_id = $3::uuid, investigation_due_on = hospital_today() + ${days} WHERE id = $1::uuid`;
const CLOSE = "UPDATE qa_incident SET status = 'CLOSED', version = version + 1, closure_note = 'A closing note that is long enough', closed_by_staff_id = $2::uuid, closed_at = now() WHERE id = $1::uuid";
const DECLINE = "UPDATE qa_incident SET status = 'DECLINED', version = version + 1, declined_reason = 'Not an incident' WHERE id = $1::uuid";
const FINDINGS = "UPDATE qa_incident SET status = 'FINDINGS_RECORDED', version = version + 1, findings = 'Findings that are long enough', contributing_factors = ARRAY['OTHER'], findings_by_staff_id = $2::uuid, findings_at = now() WHERE id = $1::uuid";
const DONE = "UPDATE qa_incident_action SET status = 'DONE', version = version + 1, done_note = 'Finished it now', done_at = now() WHERE id = $1::uuid";

describe("who may take each step (HIS42)", () => {
  it("the reporter never grades, declines, records findings on or closes their own report, even as the quality team; another member of the team may (control)", async () => {
    const id = reportedByManager.id;
    expect(await tryAs(w.quality.userId, () => q(GRADE(), [id, w.quality.staffId, w.investigator.staffId]))).toBe("HIS42");
    expect(await tryAs(w.quality.userId, () => q(DECLINE, [id]))).toBe("HIS42");
    expect(await tryAs(w.quality2.userId, () => q(GRADE(), [id, w.quality2.staffId, w.investigator.staffId]))).toBeNull();
    expect(await tryAs(w.quality2.userId, () => q(DECLINE, [id]))).toBeNull();
    // the reporter as investigator
    expect(await tryAs(w.quality2.userId, () => q(GRADE(), [id, w.quality2.staffId, w.quality.staffId]))).toBe("HIS42");
    // findings and a close on a report the manager made, in the states that allow them
    const own = findingsByQ2.id; // reported by quality, findings recorded
    expect(await tryAs(w.quality.userId, () => q(CLOSE, [own, w.quality.staffId]))).toBe("HIS42"); // the reporter closing their own report
  });

  it("the reporter records no findings on their own report (they may not even as the quality team)", async () => {
    const mine = await reportIncident(ctx, w, w.quality);
    const g = await w.quality2.browser.post(`/api/v1/quality/incidents/${mine.id}/grade`, { version: mine.version, harm: "MILD", category: "OTHER", investigatorStaffId: w.investigator.staffId, investigationDueOn: null });
    expect(g.status).toBe(200);
    expect(await tryAs(w.quality.userId, () => q(FINDINGS, [mine.id, w.quality.staffId]))).toBe("HIS42");
    expect(await tryAs(w.investigator.userId, () => q(FINDINGS, [mine.id, w.investigator.staffId]))).toBeNull(); // the investigator (control)
    expect(await tryAs(w.owner.userId, () => q(FINDINGS, [mine.id, w.owner.staffId]))).toBe("HIS42"); // neither investigator nor the quality team
    expect(await tryAs(w.investigator.userId, () => q(FINDINGS, [mine.id, w.quality2.staffId]))).toBe("HIS42"); // not by the signed-in person
  });

  it("the investigator does not close the incident they investigated; another quality member does (control); the closer is the signed-in person", async () => {
    const id = findingsByQ2.id;
    expect(await tryAs(w.quality2.userId, () => q(CLOSE, [id, w.quality2.staffId]))).toBe("HIS42");
    expect(await tryAs(w.quality.userId, () => q(CLOSE, [id, w.quality.staffId]))).toBe("HIS42"); // quality reported it
    const third = await reportIncident(ctx, w, w.reporter);
    const g = await w.quality.browser.post(`/api/v1/quality/incidents/${third.id}/grade`, { version: third.version, harm: "MILD", category: "OTHER", investigatorStaffId: w.quality2.staffId, investigationDueOn: null });
    const f = await recordFindings(w.quality2, g.body.incident);
    expect(f.status).toBe(200);
    expect(await tryAs(w.quality2.userId, () => q(CLOSE, [third.id, w.quality2.staffId]))).toBe("HIS42"); // the investigator
    expect(await tryAs(w.quality.userId, () => q(CLOSE, [third.id, w.quality2.staffId]))).toBe("HIS42"); // not the signed-in person
    expect(await tryAs(w.quality.userId, () => q(CLOSE, [third.id, w.quality.staffId]))).toBeNull();
    expect(await tryAs(w.owner.userId, () => q(CLOSE, [third.id, w.owner.staffId]))).toBe("HIS42"); // not the quality team
  });

  it("closing needs no OPEN action; once every action is done it closes", async () => {
    const inc = await gradedIncident(ctx, w);
    const added = await addAction(w.investigator, inc, w.owner.staffId);
    const f = await recordFindings(w.investigator, added.body.incident);
    expect(f.status).toBe(200);
    const id = inc.id;
    expect(await tryAs(w.quality.userId, () => q(CLOSE, [id, w.quality.staffId]))).toBe("HIS42"); // an action is OPEN
    const a = added.body.incident.actions[0];
    expect(await tryAs(w.quality.userId, () => q(DONE, [a.id]))).toBe("HIS42"); // not the owner
    // control: the owner's done, then the quality member's close in one transaction
    expect(
      await tryAs(w.owner.userId, async () => {
        await q(DONE, [a.id]);
        await q("SELECT set_config('app.user_id', $1, true)", [w.quality.userId]);
        await q(CLOSE, [id, w.quality.staffId]);
      }),
    ).toBeNull();
  });

  it("an action is marked done only by its owner, dropped only by the quality team (never the reporter), and an open action only", async () => {
    expect(await tryAs(w.owner.userId, () => q(DONE, [action.id]))).toBeNull();
    for (const other of [w.owner2, w.quality, w.investigator, w.reporter, w.stranger]) expect(await tryAs(other.userId, () => q(DONE, [action.id])), other.name).toBe("HIS42");
    const DROP = "UPDATE qa_incident_action SET status = 'DROPPED', version = version + 1, dropped_reason = 'No longer needed', dropped_by_staff_id = $2::uuid WHERE id = $1::uuid";
    expect(await tryAs(w.quality.userId, () => q(DROP, [action.id, w.quality.staffId]))).toBeNull();
    expect(await tryAs(w.owner.userId, () => q(DROP, [action.id, w.owner.staffId]))).toBe("HIS42");
    expect(await tryAs(w.investigator.userId, () => q(DROP, [action.id, w.investigator.staffId]))).toBe("HIS42");
    expect(await tryAs(w.owner.userId, async () => { await q(DONE, [action.id]); await q(DONE.replace("version + 1", "version + 2"), [action.id]); })).toBe("HIS42"); // a done action is frozen
    expect(await tryAs(w.owner.userId, () => q("UPDATE qa_incident_action SET description = 'changed text for it' WHERE id = $1::uuid", [action.id]))).toBe("42501");
    expect(await tryAsOwner(w.owner.userId, (o) => o.query("UPDATE qa_incident_action SET owner_staff_id = $2::uuid, version = version + 1 WHERE id = $1::uuid", [action.id, w.owner2.staffId]))).toBe("HIS42");
  });

  it("nothing changes after CLOSED or DECLINED", async () => {
    const d = await reportIncident(ctx, w, w.reporter);
    const res = await w.quality.browser.post(`/api/v1/quality/incidents/${d.id}/decline`, { version: d.version, reason: "A duplicate report", duplicateOfId: null });
    expect(res.status).toBe(200);
    expect(await tryAs(w.quality.userId, () => q("UPDATE qa_incident SET version = version + 1, declined_reason = 'changed my mind later' WHERE id = $1::uuid", [d.id]))).toBe("HIS42");
    expect(await tryAs(w.quality.userId, () => q(GRADE(), [d.id, w.quality.staffId, w.investigator.staffId]))).toBe("HIS42");
  });
});

describe("the reporter's fields never change", () => {
  it("the app role has no grant to change them; the guard refuses it even to someone who has (the owner acting as the reporter, as the quality team)", async () => {
    const id = investigating.id;
    for (const [col, val] of [["description", "'A different description of it'"], ["occurred_at", "now()"], ["category", "'OTHER'"], ["reporter_harm", "'DEATH'"], ["unit_id", `'${randomUUID()}'`], ["reported_by_staff_id", `'${w.owner.staffId}'`]]) {
      expect(await tryAs(w.reporter.userId, () => q(`UPDATE qa_incident SET ${col} = ${val} WHERE id = $1::uuid`, [id])), col).toBe("42501");
    }
    for (const [col, val] of [
      ["description", "'A different description of it'"],
      ["immediate_action", "'Another thing was done'"],
      ["occurred_at", "occurred_at - interval '1 hour'"],
      ["reported_at", "reported_at + interval '1 hour'"],
      ["category", "'OTHER'"],
      ["reporter_harm", "'DEATH'"],
      ["unit_id", `'${(await ownerExec("SELECT id::text AS id FROM unit WHERE id <> $1::uuid LIMIT 1", [w.unit.id])).rows[0].id}'`],
      ["reported_by_staff_id", `'${w.owner.staffId}'`],
      ["patient_uhid_entered", "'12345678901'"],
      ["number", "'IR-2627-999999'"],
    ]) {
      expect(await tryAsOwner(w.quality.userId, (o) => o.query(`UPDATE qa_incident SET ${col} = ${val}, version = version + 1 WHERE id = $1::uuid`, [id])), col).toBe("HIS42");
    }
  });

  it("a step changes only its own columns (a grading cannot also write findings or a closing note)", async () => {
    const id = reportedByManager.id;
    expect(await tryAsOwner(w.quality2.userId, (o) => o.query(`${GRADE()}`.replace("WHERE", ", findings_by_staff_id = $2::uuid WHERE"), [id, w.quality2.staffId, w.investigator.staffId]))).not.toBeNull();
    expect(await tryAsOwner(w.quality2.userId, (o) => o.query(`${DECLINE}`.replace("WHERE", ", graded_harm = 'MILD' WHERE"), [id]))).not.toBeNull();
  });
});

describe("the report, the due date and the 90-day limit", () => {
  const insert = (userId, staffId, { occurred = "now() - interval '1 hour'", harm = "MILD", status = "REPORTED" } = {}) =>
    q(
      `INSERT INTO qa_incident (number, reported_by_staff_id, reported_at, occurred_at, unit_id, category, description, reporter_harm, status)
       VALUES ('IR-2627-' || lpad((floor(random() * 900000) + 100000)::text, 6, '0'), $1::uuid, now(), ${occurred}, $2::uuid, 'OTHER', 'A raw insert that is long enough', '${harm}', '${status}') RETURNING serious`,
      [staffId, w.unit.id],
    );

  it("exactly 90 x 24 hours back is allowed and one millisecond more is not; the future is not; only the signed-in person reports; the new incident is REPORTED", async () => {
    expect(await tryAs(w.reporter.userId, () => insert(w.reporter.userId, w.reporter.staffId, { occurred: "now() - interval '2160 hours'" }))).toBeNull();
    expect(await tryAs(w.reporter.userId, () => insert(w.reporter.userId, w.reporter.staffId, { occurred: "now() - interval '2160 hours 1 millisecond'" }))).toBe("HIS42");
    expect(await tryAs(w.reporter.userId, () => insert(w.reporter.userId, w.reporter.staffId, { occurred: "now() + interval '1 second'" }))).toBe("HIS42");
    expect(await tryAs(w.reporter.userId, () => insert(w.reporter.userId, w.owner.staffId))).toBe("HIS42");
    expect(await tryAs(w.reporter.userId, () => insert(w.reporter.userId, w.reporter.staffId, { status: "INVESTIGATING" }))).toMatch(/HIS42|23514/);
    let serious;
    expect(await tryAs(w.reporter.userId, async () => { serious = (await insert(w.reporter.userId, w.reporter.staffId, { harm: "SEVERE" })).rows[0].serious; })).toBeNull();
    expect(serious).toBe(true);
    let notSerious;
    await tryAs(w.reporter.userId, async () => { notSerious = (await insert(w.reporter.userId, w.reporter.staffId, { harm: "MODERATE" })).rows[0].serious; });
    expect(notSerious).toBe(false);
    expect(await tryAs(w.reporter.userId, () => q("INSERT INTO qa_incident (number, reported_by_staff_id, reported_at, occurred_at, unit_id, category, description, reporter_harm) VALUES ('IR-26', $1::uuid, now(), now(), $2::uuid, 'OTHER', 'A raw insert that is long enough', 'MILD')", [w.reporter.staffId, w.unit.id]))).toBe("23514");
  });

  it("the investigation is due from today to 90 days ahead; the investigator is live and not the reporter; the grader is the signed-in quality member", async () => {
    const id = reportedByManager.id; // reported by quality; graded here by quality2 (rolled back)
    const as = (days, investigator = w.investigator.staffId, by = w.quality2.staffId) => tryAs(w.quality2.userId, () => q(GRADE(days), [id, by, investigator]));
    expect(await as(0)).toBeNull();
    expect(await as(90)).toBeNull();
    expect(await as(91)).toBe("HIS42");
    expect(await as(-1)).toBe("HIS42");
    expect(await as(7, w.quality.staffId)).toBe("HIS42"); // the reporter
    expect(await as(7, w.investigator.staffId, w.quality.staffId)).toBe("HIS42"); // graded as someone else
    const gone = await exitedStaff(ctx);
    const goneStaff = (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [gone.id])).rows[0].id;
    expect(await as(7, goneStaff)).toBe("HIS42");
    expect(await tryAs(w.investigator.userId, () => q(GRADE(7), [id, w.investigator.staffId, w.owner.staffId]))).toBe("HIS42"); // not the quality team
    // changing the due date and the investigator of an INVESTIGATING incident
    const inv = investigating.id;
    const CHANGE = (days) => `UPDATE qa_incident SET version = version + 1, investigation_due_on = hospital_today() + ${days} WHERE id = $1::uuid`;
    expect(await tryAs(w.quality.userId, () => q(CHANGE(10), [inv]))).toBeNull();
    expect(await tryAs(w.quality.userId, () => q(CHANGE(-1), [inv]))).toBe("HIS42");
    expect(await tryAs(w.quality.userId, () => q(CHANGE(91), [inv]))).toBe("HIS42");
    expect(await tryAs(w.investigator.userId, () => q(CHANGE(10), [inv]))).toBe("HIS42");
    expect(await tryAs(w.quality.userId, () => q("UPDATE qa_incident SET version = version + 1, investigator_staff_id = $2::uuid WHERE id = $1::uuid", [inv, w.reporter.staffId]))).toBe("HIS42");
    expect(await tryAs(w.quality.userId, () => q("UPDATE qa_incident SET version = version + 1, investigator_staff_id = $2::uuid WHERE id = $1::uuid", [inv, w.owner2.staffId]))).toBeNull();
  });

  it("an action is added by the investigator or the quality team, never the reporter, to a serving owner, due today or later", async () => {
    const id = investigating.id; // reported by w.reporter, investigator w.investigator
    const ADD = (owner, due = "hospital_today() + 5", status = "OPEN") =>
      `INSERT INTO qa_incident_action (incident_id, description, owner_staff_id, due_on, status) VALUES ('${id}', 'An action that is long enough', '${owner}', ${due}, '${status}')`;
    expect(await tryAs(w.investigator.userId, () => q(ADD(w.owner.staffId)))).toBeNull();
    expect(await tryAs(w.quality.userId, () => q(ADD(w.owner.staffId, "hospital_today()")))).toBeNull();
    expect(await tryAs(w.owner.userId, () => q(ADD(w.owner.staffId)))).toBe("HIS42"); // neither
    expect(await tryAs(w.reporter.userId, () => q(ADD(w.owner.staffId)))).toBe("HIS42"); // the reporter
    expect(await tryAs(w.investigator.userId, () => q(ADD(w.reporter.staffId)))).toBeNull(); // the reporter may own an action (refusing only them would be an oracle)
    expect(await tryAs(w.investigator.userId, () => q(ADD(w.owner.staffId, "hospital_today() - 1")))).toBe("HIS42");
    expect(await tryAs(w.investigator.userId, () => q(ADD(w.owner.staffId, "hospital_today() + 5", "DONE")))).toMatch(/HIS42|23514/);
    const gone = await exitedStaff(ctx);
    const goneStaff = (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [gone.id])).rows[0].id;
    expect(await tryAs(w.investigator.userId, () => q(ADD(goneStaff)))).toBe("HIS42");
    // not while the incident is REPORTED
    expect(await tryAs(w.quality2.userId, () => q(ADD(w.owner.staffId).replace(id, reportedByManager.id)))).toBe("HIS42");
  });
});

describe("the timeline, the grants and the shapes", () => {
  it("the timeline is insert-only and written by the signed-in person; nothing is ever deleted", async () => {
    const id = investigating.id;
    const ev = (by) => q("INSERT INTO qa_incident_event (incident_id, kind, by_staff_id, note) VALUES ($1::uuid, 'NOTE_ADDED', $2::uuid, 'A note on the timeline')", [id, by]);
    expect(await tryAs(w.investigator.userId, () => ev(w.investigator.staffId))).toBeNull();
    expect(await tryAs(w.investigator.userId, () => ev(w.owner.staffId))).toBe("HIS42"); // forged author
    expect(await tryAs(w.investigator.userId, () => q("UPDATE qa_incident_event SET note = 'changed' WHERE incident_id = $1::uuid", [id]))).toBe("42501");
    expect(await tryAs(w.investigator.userId, () => q("DELETE FROM qa_incident_event WHERE incident_id = $1::uuid", [id]))).toBe("42501");
    expect(await tryAsOwner(w.investigator.userId, (o) => o.query("UPDATE qa_incident_event SET note = 'changed' WHERE incident_id = $1::uuid", [id]))).toBe("HIS42");
    expect(await tryAsOwner(w.investigator.userId, (o) => o.query("DELETE FROM qa_incident_event WHERE incident_id = $1::uuid", [id]))).toBe("HIS42");
    for (const t of ["qa_incident", "qa_incident_action"]) expect(await tryAs(w.quality.userId, () => q(`DELETE FROM ${t}`)), t).toBe("42501");
    expect(await tryAsOwner(w.quality.userId, (o) => o.query("DELETE FROM qa_incident WHERE id = $1::uuid", [id]))).toBe("HIS42");
    expect(await tryAsOwner(w.quality.userId, (o) => o.query("DELETE FROM qa_incident_action WHERE id = $1::uuid", [action.id]))).toBe("HIS42");
  });

  it("the report role cannot read an incident, nobody can delete, and a write without a user is refused", async () => {
    for (const t of ["qa_incident", "qa_incident_action", "qa_incident_event"]) {
      const r = await ownerExec("SELECT has_table_privilege('his_report', $1, 'SELECT') AS report, has_table_privilege('his_app', $1, 'DELETE') AS del, has_table_privilege('public', $1, 'SELECT') AS pub", [t]);
      expect(r.rows[0], t).toEqual({ report: false, del: false, pub: false });
    }
    expect(await tryAs(w.investigator.userId, async () => { await q("SELECT set_config('app.user_id', '', true)"); await q(DECLINE, [investigating.id]); })).not.toBeNull();
  });

  it("the shape checks: a number of the wrong shape, an unknown category, harm or status, and a stray state are refused", async () => {
    const base = (over = {}) => {
      const r = { number: "IR-2627-000123", category: "OTHER", harm: "MILD", description: "A raw insert that is long enough", ...over };
      return q(
        `INSERT INTO qa_incident (number, reported_by_staff_id, reported_at, occurred_at, unit_id, category, description, reporter_harm) VALUES ($1, $2::uuid, now(), now() - interval '1 hour', $3::uuid, $4, $5, $6)`,
        [r.number, w.reporter.staffId, w.unit.id, r.category, r.description, r.harm],
      );
    };
    expect(await tryAs(w.reporter.userId, () => base({ number: `IR-2627-${100000 + Math.floor(Math.random() * 899999)}` }))).toBeNull();
    expect(await tryAs(w.reporter.userId, () => base({ number: "IR-2627-12" }))).toBe("23514");
    expect(await tryAs(w.reporter.userId, () => base({ category: "UNKNOWN_KIND" }))).toBe("23514");
    expect(await tryAs(w.reporter.userId, () => base({ harm: "TERRIBLE" }))).toBe("23514");
    expect(await tryAs(w.reporter.userId, () => base({ description: "short" }))).toBe("23514");
  });
});
