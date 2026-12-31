// Slice 29, E8: stock counts (blind entry, the difference against the ledger at counting time, reasons), the adjustment they raise (approval within a limit, stock moved since), expired
// stock and its write-off, the store picker of Stock and Near expiry, the Formulary review, and the database refusing a movement without its document (as the application role).
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reauth } from "#test/admin-fixtures.js";
import { createTestContext, loginAs, ownerClient, resetRateLimits, testDb } from "#test/helpers.js";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { APPROVALS, limitedApprover } from "../store-setup/store-setup-fixtures.js";
import { P, key, newDrug, newStore, newUnit, onHand, rows, setExpiry, stockIn, storeId, withTriggersOff } from "./stock-docs-fixtures.js";

let ctx;
let keeper;
let ms;
let app;
let mainId;
let transitId;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  await seedPharmacy(ctx.prisma);
  keeper = await loginAs(ctx, { roles: ["store_keeper"] });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  mainId = await storeId("MAIN");
  transitId = await storeId("TRANSIT");
}, 300_000);
afterAll(async () => {
  await withTriggersOff("approval_request", ["approval_request_guard"], (c) =>
    c.query("UPDATE approval_request SET status = 'REJECTED', decision_note = 'Test cleanup', decided_by_id = $1::uuid, decided_at = now() WHERE kind = 'pharmacy.stock_adjustment' AND status = 'PENDING'", [ms.user.id]),
  ).catch(() => {});
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const decide = async (who, id, action = "approve") => {
  await reauth(ctx, who.browser, who.user);
  const detail = await who.browser.get(`${APPROVALS}/${id}`);
  return who.browser.post(`${APPROVALS}/${id}/${action}`, action === "approve" ? { expectedPayloadHash: detail.body.request?.payloadHash ?? "0".repeat(64) } : { note: "Not needed now" });
};
const asApp = async (userId, statements) => {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    let last;
    for (const [sql, params = []] of statements) last = await app.query(sql, params);
    return { ok: true, result: last };
  } catch (e) {
    return { ok: false, code: e.code, message: e.message };
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
};
async function countWorld(units = 20) {
  const store = await newStore();
  const d = await newDrug({ inFormulary: true });
  const s = await stockIn(store.id, d.id, units);
  return { store, d, s };
}
const startCount = (storeCode, body = {}) => keeper.browser.post(`${P}/counts`, { storeCode, itemKind: null, ...body }, key());
const enter = (countId, entries) => keeper.browser.put(`${P}/counts/${countId}/lines`, { entries });
const submit = (c, reasons = []) => keeper.browser.post(`${P}/counts/${c.id}/submit`, { version: c.version, reasons }, key());
const reasonFor = (c, reason = "MISSING") => [{ lineId: c.lines[0].id, reason, note: null }];

describe("stock counts", () => {
  it("keeps entry blind while OPEN and shows the system quantity and difference once submitted", async () => {
    const w = await countWorld(20);
    const start = await startCount(w.store.code);
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    const c = start.body.count;
    expect(c.number).toMatch(/^CNT\/20\d\d-\d\d\/\d{6}$/);
    expect(c.lines).toHaveLength(1);
    expect(JSON.stringify(c)).not.toMatch(/systemUnits|differenceUnits/);
    const rec = await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: 17 }]);
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);
    expect(rec.body.count.lines[0].countedUnits).toBe(17);
    expect(rec.body.count.lines[0].countedAt).toBeTruthy();
    expect(JSON.stringify(rec.body.count)).not.toMatch(/systemUnits|differenceUnits/);
    const sub = await submit(rec.body.count, reasonFor(c, "BREAKAGE"));
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    expect(sub.body.count.status).toBe("SUBMITTED");
    expect(sub.body.count.lines[0]).toMatchObject({ systemUnits: 20, differenceUnits: -3, reason: "BREAKAGE" });
    expect(sub.body.adjustment).toMatchObject({ source: "COUNT", status: "PENDING", lineCount: 1 });
    expect(await onHand(w.store.id, w.s.batchId)).toBe(20);
    const ok = await decide(ms, sub.body.approvalRequest.id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await onHand(w.store.id, w.s.batchId)).toBe(17);
    expect((await keeper.browser.get(`${P}/counts/${c.id}`)).body.count.status).toBe("CLOSED");
    expect((await keeper.browser.get(`${P}/adjustments/${sub.body.adjustment.id}`)).body.adjustment.status).toBe("APPROVED");
  });

  it("allows one OPEN count per store, refuses the in-transit store, and a cancelled count frees the store", async () => {
    const w = await countWorld();
    const a = await startCount(w.store.code);
    const b = await startCount(w.store.code);
    expect(b.status).toBe(409);
    expect(b.body).toMatchObject({ code: "count_open", countId: a.body.count.id });
    const tr = await startCount("TRANSIT");
    expect(tr.status).toBe(409);
    expect(tr.body.code).toBe("store_not_countable");
    const c = await keeper.browser.post(`${P}/counts/${a.body.count.id}/cancel`, { version: a.body.count.version, reason: "Started by mistake" });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect((await startCount(w.store.code)).status).toBe(201);
  });

  it("needs every line counted and every difference reasoned, and refuses a stale version", async () => {
    const w = await countWorld(20);
    const c = (await startCount(w.store.code)).body.count;
    const none = await submit(c);
    expect(none.status).toBe(409);
    expect(none.body.code).toBe("count_lines_missing");
    expect(none.body.lines).toEqual([c.lines[0].id]);
    const rec = (await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: 25 }])).body.count;
    expect((await submit(rec)).body.code).toBe("count_lines_missing");
    expect((await submit({ ...rec, version: rec.version + 5 }, reasonFor(c, "RECORDING_ERROR"))).status).toBe(409);
  });

  it("closes a count with no difference without an adjustment", async () => {
    const w = await countWorld(20);
    const c = (await startCount(w.store.code)).body.count;
    const rec = (await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: 20 }])).body.count;
    const sub = await submit(rec);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    expect(sub.body.count.status).toBe("CLOSED");
    expect(sub.body.adjustment).toBeNull();
  });

  it("is not thrown by stock that arrives after counting: the difference is against the ledger at the time counted", async () => {
    const w = await countWorld(20);
    const c = (await startCount(w.store.code)).body.count;
    const rec = (await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: 20 }])).body.count;
    // The store's own staff (unit_stores on the store's unit) raise the indent and receive the transfer the keeper issues.
    const pharmacist = await loginAs(ctx, { roles: ["unit_stores"], unitId: w.store.unitId });
    await stockIn(mainId, w.d.id, 15);
    const ind = (await pharmacist.browser.post(`${P}/indents`, { unitId: w.store.unitId, note: null, lines: [{ itemId: w.d.id, units: 15 }] }, key())).body.indent;
    const issued = (await keeper.browser.post(`${P}/indents/${ind.id}/issues`, { version: ind.version, lines: [{ lineId: ind.lines[0].id, units: 15 }] }, key())).body.issue;
    const got = await pharmacist.browser.post(`${P}/transfers/${issued.id}/receive`, { version: issued.version, rows: issued.rows.map((r) => ({ rowId: r.id, receivedUnits: r.units })), reason: null }, key());
    expect(got.status, JSON.stringify(got.body)).toBe(200);
    const sub = await submit(rec);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    expect(sub.body.count.status).toBe("CLOSED");
    expect(sub.body.adjustment).toBeNull();
  });

  it("refuses an approval after the stock moved so a batch would go below zero (stock_changed); the approver may reject", async () => {
    const w = await countWorld(10);
    const counted = async (units) => {
      const c = (await startCount(w.store.code)).body.count;
      const rec = (await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: units }])).body.count;
      return submit(rec, reasonFor(c));
    };
    const a = await counted(2); // 10 -> 2: -8
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    // The store may not be counted again while this adjustment waits (409 count_open): the stock moves another way, the batch expires and its stock is written off.
    expect((await startCount(w.store.code)).body.code).toBe("count_open");
    await setExpiry(w.s.batchId, -5);
    const off = await keeper.browser.post(`${P}/expired/write-off`, { storeCode: w.store.code }, key());
    expect(off.status, JSON.stringify(off.body)).toBe(201);
    expect((await decide(ms, off.body.approvalRequest.id)).status).toBe(200); // 10 -> 0
    const late = await decide(ms, a.body.approvalRequest.id); // 0 - 8 < 0
    expect(late.status, JSON.stringify(late.body)).toBe(409);
    expect(late.body.code).toBe("stock_changed");
    expect(await onHand(w.store.id, w.s.batchId)).toBe(0);
    expect((await decide(ms, a.body.approvalRequest.id, "reject")).status).toBe(200);
    expect((await keeper.browser.get(`${P}/counts/${a.body.count.id}`)).body.count.status).toBe("REJECTED");
  });

  it("refuses a positive adjustment on a batch the store has no record of (the ledger guard, HIS38), even for an adjustment approved now", async () => {
    const w = await countWorld(5);
    const other = await newStore();
    const c = await ownerClient();
    let failure = null;
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
      // The documents are planted as approved now (the guards that decide who approves are off for this transaction only); the ledger guard stays on.
      await c.query("ALTER TABLE pharmacy_stock_adjustment DISABLE TRIGGER USER");
      await c.query("ALTER TABLE pharmacy_adjustment_line DISABLE TRIGGER USER");
      const a = (await c.query("INSERT INTO pharmacy_stock_adjustment (number, source, store_id, value_paise, status, decided_at) VALUES ('ADJ/2026-27/990002', 'EXPIRED_WRITE_OFF', $1::uuid, 1, 'APPROVED', now()) RETURNING id::text AS id", [other.id])).rows[0];
      const l = (await c.query("INSERT INTO pharmacy_adjustment_line (adjustment_id, batch_id, difference_units, reason, value_paise) VALUES ($1::uuid, $2::uuid, 5, 'EXPIRED', 1) RETURNING id::text AS id", [a.id, w.s.batchId])).rows[0];
      await c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1::uuid, $2::uuid, 5, 'ADJUSTMENT', $3::uuid)", [other.id, w.s.batchId, l.id]);
    } catch (e) {
      failure = e;
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      await c.end();
    }
    expect(failure?.code, failure?.message).toBe("HIS38");
    expect(failure.message).toMatch(/balance row/);
  });

  it("only notes an unrecorded batch, never adds it to stock", async () => {
    const w = await countWorld(5);
    const c = (await startCount(w.store.code)).body.count;
    const found = await newDrug({ inFormulary: true });
    const res = await keeper.browser.post(`${P}/counts/${c.id}/unrecorded-batches`, { itemId: found.id, batchNo: "FOUND1", expiryDate: "2030-01-31", units: 12, note: "On the top shelf" }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.count.unrecorded).toHaveLength(1);
    expect((await rows("SELECT count(*)::int AS n FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id WHERE b.item_id = $1::uuid", [found.id]))[0].n).toBe(0);
  });

  it("an approver whose limit is below the value is refused (403), one at exactly the value approves", async () => {
    const w = await countWorld(10);
    const c = (await startCount(w.store.code)).body.count;
    const rec = (await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: 0 }])).body.count;
    const sub = await submit(rec, reasonFor(c, "DAMAGED")); // 10 units at 1000 paise a pack of 10 = 1000 paise
    expect(sub.body.adjustment.valuePaise).toBe(1000);
    const low = await limitedApprover(ctx, { adj: 999 });
    const refused = await decide(low.who, sub.body.approvalRequest.id);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("above_approval_limit");
    const exact = await limitedApprover(ctx, { adj: 1000 });
    expect((await decide(exact.who, sub.body.approvalRequest.id)).status).toBe(200);
  });

  it("a counter of another store's unit cannot see or count this store", async () => {
    const w = await countWorld(5);
    const otherUnit = await newUnit("PHARMACY");
    const stranger = await loginAs(ctx, { roles: ["ot_nurse"], unitId: otherUnit.id });
    expect((await stranger.browser.post(`${P}/counts`, { storeCode: w.store.code, itemKind: null }, key())).status).toBe(404);
  });
});

describe("expired stock", () => {
  it("lists expired batches with stock, writes them off as one adjustment (reason EXPIRED) and never offers TRANSIT", async () => {
    const store = await newStore();
    const d = await newDrug({ inFormulary: true });
    const old = await stockIn(store.id, d.id, 12);
    const fresh = await stockIn(store.id, d.id, 8);
    await setExpiry(old.batchId, -1);
    const list = await keeper.browser.get(`${P}/expired?storeCode=${store.code}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.rows.map((r) => r.batchId)).toEqual([old.batchId]);
    expect(list.body.totalValuePaise).toBe(1200);
    expect((await keeper.browser.get(`${P}/expired?storeCode=TRANSIT`)).status).toBe(409);
    const res = await keeper.browser.post(`${P}/expired/write-off`, { storeCode: store.code }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.adjustment).toMatchObject({ source: "EXPIRED_WRITE_OFF", status: "PENDING", lineCount: 1 });
    const again = await keeper.browser.post(`${P}/expired/write-off`, { storeCode: store.code }, key());
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("approval_pending_for_store");
    expect((await decide(ms, res.body.approvalRequest.id)).status).toBe(200);
    expect(await onHand(store.id, old.batchId)).toBe(0);
    expect(await onHand(store.id, fresh.batchId)).toBe(8);
    expect((await keeper.browser.post(`${P}/expired/write-off`, { storeCode: store.code }, key())).body.code).toBe("no_adjustment_needed");
  });

  it("the store picker of Stock and Near expiry reads the chosen store, never TRANSIT", async () => {
    const store = await newStore();
    const d = await newDrug({ inFormulary: true });
    const b = await stockIn(store.id, d.id, 7, { expiryDays: 120 });
    const stock = await keeper.browser.get(`${P}/stock?q=${d.code}&storeCode=${store.code}`);
    expect(stock.status, JSON.stringify(stock.body)).toBe(200);
    expect(stock.body.items.find((i) => i.item.id === d.id)?.onHand).toBe(7);
    const near = await keeper.browser.get(`${P}/near-expiry?storeCode=${store.code}`);
    expect(near.status).toBe(200);
    expect(near.body.batches.some((x) => x.batchNo === b.batchNo)).toBe(true);
    expect((await keeper.browser.get(`${P}/stock?storeCode=TRANSIT`)).status).toBe(409);
    expect((await keeper.browser.get(`${P}/near-expiry?storeCode=TRANSIT`)).status).toBe(409);
  });
});

describe("the formulary review", () => {
  it("answers the four lists for the pharmacist and refuses a ward nurse", async () => {
    const pharmacist = await loginAs(ctx, { roles: ["pharmacist"] });
    const res = await pharmacist.browser.get(`${P}/formulary-review`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["from", "noUse180", "nonFormularyUses", "notInFormulary", "outOfStock", "to"]);
    const unit = await newUnit("WARD");
    const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
    expect((await nurse.browser.get(`${P}/formulary-review`)).status).toBe(403);
  });
});

describe("the database refuses a movement without its document (as the application role)", () => {
  it.each(["ISSUE", "TRANSFER_OUT", "TRANSFER_IN", "ADJUSTMENT"])("%s with no document", async (reason) => {
    const store = await newStore();
    const d = await newDrug({ inFormulary: true });
    const s = await stockIn(store.id, d.id, 10);
    const sign = reason === "ISSUE" || reason === "TRANSFER_OUT" ? -1 : 1;
    const r = await asApp(keeper.user.id, [["INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1::uuid, $2::uuid, $3, $4::pharmacy_ledger_reason, $5::uuid)", [store.id, s.batchId, sign * 2, reason, randomUUID()]]]);
    expect(r.ok).toBe(false);
    expect(["HIS17", "HIS38"]).toContain(r.code);
  });

  it("refuses editing or deleting a ledger row", async () => {
    const store = await newStore();
    const d = await newDrug({ inFormulary: true });
    const s = await stockIn(store.id, d.id, 10);
    expect((await asApp(keeper.user.id, [["UPDATE stock_ledger SET quantity = 99 WHERE store_id = $1::uuid AND batch_id = $2::uuid", [store.id, s.batchId]]])).ok).toBe(false);
    expect((await asApp(keeper.user.id, [["DELETE FROM stock_ledger WHERE store_id = $1::uuid", [store.id]]])).ok).toBe(false);
  });

  it("keeps TRANSIT out of counting and receipts", async () => {
    const c = await asApp(keeper.user.id, [["INSERT INTO pharmacy_stock_count (number, store_id) VALUES ('CNT/2026-27/990003', $1::uuid)", [transitId]]]);
    expect(c.ok).toBe(false);
    expect(c.code).toBe("HIS38");
    const r = await asApp(keeper.user.id, [["INSERT INTO goods_receipt (store_id, vendor_id, invoice_no, invoice_date) SELECT $1::uuid, id, 'X-TR', current_date FROM vendor LIMIT 1", [transitId]]]);
    expect(r.ok).toBe(false);
    expect(r.code, r.message).toBe("HIS38");
  });

  it("dispense guards name the PHARMACY store kind (HIS38): nobody dispenses from MAIN, OT or TRANSIT", async () => {
    for (const fn of ["dispense_guard", "ip_dispense_guard"]) {
      const [p] = await rows("SELECT prosrc FROM pg_proc WHERE proname = $1", [fn]);
      expect(p.prosrc, fn).toMatch(/s\.kind = 'PHARMACY'/);
      expect(p.prosrc, fn).toMatch(/HIS38/);
    }
  });
});
