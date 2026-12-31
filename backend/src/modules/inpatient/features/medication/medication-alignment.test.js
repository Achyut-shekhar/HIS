// Alignment fixes of the medication loop (slice 20): F2 a pharmacy row with an allergy match names the substance, F5 a dose entered in error stays on
// the tab (struck through, the slot is due again), F9 the tab leaves out the slots the ward lists leave out (before the order was verified).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, ownerClient, resetRateLimits } from "#test/helpers.js";
import { IP, careWorld, key, reviewAdmission, wardPatient } from "#test/ward-care-fixtures.js";
import { P, pharmacyWorld, receiptLine, stockUp } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let pw;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  pw = await pharmacyWorld(ctx);
  await stockUp(pw, [receiptLine(pw, "CET-10", `A${randomUUID().slice(0, 7).toUpperCase()}`, { quantity: 1000 }), receiptLine(pw, "PARA-500", `B${randomUUID().slice(0, 7).toUpperCase()}`, { quantity: 1000 })]);
}, 240_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const body = (code, over = {}) => ({ itemId: pw.item[code], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: true, indication: null, minIntervalHours: null, instructions: null, ...over });
const orderOf = async (admission, b) => {
  const placed = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, b, key());
  expect(placed.status, JSON.stringify(placed.body)).toBe(201);
  return placed.body.order;
};
const verify = async (order) => expect((await pw.pharmacist.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key())).status).toBe(200);
const tab = async (admission, orderId) => (await w.doctor.browser.get(`${IP}/admissions/${admission.id}/medications`)).body.orders.find((o) => o.id === orderId);

describe("F2: an allergy match names its substance on the pharmacy's screens", () => {
  it("the pharmacist's order row and the ward dispensing detail carry the matched substance", async () => {
    const { admission, patient } = await wardPatient(ctx, w, { review: false });
    expect((await w.doctor.browser.post(`/api/v1/patients/${patient.id}/allergies`, { substance: "Paracetamol", reaction: "Rash", severity: "MODERATE" }, key())).status).toBe(201);
    await reviewAdmission(w.doctor.browser, admission);
    const order = await orderOf(admission, { ...body("PARA-500"), allergyOverrideReason: "Tolerated before; senior agrees" });
    const list = await pw.pharmacist.browser.get(`${P}/medication-orders?tab=verify`);
    expect(list.status).toBe(200);
    const row = list.body.rows.find((r) => r.order.id === order.id);
    expect(row.order.checks.allergy).toMatchObject({ result: "MATCH", substances: ["Paracetamol"] });
    await verify(order);
    const detail = await pw.pharmacist.browser.get(`${P}/ward-dispensing/${admission.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.orders.find((o) => o.order.id === order.id).order.checks.allergy.substances).toEqual(["Paracetamol"]);
  });
});

describe("F5: a dose entered in error stays on the tab", () => {
  it("is returned struck through (status ENTERED_IN_ERROR) and the slot is due again", async () => {
    const { admission } = await wardPatient(ctx, w);
    const order = await orderOf(admission, body("CET-10"));
    await verify(order);
    const d = await pw.pharmacist.browser.post(`${P}/ward-dispenses`, { admissionId: admission.id, lines: [{ orderId: order.id, quantity: 6, batchId: null }] }, key());
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const given = await w.nurseA.browser.post(
      `${IP}/medication-orders/${order.id}/administrations`,
      { outcome: "GIVEN", scheduledFor: order.startAt, administeredAt: null, wristbandCode: admission.patient.uhid, labelCode: d.body.dispense.lines[0].labelCode },
      key(),
    );
    expect(given.status, JSON.stringify(given.body)).toBe(201);
    const rec = given.body.administration;
    expect((await tab(admission, order.id)).slots.find((s) => s.scheduledFor === order.startAt)).toMatchObject({ state: "GIVEN", record: { id: rec.id, status: "ACTIVE" } });
    const err = await w.nurseA.browser.post(`${IP}/medication-administrations/${rec.id}/entered-in-error`, { version: rec.version, reason: "Charted on the wrong patient" });
    expect(err.status, JSON.stringify(err.body)).toBe(200);
    const slot = (await tab(admission, order.id)).slots.find((s) => s.scheduledFor === order.startAt);
    expect(slot.record).toMatchObject({ id: rec.id, status: "ENTERED_IN_ERROR", enteredInError: { reason: "Charted on the wrong patient" } });
    expect(["DUE", "OVERDUE"]).toContain(slot.state);
  });
});

describe("F9: the tab and the ward lists agree on slots before verification", () => {
  it("a slot whose window ended before the pharmacy verified the order is on neither", async () => {
    const { admission } = await wardPatient(ctx, w);
    const order = await orderOf(admission, body("CET-10", { firstDoseNow: false })); // a first dose now is never dropped (MLV-5)
    await verify(order);
    // The order started five hours ago and was verified just now: its first dose time (and its window) is long gone before verification.
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
      await c.query("ALTER TABLE ip_med_order DISABLE TRIGGER ip_med_order_guard");
      await c.query("UPDATE ip_med_order SET start_at = now() - interval '5 hours', verified_at = now() WHERE id = $1", [order.id]);
      await c.query("ALTER TABLE ip_med_order ENABLE TRIGGER ip_med_order_guard");
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      await c.end();
    }
    const view = await tab(admission, order.id);
    const startedAt = Date.now() - 5 * 3600_000;
    expect(view.slots.every((s) => Date.parse(s.scheduledFor) + 3600_000 >= Date.now() - 1000 || Date.parse(s.scheduledFor) > startedAt + 1000)).toBe(true);
    expect(view.slots.some((s) => s.scheduledFor === order.startAt)).toBe(false);
    const missed = await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/missed-doses`);
    if (missed.status === 200) expect(JSON.stringify(missed.body)).not.toContain(order.id);
  });
});
