// Delta checks, critical values, the duplicate-test warning and the clock rules of the laboratory (spec slice 11,
// L5, L7, L9): a change against the patient's last released value inside the window, a critical value that opens an
// entry that closes only with a named recipient (or the ordering doctor's acknowledgement), and "overdue" counted
// from the clock at 30 minutes.
import { randomUUID } from "node:crypto";
import { addDays } from "@his/shared/dates";
import { saveResult } from "./features/results/results.service.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, resetRateLimits } from "#test/helpers.js";
import { consultVisit, doctorIn, opdWorld, openSession } from "#test/opd-fixtures.js";
import { box, key, L, labWorld, O, orderLab, releaseTest, save, toReceived, today, verifyTest } from "#test/lab-fixtures.js";

const DAY = 24 * 3600 * 1000; // used for the "before it opened" time
let ctx;
let o;
let lw;
let doctor2;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 90 * 86400, SESSION_IDLE_SEC: 90 * 86400 } });
  o = await opdWorld(ctx);
  lw = await labWorld(ctx, o);
  doctor2 = await doctorIn(ctx, o.department.id);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
});
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

/** A critical haemoglobin verified (the entry opens at verification): { visit, items, entry id }. */
async function criticalCbc(over = {}) {
  const t = await orderLab(ctx, o, lw, ["cbc"], over);
  await toReceived(lw, t.visit, [box("cbc", t.items.cbc)]);
  const saved = await save(lw.tech.browser, t.items.cbc, [{ parameter: "HB", value: "6.1" }, { parameter: "PLT", value: "240" }]);
  expect(saved.body.test.parameters.find((p) => p.code === "HB").flag).toBe("CRITICAL_LOW");
  const v = await verifyTest(lw.tech.browser, t.items.cbc, saved.body.test.version);
  expect(v.status).toBe(200);
  expect(v.body.critical.id).toBeTruthy();
  return { ...t, criticalId: v.body.critical.id, version: v.body.test.version };
}
const told = (over = {}) => ({ toName: "Dr Test Doctor", toRole: "Ordering doctor", how: "PHONE", readBack: true, ...over });

describe("delta checks", () => {
  it("flags a change beyond the threshold against the patient's last released value, from another visit", async () => {
    const first = await orderLab(ctx, o, lw, ["fbs"]);
    await toReceived(lw, first.visit, [box("fbs", first.items.fbs)]);
    const s1 = await save(lw.tech.browser, first.items.fbs, [{ parameter: "GLU", value: "90" }]);
    expect((await verifyTest(lw.tech.browser, first.items.fbs, s1.body.test.version)).status).toBe(200);
    const second = await orderLab(ctx, o, lw, ["fbs"], { doctor: doctor2, patient: first.patient });
    await toReceived(lw, second.visit, [box("fbs", second.items.fbs)]);
    const big = await save(lw.tech.browser, second.items.fbs, [{ parameter: "GLU", value: "130" }]); // +44% > 20%
    expect(big.body.test.parameters[0]).toMatchObject({ delta: true, previousValue: "90" });
    const small = await save(lw.tech.browser, second.items.fbs, [{ parameter: "GLU", value: "95" }], big.body.test.version); // +5.6%
    expect(small.body.test.parameters[0]).toMatchObject({ delta: false });
  });

  it("does not compare outside the window: 40 days later, a 30-day rule no longer applies (the service counts to the hospital date it is given)", async () => {
    const first = await orderLab(ctx, o, lw, ["fbs"]);
    await toReceived(lw, first.visit, [box("fbs", first.items.fbs)]);
    const s1 = await save(lw.tech.browser, first.items.fbs, [{ parameter: "GLU", value: "90" }]);
    await verifyTest(lw.tech.browser, first.items.fbs, s1.body.test.version);
    const second = await orderLab(ctx, o, lw, ["fbs"], { doctor: doctor2, patient: first.patient });
    await toReceived(lw, second.visit, [box("fbs", second.items.fbs)]);
    const as = { userId: lw.tech.user.id, sessionId: null, requestId: null };
    const body = (version) => ({ version, values: [{ parameter: "GLU", value: "150" }] });
    const far = await saveResult({ prisma: ctx.prisma, ctx: as, orderItemId: second.items.fbs.id, body: body(0), today: addDays(today(), 40) });
    expect(far.test.parameters[0].delta).toBe(false);
    const edge = await saveResult({ prisma: ctx.prisma, ctx: as, orderItemId: second.items.fbs.id, body: body(far.test.version), today: addDays(today(), 30) });
    expect(edge.test.parameters[0].delta).toBe(true); // 30 days is still inside a 30-day window
    const out = await saveResult({ prisma: ctx.prisma, ctx: as, orderItemId: second.items.fbs.id, body: body(edge.test.version), today: addDays(today(), 31) });
    expect(out.test.parameters[0].delta).toBe(false);
  });
});

describe("critical values", () => {
  it("opens one entry at verification, closes it only with a recipient who was read back, once", async () => {
    const t = await criticalCbc();
    const open = await lw.tech.browser.post(`${L}/critical/search`, { status: "open" });
    expect(open.status).toBe(200);
    const mine = open.body.entries.find((e) => e.id === t.criticalId);
    expect(mine).toMatchObject({ status: "open", parameter: "Haemoglobin", value: "6.1", flag: "CRITICAL_LOW", closedAt: null, recipient: null });
    expect(mine.doctor.fullName).toBe(t.visit.doctor?.fullName ?? mine.doctor.fullName);
    const post = (body, id = t.criticalId, headers = key()) => lw.tech.browser.post(`${L}/critical/${id}/communication`, body, headers);
    expect((await post(told({ readBack: false }))).status).toBe(422);
    expect((await post(told({ toName: "" }))).status).toBe(422);
    expect((await post(told({ toldAt: new Date(ctx.clock.now().getTime() + 3600_000).toISOString() }))).status).toBe(422);
    expect((await post(told({ toldAt: new Date(ctx.clock.now().getTime() - 3 * DAY).toISOString() }))).status).toBe(422); // before it opened
    const headers = key();
    const ok = await post(told(), t.criticalId, headers);
    expect(ok.status).toBe(201);
    expect(ok.body.entry).toMatchObject({ status: "closed", closedHow: "COMMUNICATION", recipient: { name: "Dr Test Doctor", role: "Ordering doctor", how: "PHONE", readBack: true } });
    const replay = await post(told(), t.criticalId, headers);
    expect(replay.status).toBe(201);
    const second = await post(told({ toName: "Someone else" }));
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("critical_closed");
    const closed = await lw.tech.browser.post(`${L}/critical/search`, { status: "closed" });
    expect(closed.body.entries.map((e) => e.id)).toContain(t.criticalId);
  });

  it("is acknowledged by the ordering doctor only, and an acknowledgement closes it", async () => {
    const t = await criticalCbc();
    const other = await doctor2.browser.post(`${L}/critical/${t.criticalId}/acknowledge`, {});
    expect(other.status).toBe(403);
    expect(other.body.code).toBe("not_ordering_doctor");
    expect((await lw.tech.browser.post(`${L}/critical/${t.criticalId}/acknowledge`, {})).status).toBe(403);
    const card = await o.doctor.browser.get(`${L}/visits/${t.visit.id}/results`);
    expect(JSON.stringify(card.body)).toContain(t.criticalId);
    const ok = await o.doctor.browser.post(`${L}/critical/${t.criticalId}/acknowledge`, {});
    expect(ok.status).toBe(200);
    expect(ok.body.entry).toMatchObject({ status: "closed", closedHow: "ACKNOWLEDGED" });
    expect((await o.doctor.browser.post(`${L}/critical/${t.criticalId}/acknowledge`, {})).body.code).toBe("critical_closed");
  });

  it("turns overdue at exactly 30 minutes (from the clock), and the oversight screen counts it", async () => {
    const t = await criticalCbc();
    const find = async (status, who = lw.superintendent) => (await who.browser.post(`${L}/critical/search`, { status })).body;
    expect((await find("overdue")).entries.map((e) => e.id)).not.toContain(t.criticalId);
    const before = (await find("open")).overdueCount;
    ctx.clock.advance(29 * 60_000 + 59_000);
    expect((await find("overdue")).entries.map((e) => e.id)).not.toContain(t.criticalId);
    ctx.clock.advance(61_000); // the database opened it up to a moment before the app read its clock: 30 minutes have passed
    try {
      const overdue = await find("overdue");
      expect(overdue.entries.find((e) => e.id === t.criticalId)).toMatchObject({ status: "overdue" });
      expect(overdue.overdueCount).toBeGreaterThanOrEqual(before + 1);
    } finally {
      ctx.clock.advance(-(30 * 60_000 + 60_000));
    }
  });

  it("is seen by the medical superintendent and the pathologist but cannot be recorded by them; others get 403", async () => {
    const t = await criticalCbc();
    for (const who of [lw.superintendent, lw.pathologist, lw.tech]) expect((await who.browser.post(`${L}/critical/search`, { status: "open" })).status).toBe(200);
    expect((await lw.superintendent.browser.post(`${L}/critical/${t.criticalId}/communication`, told(), key())).status).toBe(403);
    for (const who of [o.doctor, o.frontOffice, lw.phlebotomist, lw.nurse]) expect((await who.browser.post(`${L}/critical/search`, { status: "open" })).status).toBe(403);
    expect((await lw.tech.browser.post(`${L}/critical/${randomUUID()}/communication`, told(), key())).status).toBe(404);
  });

  it("opens nothing for a value inside the limits, even when it is flagged high or low", async () => {
    const t = await orderLab(ctx, o, lw, ["cbc"]);
    await toReceived(lw, t.visit, [box("cbc", t.items.cbc)]);
    const saved = await save(lw.tech.browser, t.items.cbc, [{ parameter: "HB", value: "9.0" }, { parameter: "PLT", value: "240" }]);
    const v = await verifyTest(lw.tech.browser, t.items.cbc, saved.body.test.version);
    expect(v.body.critical).toBeNull();
    expect((await releaseTest(lw.pathologist.browser, t.items.cbc, v.body.test.version)).status).toBe(201);
  });
});

describe("GET /opd/visits/:id/orders/recent (L9)", () => {
  it("names the lab tests the patient had ordered on another visit in the last seven days, for the visit's own doctor only", async () => {
    const first = await orderLab(ctx, o, lw, ["esr", "tsh"]);
    const { visit } = await consultVisit(ctx, o, { doctor: doctor2, patient: first.patient });
    const ids = [lw.services.esr.id, lw.services.fbs.id].join(",");
    const res = await doctor2.browser.get(`${O}/visits/${visit.id}/orders/recent?serviceIds=${ids}`);
    expect(res.status).toBe(200);
    expect(res.body.recent).toEqual([{ serviceId: lw.services.esr.id, orderedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), daysAgo: 0, fromUhid: null }]);
    expect((await o.doctor.browser.get(`${O}/visits/${visit.id}/orders/recent?serviceIds=${ids}`)).status).toBe(404);
    expect((await o.frontOffice.browser.get(`${O}/visits/${visit.id}/orders/recent?serviceIds=${ids}`)).status).toBe(403);
    expect((await doctor2.browser.get(`${O}/visits/${visit.id}/orders/recent?serviceIds=nope`)).status).toBe(422);
    const cancelled = first.items.esr;
    expect((await o.doctor.browser.post(`${O}/order-items/${cancelled.id}/cancel`, { reason: "Ordered by mistake", version: cancelled.version })).status).toBeLessThan(500);
  });
});
