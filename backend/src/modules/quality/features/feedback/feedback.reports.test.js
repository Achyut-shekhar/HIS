// The scores, comments and complaint-times reports (slice 35, E6) on a small known set in one department: one doctor with 5 answers (the average shows) and one with 4 (the marker shows, "Fewer than 5
// answers"), online and paper, a response rate with a reprinted slip, comments that carry no patient identity, the complaint times (due today, replied on time, the median), and the scope: a head of another
// department gets 404 for this department and sees nothing of it, anyone else 403. Every number is also worked out here from the shared rules. Synthetic data; the department is made by the world.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { commentsAnswer, complaintsReportAnswer, lookupsAnswer, scoresAnswer } from "@his/shared/contracts/feedback";
import { addDays } from "@his/shared/dates";
import { DOCTOR_MIN_ANSWERS, FEWER_THAN_MIN_TEXT, aspectStats, scoreStats } from "@his/shared/feedback-rules";
import { createDepartment, createTestContext, loginAs, ownerExec, testDb } from "#test/helpers.js";
import { consultVisit, doctorIn, recordOutcome, signVisitNote } from "#test/opd-fixtures.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { FB, answers, completedVisit, feedbackWorld, key, hospitalToday, sha256 } from "#test/feedback-fixtures.js";

const CP = "/api/v1/quality/complaints";
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
let ctx;
let fw;
let today;
let deptId;
let doc1;
let doc2;
let headD;
let headOther;
let quality;
let plain;
let patientPool;
const kept = []; // { overall, aspects, doctor }

async function visitOf(doctor) {
  if (doctor === doc1) return (await completedVisit(ctx, fw)).visit;
  const c = await consultVisit(ctx, fw.w.o, { doctor, review: false });
  await signVisitNote(c.doctor.browser, c.visit);
  await recordOutcome(c.doctor.browser, c.visit);
  const fin = await c.doctor.browser.post(`/api/v1/opd/visits/${c.visit.id}/finish`, { version: c.visit.version });
  if (fin.status !== 200) throw new Error(`finish -> ${fin.status}`);
  return fin.body.visit;
}
const src = (v) => ({ kind: "OPD_VISIT", encounterId: v.id });
async function paper(doctor, a) {
  const v = await visitOf(doctor);
  const res = await fw.front.browser.post(`${FB}/paper`, { source: src(v), answers: a, receivedOn: today }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  kept.push({ doctor, overall: a.overall, aspects: a.aspects });
  return { v, res };
}
async function online(doctor, a) {
  const v = await visitOf(doctor);
  const made = await fw.front.browser.post(`${FB}/links`, { source: src(v) }, key());
  const token = new URL(made.body.url).hash.replace(/^#t=/, "");
  await patientPool.query("SELECT his_feedback_submit($1::bytea, $2::jsonb)", [sha256(token), JSON.stringify(a)]);
  kept.push({ doctor, overall: a.overall, aspects: a.aspects });
  return v;
}

beforeAll(async () => {
  today = await hospitalToday();
  ctx = await createTestContext();
  fw = await feedbackWorld(ctx);
  doc1 = fw.w.o.doctor;
  deptId = (await rows("SELECT department_id::text AS id FROM staff WHERE id = $1::uuid", [doc1.staffId]))[0].id;
  doc2 = await doctorIn(ctx, deptId);
  headD = await loginAs(ctx, { roles: ["head_of_department"], departmentId: deptId });
  const other = await createDepartment(ctx.prisma);
  headOther = await loginAs(ctx, { roles: ["head_of_department"], departmentId: other.id });
  quality = fw.quality;
  plain = await loginAs(ctx, { roles: [] });
  for (const who of [headD, headOther, quality, plain]) who.staffId = await staffIdOf(who.user.id);
  patientPool = new pg.Client({ connectionString: testDb().patientUrl });
  await patientPool.connect();

  // Doctor 1: five answers (four paper, one online); doctor 2: four (paper).
  await paper(doc1, answers({ overall: 5, aspects: { doctorCare: 5, waitingTime: 4 }, comment: "Excellent care, thank you." }));
  await paper(doc1, answers({ overall: 4, aspects: { doctorCare: 4 } }));
  await paper(doc1, answers({ overall: 3, aspects: { doctorCare: 3, cleanliness: 3 }, comment: "Average." }));
  await paper(doc1, answers({ overall: 2, aspects: { waitingTime: 1 }, comment: "Waited too long.", wantsContact: true }));
  await online(doc1, answers({ overall: 1, aspects: { doctorCare: 1 }, comment: "Rude doctor." }));
  await paper(doc2, answers({ overall: 5, aspects: { doctorCare: 5 } }));
  await paper(doc2, answers({ overall: 5, comment: "Very kind." }));
  await paper(doc2, answers({ overall: 4 }));
  await paper(doc2, answers({ overall: 4, aspects: { cleanliness: 5 } }));

  // Slips: one answered on paper after its slip (counts as answered), one reprinted and never answered (counts once, not answered).
  const v = await visitOf(doc1);
  await fw.front.browser.post(`${FB}/links`, { source: src(v) }, key());
  await fw.front.browser.post(`${FB}/links`, { source: src(v) }, key()); // a reprint
  const v2 = await visitOf(doc1);
  await fw.front.browser.post(`${FB}/links`, { source: src(v2) }, key());
  const ans = answers({ overall: 5 });
  const res = await fw.front.browser.post(`${FB}/paper`, { source: src(v2), answers: ans, receivedOn: today }, key());
  expect(res.status).toBe(201);
  kept.push({ doctor: doc1, overall: 5, aspects: {} });
}, 600_000);
afterAll(async () => {
  await patientPool?.end();
  await ctx?.close();
});

const range = (over = {}) => ({ from: today, to: today, departmentId: deptId, ...over });
const scores = (who, b = range()) => who.browser.post(`${FB}/scores`, b);

describe("scores", () => {
  it("the department's numbers equal the shared rules over the known answers; online and paper are counted apart", async () => {
    const res = await scores(quality);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const s = scoresAnswer.parse(res.body);
    expect(s.minCount).toBe(DOCTOR_MIN_ANSWERS);
    expect(s.departments).toHaveLength(1);
    const d = s.departments[0];
    const all = kept.map((k) => k.overall);
    expect(d.departmentId).toBe(deptId);
    expect(d.stats).toEqual(scoreStats(all));
    expect(d.stats.count).toBe(all.length);
    expect(d.online).toBe(1);
    expect(d.paper).toBe(all.length - 1);
    const care = aspectStats(kept.map((k) => k.aspects.doctorCare ?? null));
    expect(d.aspects.find((a) => a.aspect === "doctorCare")).toMatchObject({ count: care.count, average: care.average });
    expect(d.aspects.find((a) => a.aspect === "food")).toBeUndefined(); // never answered: not listed
    expect(s.totals).toMatchObject({ count: all.length, average: d.stats.average });
  });

  it("a doctor with 5 answers shows the average; a doctor with 4 shows the marker and no numbers", async () => {
    const d = scoresAnswer.parse((await scores(quality)).body).departments[0];
    const one = d.doctors.find((x) => x.staffId === doc1.staffId);
    const two = d.doctors.find((x) => x.staffId === doc2.staffId);
    const mine = kept.filter((k) => k.doctor === doc1).map((k) => k.overall);
    expect(one).toMatchObject({ count: mine.length, enough: true, stats: scoreStats(mine) });
    expect(one.count).toBeGreaterThanOrEqual(DOCTOR_MIN_ANSWERS);
    expect(one.aspects).not.toBeNull();
    expect(two).toMatchObject({ count: 4, enough: false, stats: null, aspects: null });
    expect(FEWER_THAN_MIN_TEXT).toBe("Fewer than 5 answers");
  });

  it("exactly 5 answers is enough: a doctor at 4 becomes visible with the fifth", async () => {
    const res = await scores(quality);
    expect(scoresAnswer.parse(res.body).departments[0].doctors.find((x) => x.staffId === doc2.staffId).enough).toBe(false);
    await paper(doc2, answers({ overall: 3 }));
    const d = scoresAnswer.parse((await scores(quality)).body).departments[0];
    const two = d.doctors.find((x) => x.staffId === doc2.staffId);
    expect(two).toMatchObject({ count: 5, enough: true });
    expect(two.stats).toEqual(scoreStats(kept.filter((k) => k.doctor === doc2).map((k) => k.overall)));
  });

  it("the response rate counts a reprinted slip once and a paper form after a slip as answered", async () => {
    const d = scoresAnswer.parse((await scores(quality)).body).departments[0];
    // slips: the online visit's, the reprinted one (one slip, unanswered), the one answered on paper: 3 made, 2 answered
    expect(d).toMatchObject({ slipsMade: 3, slipsAnswered: 2, responseRatePercent: 66.7 });
  });

  it("a range with no answers has no departments; a range over 366 days is a validation error", async () => {
    const empty = await scores(quality, range({ from: addDays(today, -5), to: addDays(today, -1) }));
    expect(empty.body.departments).toEqual([]);
    expect((await scores(quality, range({ from: addDays(today, -366), to: today }))).status).toBe(422);
    expect((await scores(quality, range({ from: today, to: addDays(today, -1) }))).status).toBe(422);
  });

  it("the head of this department reads its own with no department named; a head of another gets 404 for it and sees nothing of it; anyone else is refused", async () => {
    const own = scoresAnswer.parse((await scores(headD, { from: today, to: today })).body);
    expect(own.departments.map((d) => d.departmentId)).toEqual([deptId]);
    expect((await scores(headOther, range())).status).toBe(404);
    const theirs = scoresAnswer.parse((await scores(headOther, { from: today, to: today })).body);
    expect(theirs.departments.every((d) => d.departmentId !== deptId)).toBe(true);
    expect((await scores(plain, range())).status).toBe(403);
    expect((await scores(fw.front, range())).status).toBe(403);
  });

  it("the lookups: the quality team sees the departments, a head its own", async () => {
    const q = (await quality.browser.get(`${FB}/lookups`)).body;
    lookupsAnswer.parse(q);
    expect(q.departments.map((d) => d.id)).toContain(deptId);
    const h = (await headOther.browser.get(`${FB}/lookups`)).body;
    expect(h.departments).toHaveLength(1);
    expect(h.departments[0].id).not.toBe(deptId);
    expect((await plain.browser.get(`${FB}/lookups`)).status).toBe(403);
  });
});

describe("comments", () => {
  it("only answers with a comment, with no patient, doctor or visit; the low-score filter and the scope work", async () => {
    const res = await quality.browser.post(`${FB}/comments`, range());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const c = commentsAnswer.parse(res.body);
    expect(c.rows.map((r) => r.comment).sort()).toEqual(["Average.", "Excellent care, thank you.", "Rude doctor.", "Very kind.", "Waited too long."].sort());
    for (const r of c.rows) {
      expect(Object.keys(r).sort()).toEqual(["channel", "comment", "departmentId", "departmentName", "id", "kind", "overall", "receivedOn"]);
      expect(r.departmentId).toBe(deptId);
    }
    // exactly the listed keys: no patient, doctor or visit field, by name or by value
    expect(JSON.stringify(res.body)).not.toMatch(/"(uhid|patient\w*|doctor\w*|staffId|encounterId|admissionId|visitId)"/);
    const low = await quality.browser.post(`${FB}/comments`, range({ maxOverall: 2 }));
    expect(low.body.rows.map((r) => r.comment).sort()).toEqual(["Rude doctor.", "Waited too long."]);
    expect((await headOther.browser.post(`${FB}/comments`, range())).status).toBe(404);
    expect((await headD.browser.post(`${FB}/comments`, { from: today, to: today })).body.rows).toHaveLength(5);
    expect((await plain.browser.post(`${FB}/comments`, range())).status).toBe(403);
  });
});

describe("complaint times", () => {
  it("received, open, overdue, replied on time and the median, per department; a head sees its own only", async () => {
    // The two low scores (2 on paper, 1 online) opened complaints today, due in 7 days.
    const list = await headD.browser.post(`${CP}/search`, { tab: "OPEN" });
    const mine = list.body.rows;
    expect(mine).toHaveLength(2);
    const before = complaintsReportAnswer.parse((await quality.browser.post(`${FB}/complaints-report`, { from: today, to: today })).body);
    const row0 = before.departments.find((d) => d.departmentId === deptId);
    expect(row0).toMatchObject({ received: 2, open: 2, overdue: 0, repliedOnTime: 0, medianDaysToReply: null });
    const v = (await headD.browser.get(`${CP}/${mine[0].id}`)).body.complaint;
    const replied = await headD.browser.post(`${CP}/${mine[0].id}/reply`, { version: v.version, method: "PHONE", text: "We called and apologised to the family." });
    expect(replied.status, JSON.stringify(replied.body)).toBe(200);
    const after = complaintsReportAnswer.parse((await headD.browser.post(`${FB}/complaints-report`, { from: today, to: today })).body);
    expect(after.departments.map((d) => d.departmentId)).toEqual([deptId]);
    expect(after.departments[0]).toMatchObject({ received: 2, open: 1, overdue: 0, repliedOnTime: 1, medianDaysToReply: 0 });
    expect(after.totals).toMatchObject({ received: 2, open: 1, repliedOnTime: 1 });
    expect((await headOther.browser.post(`${FB}/complaints-report`, { from: today, to: today })).body.departments.every((d) => d.departmentId !== deptId)).toBe(true);
    expect((await plain.browser.post(`${FB}/complaints-report`, { from: today, to: today })).status).toBe(403);
    expect((await quality.browser.post(`${FB}/complaints-report`, { from: addDays(today, -400), to: today })).status).toBe(422);
  });
});
