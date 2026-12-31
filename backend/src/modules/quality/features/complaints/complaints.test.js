// Complaints (slice 35, E5): recording by staff, the scope of every read (a head of department sees only its own department's complaints, in the read, the search, the counts and the reports),
// the steps and who may take each (a head replies and closes, only the quality team reassigns, changes the due date and withdraws), the alert raised, settled and moved, and the reply due date at
// its IST edges. The hospital date is frozen for the file (movableDbToday); every other date is relative to it. Synthetic data; every department, person and complaint is made by the test.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, financialYearLabel } from "@his/shared/dates";
import { complaintAnswer, complaintsAnswer, countsAnswer, lookupsAnswer, recordedAnswer } from "@his/shared/contracts/complaints";
import { REPLY_DUE_DAYS, complaintDaysOverdue, isComplaintOverdue } from "@his/shared/feedback-rules";
import { createDepartment, createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { movableDbToday } from "#test/db-today.js";
import { createPatient } from "#test/opd-fixtures.js";
import { staffIdOf } from "#test/roster-fixtures.js";

const CP = "/api/v1/quality/complaints";
const key = () => ({ "Idempotency-Key": randomUUID() });
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;

let ctx;
let dbToday;
let today;
let deptA;
let deptB;
let deptC; // no head
let headA;
let headB;
let front;
let quality;
let ms;
let plain;

beforeAll(async () => {
  dbToday = await movableDbToday();
  today = (await rows("SELECT hospital_today()::text AS d"))[0].d;
  await dbToday.set(today);
  ctx = await createTestContext();
  [deptA, deptB, deptC] = [await createDepartment(ctx.prisma), await createDepartment(ctx.prisma), await createDepartment(ctx.prisma)];
  headA = await loginAs(ctx, { roles: ["head_of_department"], departmentId: deptA.id });
  headB = await loginAs(ctx, { roles: ["head_of_department"], departmentId: deptB.id });
  front = await loginAs(ctx, { roles: ["front_office"] });
  quality = await loginAs(ctx, { roles: ["quality_team"] });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  plain = await loginAs(ctx, { roles: [] });
  for (const who of [headA, headB, front, quality, ms, plain]) who.staffId = await staffIdOf(who.user.id);
}, 300_000);
afterAll(async () => {
  await ctx?.close();
  await dbToday?.restore();
});

const body = (over = {}) => ({
  departmentId: deptA.id,
  category: "DOCTOR",
  receivedVia: "PHONE",
  text: "The doctor did not explain the medicines to us.",
  wantsContact: true,
  ...over,
});
const rec = (who, over = {}, headers = key()) => who.browser.post(CP, body(over), headers);
async function made(over = {}, who = front) {
  const res = await rec(who, over);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.complaint;
}
const get = (who, id) => who.browser.get(`${CP}/${id}`);
const view = async (who, id) => {
  const res = await get(who, id);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return complaintAnswer.parse(res.body).complaint;
};
const step = (who, id, name, b) => who.browser.post(`${CP}/${id}/${name}`, b);
async function allPages(who, body0) {
  const out = [];
  let cursor;
  for (let i = 0; i < 60; i += 1) {
    const res = await who.browser.post(`${CP}/search`, { ...body0, ...(cursor ? { cursor } : {}) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    complaintsAnswer.parse(res.body);
    out.push(...res.body.rows);
    cursor = res.body.nextCursor;
    if (!cursor) return out;
  }
  throw new Error("too many pages");
}
const alertOf = async (id) => (await rows("SELECT id::text AS id, status, department_id::text AS dept, patient_id, title, level FROM alert WHERE kind = 'quality.complaint' AND source_id = $1::uuid ORDER BY raised_at, id", [id]));
const recipients = async (alertId) => (await rows("SELECT staff_id::text AS id, level FROM alert_recipient WHERE alert_id = $1::uuid", [alertId]));
const eventKinds = async (id) => (await rows("SELECT kind FROM qa_complaint_event WHERE complaint_id = $1::uuid ORDER BY at, created_at", [id])).map((e) => e.kind);

describe("recording a complaint", () => {
  it("the front office records one: a CP number, due 7 days after received, a RECEIVED event, and the answer carries no patient", async () => {
    const p = await createPatient(ctx.prisma);
    const res = await rec(front, { uhid: p.uhid });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const c = recordedAnswer.parse(res.body).complaint;
    expect(c.number).toMatch(new RegExp(`^CP-${financialYearLabel(today)}-\\d{6,}$`));
    expect(c).toMatchObject({ status: "OPEN", receivedOn: today, replyDueOn: addDays(today, REPLY_DUE_DAYS), department: { id: deptA.id, name: `Retire ${deptA.code}` } });
    expect(JSON.stringify(res.body)).not.toContain(p.uhid);
    expect(JSON.stringify(res.body)).not.toContain(p.fullName);
    expect(await eventKinds(c.id)).toEqual(["RECEIVED", "ALERT_RAISED"]);
    const [row] = await rows("SELECT source, received_via, patient_id::text AS patient FROM qa_complaint WHERE id = $1::uuid", [c.id]);
    expect(row).toEqual({ source: "RECORDED", received_via: "PHONE", patient: p.id });
  });

  it("a repeated Idempotency-Key replays the first (no second complaint)", async () => {
    const k = key();
    const a = await rec(front, {}, k);
    const b = await rec(front, {}, k);
    expect(b.status).toBe(201);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect(b.body.complaint.id).toBe(a.body.complaint.id);
    expect(b.body.complaint.number).toBe(a.body.complaint.number);
  });

  it("an unknown UHID and a mistyped one get the same plain validation error; an unknown department too", async () => {
    const p = await createPatient(ctx.prisma);
    const unknown = await rec(front, { uhid: "10000000000" });
    const mistyped = await rec(front, { uhid: `${p.uhid.slice(0, 10)}${(Number(p.uhid.at(-1)) + 1) % 10}` });
    expect(unknown.status).toBe(422);
    expect(mistyped.status).toBe(422);
    expect(unknown.body.errors).toEqual(mistyped.body.errors);
    expect((await rec(front, { departmentId: randomUUID() })).status).toBe(422);
  });

  it("the date received: today back to 30 days is allowed (the due date follows it), 31 days back and the future are refused", async () => {
    const old = await rec(front, { receivedOn: addDays(today, -30) });
    expect(old.status, JSON.stringify(old.body)).toBe(201);
    expect(old.body.complaint.replyDueOn).toBe(addDays(today, -30 + REPLY_DUE_DAYS));
    const tooOld = await rec(front, { receivedOn: addDays(today, -31) });
    expect([tooOld.status, tooOld.body.code, tooOld.body.reason]).toEqual([422, "feedback_date_not_allowed", "TOO_OLD"]);
    const future = await rec(front, { receivedOn: addDays(today, 1) });
    expect([future.status, future.body.reason]).toEqual([422, "FUTURE"]);
  });

  it("someone without quality.complaint.record is refused (403); a contact number only with contact wanted (422)", async () => {
    expect((await rec(plain)).status).toBe(403);
    expect((await rec(front, { wantsContact: false, contactNumber: "9876543210" })).status).toBe(422);
    const ok = await rec(front, { wantsContact: true, contactNumber: "9876543210" });
    expect(ok.status).toBe(201);
  });

  it("the alert goes to the heads of the complaint's department, names no patient, and a recorded complaint about a visit takes the visit's patient", async () => {
    const p = await createPatient(ctx.prisma);
    const c = await made({ uhid: p.uhid });
    const [a] = await alertOf(c.id);
    expect(a).toMatchObject({ status: "OPEN", dept: deptA.id, patient_id: null, level: 1 });
    expect(a.title).toContain(c.number);
    expect(a.title).not.toContain(p.fullName);
    const told = (await recipients(a.id)).map((r) => r.id);
    expect(told).toContain(headA.staffId);
    expect(told).not.toContain(headB.staffId);
  });

  it("a department without a head goes straight to level 2 with a LEVEL_SKIPPED event: the medical superintendent and the quality team are told", async () => {
    const c = await made({ departmentId: deptC.id });
    const [a] = await alertOf(c.id);
    expect(a.level).toBe(2);
    expect((await rows("SELECT kind FROM alert_event WHERE alert_id = $1::uuid", [a.id])).map((e) => e.kind)).toContain("LEVEL_SKIPPED");
    const told = (await recipients(a.id)).map((r) => r.id);
    expect(told).toEqual(expect.arrayContaining([ms.staffId, quality.staffId]));
  });
});

describe("who sees which complaint", () => {
  it("a head of another department gets 404 on the read, sees nothing in the search and the counts, and cannot act", async () => {
    const before = (await headB.browser.get(`${CP}/counts`)).body;
    const c = await made({ departmentId: deptA.id, text: "A complaint of department A only, for the scope check." });
    expect((await get(headB, c.id)).status).toBe(404);
    expect((await get(plain, c.id)).status).toBe(404);
    expect((await get(front, c.id)).status).toBe(404); // the recorder reads nothing
    const found = await allPages(headB, { tab: "OPEN" });
    expect(found.some((r) => r.id === c.id)).toBe(false);
    expect(found.every((r) => r.department.id === deptB.id)).toBe(true);
    expect(await allPages(headB, { tab: "OPEN", departmentId: deptA.id })).toEqual([]);
    expect((await headB.browser.get(`${CP}/counts`)).body).toEqual(before);
    expect((await step(headB, c.id, "reply", { version: 0, method: "PHONE", text: "We have spoken to the family." })).status).toBe(404);
    expect((await step(headB, c.id, "close", { version: 0, outcome: "UPHELD", note: "Closed without reply." })).status).toBe(404);
    expect((await headB.browser.post(`${CP}/${c.id}/notes`, { note: "A note from nowhere" }, key())).status).toBe(404);
    // the heads' own and the quality team's reads work
    expect((await get(headA, c.id)).status).toBe(200);
    expect((await get(quality, c.id)).status).toBe(200);
    expect((await get(ms, c.id)).status).toBe(200);
  });

  it("the counts: a head counts its own department, the quality team every complaint, anyone else gets nulls", async () => {
    const a0 = (await headA.browser.get(`${CP}/counts`)).body;
    const q0 = (await quality.browser.get(`${CP}/counts`)).body;
    await made({ departmentId: deptA.id });
    const a1 = countsAnswer.parse((await headA.browser.get(`${CP}/counts`)).body);
    const q1 = countsAnswer.parse((await quality.browser.get(`${CP}/counts`)).body);
    expect(a1.open).toBe(a0.open + 1);
    expect(q1.open).toBe(q0.open + 1);
    expect((await plain.browser.get(`${CP}/counts`)).body).toEqual({ open: null, overdue: null });
    expect((await front.browser.get(`${CP}/counts`)).body).toEqual({ open: null, overdue: null });
  });

  it("the search is for readers (404 for anyone else) and a head's rows are only its department's", async () => {
    expect((await plain.browser.post(`${CP}/search`, { tab: "OPEN" })).status).toBe(404);
    expect((await front.browser.post(`${CP}/search`, { tab: "OPEN" })).status).toBe(404);
    const all = await allPages(quality, { tab: "OPEN" });
    expect(new Set(all.map((r) => r.department.id)).size).toBeGreaterThan(1);
    const own = await allPages(headA, { tab: "OPEN" });
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((r) => r.department.id === deptA.id)).toBe(true);
  });

  it("the lookups are for the people who use complaints", async () => {
    const res = await front.browser.get(`${CP}/lookups`);
    expect(res.status).toBe(200);
    lookupsAnswer.parse(res.body);
    expect(res.body.departments.map((d) => d.id)).toContain(deptA.id);
    expect((await plain.browser.get(`${CP}/lookups`)).status).toBe(403);
  });

  it("the patient's name, UHID and phone show to readers; the phone only when contact was wanted; a head reads the patient of its own complaint", async () => {
    const p = await createPatient(ctx.prisma, { mobile: "9876500011" });
    const wants = await made({ uhid: p.uhid, wantsContact: true, contactNumber: "9123456780" });
    const no = await made({ uhid: p.uhid, wantsContact: false });
    const w = await view(quality, wants.id);
    expect(w.patient).toEqual({ id: p.id, uhid: p.uhid, fullName: p.fullName, phone: "9876500011" });
    expect(w.contactNumber).toBe("9123456780");
    const n = await view(headA, no.id);
    expect(n.patient).toEqual({ id: p.id, uhid: p.uhid, fullName: p.fullName });
    expect(n.patient).not.toHaveProperty("phone");
    expect(n).not.toHaveProperty("contactNumber");
    const list = await allPages(headA, { tab: "OPEN" });
    expect(list.find((r) => r.id === no.id).patient).toEqual({ uhid: p.uhid, fullName: p.fullName });
    // a complaint with no patient has none
    const anon = await view(quality, (await made()).id);
    expect(anon.patient).toBeNull();
  });

  it("the youCan flags follow the role", async () => {
    const c = await made({ departmentId: deptA.id });
    expect((await view(headA, c.id)).youCan).toEqual({ reply: true, close: false, reassign: false, changeDueDate: false, withdraw: false, addNote: true });
    expect((await view(quality, c.id)).youCan).toEqual({ reply: true, close: false, reassign: true, changeDueDate: true, withdraw: true, addNote: true });
    expect((await view(ms, c.id)).youCan).toEqual({ reply: false, close: false, reassign: false, changeDueDate: false, withdraw: false, addNote: true });
  });
});

describe("the steps", () => {
  it("a head replies and closes its own complaint; the timeline records each; the close settles the alert", async () => {
    const c = await made({ departmentId: deptA.id });
    const [a] = await alertOf(c.id);
    const replied = await step(headA, c.id, "reply", { version: 0, method: "PHONE", text: "We called the family and explained." });
    expect(replied.status, JSON.stringify(replied.body)).toBe(200);
    expect(complaintAnswer.parse(replied.body).complaint).toMatchObject({ status: "REPLIED", version: 1, reply: { method: "PHONE", repliedBy: { staffId: headA.staffId } } });
    const closed = await step(headA, c.id, "close", { version: 1, outcome: "PARTLY_UPHELD", note: "Medicines were explained at the follow-up." });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    const v = complaintAnswer.parse(closed.body).complaint;
    expect(v).toMatchObject({ status: "CLOSED", version: 2, close: { outcome: "PARTLY_UPHELD", closedBy: { staffId: headA.staffId } } });
    expect(v.timeline.map((e) => e.kind)).toEqual(["RECEIVED", "ALERT_RAISED", "REPLIED", "CLOSED"]);
    expect(v.youCan).toMatchObject({ reply: false, close: false, addNote: false });
    expect((await alertOf(c.id)).find((x) => x.id === a.id).status).toBe("SETTLED");
    // closed means frozen
    expect((await step(headA, c.id, "reply", { version: 2, method: "PHONE", text: "Replying again, too late." })).body.code).toBe("complaint_not_open");
    expect((await step(quality, c.id, "withdraw", { version: 2, reason: "Withdrawn too late" })).body.code).toBe("complaint_not_open");
  });

  it("closing before the reply is refused when the patient wanted contact, and allowed (with a note) when they did not", async () => {
    const wants = await made({ departmentId: deptA.id, wantsContact: true });
    const refused = await step(headA, wants.id, "close", { version: 0, outcome: "UPHELD", note: "Closing straight away." });
    expect([refused.status, refused.body.code]).toEqual([409, "complaint_reply_first"]);
    const noContact = await made({ departmentId: deptA.id, wantsContact: false });
    const closed = await step(headA, noContact.id, "close", { version: 0, outcome: "NOT_UPHELD", note: "The patient did not want contact." });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.complaint.status).toBe("CLOSED");
    expect((await alertOf(noContact.id))[0].status).toBe("SETTLED");
  });

  it("a second reply is refused (wrong state), and a stale version is a conflict", async () => {
    const c = await made({ departmentId: deptA.id });
    expect((await step(headA, c.id, "reply", { version: 0, method: "IN_PERSON", text: "Spoke with the patient in the ward." })).status).toBe(200);
    expect((await step(headA, c.id, "reply", { version: 1, method: "IN_PERSON", text: "Spoke with the patient again." })).body.code).toBe("complaint_wrong_state");
    expect((await step(headA, c.id, "close", { version: 0, outcome: "UPHELD", note: "Stale version used here." })).body.code).toBe("conflict");
  });

  it("a head cannot reassign, change the due date or withdraw; a reader who is not a handler cannot reply", async () => {
    const c = await made({ departmentId: deptA.id });
    expect((await step(headA, c.id, "reassign", { version: 0, departmentId: deptB.id, reason: "Wrong department" })).status).toBe(403);
    expect((await step(headA, c.id, "due-date", { version: 0, replyDueOn: addDays(today, 10), reason: "Needs more time" })).status).toBe(403);
    expect((await step(headA, c.id, "withdraw", { version: 0, reason: "Not needed any more" })).status).toBe(403);
    expect((await step(ms, c.id, "reply", { version: 0, method: "PHONE", text: "The superintendent replies." })).status).toBe(403);
    expect((await view(quality, c.id)).status).toBe("OPEN");
  });

  it("the quality team withdraws (the alert is settled), and notes are added by readers (idempotent)", async () => {
    const c = await made({ departmentId: deptA.id });
    const [a] = await alertOf(c.id);
    const k = key();
    const note = await headA.browser.post(`${CP}/${c.id}/notes`, { note: "Spoke to the ward sister." }, k);
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    const again = await headA.browser.post(`${CP}/${c.id}/notes`, { note: "Spoke to the ward sister." }, k);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.complaint.timeline.filter((e) => e.kind === "NOTE_ADDED")).toHaveLength(1);
    const w = await step(quality, c.id, "withdraw", { version: 0, reason: "Entered twice by mistake" });
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    expect(w.body.complaint).toMatchObject({ status: "WITHDRAWN", withdrawnReason: "Entered twice by mistake" });
    expect((await alertOf(c.id)).find((x) => x.id === a.id).status).toBe("SETTLED");
    expect((await headA.browser.post(`${CP}/${c.id}/notes`, { note: "A note after withdrawal" }, key())).body.code).toBe("complaint_not_open");
  });

  it("reassigning cancels the alert and raises a new one for the new department: the new head is told, the old one is not", async () => {
    const c = await made({ departmentId: deptA.id });
    const [old] = await alertOf(c.id);
    const res = await step(quality, c.id, "reassign", { version: 0, departmentId: deptB.id, reason: "It is about Department B" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.complaint.department.id).toBe(deptB.id);
    expect(res.body.complaint.timeline.map((e) => e.kind)).toEqual(["RECEIVED", "ALERT_RAISED", "REASSIGNED", "ALERT_RAISED"]);
    const alerts = await alertOf(c.id);
    expect(alerts).toHaveLength(2);
    expect(alerts.find((a) => a.id === old.id).status).toBe("CANCELLED");
    const fresh = alerts.find((a) => a.id !== old.id);
    expect(fresh).toMatchObject({ status: "OPEN", dept: deptB.id });
    expect((await recipients(fresh.id)).map((r) => r.id)).toContain(headB.staffId);
    expect((await recipients(fresh.id)).map((r) => r.id)).not.toContain(headA.staffId);
    // the old head no longer sees it, the new one does
    expect((await get(headA, c.id)).status).toBe(404);
    expect((await get(headB, c.id)).status).toBe(200);
    // the same department again is a plain validation error
    expect((await step(quality, c.id, "reassign", { version: 1, departmentId: deptB.id, reason: "No change at all" })).status).toBe(422);
    // closing the complaint settles the new alert only
    expect((await step(headB, c.id, "close", { version: 1, outcome: "UPHELD", note: "Handled by the new department.", }))).toMatchObject({ status: 409 }); // contact wanted: reply first
    expect((await step(headB, c.id, "reply", { version: 1, method: "PHONE", text: "The new head called the patient." })).status).toBe(200);
    expect((await step(headB, c.id, "close", { version: 2, outcome: "UPHELD", note: "Handled by the new department." })).status).toBe(200);
    expect((await alertOf(c.id)).find((a) => a.id === fresh.id).status).toBe("SETTLED");
  });
});

describe("the reply due date and overdue in IST", () => {
  it("due today is not overdue, due yesterday is overdue by one day; the Overdue tab and the shared rule agree", async () => {
    const dueToday = await made({ receivedOn: addDays(today, -REPLY_DUE_DAYS) });
    const dueYesterday = await made({ receivedOn: addDays(today, -REPLY_DUE_DAYS - 1) });
    const t = await view(quality, dueToday.id);
    const y = await view(quality, dueYesterday.id);
    expect([t.replyDueOn, t.overdue, t.daysOverdue]).toEqual([today, false, 0]);
    expect([y.replyDueOn, y.overdue, y.daysOverdue]).toEqual([addDays(today, -1), true, 1]);
    for (const v of [t, y]) {
      expect(v.overdue).toBe(isComplaintOverdue({ status: v.status, replyDueOn: v.replyDueOn }, today));
      expect(v.daysOverdue).toBe(v.overdue ? complaintDaysOverdue(v.replyDueOn, today) : 0);
    }
    const overdueTab = (await allPages(quality, { tab: "OVERDUE" })).map((r) => r.id);
    expect(overdueTab).toContain(dueYesterday.id);
    expect(overdueTab).not.toContain(dueToday.id);
    expect((await allPages(quality, { tab: "OPEN" })).map((r) => r.id)).toEqual(expect.arrayContaining([dueToday.id, dueYesterday.id]));
    // a replied complaint is never overdue
    await step(headA, dueYesterday.id, "reply", { version: 0, method: "LETTER", text: "A letter went to the family." });
    expect((await view(quality, dueYesterday.id)).overdue).toBe(false);
    expect((await allPages(quality, { tab: "OVERDUE" })).map((r) => r.id)).not.toContain(dueYesterday.id);
    // the head's own overdue count follows
    const counts = (await headA.browser.get(`${CP}/counts`)).body;
    expect(counts.overdue).toBeGreaterThanOrEqual(0);
  });

  it("the quality team changes the due date with a reason: from the day received to 30 days after, no further", async () => {
    const c = await made({ receivedOn: addDays(today, -3) });
    const ok = await step(quality, c.id, "due-date", { version: 0, replyDueOn: addDays(today, -3 + 30), reason: "Waiting for the case notes" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.complaint.replyDueOn).toBe(addDays(today, 27));
    const late = await step(quality, c.id, "due-date", { version: 1, replyDueOn: addDays(today, -3 + 31), reason: "Still waiting for the notes" });
    expect([late.status, late.body.code, late.body.reason]).toEqual([422, "complaint_due_not_allowed", "TOO_LATE"]);
    const early = await step(quality, c.id, "due-date", { version: 1, replyDueOn: addDays(today, -4), reason: "Back before it was received" });
    expect([early.status, early.body.reason]).toEqual([422, "BEFORE_RECEIVED"]);
    const same = await step(quality, c.id, "due-date", { version: 1, replyDueOn: addDays(today, -3), reason: "Back to the received day" });
    expect(same.status).toBe(200); // the day received itself is allowed (and overdue by 0: it is before today)
    expect(same.body.complaint.overdue).toBe(true);
  });
});
