// Consumables and implants (slice 22, O2): created and changed through the formulary change (maker and checker), searchable with their kind, received
// into the OT store (and refused by the OPD store), and refused by every drug-only path: prescriptions, inpatient medication orders, dispenses.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { consultVisit } from "#test/opd-fixtures.js";
import { key, pharmacyWorld, receive, receiptLine } from "#test/pharmacy-fixtures.js";
import { createStockItem, otWorld } from "#test/ot-fixtures.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { IP } from "#test/inpatient-fixtures.js";

const M = "/api/v1/pharmacy/masters";
const APPROVALS = "/api/v1/approvals";
let ctx;
let pw;
let superintendent;
let w;
const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();

beforeAll(async () => {
  ctx = await createTestContext();
  pw = await pharmacyWorld(ctx);
  superintendent = await loginAs(ctx, { roles: ["medical_superintendent"] });
  w = await otWorld(ctx, { name: "items" });
}, 300_000);
afterAll(() => ctx.close());

const propose = (change, who = pw.pharmacist) => who.browser.post(`${M}/changes`, { note: null, change }, key());
async function approved(change) {
  const res = await propose(change);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.requestId;
  const detail = await superintendent.browser.get(`${APPROVALS}/${id}`);
  const done = await superintendent.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return id;
}
const itemRow = async (code) => (await ownerExec("SELECT id::text AS id, kind, brand_name, unit_word, serial_tracked, active, generic_id FROM drug_item WHERE code = $1", [code])).rows[0];

describe("the formulary change for consumables and implants", () => {
  it("creates a consumable and an implant after a second person approves; the implant is serial tracked, neither has a generic", async () => {
    const [c, i] = [`CON-${hex()}`, `IMP-${hex()}`];
    const res = await propose({ op: "STOCK_ITEM_CREATE", code: c, kind: "CONSUMABLE", name: `Gauze swab ${c}`, unitWord: "pack" });
    expect(res.status).toBe(201);
    expect(await itemRow(c)).toBeUndefined(); // nothing until approved
    await approved({ op: "STOCK_ITEM_CREATE", code: i, kind: "IMPLANT", name: `Titanium plate ${i}`, unitWord: "piece" });
    expect(await itemRow(i)).toMatchObject({ kind: "IMPLANT", serial_tracked: true, generic_id: null, active: true, unit_word: "piece" });
    const detail = await superintendent.browser.get(`${APPROVALS}/${res.body.requestId}`);
    expect((await superintendent.browser.post(`${APPROVALS}/${res.body.requestId}/approve`, { expectedPayloadHash: detail.body.request.payloadHash })).status).toBe(200);
    expect(await itemRow(c)).toMatchObject({ kind: "CONSUMABLE", serial_tracked: false, generic_id: null, unit_word: "pack" });
    const found = await pw.pharmacist.browser.post(`${M}/formulary/search`, { q: i, kind: "ITEMS" });
    expect(found.status).toBe(200);
    expect(found.body.items.find((x) => x.code === i)).toMatchObject({ kind: "IMPLANT", unitWord: "piece", genericId: null });
  });

  it("refuses a code already in use, a bad unit word, a kind of DRUG and an extra key; the maker cannot approve", async () => {
    const code = `CON-${hex()}`;
    await approved({ op: "STOCK_ITEM_CREATE", code, kind: "CONSUMABLE", name: `Syringe ${code}`, unitWord: "piece" });
    const dup = await propose({ op: "STOCK_ITEM_CREATE", code, kind: "CONSUMABLE", name: "Another name", unitWord: "piece" });
    expect(dup.status).toBeGreaterThanOrEqual(409);
    expect((await propose({ op: "STOCK_ITEM_CREATE", code: `X-${hex()}`, kind: "CONSUMABLE", name: "Syringe", unitWord: "9" })).status).toBe(422);
    expect((await propose({ op: "STOCK_ITEM_CREATE", code: `X-${hex()}`, kind: "DRUG", name: "Syringe", unitWord: "piece" })).status).toBe(422);
    expect((await propose({ op: "STOCK_ITEM_CREATE", code: `X-${hex()}`, kind: "IMPLANT", name: "Syringe", unitWord: "piece", genericId: randomUUID() })).status).toBe(422);
    expect((await propose({ op: "STOCK_ITEM_CREATE", code: `X-${hex()}`, kind: "IMPLANT", name: "Syringe", unitWord: "piece" }, superintendent)).status).toBe(403);
  });

  it("renames and retires an item (STOCK_ITEM_UPDATE); ITEM_UPDATE refuses a non-DRUG item", async () => {
    const code = `CON-${hex()}`;
    await approved({ op: "STOCK_ITEM_CREATE", code, kind: "CONSUMABLE", name: `Cannula ${code}`, unitWord: "piece" });
    const { id } = await itemRow(code);
    await approved({ op: "STOCK_ITEM_UPDATE", itemId: id, name: `Cannula 20G ${code}`, active: false });
    expect(await itemRow(code)).toMatchObject({ brand_name: `Cannula 20G ${code}`, active: false });
    const bad = await propose({ op: "ITEM_UPDATE", itemId: id, brandName: null, schedule: "NONE", inFormulary: true, defaultRoute: "ORAL", active: true });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect((await propose({ op: "STOCK_ITEM_UPDATE", itemId: pw.item["PARA-500"], name: "Paracetamol rename", active: true })).status).toBeGreaterThanOrEqual(400);
  });
});

describe("goods receipts into the OT store", () => {
  it("an OT item is received into the OT store with its own batch; the receipt shows the store and the item's name and unit", async () => {
    const stock = { ...pw, item: { IMP: w.implant.id } };
    const res = await receive(pw.pharmacist.browser, stock, [receiptLine(stock, "IMP", `B-${hex()}`, { packSize: 1, quantity: 5, mrpPackPaise: 150000, costPackPaise: 100000 })], { storeCode: "OT" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.receipt.store).toMatchObject({ code: "OT" });
    expect(res.body.receipt.lines).toHaveLength(1);
    expect(res.body.receipt.lines[0]).toMatchObject({ item: { code: w.implant.code, strength: "piece", form: "implant" }, quantity: 5 });
    const stockRows = await ownerExec("SELECT s.code, sb.on_hand FROM stock_balance sb JOIN drug_batch b ON b.id = sb.batch_id JOIN pharmacy_store s ON s.id = sb.store_id WHERE b.item_id = $1::uuid", [w.implant.id]);
    expect(stockRows.rows.map((r) => [r.code, Number(r.on_hand)])).toEqual([["OT", 5]]);
  });

  it("the OPD store refuses a consumable or an implant; a drug is received into the OT store too", async () => {
    const stock = { ...pw, item: { IMP: w.implant.id, ...pw.item } };
    const refused = await receive(pw.pharmacist.browser, stock, [receiptLine(stock, "IMP", `B-${hex()}`)]);
    expect(refused.status).toBe(422);
    expect((await receive(pw.pharmacist.browser, stock, [receiptLine(stock, "IMP", `B-${hex()}`)], { storeCode: "NOPE" })).status).toBe(422);
    const drug = await receive(pw.pharmacist.browser, stock, [receiptLine(stock, "PARA-500", `B-${hex()}`)], { storeCode: "OT" });
    expect(drug.status, JSON.stringify(drug.body)).toBe(201);
  });
});

describe("every drug-only path refuses a consumable or an implant (item_not_a_drug)", () => {
  it("an OPD prescription and an inpatient medication order are refused with 422 item_not_a_drug naming the item", async () => {
    const o = await opdWorld(ctx);
    expect((await openSession(o.cashier.browser)).status).toBe(201);
    const { visit } = await consultVisit(ctx, o, {});
    const rx = await o.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/prescriptions`, { lines: [{ itemId: w.implant.id, dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "BD", durationDays: 5 }] }, key());
    expect(rx.status).toBe(422);
    expect(rx.body.code).toBe("item_not_a_drug");
    expect(rx.body.itemIds).toEqual([w.implant.id]);
    const { admission } = await wardPatient(ctx, w);
    const order = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, { itemId: w.implant.id, dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null }, key());
    expect(order.status).toBe(422);
    expect(order.body.code).toBe("item_not_a_drug");
    expect((await ownerExec("SELECT count(*)::int AS n FROM ip_med_order WHERE admission_id = $1::uuid", [admission.id])).rows[0].n).toBe(0);
  });

  it("the formulary search used by prescribers never lists them", async () => {
    const found = await w.doctor.browser.get(`/api/v1/pharmacy/items?q=${encodeURIComponent(w.implant.code)}`);
    expect(found.status).toBe(200);
    expect(JSON.stringify(found.body)).not.toContain(w.implant.code);
    const c = await createStockItem({ kind: "CONSUMABLE", code: `CON-${hex()}`, name: `Gauze ${hex()}` });
    const other = await w.doctor.browser.get(`/api/v1/pharmacy/items?q=${encodeURIComponent(c.code)}`);
    expect(JSON.stringify(other.body)).not.toContain(c.code);
  });
});
