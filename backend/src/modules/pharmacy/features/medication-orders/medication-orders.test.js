// Pharmacist verification of inpatient medicine orders (slice 20, M5): the verify list, verify and reject with a version, the second check of a
// high-alert medicine through the approvals engine (maker is never the checker), a stop that makes the request stale, and two pharmacists at once.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { IP, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";

const PH = "/api/v1/pharmacy";
const APPROVALS = "/api/v1/approvals";
let ctx;
let w;
let item;
let ph1;
let ph2;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  await seedPharmacy(ctx.prisma);
  item = Object.fromEntries((await ownerExec("SELECT code, id::text AS id FROM drug_item")).rows.map((r) => [r.code, r.id]));
  ph1 = await loginAs(ctx, { roles: ["pharmacist"] });
  ph2 = await loginAs(ctx, { roles: ["pharmacist"] });
}, 240_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const body = (code, over = {}) => ({ itemId: item[code], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null, ...over });
const place = async (code, over = {}, who = w.doctor) => {
  const { admission } = await wardPatient(ctx, w);
  const res = await who.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, body(code, over), key());
  expect(res.status).toBe(201);
  return { admission, order: res.body.order };
};
const verify = (who, o, version = o.version) => who.browser.post(`${PH}/medication-orders/${o.id}/verify`, { version }, key());
const hashOf = async (id) => (await ph2.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (who, id) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });
const status = async (id) => (await ownerExec("SELECT status::text AS s FROM ip_med_order WHERE id = $1", [id])).rows[0].s;
const highAlertOrder = () => place("HEPARIN-5K", { dose: 5000, route: "SC", frequency: "OD" });

describe("verify and reject", () => {
  it("lists an order for the pharmacist and verifies a normal one in one step", async () => {
    const { order } = await place("PARA-500");
    const list = await ph1.browser.get(`${PH}/medication-orders?tab=verify`);
    expect(list.status).toBe(200);
    expect(list.body.rows.some((r) => r.order?.id === order.id || r.id === order.id)).toBe(true);
    const res = await verify(ph1, order);
    expect(res.status).toBe(200);
    expect(res.body.approvalId).toBeNull();
    expect(await status(order.id)).toBe("VERIFIED");
  });

  it("refuses a stale version, and a second verify of the same order", async () => {
    const { order } = await place("PARA-500");
    expect((await verify(ph1, order, 7)).status).toBe(409);
    expect((await verify(ph1, order)).status).toBe(200);
    const again = await verify(ph2, order);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("order_state_changed");
  });

  it("rejects with a reason; the doctor sees it REJECTED", async () => {
    const { admission, order } = await place("PARA-500");
    expect((await ph1.browser.post(`${PH}/medication-orders/${order.id}/reject`, { version: order.version, reason: "" }, key())).status).toBe(422);
    const res = await ph1.browser.post(`${PH}/medication-orders/${order.id}/reject`, { version: order.version, reason: "Dose looks wrong" }, key());
    expect(res.status).toBe(200);
    expect(await status(order.id)).toBe("REJECTED");
    const read = await w.doctor.browser.get(`${IP}/admissions/${admission.id}/medications`);
    expect(read.body.orders.find((o) => o.id === order.id).status).toBe("REJECTED");
  });

  it("is closed to a ward nurse, a cashier and a doctor, and two pharmacists at once give exactly one winner", async () => {
    const { order } = await place("PARA-500");
    for (const who of [w.nurseA, w.o.cashier, w.doctor]) {
      expect((await verify(who, order)).status).toBe(403);
      expect((await who.browser.get(`${PH}/medication-orders?tab=verify`)).status).toBe(403);
    }
    const out = await Promise.all([verify(ph1, order), verify(ph2, order)]);
    expect(out.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await status(order.id)).toBe("VERIFIED");
  });
});

describe("high-alert second check", () => {
  it("waits for a different pharmacist: the first verify opens a request, the maker cannot approve it, another pharmacist does", async () => {
    const { order } = await highAlertOrder();
    const first = await verify(ph1, order);
    expect(first.status).toBe(200);
    expect(first.body.approvalId).toBeTruthy();
    expect(await status(order.id)).toBe("AWAITING_SECOND_CHECK");
    const own = await ph1.browser.post(`${APPROVALS}/${first.body.approvalId}/approve`, { expectedPayloadHash: await hashOf(first.body.approvalId) });
    expect(own.status).toBe(403);
    expect(await status(order.id)).toBe("AWAITING_SECOND_CHECK");
    expect((await approve(ph2, first.body.approvalId)).status).toBe(200);
    expect(await status(order.id)).toBe("VERIFIED");
    const row = (await ownerExec("SELECT verified_by_staff_id <> second_checked_by_staff_id AS two FROM ip_med_order WHERE id = $1", [order.id])).rows[0];
    expect(row.two).toBe(true);
  });

  it("refuses verifying twice, and a reject of an order already waiting for its second check", async () => {
    const { order } = await highAlertOrder();
    const first = await verify(ph1, order);
    expect((await verify(ph2, order)).status).toBe(409);
    expect((await ph2.browser.post(`${PH}/medication-orders/${order.id}/reject`, { version: first.body.order.order.version, reason: "Not safe" }, key())).status).toBe(409);
  });

  it("goes back to REJECTED when the second pharmacist rejects the request", async () => {
    const { order } = await highAlertOrder();
    const first = await verify(ph1, order);
    const res = await ph2.browser.post(`${APPROVALS}/${first.body.approvalId}/reject`, { note: "Check the rate" });
    expect(res.status).toBe(200);
    expect(await status(order.id)).toBe("REJECTED");
  });

  it("is stale when the doctor stops the order meanwhile: the approval cannot be applied", async () => {
    const { order } = await highAlertOrder();
    const first = await verify(ph1, order);
    const stop = await w.doctor.browser.post(`${IP}/medication-orders/${order.id}/stop`, { version: first.body.order.order.version, reason: "Not needed" }, key());
    expect(stop.status).toBe(200);
    const res = await approve(ph2, first.body.approvalId);
    expect(res.status).toBe(409);
    expect(await status(order.id)).toBe("STOPPED");
  });

  it("the database refuses the same pharmacist as both checkers (HIS28)", async () => {
    const { order } = await highAlertOrder();
    await verify(ph1, order);
    const staff = (await ownerExec("SELECT staff_id::text AS s, id::text AS u FROM app_user WHERE id = $1", [ph1.user.id])).rows[0];
    const { Client } = await import("pg");
    const { testDb } = await import("#test/helpers.js");
    const c = new Client({ connectionString: testDb().appUrl });
    await c.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [staff.u]);
      let code = null;
      try {
        await c.query("UPDATE ip_med_order SET status = 'VERIFIED', second_checked_by_staff_id = $2, second_checked_at = now(), version = version + 1 WHERE id = $1", [order.id, staff.s]);
      } catch (e) {
        code = e.code;
      }
      expect(code).toBe("HIS28");
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      await c.end();
    }
  });
});
