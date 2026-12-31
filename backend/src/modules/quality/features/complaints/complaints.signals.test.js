// The red-flag signal quality.complaint_overdue (slice 36, E2): an OPEN complaint counts only when its reply due date plus the threshold is before today (exactly at the edge it does not), a replied
// or closed one never counts, the item owner is the head of the department, and no patient name, UHID or complaint text leaves. `today` is passed to evaluate; complaints are made through the API.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { itemsProblem } from "@his/shared/red-flag-rules";
import { createDepartment, createTestContext, loginAs } from "#test/helpers.js";
import { createPatient } from "#test/opd-fixtures.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { createQualityModule } from "../../index.js";

const CP = "/api/v1/quality/complaints";
const key = () => ({ "Idempotency-Key": randomUUID() });
const SIGNAL = createQualityModule().signals.find((s) => s.code === "quality.complaint_overdue");
const TEXT = "The doctor did not explain the medicines to us at the Zebra clinic.";
let ctx;
let deptA;
let deptNoHead;
let headA;
let front;
let patient;
let due; // the reply due date of every complaint recorded today

const run = (over = {}) => SIGNAL.evaluate(ctx.prisma, { today: due, now: new Date(), threshold: 0, ...over });
async function made(departmentId, over = {}) {
  const res = await front.browser.post(CP, { departmentId, category: "DOCTOR", receivedVia: "PHONE", text: TEXT, wantsContact: true, ...over }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.complaint;
}

beforeAll(async () => {
  ctx = await createTestContext();
  [deptA, deptNoHead] = [await createDepartment(ctx.prisma), await createDepartment(ctx.prisma)];
  headA = await loginAs(ctx, { roles: ["head_of_department"], departmentId: deptA.id });
  headA.staffId = await staffIdOf(headA.user.id);
  front = await loginAs(ctx, { roles: ["front_office"] });
  patient = await createPatient(ctx.prisma);
  const c = await made(deptA.id);
  due = c.replyDueOn;
}, 300_000);
afterAll(async () => {
  await ctx?.close();
});

describe("quality.complaint_overdue", () => {
  it("is registered with the catalogue's code", () => {
    expect(SIGNAL.code).toBe("quality.complaint_overdue");
  });

  it("fires only when the due date plus the threshold is before today, with the head of the department as the owner", async () => {
    const c = await made(deptA.id, { uhid: patient.uhid });
    const find = async (over) => (await run(over)).items.find((i) => i.ref === c.number);
    expect(await find({ threshold: 2, today: addDays(c.replyDueOn, 2) })).toBeUndefined();
    const hit = await find({ threshold: 2, today: addDays(c.replyDueOn, 3) });
    expect(hit).toMatchObject({ ref: c.number, ownerStaffId: headA.staffId, since: c.replyDueOn, linkKey: "complaint", linkId: c.id });
    expect(hit.label).toBe(`Reply 3 days overdue, ${c.department.name}`);
    expect(await find({ threshold: 0, today: c.replyDueOn })).toBeUndefined(); // due today is not overdue
    expect(await find({ threshold: 0, today: addDays(c.replyDueOn, 1) })).toBeDefined();
  });

  it("has no item owner when the department has no head, and does not count a replied or closed complaint", async () => {
    const orphan = await made(deptNoHead.id);
    const replied = await made(deptA.id);
    const closed = await made(deptA.id, { wantsContact: false });
    const r = await headA.browser.post(`${CP}/${replied.id}/reply`, { version: 0, method: "PHONE", text: "We called the family and explained." });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const c = await headA.browser.post(`${CP}/${closed.id}/close`, { version: 0, outcome: "UPHELD", note: "Closed: the patient wanted no contact." });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const out = await run({ today: addDays(due, 5) });
    expect(out.items.find((i) => i.ref === orphan.number)).toMatchObject({ ownerStaffId: null });
    expect(out.items.map((i) => i.ref)).not.toContain(replied.number);
    expect(out.items.map((i) => i.ref)).not.toContain(closed.number);
  });

  it("is valid by itemsProblem, longest overdue first, and carries no patient name, UHID or complaint text", async () => {
    await made(deptA.id, { uhid: patient.uhid });
    const out = await run({ today: addDays(due, 5) });
    expect(itemsProblem(out.items)).toBeNull();
    const nums = out.items.map((i) => i.since);
    expect([...nums].sort()).toEqual(nums);
    const text = JSON.stringify(out);
    for (const secret of [patient.uhid, patient.fullName, "Zebra"]) expect(text).not.toContain(secret);
    for (const it of out.items) expect(Object.keys(it).sort()).toEqual(["label", "linkId", "linkKey", "ownerStaffId", "ref", "since"]);
  });

  it("keeps the full count and cuts the items at 50 (a fake handle with 60 late complaints)", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ id: randomUUID(), number: `CP-X-${String(i).padStart(6, "0")}`, department: "Test", replyDueOn: addDays("2026-01-01", i % 5), headId: null }));
    const out = await SIGNAL.evaluate({ $queryRaw: async () => rows }, { today: "2026-06-01", now: new Date(), threshold: 0 });
    expect(out.count).toBe(60);
    expect(out.items).toHaveLength(50);
    expect(itemsProblem(out.items)).toBeNull();
  });
});
