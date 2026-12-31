// The Reviews API (slice 25, E9, E14): the list with its Open, Overdue and Closed filters and departments, the scope (head of department its own department,
// the medical superintendent and the quality team all), one case with its ACCESS row and no MLC detail, the draft, the close (every gap at once; a late close
// recorded), the addendum, and the actions with their owner and Done. Synthetic data.
import pino from "pino";
import { addDays, hospitalDate } from "@his/shared/dates";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerClient, ownerExec } from "#test/helpers.js";
import { IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";

let ctx;
let w;
let ms;
let quality;
const Q = "/api/v1/quality";

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  quality = await loginAs(ctx, { roles: ["quality_team"] });
}, 300_000);
afterAll(async () => {
  await ctx.close();
});

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const staffOf = async (login) => (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [login.user?.id ?? login.userId]))[0].id;

/** A LAMA recorded by the department's doctor, formSignedAt as given (default: now): its review case id and the end record. */
async function lamaCase(formSignedAt = null) {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, 24 * 5);
  ctx.clock.set(new Date());
  const witness = await staffOf(w.resident);
  const res = await w.doctor.browser.post(
    `${IP}/admissions/${admission.id}/lama`,
    {
      counsellingDone: true, counselledById: null, risksExplained: "Explained the risks of leaving against advice in detail.", reasonCategory: "FINANCIAL", reasonText: "Cost",
      formSignedBy: "RELATIVE", patientUnableToSign: false, signerName: "Test Relative", signerRelation: "SON", witnessStaffId: witness, formSignedAt: (formSignedAt ?? new Date()).toISOString(), paperFormNo: null,
    },
    key(),
  );
  if (res.status !== 201) throw new Error(`lama ${res.status} ${JSON.stringify(res.body)}`);
  const id = (await rows("SELECT id::text AS id FROM case_review WHERE end_record_id = $1", [res.body.endRecord.id]))[0].id;
  // A review is closed once the stay has ended (until then the LAMA can be withdrawn): the patient leaves.
  const left = await w.nurseA.browser.post(`${IP}/end-records/${res.body.endRecord.id}/departure`, { version: res.body.endRecord.version });
  if (left.status !== 200) throw new Error(`departure ${left.status} ${JSON.stringify(left.body)}`);
  return { id, endRecord: res.body.endRecord, admission };
}

/** Plants a past due date (the owner, with the guard off for this one statement): the case was recorded long ago. */
async function plantDue(id, daysAgo) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await c.query("ALTER TABLE case_review DISABLE TRIGGER case_review_guard");
    await c.query("UPDATE case_review SET due_date = hospital_today() - $2::int WHERE id = $1::uuid", [id, daysAgo]);
    await c.query("ALTER TABLE case_review ENABLE TRIGGER case_review_guard");
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    await c.end();
  }
}

/** Every page of a list until `id` is found (or the pages end): the row or undefined. */
async function find(login, path, id, pick = (b) => b.rows) {
  let cursor = null;
  for (;;) {
    const res = await login.browser.get(`${Q}${path}${cursor ? `&cursor=${cursor}` : ""}`);
    if (res.status !== 200) throw new Error(`GET ${path} -> ${res.status} ${JSON.stringify(res.body)}`);
    const hit = pick(res.body).find((r) => r.id === id);
    if (hit || !res.body.nextCursor) return hit;
    cursor = encodeURIComponent(res.body.nextCursor);
  }
}

const findings = "The family left for cost reasons; counselling was done and the risks were explained.";
const closeBody = (version, over = {}) => ({
  version, meetingDate: hospitalDate(new Date()), attendees: "Committee of three", findings,
  deathClassification: null, lamaMainReason: "FINANCIAL", lamaPreventable: true, referralAppropriate: null, referralGap: null, actions: [], ...over,
});

describe("the Reviews list and its scope", () => {
  it("lists an open case under Open and its tab, never under Closed, Overdue or the other tab; the head of department sees its own department only", async () => {
    const c = await lamaCase();
    const row = await find(ms, "/reviews?tab=DEATH_LAMA&filter=OPEN", c.id);
    expect(row).toMatchObject({ id: c.id, kind: "LAMA", status: "OPEN", source: "INPATIENT", overdue: false, medicoLegal: false, broughtDead: null, actions: { total: 0, open: 0, overdue: 0 } });
    expect(row.daysLeft).toBe(7);
    expect(row.daysText).toBe("7 days left");
    expect(await find(ms, "/reviews?tab=REFERRALS&filter=OPEN", c.id)).toBeUndefined();
    expect(await find(ms, "/reviews?tab=DEATH_LAMA&filter=CLOSED", c.id)).toBeUndefined();
    expect(await find(ms, "/reviews?tab=DEATH_LAMA&filter=OVERDUE", c.id)).toBeUndefined();
    expect(await find(quality, "/reviews?tab=DEATH_LAMA&filter=OPEN", c.id)).toBeDefined();
    expect(await find(w.hod, "/reviews?tab=DEATH_LAMA&filter=OPEN", c.id)).toBeDefined();
    expect(await find(w.hodOther, "/reviews?tab=DEATH_LAMA&filter=OPEN", c.id)).toBeUndefined();
    const picked = await ms.browser.get(`${Q}/reviews?tab=DEATH_LAMA&filter=OPEN&departmentId=${w.otherDepartment.id}`);
    expect(picked.body.rows.find((r) => r.id === c.id)).toBeUndefined();
    const own = await w.hod.browser.get(`${Q}/reviews?tab=DEATH_LAMA&filter=OPEN`);
    expect(own.body.departments.map((d) => d.id)).toEqual([w.o.department.id]);
  });

  it("an overdue case is listed under Overdue with its days overdue, and the head of department of another department, a nurse and a stranger cannot open or write it", async () => {
    const c = await lamaCase();
    await plantDue(c.id, 3);
    const row = await find(ms, "/reviews?tab=DEATH_LAMA&filter=OVERDUE", c.id);
    expect(row).toMatchObject({ overdue: true, daysLeft: -3, daysText: "3 days overdue" });
    expect(await find(ms, "/reviews?tab=DEATH_LAMA&filter=OPEN", c.id)).toMatchObject({ overdue: true });
    expect((await w.hodOther.browser.get(`${Q}/reviews/${c.id}`)).status).toBe(404);
    expect((await w.hodOther.browser.put(`${Q}/reviews/${c.id}/draft`, { version: 0 })).status).toBe(404);
    expect((await w.nurseA.browser.get(`${Q}/reviews?tab=DEATH_LAMA&filter=OPEN`)).status).toBe(403);
    expect((await w.doctor.browser.get(`${Q}/reviews/${c.id}`)).status).toBe(403);
    expect((await w.hod.browser.get(`${Q}/reviews/${c.id}`)).status).toBe(200);
  });

  it("rejects an unknown query key, a bad filter and a forged cursor", async () => {
    expect((await ms.browser.get(`${Q}/reviews?tab=DEATH_LAMA&filter=ALL`)).status).toBe(422);
    expect((await ms.browser.get(`${Q}/reviews?status=OPEN`)).status).toBe(422);
    expect((await ms.browser.get(`${Q}/reviews?cursor=abc`)).status).toBe(422);
    expect((await ms.browser.get(`${Q}/review-actions?filter=ALL`)).status).toBe(422);
  });
});

describe("one case", () => {
  it("writes an ACCESS row, carries the medico-legal flag and no MLC detail, and is read by id only", async () => {
    const c = await lamaCase();
    const before = (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'case_review' AND row_id = $1", [c.id]))[0].n;
    const res = await ms.browser.get(`${Q}/reviews/${c.id}`);
    expect(res.status).toBe(200);
    const after = (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'case_review' AND row_id = $1", [c.id]))[0].n;
    expect(after).toBe(before + 1);
    const r = res.body.review;
    expect(r).toMatchObject({ id: c.id, kind: "LAMA", admissionId: c.admission.id, edCaseId: null, version: 0, youCan: { saveDraft: true, close: true, addAddendum: false }, actions: [], addenda: [], closedBy: null });
    expect(r.patient.uhid).toBeTruthy();
    expect(Object.keys(r).filter((k) => /mlc/i.test(k))).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/mlc/i);
    expect((await ms.browser.get(`${Q}/reviews/00000000-0000-4000-8000-000000000000`)).status).toBe(404);
  });
});

describe("saving, closing and the addendum", () => {
  it("saves a draft, refuses a stale version, a future meeting and another kind's classification; closes with every gap listed at once", async () => {
    const c = await lamaCase();
    const owner = await staffOf(quality);
    const today = hospitalDate(new Date());
    const draft = await quality.browser.put(`${Q}/reviews/${c.id}/draft`, { version: 0, meetingDate: null, attendees: "Dr A, Dr B", findings: "Short note", actions: [{ text: "Review the counselling script", ownerId: owner, dueDate: today }] });
    expect(draft.status).toBe(200);
    expect(draft.body.review).toMatchObject({ version: 1, status: "OPEN", attendees: "Dr A, Dr B", findings: "Short note" });
    expect(draft.body.review.actions).toHaveLength(1);
    expect(draft.body.review.actions[0]).toMatchObject({ text: "Review the counselling script", status: "OPEN", overdue: false, owner: { staffId: owner } });
    expect((await quality.browser.put(`${Q}/reviews/${c.id}/draft`, { version: 0 })).status).toBe(409);
    expect((await quality.browser.put(`${Q}/reviews/${c.id}/draft`, { version: 1 })).body.code).not.toBe("note_version_stale");
    expect((await quality.browser.put(`${Q}/reviews/${c.id}/draft`, { version: 2, meetingDate: "2999-01-01" })).status).toBe(422);
    expect((await quality.browser.put(`${Q}/reviews/${c.id}/draft`, { version: 2, deathClassification: "EXPECTED" })).status).toBe(422);
    expect((await quality.browser.put(`${Q}/reviews/${c.id}/draft`, { version: 2, actions: [{ text: "Someone not serving", ownerId: "00000000-0000-4000-8000-000000000000", dueDate: today }] })).status).toBe(422);
    // a draft save replaced the previous draft's open action
    const read = await quality.browser.get(`${Q}/reviews/${c.id}`);
    expect(read.body.review.version).toBe(2);
    expect(read.body.review.actions).toHaveLength(0);
    // close: the classification is missing
    const gap = await quality.browser.post(`${Q}/reviews/${c.id}/close`, closeBody(2, { lamaMainReason: null, lamaPreventable: null }));
    expect(gap.status).toBe(409);
    expect(gap.body.code).toBe("review_not_closable");
    expect(gap.body.missing).toEqual([{ code: "NO_CLASSIFICATION", text: expect.any(String) }]);
    const stray = await quality.browser.post(`${Q}/reviews/${c.id}/close`, closeBody(2, { deathClassification: "EXPECTED" }));
    expect(stray.status).toBe(422);
    const bad = await quality.browser.post(`${Q}/reviews/${c.id}/close`, { version: 2, meetingDate: today, findings: "too short" });
    expect(bad.status).toBe(422);
    expect((await rows("SELECT status FROM case_review WHERE id = $1", [c.id]))[0].status).toBe("OPEN");
  });

  it("closes a case (also saving the form and its actions), freezes it, takes an addendum, and a late close is recorded as late", async () => {
    const c = await lamaCase();
    await plantDue(c.id, 2);
    const owner = await staffOf(ms);
    const today = hospitalDate(new Date());
    const closed = await ms.browser.post(`${Q}/reviews/${c.id}/close`, closeBody(0, { actions: [{ text: "Brief the ward on counselling", ownerId: owner, dueDate: today }, { text: "Audit LAMA forms next month", ownerId: owner, dueDate: today }] }));
    expect(closed.status).toBe(200);
    const r = closed.body.review;
    expect(r).toMatchObject({ status: "CLOSED", closedLate: true, version: 1, youCan: { saveDraft: false, close: false, addAddendum: true }, closedBy: { staffId: owner } });
    expect(r.classification).toMatchObject({ lamaMainReason: "FINANCIAL", lamaPreventable: true, deathClassification: null });
    expect(r.actions).toHaveLength(2);
    expect(await find(ms, "/reviews?tab=DEATH_LAMA&filter=CLOSED", c.id)).toMatchObject({ status: "CLOSED", closedLate: true, actions: { total: 2, open: 2, overdue: 0 } });
    // frozen
    expect((await ms.browser.put(`${Q}/reviews/${c.id}/draft`, { version: 1 })).body.code).toBe("review_closed");
    expect((await ms.browser.post(`${Q}/reviews/${c.id}/close`, closeBody(1))).status).toBe(409);
    // addendum
    const k = key();
    const add = await ms.browser.post(`${Q}/reviews/${c.id}/addendum`, { version: 1, text: "The family was contacted afterwards." }, k);
    expect(add.status).toBe(201);
    expect(add.body.review.addenda).toMatchObject([{ text: "The family was contacted afterwards.", addedBy: { staffId: owner } }]);
    const replay = await ms.browser.post(`${Q}/reviews/${c.id}/addendum`, { version: 1, text: "The family was contacted afterwards." }, k);
    expect(replay.status).toBe(201);
    expect(replay.body.review.addenda).toHaveLength(1);
    expect((await ms.browser.post(`${Q}/reviews/${c.id}/addendum`, { version: 1, text: "ok" }, key())).status).toBe(422);
    expect((await w.hodOther.browser.post(`${Q}/reviews/${c.id}/addendum`, { version: 1, text: "Not my department at all" }, key())).status).toBe(404);
  });

  it("an addendum to a case still open is refused", async () => {
    const c = await lamaCase();
    const res = await ms.browser.post(`${Q}/reviews/${c.id}/addendum`, { version: 0, text: "Too early for this" }, key());
    expect(res.status).toBe(409);
  });
});

describe("the actions", () => {
  it("only the owner marks an action done, once, with a note, even after the review closed; the lists show open, overdue and done actions in scope", async () => {
    const c = await lamaCase();
    const msStaff = await staffOf(ms);
    const qtStaff = await staffOf(quality);
    const today = hospitalDate(new Date());
    const past = addDays(hospitalDate(new Date()), -3);
    const closed = await ms.browser.post(`${Q}/reviews/${c.id}/close`, closeBody(0, { actions: [{ text: "Quality owns this action", ownerId: qtStaff, dueDate: past }, { text: "Superintendent owns this one", ownerId: msStaff, dueDate: today }] }));
    expect(closed.status).toBe(200);
    const [mine, theirs] = ["Superintendent owns this one", "Quality owns this action"].map((t) => closed.body.review.actions.find((a) => a.text === t));
    expect(theirs).toMatchObject({ overdue: true });
    // not the owner: 404; no staff note shorter than 3 characters
    expect((await ms.browser.post(`${Q}/review-actions/${theirs.id}/done`, { version: 0, note: "Done it" })).status).toBe(404);
    expect((await quality.browser.post(`${Q}/review-actions/${theirs.id}/done`, { version: 0, note: "ok" })).status).toBe(422);
    expect((await quality.browser.post(`${Q}/review-actions/${theirs.id}/done`, { version: 5, note: "Done it" })).body.code).toBe("note_version_stale");
    const listed = await find(ms, "/review-actions?filter=OVERDUE", theirs.id);
    expect(listed).toMatchObject({ overdue: true, patient: { uhid: closed.body.review.patient.uhid }, reviewId: c.id, kind: "LAMA" });
    expect(await find(w.hodOther, "/review-actions?filter=OVERDUE", theirs.id)).toBeUndefined();
    const done = await quality.browser.post(`${Q}/review-actions/${theirs.id}/done`, { version: 0, note: "Briefed the ward" });
    expect(done.status).toBe(200);
    expect(done.body.action).toMatchObject({ status: "DONE", doneNote: "Briefed the ward", overdue: false });
    expect(done.body.action.doneAt).toBeTruthy();
    expect((await quality.browser.post(`${Q}/review-actions/${theirs.id}/done`, { version: 1, note: "Again" })).body.code).toBe("review_action_done");
    expect(await find(ms, "/review-actions?filter=OVERDUE", theirs.id)).toBeUndefined();
    expect(await find(ms, "/review-actions?filter=DONE", theirs.id)).toMatchObject({ status: "DONE" });
    expect(await find(ms, "/review-actions?filter=OPEN", mine.id)).toMatchObject({ status: "OPEN" });
    expect((await w.nurseA.browser.get(`${Q}/review-actions`)).status).toBe(403);
    const after = await ms.browser.get(`${Q}/reviews/${c.id}`);
    expect(after.body.review.actions.find((a) => a.id === theirs.id)).toMatchObject({ status: "DONE" });
  });
});

describe("the due date across midnight in Asia/Kolkata", () => {
  it("a LAMA signed at 18:29:59 UTC is due a day before one signed at 18:30:00 UTC (23:59:59 and 00:00:00 IST)", async () => {
    const now = new Date();
    let day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 18, 29, 59));
    if (day.getTime() > now.getTime() - 3600_000) day = new Date(day.getTime() - 86_400_000);
    const late = new Date(day.getTime() + 1000);
    const a = await lamaCase(day);
    const b = await lamaCase(late);
    const [ra, rb] = (await rows("SELECT id::text AS id, due_date::text AS due, event_at FROM case_review WHERE id = ANY($1::uuid[]) ORDER BY event_at", [[a.id, b.id]]));
    const next = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect(rb.due).toBe(next(ra.due));
    expect((await ms.browser.get(`${Q}/reviews/${a.id}`)).body.review.dueDate).toBe(ra.due);
  });
});
