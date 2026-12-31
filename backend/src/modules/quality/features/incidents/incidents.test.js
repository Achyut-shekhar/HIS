// Incident reporting (slice 34, E2, QG4-QG8): the report, the serious-incident alert in the report's or the grading's own transaction, the separation rules in the service, the view per viewer
// (the reporter's name reaches the quality team and nobody else), the UHID that never says whether it was found, what a stranger sees, overdue in IST and the 90-day limits.
// Instants are relative to now; planted past dates use the owner with the guard off for one statement. Synthetic data; every person has a unique name.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { INCIDENT_VIEW_FIELDS, isInvestigationOverdue } from "@his/shared/incident-rules";
import { makeUhid } from "@his/shared/uhid";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { createPatient } from "#test/opd-fixtures.js";
import { Q, addAction, exitedStaff, gradeIncident, gradedIncident, hoursAgo, incidentWorld, key, plant, recordFindings, reportIncident } from "#test/incident-fixtures.js";

let ctx;
let w;
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const today = () => hospitalDate(new Date());

beforeAll(async () => {
  ctx = await createTestContext();
  w = await incidentWorld(ctx);
}, 180_000);
afterAll(async () => {
  await ctx?.close();
});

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
const alertsOf = (id) => rows("SELECT id::text AS id, title, unit_id::text AS unit_id, patient_id FROM alert WHERE kind = 'quality.serious_incident' AND source_id = $1::uuid", [id]);
const get = (who, id) => who.browser.get(`${Q}/incidents/${id}`);

describe("reporting", () => {
  it("a report makes an IR number, a REPORTED event, and the reporter's view says nothing about a patient, a grading or an investigator", async () => {
    const r = await reportIncident(ctx, w, w.reporter);
    expect(r.number).toMatch(/^IR-\d{4}-\d{6,}$/);
    expect(r.status).toBe("REPORTED");
    expect(r.viewKinds).toEqual(["REPORTER"]);
    for (const absent of ["patient", "grading", "investigator", "findings", "actions", "timeline", "reporter", "serious", "patientUhidEntered"]) expect(r, absent).not.toHaveProperty(absent);
    expect(Object.keys(r).sort()).toEqual([...INCIDENT_VIEW_FIELDS.REPORTER].filter((k) => k in r).sort());
    expect(r.youCan).toMatchObject({ addNote: true, grade: false, decline: false, close: false });
    expect(await alertsOf(r.id)).toHaveLength(0); // MILD harm: no alert
    const events = await rows("SELECT kind FROM qa_incident_event WHERE incident_id = $1::uuid", [r.id]);
    expect(events.map((e) => e.kind)).toEqual(["REPORTED"]);
  });

  it("a repeated Idempotency-Key replays the first report (no second incident, no second number)", async () => {
    ctx.clock.set(new Date());
    const body = { occurredAt: hoursAgo(2), unitId: w.unit.id, category: "DIET", description: "Wrong diet tray given to a patient.", immediateAction: null, reporterHarm: "NO_HARM", uhid: null };
    const k = key();
    const a = await w.reporter.browser.post(`${Q}/incidents`, body, k);
    const b = await w.reporter.browser.post(`${Q}/incidents`, body, k);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect(b.body.incident.id).toBe(a.body.incident.id);
    expect((await rows("SELECT count(*)::int AS n FROM qa_incident WHERE id = $1::uuid", [a.body.incident.id]))[0].n).toBe(1);
  });

  it("an unknown unit is 404; the time of the event cannot be in the future or more than 90 days back", async () => {
    ctx.clock.set(new Date());
    const base = { unitId: w.unit.id, category: "OTHER", description: "Something that needs a time check.", immediateAction: null, reporterHarm: "NEAR_MISS", uhid: null };
    const post = (over) => w.reporter.browser.post(`${Q}/incidents`, { ...base, ...over }, key());
    expect((await post({ occurredAt: hoursAgo(1), unitId: randomUUID() })).status).toBe(404);
    const future = await post({ occurredAt: new Date(Date.now() + 10 * 60_000).toISOString() });
    expect(future.status).toBe(422);
    expect(future.body).toMatchObject({ code: "incident_time_not_allowed", reason: "IN_FUTURE" });
    const old = await post({ occurredAt: hoursAgo(91 * 24) });
    expect(old.status).toBe(422);
    expect(old.body).toMatchObject({ code: "incident_time_not_allowed", reason: "TOO_OLD" });
    expect((await post({ occurredAt: hoursAgo(89 * 24) })).status).toBe(201);
  });

  it("a UHID that exists and one that does not give identical answers; only the patient on file is kept, and only for the quality team", async () => {
    const p = await createPatient(ctx.prisma);
    const stranger = makeUhid(randomInt);
    const known = await reportIncident(ctx, w, w.reporter, { uhid: p.uhid });
    const unknown = await reportIncident(ctx, w, w.reporter, { uhid: stranger });
    const typed = await reportIncident(ctx, w, w.reporter, { uhid: `${p.uhid.slice(0, 4)} ${p.uhid.slice(4, 8)} ${p.uhid.slice(8)}` });
    const strip = ({ id, number, reportedAt, occurredAt, ...rest }) => rest; // eslint-disable-line no-unused-vars
    expect(strip(known)).toEqual(strip(unknown));
    expect(JSON.stringify(known)).not.toContain(p.fullName);
    expect(JSON.stringify(known)).not.toContain(p.uhid);
    const stored = await rows("SELECT id::text AS id, patient_id::text AS patient_id FROM qa_incident WHERE id = ANY($1::uuid[])", [[known.id, unknown.id, typed.id]]);
    const by = Object.fromEntries(stored.map((s) => [s.id, s.patient_id]));
    expect(by[known.id]).toBe(p.id);
    expect(by[typed.id]).toBe(p.id);
    expect(by[unknown.id]).toBeNull();
    const full = await get(w.quality, known.id);
    expect(full.body.incident.patient).toMatchObject({ id: p.id, uhid: p.uhid, fullName: p.fullName });
    expect(full.body.incident.patientUhidEntered).toBe(p.uhid);
    expect((await get(w.quality, unknown.id)).body.incident.patient).toBeNull();
  });
});

describe("the serious-incident alert", () => {
  it("a report marked SEVERE writes the alert in the same transaction: a failure after the alert leaves neither the incident nor the alert", async () => {
    const r = await reportIncident(ctx, w, w.reporter, { reporterHarm: "SEVERE", category: "MEDICATION_ERROR" });
    const alerts = await alertsOf(r.id);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].title).toBe(`Serious incident ${r.number}: Medication error in Test unit ${w.unit.code}`);
    expect(alerts[0].unit_id).toBe(w.unit.id);
    expect(alerts[0].patient_id).toBeNull();
    // A failure right after the alert's own timeline entry rolls the whole report back.
    const probe = await ownerExec("INSERT INTO unit (code, name, kind) VALUES ($1, 'Rollback probe unit', 'WARD') RETURNING id::text AS id", [`RB${randomUUID().slice(0, 8)}`]);
    const unitId = probe.rows[0].id;
    await ownerExec(`CREATE FUNCTION qg2_probe_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF EXISTS (SELECT 1 FROM public.alert a WHERE a.id = NEW.alert_id AND a.title LIKE '%Rollback probe unit%') THEN RAISE EXCEPTION 'probe: fail after the alert'; END IF; RETURN NEW; END $$`);
    await ownerExec("CREATE TRIGGER qg2_probe_fail BEFORE INSERT ON alert_event FOR EACH ROW EXECUTE FUNCTION qg2_probe_fail()");
    try {
      ctx.clock.set(new Date());
      const res = await w.reporter.browser.post(
        `${Q}/incidents`,
        { occurredAt: hoursAgo(1), unitId, category: "MEDICATION_ERROR", description: "A dose was given to the wrong patient.", immediateAction: null, reporterHarm: "DEATH", uhid: null },
        key(),
      );
      expect(res.status).toBe(500);
    } finally {
      await ownerExec("DROP TRIGGER qg2_probe_fail ON alert_event");
      await ownerExec("DROP FUNCTION qg2_probe_fail()");
    }
    expect((await rows("SELECT count(*)::int AS n FROM qa_incident WHERE unit_id = $1::uuid", [unitId]))[0].n).toBe(0);
    expect((await rows("SELECT count(*)::int AS n FROM alert WHERE title LIKE '%Rollback probe unit%'"))[0].n).toBe(0);
  });

  it("grading to SEVERE raises it once; grading a report that already raised one raises no second; grading down does not cancel it", async () => {
    const m = await reportIncident(ctx, w, w.reporter, { reporterHarm: "MODERATE" });
    expect(await alertsOf(m.id)).toHaveLength(0);
    const g = await gradeIncident(ctx, w.quality, m, { harm: "SEVERE", investigator: w.investigator });
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    expect(g.body.incident.serious).toBe(true);
    const raised = await alertsOf(m.id);
    expect(raised).toHaveLength(1);
    expect(raised[0].title).toContain(m.number);

    const s = await reportIncident(ctx, w, w.reporter, { reporterHarm: "SEVERE" });
    const first = await alertsOf(s.id);
    expect(first).toHaveLength(1);
    const down = await gradeIncident(ctx, w.quality, s, { harm: "MILD", investigator: w.investigator });
    expect(down.status).toBe(200);
    expect(down.body.incident.serious).toBe(true); // a grading down does not undo it
    expect((await alertsOf(s.id)).map((a) => a.id)).toEqual(first.map((a) => a.id));
    expect((await rows("SELECT status FROM alert WHERE id = $1::uuid", [first[0].id]))[0].status).toBe("OPEN");
    // a grading that stays below serious raises nothing
    const low = await gradedIncident(ctx, w, { reporterHarm: "NO_HARM" }, { grade: { harm: "MILD" } });
    expect(await alertsOf(low.id)).toHaveLength(0);
  });
});

describe("grading, due dates and the machine", () => {
  it("the due date defaults to today + 30 days (+7 when serious), may be today up to + 90, and not before today or after + 90", async () => {
    const plain = await gradedIncident(ctx, w);
    expect(plain.investigationDueOn).toBe(addDays(today(), 30));
    const serious = await gradedIncident(ctx, w, { reporterHarm: "SEVERE" });
    expect(serious.investigationDueOn).toBe(addDays(today(), 7));
    const todayDue = await gradedIncident(ctx, w, {}, { grade: { investigationDueOn: today() } });
    expect(todayDue.investigationDueOn).toBe(today());
    const edge = await gradedIncident(ctx, w, {}, { grade: { investigationDueOn: addDays(today(), 90) } });
    expect(edge.investigationDueOn).toBe(addDays(today(), 90));
    const r = await reportIncident(ctx, w, w.reporter);
    const before = await gradeIncident(ctx, w.quality, r, { investigator: w.investigator, investigationDueOn: addDays(today(), -1) });
    expect(before.status).toBe(422);
    expect(before.body).toMatchObject({ code: "incident_due_not_allowed", reason: "BEFORE_TODAY" });
    const far = await gradeIncident(ctx, w.quality, r, { investigator: w.investigator, investigationDueOn: addDays(today(), 91) });
    expect(far.body).toMatchObject({ code: "incident_due_not_allowed", reason: "TOO_FAR" });
    expect((await get(w.quality, r.id)).body.incident.status).toBe("REPORTED"); // nothing moved
  });

  it("the investigator must be a live member of staff and not the reporter; the reporter's own report cannot be graded, declined or closed by them, even as the quality team", async () => {
    const mine = await reportIncident(ctx, w, w.quality); // a quality-team member reports
    const own = await gradeIncident(ctx, w.quality, mine, { investigator: w.investigator });
    expect(own.status).toBe(403);
    expect(own.body).toMatchObject({ code: "own_incident", reason: "REPORTER" });
    const declined = await w.quality.browser.post(`${Q}/incidents/${mine.id}/decline`, { version: mine.version, reason: "Not an incident", duplicateOfId: null });
    expect(declined.status).toBe(403);
    expect(declined.body.code).toBe("own_incident");
    const closed = await w.quality.browser.post(`${Q}/incidents/${mine.id}/close`, { version: mine.version, closureNote: "Closing my own report is refused." });
    expect(closed.status).toBe(403);
    expect(closed.body.code).toBe("own_incident");
    // another quality member may grade it, but not name the reporter as investigator
    const named = await w.quality2.browser.post(`${Q}/incidents/${mine.id}/grade`, { version: mine.version, harm: "MILD", category: "OTHER", investigatorStaffId: w.quality.staffId, investigationDueOn: null });
    expect(named.status).toBe(422);
    expect(named.body).toMatchObject({ code: "investigator_not_allowed", reason: "IS_REPORTER" });
    const gone = await exitedStaff(ctx);
    const goneId = (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [gone.id]))[0].id;
    const left = await w.quality2.browser.post(`${Q}/incidents/${mine.id}/grade`, { version: mine.version, harm: "MILD", category: "OTHER", investigatorStaffId: goneId, investigationDueOn: null });
    expect(left.body).toMatchObject({ code: "investigator_not_allowed", reason: "NOT_SERVING" });
  });

  it("the reporter may add a note but record no findings and add no action; a stale version is 409 conflict; a moved incident is incident_wrong_state", async () => {
    const inc = await gradedIncident(ctx, w);
    const note = await w.reporter.browser.post(`${Q}/incidents/${inc.id}/notes`, { note: "I remembered one more detail." }, key());
    expect(note.status).toBe(201);
    expect(note.body.incident.viewKinds).toEqual(["REPORTER"]);
    const asReporter = await recordFindings(w.reporter, inc);
    expect(asReporter.status).toBe(403);
    expect((await addAction(w.reporter, inc, w.owner.staffId)).status).toBe(403);
    const stale = await recordFindings(w.investigator, { ...inc, version: inc.version + 5 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("conflict");
    const again = await w.quality.browser.post(`${Q}/incidents/${inc.id}/grade`, { version: inc.version, harm: "MILD", category: "OTHER", investigatorStaffId: w.investigator.staffId, investigationDueOn: null });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("incident_wrong_state");
  });

  it("the investigator records findings; the investigator closing is refused (service), the other quality member closes once every action is done or dropped", async () => {
    const inv = await gradedIncident(ctx, w, {}, { investigator: w.quality2 }); // a quality-team member investigates
    const f = await recordFindings(w.quality2, inv);
    expect(f.status, JSON.stringify(f.body)).toBe(200);
    expect(f.body.incident.status).toBe("FINDINGS_RECORDED");
    const add = await addAction(w.quality2, f.body.incident, w.owner.staffId);
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    const own = await w.quality2.browser.post(`${Q}/incidents/${inv.id}/close`, { version: add.body.incident.version, closureNote: "The investigator may not close this." });
    expect(own.status).toBe(403);
    expect(own.body).toMatchObject({ code: "own_incident", reason: "INVESTIGATOR" });
    // closing with an OPEN action is refused
    const open = await w.quality.browser.post(`${Q}/incidents/${inv.id}/close`, { version: add.body.incident.version, closureNote: "Closing while an action is open." });
    expect(open.status).toBe(409);
    expect(open.body).toMatchObject({ code: "actions_open", count: 1 });
    const action = add.body.incident.actions[0];
    const done = await w.owner.browser.post(`${Q}/incident-actions/${action.id}/done`, { version: action.version, note: "Signs bought and put out." });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const closed = await w.quality.browser.post(`${Q}/incidents/${inv.id}/close`, { version: add.body.incident.version, closureNote: "Thank you; signs are now put out." });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.incident.status).toBe("CLOSED");
    const after = await w.quality.browser.post(`${Q}/incidents/${inv.id}/notes`, { note: "Too late for this." }, key());
    expect(after.status).toBe(409);
    expect(after.body.code).toBe("incident_not_open");
    // the reporter now reads the closure note, and only that
    const seen = await get(w.reporter, inv.id);
    expect(seen.body.incident.closureNote).toBe("Thank you; signs are now put out.");
    expect(seen.body.incident).not.toHaveProperty("findings");
  });

  it("only the action's owner marks it done (another owner is refused, a stranger gets 404); the quality team drops an action with a reason", async () => {
    const inc = await gradedIncident(ctx, w);
    const a1 = await addAction(w.investigator, inc, w.owner.staffId);
    const a2 = await addAction(w.investigator, a1.body.incident, w.owner2.staffId, { description: "A second action for another owner." });
    expect(a2.status, JSON.stringify(a2.body)).toBe(201);
    const [one, two] = a2.body.incident.actions;
    const wrong = await w.owner.browser.post(`${Q}/incident-actions/${two.id}/done`, { version: two.version, note: "Done on behalf of someone else." });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe("not_action_owner");
    const nobody = await w.stranger.browser.post(`${Q}/incident-actions/${two.id}/done`, { version: two.version, note: "I have no part in this." });
    expect(nobody.status).toBe(404);
    expect((await w.stranger.browser.post(`${Q}/incident-actions/${randomUUID()}/done`, { version: 0, note: "Does not exist at all." })).status).toBe(404);
    const reporterTry = await w.reporter.browser.post(`${Q}/incident-actions/${two.id}/drop`, { version: two.version, reason: "Not mine to drop" });
    expect(reporterTry.status).toBe(403); // no permission
    const drop = await w.quality.browser.post(`${Q}/incident-actions/${two.id}/drop`, { version: two.version, reason: "No longer needed" });
    expect(drop.status, JSON.stringify(drop.body)).toBe(200);
    const again = await w.quality.browser.post(`${Q}/incident-actions/${two.id}/drop`, { version: two.version + 1, reason: "Dropping it twice" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("action_not_open");
    const ok = await w.owner.browser.post(`${Q}/incident-actions/${one.id}/done`, { version: one.version, note: "Finished this one now." });
    expect(ok.status).toBe(200);
    // the reporter may own an action: refusing only the reporter would tell the investigator who reported (QG5)
    const reporterOwner = await addAction(w.investigator, ok.body.incident ?? inc, w.reporter.staffId);
    expect(reporterOwner.status, JSON.stringify(reporterOwner.body)).toBe(201);
  });

  it("a decline may name the incident it duplicates; a declined incident takes no more steps", async () => {
    const a = await reportIncident(ctx, w, w.reporter);
    const b = await reportIncident(ctx, w, w.reporter2);
    const res = await w.quality.browser.post(`${Q}/incidents/${b.id}/decline`, { version: b.version, reason: "The same fall as another report", duplicateOfId: a.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.incident.status).toBe("DECLINED");
    expect(res.body.incident.duplicateOf).toEqual({ id: a.id, number: a.number });
    const next = await gradeIncident(ctx, w.quality, b, { investigator: w.investigator });
    expect(next.status).toBe(409);
    expect(next.body.code).toBe("incident_not_open");
    const self = await w.quality.browser.post(`${Q}/incidents/${a.id}/decline`, { version: a.version, reason: "Duplicate of itself", duplicateOfId: a.id });
    expect(self.status).toBe(422);
  });
});

describe("what each person sees (QG5)", () => {
  it("the reporter's view has no grading, investigator, findings or actions; the investigator's says Confidential; an owner's has no description or patient; the quality team's names the reporter", async () => {
    const p = await createPatient(ctx.prisma);
    const base = await reportIncident(ctx, w, w.reporter, { uhid: p.uhid, description: "A confidential description of the fall." });
    const g = await gradeIncident(ctx, w.quality, base, { investigator: w.investigator });
    expect(g.status).toBe(200);
    const f = await recordFindings(w.investigator, g.body.incident);
    expect(f.status, JSON.stringify(f.body)).toBe(200);
    const added = await addAction(w.investigator, f.body.incident, w.owner.staffId);
    expect(added.status).toBe(201);
    const id = base.id;

    const reporterView = (await get(w.reporter, id)).body.incident;
    for (const absent of ["grading", "investigator", "findings", "actions", "patient", "timeline", "reporter", "myActions", "contributingFactors"]) expect(reporterView, absent).not.toHaveProperty(absent);
    expect(reporterView.closureNote).toBeNull();

    const investigatorRes = await get(w.investigator, id);
    const investigatorView = investigatorRes.body.incident;
    expect(investigatorView.viewKinds).toEqual(["INVESTIGATOR"]);
    expect(investigatorView.reporter).toBe("Confidential");
    expect(investigatorView.patient.uhid).toBe(p.uhid);
    expect(investigatorView).not.toHaveProperty("patientUhidEntered");
    expect(investigatorView.timeline[0]).toMatchObject({ kind: "REPORTED", by: { fullName: "Confidential" } });
    expect(investigatorView.actions).toHaveLength(1);
    // the reporter's name and staff id are nowhere in the investigator's body
    expect(JSON.stringify(investigatorRes.body)).not.toContain(w.reporter.name);
    expect(JSON.stringify(investigatorRes.body)).not.toContain(w.reporter.staffId);

    const ownerRes = await get(w.owner, id);
    const ownerView = ownerRes.body.incident;
    expect(ownerView.viewKinds).toEqual(["OWNER"]);
    for (const absent of ["description", "patient", "findings", "reporter", "timeline", "actions", "grading", "reportedAt"]) expect(ownerView, absent).not.toHaveProperty(absent);
    expect(ownerView.myActions).toHaveLength(1);
    expect(ownerView).toMatchObject({ number: base.number, category: base.category, status: "FINDINGS_RECORDED" });
    expect(JSON.stringify(ownerRes.body)).not.toContain(w.reporter.name);
    expect(JSON.stringify(ownerRes.body)).not.toContain("confidential description");

    const fullView = (await get(w.quality, id)).body.incident;
    expect(fullView.viewKinds).toEqual(["FULL"]);
    expect(fullView.reporter).toEqual({ staffId: w.reporter.staffId, fullName: w.reporter.name });
    expect(fullView.timeline[0]).toMatchObject({ kind: "REPORTED", by: { staffId: w.reporter.staffId } });
    expect(fullView.patientUhidEntered).toBe(p.uhid);
    // an incident's ACCESS is written when a patient is shown
    const access = await rows("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'qa_incident' AND row_id = $1 AND action = 'ACCESS'", [id]);
    expect(access[0].n).toBeGreaterThanOrEqual(1);
  });

  it("another staff member gets 404 for the incident, a guessed id and the same body; sees nothing in lists and counts; and the lists of the quality team show it", async () => {
    const inc = await gradedIncident(ctx, w);
    const real = await get(w.stranger, inc.id);
    const guess = await get(w.stranger, randomUUID());
    expect(real.status).toBe(404);
    expect(guess.status).toBe(404);
    expect({ ...real.body, requestId: null }).toEqual({ ...guess.body, requestId: null });
    const bodies = {
      notes: { note: "I should not be able to." },
      findings: { version: 0, findings: "x".repeat(20), contributingFactors: ["OTHER"] },
      close: { version: 0, closureNote: "x".repeat(20) },
      decline: { version: 0, reason: "no reason", duplicateOfId: null },
    };
    for (const path of Object.keys(bodies)) {
      const res = await w.stranger.browser.post(`${Q}/incidents/${inc.id}/${path}`, bodies[path], key());
      expect([403, 404], `${path} ${res.status}`).toContain(res.status);
    }
    expect((await get(w.stranger, inc.id)).status).toBe(404);
    expect(await allPages(w.stranger, `${Q}/incidents/mine/search`, {})).toEqual([]);
    expect(await allPages(w.stranger, `${Q}/incidents/work/search`, { tab: "TO_INVESTIGATE" })).toEqual([]);
    expect(await allPages(w.stranger, `${Q}/incidents/work/search`, { tab: "MY_ACTIONS" })).toEqual([]);
    expect((await w.stranger.browser.post(`${Q}/incidents/search`, {})).status).toBe(403);
    expect((await w.stranger.browser.post(`${Q}/incident-actions/search`, {})).status).toBe(403);
    const counts = await w.stranger.browser.get(`${Q}/incidents/counts`);
    expect(counts.body).toEqual({ toGrade: null, overdueInvestigations: null, overdueActions: null, myOpenWork: { toInvestigate: 0, myActions: 0, total: 0 } });
    expect((await w.stranger.browser.get(`${Q}/incident-people`)).status).toBe(403);
    // the quality team lists it, with the reporter
    const seen = (await allPages(w.quality, `${Q}/incidents/search`, { status: "INVESTIGATING" })).find((r) => r.id === inc.id);
    expect(seen.reporter).toEqual({ staffId: w.reporter.staffId, fullName: w.reporter.name });
    // the reporter's own list has it; another reporter's does not
    expect((await allPages(w.reporter, `${Q}/incidents/mine/search`, {})).some((r) => r.id === inc.id)).toBe(true);
    expect((await allPages(w.reporter2, `${Q}/incidents/mine/search`, {})).some((r) => r.id === inc.id)).toBe(false);
    // the investigator's work list has it, with no reporter field
    const work = await allPages(w.investigator, `${Q}/incidents/work/search`, { tab: "TO_INVESTIGATE" });
    const row = work.find((r) => r.incident.id === inc.id);
    expect(row.kind).toBe("INVESTIGATION");
    expect(JSON.stringify(work)).not.toContain(w.reporter.name);
  });

  it("an action owner's list and the counts name only the incident's number, category, unit and status", async () => {
    const inc = await gradedIncident(ctx, w);
    const added = await addAction(w.investigator, inc, w.owner.staffId);
    expect(added.status).toBe(201);
    const work = await allPages(w.owner, `${Q}/incidents/work/search`, { tab: "MY_ACTIONS" });
    const row = work.find((r) => r.incident.id === inc.id);
    expect(Object.keys(row.incident).sort()).toEqual(["category", "id", "number", "status", "unit"]);
    expect(row.action.status).toBe("OPEN");
    const counts = (await w.owner.browser.get(`${Q}/incidents/counts`)).body.myOpenWork;
    expect(counts.myActions).toBeGreaterThanOrEqual(1);
    expect(counts.total).toBe(counts.toInvestigate + counts.myActions);
    const investigating = (await w.investigator.browser.get(`${Q}/incidents/counts`)).body.myOpenWork;
    expect(investigating.toInvestigate).toBeGreaterThanOrEqual(1);
  });

  it("the picker lists live staff with a login: name, designation and department only, and leaves out staff who have left; only the quality team may ask", async () => {
    const gone = await exitedStaff(ctx);
    const res = await w.quality.browser.get(`${Q}/incident-people`);
    expect(res.status).toBe(200);
    expect(res.body.staff.length).toBeGreaterThan(0);
    for (const s of res.body.staff) expect(Object.keys(s).sort()).toEqual(["department", "designation", "fullName", "staffId"]);
    const byName = await w.quality.browser.get(`${Q}/incident-people?q=${encodeURIComponent(w.investigator.name.slice(0, 10))}`);
    expect(byName.body.staff.some((s) => s.staffId === w.investigator.staffId)).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(gone.id);
    const goneName = (await rows("SELECT s.full_name FROM staff s JOIN app_user u ON u.staff_id = s.id WHERE u.id = $1::uuid", [gone.id]))[0].full_name;
    const goneSearch = await w.quality.browser.get(`${Q}/incident-people?q=${encodeURIComponent(goneName.slice(0, 12))}`);
    expect(goneSearch.body.staff.some((s) => s.fullName === goneName)).toBe(false);
  });
});

describe("overdue, in hospital dates (IST)", () => {
  it("an investigation due today is not overdue, one due yesterday is: the view, the search, the counts and the shared rule agree", async () => {
    const inc = await gradedIncident(ctx, w);
    const before = (await w.quality.browser.get(`${Q}/incidents/counts`)).body.overdueInvestigations;
    await plant("qa_incident", inc.id, { investigation_due_on: "hospital_today()" });
    ctx.clock.set(new Date());
    const dueToday = (await get(w.quality, inc.id)).body.incident;
    expect(dueToday.investigationDueOn).toBe(today());
    expect(dueToday.overdue).toBe(false);
    expect(isInvestigationOverdue({ status: "INVESTIGATING", investigationDueOn: today() }, today())).toBe(false);
    expect((await allPages(w.quality, `${Q}/incidents/search`, { overdue: true })).some((r) => r.id === inc.id)).toBe(false);
    expect((await allPages(w.quality, `${Q}/incidents/search`, { overdue: false, status: "INVESTIGATING" })).some((r) => r.id === inc.id)).toBe(true);
    expect((await w.quality.browser.get(`${Q}/incidents/counts`)).body.overdueInvestigations).toBe(before);
    const work = await allPages(w.investigator, `${Q}/incidents/work/search`, { tab: "TO_INVESTIGATE" });
    expect(work.find((r) => r.incident.id === inc.id).incident.overdue).toBe(false);

    await plant("qa_incident", inc.id, { investigation_due_on: "hospital_today() - 1" });
    ctx.clock.set(new Date());
    const yesterday = (await get(w.quality, inc.id)).body.incident;
    expect(yesterday.overdue).toBe(true);
    expect(isInvestigationOverdue({ status: "INVESTIGATING", investigationDueOn: yesterday.investigationDueOn }, today())).toBe(true);
    expect((await allPages(w.quality, `${Q}/incidents/search`, { overdue: true })).find((r) => r.id === inc.id).overdue).toBe(true);
    expect((await w.quality.browser.get(`${Q}/incidents/counts`)).body.overdueInvestigations).toBe(before + 1);
    expect((await allPages(w.investigator, `${Q}/incidents/work/search`, { tab: "TO_INVESTIGATE" })).find((r) => r.incident.id === inc.id).incident.overdue).toBe(true);
  });

  it("an action due today is not overdue, one due yesterday is, and the overdue list counts the days; a done action leaves the list", async () => {
    const inc = await gradedIncident(ctx, w);
    const added = await addAction(w.investigator, inc, w.owner.staffId);
    const action = added.body.incident.actions[0];
    await plant("qa_incident_action", action.id, { due_on: "hospital_today()" });
    ctx.clock.set(new Date());
    const onToday = (await get(w.quality, inc.id)).body.incident.actions[0];
    expect(onToday.overdue).toBe(false);
    expect((await allPages(w.quality, `${Q}/incident-actions/search`, { filter: "OVERDUE" })).some((r) => r.id === action.id)).toBe(false);
    expect((await allPages(w.quality, `${Q}/incident-actions/search`, { filter: "OPEN" })).some((r) => r.id === action.id)).toBe(true);
    await plant("qa_incident_action", action.id, { due_on: "hospital_today() - 1" });
    ctx.clock.set(new Date());
    expect((await get(w.quality, inc.id)).body.incident.actions[0].overdue).toBe(true);
    const row = (await allPages(w.quality, `${Q}/incident-actions/search`, { filter: "OVERDUE" })).find((r) => r.id === action.id);
    expect(row).toMatchObject({ overdue: true, daysOverdue: 1, owner: { staffId: w.owner.staffId } });
    expect((await allPages(w.owner, `${Q}/incidents/work/search`, { tab: "MY_ACTIONS" })).find((r) => r.action.id === action.id).action.overdue).toBe(true);
    const fresh = (await get(w.owner, inc.id)).body.incident.myActions[0];
    const done = await w.owner.browser.post(`${Q}/incident-actions/${action.id}/done`, { version: fresh.version, note: "Finally done after the date." });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect((await allPages(w.quality, `${Q}/incident-actions/search`, { filter: "OVERDUE" })).some((r) => r.id === action.id)).toBe(false);
    expect((await allPages(w.quality, `${Q}/incident-actions/search`, { filter: "DONE" })).some((r) => r.id === action.id)).toBe(true);
  });

  it("an action cannot be due before today; the lookups list the choices", async () => {
    const inc = await gradedIncident(ctx, w);
    const past = await addAction(w.investigator, inc, w.owner.staffId, { dueOn: addDays(today(), -1) });
    expect(past.status).toBe(422);
    expect(past.body).toMatchObject({ code: "incident_due_not_allowed", reason: "BEFORE_TODAY" });
    const look = await w.stranger.browser.get(`${Q}/incidents/lookups`);
    expect(look.status).toBe(200);
    expect(look.body.categories).toHaveLength(15);
    expect(look.body.harmLevels.filter((h) => h.serious).map((h) => h.value)).toEqual(["SEVERE", "DEATH"]);
    expect(look.body.dueDefaults).toEqual({ seriousDays: 7, otherDays: 30, maxDays: 90 });
    expect(look.body.units.some((u) => u.id === w.unit.id)).toBe(true);
  });
});
