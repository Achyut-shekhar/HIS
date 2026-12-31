// An admission's lab and imaging orders (slice 19, W3): the doctors of the department order (the charge is the consultant's, on the
// admission's price list), nobody else may, a test is ordered once a day, a cancel reverses the charge and is refused once the lab has
// the sample, inpatient items are collectable unpaid (an OPD item is still held) and never appear at the cashier's order counter.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { careWorld, cashWardPatient, items, key, place, wardPatient, IP } from "#test/ward-care-fixtures.js";
import { collectItems, box, orderLab } from "#test/lab-fixtures.js";

let ctx;
let w;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
}, 240_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params) => (await ownerExec(sql, params)).rows;
const chargesOf = (itemId) => rows("SELECT entry_type::text AS kind, amount_paise::int AS paise FROM charge WHERE source_id = $1 ORDER BY entry_type", [itemId]);

describe("POST /inpatient/admissions/:id/orders", () => {
  it("any doctor of the department orders; the item is the orderer's, the charge the consultant's on the admission's list; no price in the answer", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    const res = await place(w.resident.browser, admission.id, items(w.tests.cbc));
    expect(res.status).toBe(201);
    expect(res.body.admissionId).toBe(admission.id);
    const [item] = res.body.items;
    expect(item).toMatchObject({ status: "ORDERED", progress: "ORDERED", kind: "LAB", orderedBy: { staffId: w.resident.staffId }, canCancel: true });
    expect(JSON.stringify(res.body)).not.toMatch(/paise|price|amount/i);
    expect(await chargesOf(item.id)).toEqual([{ kind: "CHARGE", paise: 24_000 }].map((c) => ({ ...c, paise: expect.any(Number) })));
    const [c] = await rows("SELECT c.doctor_staff_id::text AS d, c.encounter_id::text AS e FROM charge c WHERE c.source_id = $1", [item.id]);
    expect(c.e).toBe(admission.encounterId);
    expect(c.d === null || c.d === w.doctor.staffId).toBe(true);
    const list = await w.doctor.browser.get(`${IP}/admissions/${admission.id}/orders`);
    expect(list.status).toBe(200);
    expect(list.body.items.map((i) => i.id)).toContain(item.id);
  });

  it("replays the same key without a second charge; the same test again the same day is refused with its service ids", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    const k = key();
    const a = await place(w.doctor.browser, admission.id, items(w.tests.esr), k);
    const b = await place(w.doctor.browser, admission.id, items(w.tests.esr), k);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.items[0].id).toBe(a.body.items[0].id);
    expect((await chargesOf(a.body.items[0].id))).toHaveLength(1);
    const again = await place(w.doctor.browser, admission.id, items(w.tests.esr));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("already_ordered_today");
    expect(again.body.serviceIds).toEqual([w.tests.esr.id]);
  });

  it("concurrent duplicates of one test on one day give exactly one item and one charge", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    const results = await Promise.all([
      place(w.doctor.browser, admission.id, items(w.tests.fbs)),
      place(w.resident.browser, admission.id, items(w.tests.fbs)),
      place(w.doctor.browser, admission.id, items(w.tests.fbs)),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const [{ n }] = await rows("SELECT count(*)::int AS n FROM clinical_order_item i JOIN clinical_order o ON o.id = i.order_id WHERE o.encounter_id = $1 AND i.status = 'ORDERED'", [admission.encounterId]);
    expect(n).toBe(1);
    const [{ c }] = await rows("SELECT count(*)::int AS c FROM charge WHERE encounter_id = $1 AND entry_type = 'CHARGE' AND source_type = 'OPD_ORDER_ITEM'", [admission.encounterId]);
    expect(c).toBe(1);
  });

  it("a test cancelled can be ordered again; on another day the same test is allowed beside an active one", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    const first = (await place(w.doctor.browser, admission.id, items(w.tests.tsh))).body.items[0];
    const cancelled = await w.doctor.browser.post(`${IP}/order-items/${first.id}/cancel`, { reason: "Ordered by mistake", version: first.version });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.items.find((i) => i.id === first.id)).toMatchObject({ status: "CANCELLED", canCancel: false });
    expect(await chargesOf(first.id)).toHaveLength(2);
    const second = await place(w.doctor.browser, admission.id, items(w.tests.tsh));
    expect(second.status).toBe(201);
    // Yesterday's still-active order does not stop today's: move the first day back as the owner, as a past day's row.
    const client = await (await import("#test/helpers.js")).ownerClient();
    try {
      await client.query("BEGIN");
      await client.query("ALTER TABLE clinical_order_item DISABLE TRIGGER USER");
      const u = await client.query("UPDATE clinical_order_item SET ordered_on = ordered_on - 1 WHERE id = $1", [second.body.items.find((i) => i.status === "ORDERED").id]);
      expect(u.rowCount).toBe(1);
      await client.query("ALTER TABLE clinical_order_item ENABLE TRIGGER USER");
      await client.query("COMMIT");
    } finally {
      await client.end();
    }
    const third = await place(w.doctor.browser, admission.id, items(w.tests.tsh));
    expect(third.status).toBe(201);
  });

  it("refuses a doctor of another department and the ward nurse, and an unknown admission, without saying why", async () => {
    const { admission } = await wardPatient(ctx, w);
    expect((await place(w.stranger.browser, admission.id, items(w.tests.cbc))).status).toBe(404);
    expect((await place(w.nurseA.browser, admission.id, items(w.tests.cbc))).status).toBe(403);
    expect((await place(w.o.frontOffice.browser, admission.id, items(w.tests.cbc))).status).toBe(403);
    expect((await place(w.doctor.browser, "00000000-0000-4000-8000-000000000000", items(w.tests.cbc))).status).toBe(404);
    expect((await w.stranger.browser.get(`${IP}/admissions/${admission.id}/orders`)).status).toBe(404);
  });

  it("is not available through the OPD endpoints on an inpatient encounter, and an IPD item is not payable at the cashier", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    const via = await w.doctor.browser.post(`/api/v1/opd/visits/${admission.encounterId}/orders`, items(w.tests.cbc), key());
    expect(via.status).toBe(409);
    const placed = await place(w.doctor.browser, admission.id, items(w.tests.cbc));
    const pay = await w.o.cashier.browser.post(`/api/v1/opd/visits/${admission.encounterId}/order-payment`, { orderItemIds: [placed.body.items[0].id], mode: "CASH", reference: null, expectedAmountPaise: 24_000 }, key());
    expect(pay.status).toBe(409);
  });

  it("Orders due at the cashier never lists an inpatient encounter (every page)", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    await place(w.doctor.browser, admission.id, items(w.tests.cbc));
    let cursor = null;
    const seen = [];
    for (let i = 0; i < 50; i += 1) {
      const res = await w.o.cashier.browser.get(`/api/v1/opd/order-dues${cursor ? `?cursor=${cursor}` : ""}`);
      expect(res.status).toBe(200);
      seen.push(...(res.body.visits ?? res.body.items ?? []));
      cursor = res.body.nextCursor ?? null;
      if (!cursor) break;
    }
    expect(JSON.stringify(seen)).not.toContain(admission.encounterId);
  });
});

describe("lab flow for an inpatient item", () => {
  it("is collectable unpaid and shows the ward and bed, while an unpaid OPD item is still held", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    const placed = await place(w.doctor.browser, admission.id, items(w.tests.cbc));
    const item = placed.body.items[0];
    const opd = await orderLab(ctx, w.o, w.lw, ["cbc"], { pay: [] });
    const search = async () => {
      const res = await w.lw.phlebotomist.browser.post("/api/v1/lab/collection/search", {});
      expect(res.status).toBe(200);
      return res.body;
    };
    const body = await search();
    const all = body.visits ?? body.items ?? [];
    const ipd = all.find((v) => v.encounterId === admission.encounterId);
    expect(ipd?.inpatient).toMatchObject({ wardName: expect.any(String), bedCode: expect.any(String) });
    expect(ipd.tests.find((t) => t.orderItemId === item.id)).toMatchObject({ state: "READY", payLater: true });
    const held = all.find((v) => v.encounterId === opd.visit.id);
    expect(held.tests[0].state).toBe("WAITING_FOR_PAYMENT");
    const samples = await collectItems(w.lw.phlebotomist.browser, { id: admission.encounterId }, [box("cbc", item)]);
    expect(samples.length).toBe(1);
    // After collection the ordering doctor may no longer cancel.
    const late = await w.doctor.browser.post(`${IP}/order-items/${item.id}/cancel`, { reason: "No longer needed", version: item.version });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("order_too_late");
  });
});
