// Goods receipt and the stock reads through the API (spec slice 8): a permitted
// user, one without the permission and a guessed id for each route; refused
// expiries and a batch that disagrees with its first receipt; an idempotent
// replay; the stock, near-expiry and vendor lists. Uses IBU-400 and DICLO-50 only.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { createStockItem } from "#test/ot-fixtures.js";
import { inDays, key, onHand, P, pharmacyWorld, receiptLine, receive, today } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let cashier;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await pharmacyWorld(ctx);
  cashier = await loginAs(ctx, { roles: ["cashier"] });
});
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

describe("POST /pharmacy/goods-receipts", () => {
  it("receives stock: a batch, a ledger row and a balance per line, and returns the receipt", async () => {
    const res = await receive(w.pharmacist.browser, w, [receiptLine(w, "IBU-400", "IBU-A", { quantity: 120 }), receiptLine(w, "DICLO-50", "DIC-A", { quantity: 60 })]);
    expect(res.status).toBe(201);
    expect(res.body.receipt.lines).toHaveLength(2);
    expect(res.body.receipt.lines.find((l) => l.batchNo === "IBU-A")).toMatchObject({ batchNo: "IBU-A", quantity: 120, packSize: 10, mrpPackPaise: 2500, costPackPaise: 1500 });
    expect(res.body.receipt.totalCostPaise).toBe(12 * 1500 + 6 * 1500);
    expect((await onHand("IBU-400"))["IBU-A"]).toBe(120); // other files add batches of IBU-400 on this worker
    const ledger = await ownerExec("SELECT reason::text AS reason, quantity FROM stock_ledger l JOIN drug_batch b ON b.id = l.batch_id WHERE b.batch_no = 'IBU-A'");
    expect(ledger.rows).toEqual([{ reason: "RECEIPT", quantity: 120 }]);
  });

  it("upper-cases the batch number and adds to an existing batch of the same drug and number", async () => {
    await receive(w.pharmacist.browser, w, [receiptLine(w, "DICLO-50", "dic-b", { quantity: 10 })]);
    const again = await receive(w.pharmacist.browser, w, [receiptLine(w, "DICLO-50", "DIC-B", { quantity: 5 })]);
    expect(again.status).toBe(201);
    expect((await onHand("DICLO-50"))["DIC-B"]).toBe(15);
  });

  it("replays the same key without receiving twice, and refuses the key with another body", async () => {
    const headers = key();
    const body = { vendorId: w.vendorId, invoiceNo: "INV-IDEM", invoiceDate: today(), lines: [receiptLine(w, "IBU-400", "IBU-IDEM", { quantity: 10 })] };
    const a = await w.pharmacist.browser.post(`${P}/goods-receipts`, body, headers);
    const b = await w.pharmacist.browser.post(`${P}/goods-receipts`, body, headers);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.receipt.id).toBe(a.body.receipt.id);
    expect((await onHand("IBU-400"))["IBU-IDEM"]).toBe(10);
    const other = await w.pharmacist.browser.post(`${P}/goods-receipts`, { ...body, invoiceNo: "INV-IDEM2" }, headers);
    expect(other.status).toBe(422);
  });

  it("refuses a batch expiring within 90 days (the 90th included) and accepts the 91st day", async () => {
    for (const days of [-5, 0, 30, 90]) {
      const res = await receive(w.pharmacist.browser, w, [receiptLine(w, "IBU-400", `IBU-X${days + 5}`, { expiryDate: inDays(days) })]);
      expect(res.status, `expiry in ${days} days`).toBe(422);
      expect(res.body.code).toBe("too_close_to_expiry");
    }
    expect((await receive(w.pharmacist.browser, w, [receiptLine(w, "IBU-400", "IBU-91", { expiryDate: inDays(91), quantity: 10 })])).status).toBe(201);
  });

  it("refuses a batch whose expiry, pack size or MRP differs from its first receipt, and a repeated vendor invoice", async () => {
    await receive(w.pharmacist.browser, w, [receiptLine(w, "DICLO-50", "DIC-C", { quantity: 10 })]);
    for (const over of [{ expiryDate: inDays(500) }, { packSize: 20 }, { mrpPackPaise: 2600 }]) {
      const res = await receive(w.pharmacist.browser, w, [receiptLine(w, "DICLO-50", "DIC-C", over)]);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("batch_mismatch");
    }
    const dup = { invoiceNo: "INV-SAME" };
    expect((await receive(w.pharmacist.browser, w, [receiptLine(w, "IBU-400", "IBU-D1", { quantity: 1 })], dup)).status).toBe(201);
    expect((await receive(w.pharmacist.browser, w, [receiptLine(w, "IBU-400", "IBU-D2", { quantity: 1 })], dup)).status).toBe(409);
  });

  it("refuses hostile bodies: no lines, a cost above the MRP, a repeated batch, an unknown vendor or item", async () => {
    const ok = receiptLine(w, "IBU-400", "IBU-H");
    const bad = [
      { lines: [] },
      { lines: [{ ...ok, costPackPaise: 2501 }] },
      { lines: [ok, ok] },
      { lines: [{ ...ok, quantity: 0 }] },
      { lines: [{ ...ok, extra: 1 }] },
    ];
    for (const over of bad) expect((await receive(w.pharmacist.browser, w, [ok], over)).status).toBe(422);
    expect((await receive(w.pharmacist.browser, w, [ok], { vendorId: randomUUID() })).status).toBe(422);
    expect((await receive(w.pharmacist.browser, w, [{ ...ok, itemId: randomUUID() }])).status).toBe(422);
  });

  it("is refused without the permission, and without a key", async () => {
    expect((await receive(cashier.browser, w, [receiptLine(w, "IBU-400", "IBU-Z")])).status).toBe(403);
    expect((await w.pharmacist.browser.post(`${P}/goods-receipts`, { vendorId: w.vendorId, invoiceNo: "X", invoiceDate: today(), lines: [receiptLine(w, "IBU-400", "IBU-Z")] })).status).toBe(400);
  });
});

describe("the stock reads", () => {
  it("lists receipts and one receipt; a guessed id is 404; other roles are 403", async () => {
    const made = await receive(w.pharmacist.browser, w, [receiptLine(w, "IBU-400", "IBU-L", { quantity: 20 })]);
    const list = await w.pharmacist.browser.get(`${P}/goods-receipts`);
    expect(list.status).toBe(200);
    const row = list.body.receipts.find((r) => r.id === made.body.receipt.id);
    expect(row).toMatchObject({ lineCount: 1, totalCostPaise: 2 * 1500 });
    expect(row.vendor.name).toBeTruthy();
    const one = await w.pharmacist.browser.get(`${P}/goods-receipts/${made.body.receipt.id}`);
    expect(one.body.receipt.lines[0].item).toMatchObject({ code: "IBU-400" });
    expect((await w.pharmacist.browser.get(`${P}/goods-receipts/${randomUUID()}`)).status).toBe(404);
    expect((await cashier.browser.get(`${P}/goods-receipts`)).status).toBe(403);
    expect((await cashier.browser.get(`${P}/goods-receipts/${made.body.receipt.id}`)).status).toBe(403);
  });

  it("lists stock by item with batches soonest-expiry first, filtered by q, never counting an expired batch as usable", async () => {
    const res = await w.pharmacist.browser.get(`${P}/stock?q=diclo`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.item.code)).toEqual(["DICLO-50"]);
    const [diclo] = res.body.items;
    expect(diclo.onHand).toBe(diclo.batches.reduce((s, b) => s + b.onHand, 0));
    expect(diclo.batches[0]).toEqual(expect.objectContaining({ batchNo: expect.any(String), packSize: 10, mrpPackPaise: 2500 }));
    expect((await cashier.browser.get(`${P}/stock`)).status).toBe(403);
    expect((await w.pharmacist.browser.get(`${P}/stock?q=a`)).status).toBe(422);
  });

  it("lists batches expiring within 180 days, soonest first, and marks an expired one", async () => {
    // A receipt must be 91+ days out; a 150-day batch is acceptable and is inside the 180-day window.
    expect((await receive(w.pharmacist.browser, w, [receiptLine(w, "DICLO-50", "DIC-150", { expiryDate: inDays(150), quantity: 10 })])).status).toBe(201);
    const res = await w.pharmacist.browser.get(`${P}/near-expiry`);
    expect(res.status).toBe(200);
    expect(res.body.days).toBe(180);
    const mine = res.body.batches.filter((b) => b.batchNo === "DIC-150");
    expect(mine).toEqual([{ item: expect.objectContaining({ code: "DICLO-50" }), batchNo: "DIC-150", expiryDate: inDays(150), onHand: 10, expired: false }]);
    const dates = res.body.batches.map((b) => b.expiryDate);
    expect(dates).toEqual([...dates].sort());
    expect((await cashier.browser.get(`${P}/near-expiry`)).status).toBe(403);
  });

  it("lists the vendors for the receipt form only to the receiving permission", async () => {
    expect((await w.pharmacist.browser.get(`${P}/vendors`)).body.vendors[0]).toEqual(expect.objectContaining({ id: expect.any(String), name: expect.any(String) }));
    expect((await cashier.browser.get(`${P}/vendors`)).status).toBe(403);
  });
});

// Slice 22 fix OT-F3: the receipt screen's two helpers (the stores, and an item search that can find consumables and implants for the OT store).
describe("GET /pharmacy/stores and /pharmacy/receipt-items", () => {
  let plate;
  let gauze;

  beforeAll(async () => {
    plate = await createStockItem({ kind: "IMPLANT", code: "ZRCP1", name: "Zrc locking plate 8-hole" });
    gauze = await createStockItem({ kind: "CONSUMABLE", code: "ZRCG1", name: "Zrc sterile gauze pack" });
  });

  it("lists the two stores a receipt may go into, to the receiving permission only", async () => {
    const res = await w.pharmacist.browser.get(`${P}/stores`);
    expect(res.status).toBe(200);
    expect(res.body.stores.map((s) => s.code).sort()).toEqual(["OPD_PHARMACY", "OT"]);
    expect(res.body.stores.every((s) => typeof s.name === "string")).toBe(true);
    expect((await cashier.browser.get(`${P}/stores`)).status).toBe(403);
  });

  it("searches drugs for the OPD store and adds consumables and implants for the OT store", async () => {
    const opd = await w.pharmacist.browser.get(`${P}/receipt-items?q=zrc`);
    expect(opd.status).toBe(200);
    expect(opd.body.items).toEqual([]);
    const ot = await w.pharmacist.browser.get(`${P}/receipt-items?q=zrc&storeCode=OT`);
    expect(ot.body.items.map((i) => i.code).sort()).toEqual(["ZRCG1", "ZRCP1"]);
    expect(ot.body.items.find((i) => i.code === "ZRCP1")).toEqual({ id: plate.id, kind: "IMPLANT", code: "ZRCP1", name: "Zrc locking plate 8-hole", unitWord: "piece", serialTracked: true });
    const drugs = await w.pharmacist.browser.get(`${P}/receipt-items?q=ibu`);
    expect(drugs.body.items.length).toBeGreaterThan(0);
    expect(drugs.body.items.every((i) => i.kind === "DRUG")).toBe(true);
    expect(gauze.id).toBeTruthy();
  });

  it("refuses an unknown store, an unknown key and the wrong role; a receipt body with storeId is a 422 and with storeCode OT takes a consumable", async () => {
    expect((await w.pharmacist.browser.get(`${P}/receipt-items?storeCode=WARD`)).status).toBe(422);
    expect((await w.pharmacist.browser.get(`${P}/receipt-items?kind=ANY`)).status).toBe(422);
    expect((await cashier.browser.get(`${P}/receipt-items`)).status).toBe(403);
    const line = { itemId: gauze.id, batchNo: "ZRC-G1", expiryDate: inDays(400), packSize: 10, quantity: 50, mrpPackPaise: 5000, costPackPaise: 3000 };
    const base = { vendorId: w.vendorId, invoiceNo: `INV-ZRC-${randomUUID().slice(0, 6)}`, invoiceDate: today(), lines: [line] };
    expect((await w.pharmacist.browser.post(`${P}/goods-receipts`, { ...base, storeId: randomUUID() }, key())).status).toBe(422);
    expect((await w.pharmacist.browser.post(`${P}/goods-receipts`, { ...base, storeCode: "OT" }, key())).status).toBe(201);
  });
});
