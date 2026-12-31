// Slice 29 review findings (probes that failed on the code they were found on). One describe each:
//   ST-M1  a store counted again while its earlier count's adjustment waits: one difference is adjusted once (409 count_open)
//   ST-M2  a submit's 409 names the differing lines, so their counted figure is frozen (a shortfall cannot be counted away)
//   ST-M3  a receipt against an order stocks only what its receipt batches accepted (HIS38)
//   ST-M4  HIS37 checks a purchase order against the order's own total (HIS38 when the recorded amount differs)
//   ST-M5  while a count is OPEN the counter does not read the system quantity from the stock lists (409 count_open)
//   ST-M6  an approved adjustment has its ADJUSTMENT movements (HIS38 at commit)
//   ST-M7  an order line for a non-formulary medicine needs an approved use (HIS38)
//   ST-P1  no patient data reaches the stores roles (implant register, bounce list)
//   ST-P2  hospital-wide roles carry no unit-scoped stores permission, so they reach no other unit's documents
//   ST-P3  the issuer of a transfer never receives it
// Synthetic data. Every test makes its own stores, items, stock, orders and patients; nothing seeded is changed.
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedPharmacy } from "#modules/pharmacy/index.js";
import { APPROVALS } from "#modules/pharmacy/features/store-setup/store-setup-fixtures.js";
import { batchNo, invoiceNo, orderBody, vendorWithContracts } from "#modules/pharmacy/features/purchasing/purchasing-fixtures.js";
import { P, hex, key, newDrug, newStore, newUnit, onHand, rows, stockIn, storeId, withTriggersOff } from "#modules/pharmacy/features/counts/stock-docs-fixtures.js";
import { createTestRole, reauth } from "#test/admin-fixtures.js";
import { createTestContext, loginAs, resetRateLimits, testDb } from "#test/helpers.js";
import { openSession } from "#test/opd-fixtures.js";
import { confirmedBooking, createStockItem, otWorld } from "#test/ot-fixtures.js";
import { OTAPI, checkIn, ok, priceOt, sync } from "#test/ot-case-fixtures.js";
import { dispense, inDays, pharmacyWorld, receive, receiptLine, signedRx } from "#test/pharmacy-fixtures.js";
import { wardPatient } from "#test/ward-care-fixtures.js";

let ctx;
let keeper;
let ms;
let officer;
let manager;
let app;
let mainId;

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  await seedPharmacy(ctx.prisma);
  keeper = await loginAs(ctx, { roles: ["store_keeper"] });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  officer = await loginAs(ctx, { roles: ["purchase_officer"] });
  manager = await loginAs(ctx, { roles: ["materials_manager"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  mainId = await storeId("MAIN");
}, 300_000);
afterAll(async () => {
  // requests left waiting would crowd the Inbox of other files on this worker
  await withTriggersOff("approval_request", ["approval_request_guard"], (c) =>
    c.query("UPDATE approval_request SET status = 'REJECTED', decision_note = 'Test cleanup', decided_by_id = $1::uuid, decided_at = now() WHERE kind = 'pharmacy.stock_adjustment' AND status = 'PENDING' AND created_by_id = $2::uuid", [ms.user.id, keeper.user.id]),
  ).catch(() => {});
  await app?.end();
  await ctx?.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const digits = (n) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, "0");
const decide = async (who, id) => {
  await reauth(ctx, who.browser, who.user);
  const detail = await who.browser.get(`${APPROVALS}/${id}`);
  return who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: detail.body.request?.payloadHash ?? "0".repeat(64) });
};
/** Runs raw SQL as the application role in a transaction that is always rolled back: the error it raised, or null. */
async function rawAsApp(userId, fn) {
  let failure = null;
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn();
  } catch (e) {
    failure = e;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
  return failure;
}
/** A PHARMACY-kind store of its own holding `units` of one new batch: { store, d, s }. */
async function countWorld(units, opts = {}) {
  const store = await newStore();
  const d = await newDrug({ inFormulary: true });
  const s = await stockIn(store.id, d.id, units, opts);
  return { store, d, s };
}
const startCount = (storeCode) => keeper.browser.post(`${P}/counts`, { storeCode, itemKind: null }, key());
const enter = (countId, entries) => keeper.browser.put(`${P}/counts/${countId}/lines`, { entries });
const submit = (c, reasons) => keeper.browser.post(`${P}/counts/${c.id}/submit`, { version: c.version, reasons }, key());
/** Starts a count of the store, counts its one line as `counted` and submits it with a reason: the submit answer (or the refusal to start). */
async function countAndSubmit(storeCode, counted) {
  const start = await startCount(storeCode);
  if (start.status !== 201) return start;
  const c = start.body.count;
  const rec = await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: counted }]);
  expect(rec.status, JSON.stringify(rec.body)).toBe(200);
  return submit(rec.body.count, [{ lineId: c.lines[0].id, reason: "MISSING", note: null }]);
}

describe("ST-M1: one physical difference is adjusted once", () => {
  it("a second count while the first count's adjustment waits does not write the same shortage off again", async () => {
    const w = await countWorld(20); // 20 on record; 17 are on the shelf
    const first = await countAndSubmit(w.store.code, 17);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.count.status).toBe("SUBMITTED");
    const second = await countAndSubmit(w.store.code, 17);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("count_open");
    expect((await decide(ms, first.body.approvalRequest.id)).status).toBe(200);
    expect(await onHand(w.store.id, w.s.batchId)).toBe(17);
    // Once the adjustment is decided the store can be counted again.
    expect((await startCount(w.store.code)).status).toBe(201);
  });

  it("a surplus found by two overlapping counts is not added twice (stock from nothing)", async () => {
    const w = await countWorld(20); // 20 on record; 25 are on the shelf
    const first = await countAndSubmit(w.store.code, 25);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const second = await countAndSubmit(w.store.code, 25);
    expect(second.status).toBe(409);
    expect((await decide(ms, first.body.approvalRequest.id)).status).toBe(200);
    expect(await onHand(w.store.id, w.s.batchId)).toBe(25);
  });

  it("the database also allows one unfinished count per store (raw insert as the application role)", async () => {
    const w = await countWorld(20);
    expect((await countAndSubmit(w.store.code, 17)).status).toBe(200);
    const failure = await rawAsApp(keeper.user.id, () => app.query("INSERT INTO pharmacy_stock_count (number, store_id) VALUES ($1, $2::uuid)", [`CNT/2026-27/9${digits(7)}`, w.store.id]));
    expect(failure?.code).toBe("23505");
  });
});

describe("ST-M2: a revealed difference cannot be counted away", () => {
  it("after a submit names a differing line, re-entering that line cannot close the count without an adjustment", async () => {
    const w = await countWorld(20); // 20 on record; 17 on the shelf
    const start = await startCount(w.store.code);
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    const c = start.body.count;
    const rec = await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: 17 }]);
    const reveal = await submit(rec.body.count, []);
    expect(reveal.status).toBe(409);
    expect(reveal.body).toMatchObject({ code: "count_lines_missing", lines: [c.lines[0].id] }); // the line differs: the system is not 17
    const retry = await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: 20 }]); // try the next figure
    expect(retry.status).toBe(409);
    expect(retry.body.code).toBe("count_line_frozen");
    expect((await submit(rec.body.count, [])).status).toBe(409);
    expect(await onHand(w.store.id, w.s.batchId)).toBe(20);
    // The figure stays as counted; only the reason is added, and then the difference is adjusted.
    const again = (await keeper.browser.get(`${P}/counts/${c.id}`)).body.count;
    expect(again.lines[0]).toMatchObject({ countedUnits: 17, revealed: true });
    const done = await submit(again, [{ lineId: c.lines[0].id, reason: "MISSING", note: null }]);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.adjustment).not.toBeNull();
  });

  it("the database refuses a changed counted figure on a revealed line (raw update as the application role)", async () => {
    const w = await countWorld(20);
    const c = (await startCount(w.store.code)).body.count;
    const rec = await enter(c.id, [{ lineId: c.lines[0].id, countedUnits: 17 }]);
    expect((await submit(rec.body.count, [])).status).toBe(409);
    const failure = await rawAsApp(keeper.user.id, () => app.query("UPDATE pharmacy_count_line SET counted_units = 20, counted_at = clock_timestamp() WHERE id = $1::uuid", [c.lines[0].id]));
    expect(failure?.code).toBe("HIS38");
  });
});

describe("ST-M3: a receipt against an order stocks only what its batches accepted", () => {
  it("refuses (HIS38) a receipt line against an approved order that no receipt batch accounts for", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }]);
    const raised = await officer.browser.post(`${P}/purchase-orders`, orderBody(vendor, [[items[0], 5]]), key());
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    const approved = await decide(manager, raised.body.approvalRequest.id);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const orderId = raised.body.order.id;

    // As the application role, the store keeper writes a receipt against the order with a stock line of 99 990 units at 1 paisa a pack and no receipt batch.
    let onHandInside = null;
    const failure = await rawAsApp(keeper.user.id, async () => {
      const q = async (sql, p) => (await app.query(sql, p)).rows[0];
      const b = await q("INSERT INTO drug_batch (item_id, batch_no, expiry_date, pack_size, mrp_pack_paise, cost_pack_paise) VALUES ($1::uuid, $2, hospital_today() + 400, 10, 100000, 1) RETURNING id::text AS id", [items[0].id, batchNo()]);
      const r = await q("INSERT INTO goods_receipt (store_id, vendor_id, invoice_no, invoice_date, order_id) VALUES ($1::uuid, $2::uuid, $3, hospital_today(), $4::uuid) RETURNING id::text AS id", [mainId, vendor.id, invoiceNo(), orderId]);
      const l = await q("INSERT INTO goods_receipt_line (receipt_id, item_id, batch_id, quantity, pack_size, mrp_pack_paise, cost_pack_paise) VALUES ($1::uuid, $2::uuid, $3::uuid, 99990, 10, 100000, 1) RETURNING id::text AS id", [r.id, items[0].id, b.id]);
      await app.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1::uuid, $2::uuid, 99990, 'RECEIPT', $3::uuid)", [mainId, b.id, l.id]);
      onHandInside = (await q("SELECT on_hand FROM stock_balance WHERE store_id = $1::uuid AND batch_id = $2::uuid", [mainId, b.id]))?.on_hand ?? null;
      await app.query("SET CONSTRAINTS ALL IMMEDIATE"); // what COMMIT would check
    });
    expect({ refused: failure?.code ?? null, onHandInside }).toMatchObject({ refused: "HIS38" });
    const [line] = await rows("SELECT accepted_packs FROM pharmacy_purchase_order_line WHERE order_id = $1::uuid", [orderId]);
    expect(line.accepted_packs).toBe(0);
  });
});

describe("ST-M4: HIS37 checks a purchase order's approval against the order's total", () => {
  it("a materials manager (limit 2,00,000) cannot approve a 2,50,000 order whose recorded amount was written as 1 paisa", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000_000 }]); // 5 packs = 2,50,000 rupees (25 000 000 paise), above the manager's 20 000 000
    const [contract] = await rows("SELECT id::text AS id FROM pharmacy_rate_contract WHERE vendor_id = $1::uuid AND item_id = $2::uuid", [vendor.id, items[0].id]);
    let result = { ok: true, code: null };
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [officer.user.id]);
      const [o] = (
        await app.query("INSERT INTO pharmacy_purchase_order (number, vendor_id, store_id, order_date, expected_date, total_paise) VALUES ($1, $2::uuid, $3::uuid, hospital_today(), hospital_today() + 5, 25000000) RETURNING id::text AS id", [
          `PO/2026-27/8${digits(7)}`,
          vendor.id,
          mainId,
        ])
      ).rows;
      await app.query("INSERT INTO pharmacy_purchase_order_line (order_id, item_id, contract_id, packs, pack_size, rate_pack_paise) VALUES ($1::uuid, $2::uuid, $3::uuid, 5, 10, 5000000)", [o.id, items[0].id, contract.id]);
      const [r] = (await app.query("INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ('pharmacy.purchase_order', $1::uuid, 'Purchase order probe', $2) RETURNING id::text AS id", [o.id, "0".repeat(64)])).rows;
      await app.query("INSERT INTO pharmacy_limited_amount (kind, subject_id, amount_paise) VALUES ('pharmacy.purchase_order', $1::uuid, 1)", [o.id]);
      await app.query("SET CONSTRAINTS ALL IMMEDIATE");
      await app.query("SELECT set_config('app.user_id', $1, true)", [manager.user.id]);
      await app.query("UPDATE approval_request SET status = 'APPROVED' WHERE id = $1::uuid", [r.id]);
      await app.query("UPDATE pharmacy_purchase_order SET status = 'APPROVED', version = version + 1 WHERE id = $1::uuid", [o.id]);
      await app.query("SET CONSTRAINTS ALL IMMEDIATE");
    } catch (e) {
      result = { ok: false, code: e.code };
    } finally {
      await app.query("ROLLBACK").catch(() => {});
    }
    expect(result.ok).toBe(false); // refused: when the amount does not match the order (HIS38) or at the approval (HIS37)
    expect(["HIS37", "HIS38"]).toContain(result.code);
  });
});

describe("ST-M5: the system quantity is not shown to the counter while the count is open", () => {
  it("Stock, Near expiry, Expired and Below reorder do not give the counter a store's on-hand during an open count", async () => {
    const w = await countWorld(23, { expiryDays: 100 }); // within Near expiry's 180 days
    const before = await keeper.browser.get(`${P}/stock?storeCode=${w.store.code}&q=${w.d.code}`);
    expect(before.status).toBe(200);
    expect(JSON.stringify(before.body)).toContain("23");
    const start = await startCount(w.store.code);
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    expect(JSON.stringify(start.body.count)).not.toMatch(/systemUnits/); // the sheet itself is blind
    for (const url of [`${P}/stock?storeCode=${w.store.code}&q=${w.d.code}`, `${P}/near-expiry?storeCode=${w.store.code}`, `${P}/expired?storeCode=${w.store.code}`, `${P}/below-reorder?storeCode=${w.store.code}`]) {
      const res = await keeper.browser.get(url);
      expect(res.status, url).toBe(409);
      expect(res.body.code, url).toBe("count_open");
    }
    // Somebody who is not counting that store still reads it.
    expect((await manager.browser.get(`${P}/stock?storeCode=${w.store.code}&q=${w.d.code}`)).status).toBe(200);
    // Cancelled: the lists are back for the counter.
    const c = start.body.count;
    expect((await keeper.browser.post(`${P}/counts/${c.id}/cancel`, { version: c.version, reason: "Counted by mistake" })).status).toBe(200);
    expect((await keeper.browser.get(`${P}/stock?storeCode=${w.store.code}&q=${w.d.code}`)).status).toBe(200);
  });
});

describe("ST-M6: an approved adjustment has its ledger movements", () => {
  it("refuses (HIS38) at commit an adjustment set APPROVED, its count CLOSED, without the ADJUSTMENT movement of its line", async () => {
    const w = await countWorld(20);
    const sub = await countAndSubmit(w.store.code, 17);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    const failure = await rawAsApp(ms.user.id, async () => {
      await app.query("UPDATE approval_request SET status = 'APPROVED' WHERE id = $1::uuid", [sub.body.approvalRequest.id]);
      await app.query("UPDATE pharmacy_stock_adjustment SET status = 'APPROVED', version = version + 1 WHERE id = $1::uuid", [sub.body.adjustment.id]);
      await app.query("UPDATE pharmacy_stock_count SET status = 'CLOSED', version = version + 1 WHERE id = $1::uuid", [sub.body.count.id]);
      await app.query("SET CONSTRAINTS ALL IMMEDIATE"); // what COMMIT would check
    });
    expect(failure?.code).toBe("HIS38");
    expect(await onHand(w.store.id, w.s.batchId)).toBe(20);
  });
});

describe("ST-M7: the database refuses a purchase order line for an unapproved non-formulary medicine", () => {
  it("refuses (HIS38) an order line for a non-formulary drug with no approved use, written as the application role", async () => {
    const { vendor, items } = await vendorWithContracts([{ packSize: 10, ratePackPaise: 5_000 }], { inFormulary: false });
    const [contract] = await rows("SELECT id::text AS id FROM pharmacy_rate_contract WHERE vendor_id = $1::uuid AND item_id = $2::uuid", [vendor.id, items[0].id]);
    const [uses] = await rows("SELECT count(*)::int AS n FROM pharmacy_non_formulary_use WHERE item_id = $1::uuid", [items[0].id]);
    expect(uses.n).toBe(0);
    const failure = await rawAsApp(officer.user.id, async () => {
      const [o] = (
        await app.query("INSERT INTO pharmacy_purchase_order (number, vendor_id, store_id, order_date, expected_date, total_paise) VALUES ($1, $2::uuid, $3::uuid, hospital_today(), hospital_today() + 5, 10000) RETURNING id::text AS id", [
          `PO/2026-27/7${digits(7)}`,
          vendor.id,
          mainId,
        ])
      ).rows;
      await app.query("INSERT INTO pharmacy_purchase_order_line (order_id, item_id, contract_id, packs, pack_size, rate_pack_paise) VALUES ($1::uuid, $2::uuid, $3::uuid, 2, 10, 5000)", [o.id, items[0].id, contract.id]);
      await app.query("SET CONSTRAINTS ALL IMMEDIATE");
    });
    expect(failure?.code).toBe("HIS38");
  });
});

describe("ST-P1: no patient data reaches the stores roles", () => {
  it("the implant register and the bounce list name no patient to a store keeper, purchase officer or materials manager", async () => {
    // An implant used in an OT case (the implant register's row names the patient, the IP number, the procedure and the surgeon).
    const w = await otWorld(ctx, { name: "stores probe" });
    const pw = await pharmacyWorld(ctx);
    sync(ctx);
    await priceOt(ctx, w.o.panel, [w.procedure.code]);
    const implant = await createStockItem({ kind: "IMPLANT", code: `IM-${hex()}`, name: `Implant ${hex()} probe item` });
    const stock = { ...pw, item: { X: implant.id } };
    const rec = await receive(pw.pharmacist.browser, stock, [receiptLine(stock, "X", `B-${hex()}`, { quantity: 5, packSize: 1, mrpPackPaise: 150_000, costPackPaise: 1000, expiryDate: inDays(400) })], { storeCode: "OT" });
    expect(rec.status, JSON.stringify(rec.body)).toBe(201);
    const a = (await wardPatient(ctx, w)).admission;
    const theatre = (await rows("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, 'Probe theatre', $2::uuid) RETURNING id::text AS id", [`P${randomUUID().slice(0, 8).toUpperCase()}`, w.otUnit.id]))[0];
    const b = await confirmedBooking(w, a, { theatreId: theatre.id, startAt: new Date(Date.now() + 5 * 60_000).toISOString() });
    const c = await ok(await checkIn(w.otNurse, b.id, a.patient.uhid), 201);
    const serial = `PRB${hex()}`;
    const used = await w.otNurse.browser.post(`${OTAPI}/cases/${c.id}/items`, { batchId: null, serialNo: serial, itemId: implant.id, units: 1 }, key());
    expect(used.status, JSON.stringify(used.body)).toBe(201);
    // A bounce on a signed OPD prescription (the bounce list names the patient's UHID and the prescriber).
    const session = await openSession(w.o.cashier.browser);
    expect([201, 409]).toContain(session.status);
    const rx = await signedRx(ctx, pw, w.o, [["MET-500"]]);
    const bounced = await dispense(pw.pharmacist.browser, rx, [["MET-500", { bounce: { reason: "NOT_IN_FORMULARY", note: "Probe bounce" } }]]);
    expect(bounced.status, JSON.stringify(bounced.body)).toBe(201);
    // The bounce list is by hospital date: ask for the bounce's own day (never "today", which may have turned at midnight IST).
    const day = (await rows("SELECT (b.created_at AT TIME ZONE 'Asia/Kolkata')::date::text AS d FROM dispense_bounce b WHERE b.dispense_id = $1::uuid", [bounced.body.dispense.id]))[0].d;

    // The pharmacist (clinical, registered) still reads both, with the patient.
    expect(JSON.stringify((await pw.pharmacist.browser.post(`${OTAPI}/implants/search`, { serialNo: serial })).body)).toContain(a.patient.uhid);
    expect(JSON.stringify((await pw.pharmacist.browser.get(`${P}/bounces?date=${day}`)).body)).toContain(rx.patient.uhid);
    // No stores role sees the patients: refused, or answered without them.
    for (const role of ["store_keeper", "purchase_officer", "materials_manager"]) {
      const who = await loginAs(ctx, { roles: [role] });
      const register = await who.browser.post(`${OTAPI}/implants/search`, { serialNo: serial });
      expect(JSON.stringify(register.body), `${role}: implant register`).not.toContain(a.patient.uhid);
      expect(JSON.stringify(register.body), `${role}: implant register`).not.toContain(a.patient.fullName);
      const bounces = await who.browser.get(`${P}/bounces?date=${day}`);
      expect(JSON.stringify(bounces.body), `${role}: bounce list`).not.toContain(rx.patient.uhid);
    }
  }, 120_000); // it builds an OT world, a pharmacy world, a stay and a booking inside the test: about 20 s alone, over 30 s under four workers
});

const indentBody = (unitId, item, units) => ({ unitId, note: null, lines: [{ itemId: item.id, units }] });
const issueAll = (ind) => keeper.browser.post(`${P}/indents/${ind.id}/issues`, { version: ind.version, lines: [{ lineId: ind.lines[0].id, units: ind.lines[0].requested }] }, key());
/** An active OT-kind store on an OT unit of its own: { id, code, unitId }. */
async function newOtStore() {
  const unit = await newUnit("OT");
  const code = `STP${hex()}`;
  const [s] = await withTriggersOff("pharmacy_store", [], (c) => c.query("INSERT INTO pharmacy_store (code, name, kind, unit_id) VALUES ($1, $2, 'OT', $3::uuid) RETURNING id::text AS id", [code, `OT store ${code}`, unit.id]).then((r) => r.rows));
  return { id: s.id, code, unitId: unit.id };
}

describe("ST-P2: a hospital-wide role's stores permissions reach only its own unit's documents", () => {
  it("the roles that must be hospital-wide carry no unit-scoped stores permission; unit_stores carries them", async () => {
    const held = await rows(
      "SELECT r.code, array_agg(rp.permission ORDER BY rp.permission) AS perms FROM role r JOIN role_permission rp ON rp.role_id = r.id WHERE r.code = ANY($1::text[]) AND rp.permission = ANY($2::text[]) GROUP BY r.code",
      [["pharmacist", "lab_technician", "radiographer", "emergency_nurse", "unit_stores"], ["pharmacy.indent.create", "pharmacy.indent.read", "pharmacy.count.do"]],
    );
    expect(held).toEqual([{ code: "unit_stores", perms: ["pharmacy.count.do", "pharmacy.indent.create", "pharmacy.indent.read"] }]);
  });

  it("a lab technician (hospital-wide, as lab work requires) neither raises an indent for a ward nor reads or acknowledges the ward's issue", async () => {
    const labUnit = (await rows("SELECT id::text AS id FROM unit WHERE code = 'LAB'"))[0];
    // A lab technician granted only on the LAB unit cannot do lab work: the lab routes need the role hospital-wide.
    const labOnly = await loginAs(ctx, { roles: ["lab_technician"], unitId: labUnit.id });
    expect((await labOnly.browser.post("/api/v1/lab/worklist/search", {})).status).toBe(403);
    const labTech = await loginAs(ctx, { roles: ["lab_technician"] });

    const ward = await newUnit("WARD");
    const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: ward.id });
    const d = await newDrug({ inFormulary: true });
    await stockIn(mainId, d.id, 40);
    const raised = await nurse.browser.post(`${P}/indents`, indentBody(ward.id, d, 40), key());
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    const issued = await issueAll(raised.body.indent);
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const is = issued.body.issue;
    expect(is.status).toBe("ISSUED");

    expect([403, 404], "a lab technician raises an indent for a ward").toContain((await labTech.browser.post(`${P}/indents`, indentBody(ward.id, d, 5), key())).status);
    expect([403, 404], "a lab technician reads a ward's indent").toContain((await labTech.browser.get(`${P}/indents/${raised.body.indent.id}`)).status);
    expect([403, 404], "a lab technician reads a ward's issue").toContain((await labTech.browser.get(`${P}/issues/${is.id}`)).status);
    const ack = await labTech.browser.post(`${P}/issues/${is.id}/acknowledge`, { version: is.version, lines: [{ lineId: raised.body.indent.lines[0].id, receivedUnits: 40 }], reason: null });
    expect([403, 404], "a lab technician acknowledges a ward's issue on the ward's behalf").toContain(ack.status);
    const own = await nurse.browser.post(`${P}/issues/${is.id}/acknowledge`, { version: is.version, lines: [{ lineId: raised.body.indent.lines[0].id, receivedUnits: 40 }], reason: null });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
  });

  it("a pharmacist (hospital-wide, as dispensing requires) neither receives an OT store's transfer nor counts the OT store", async () => {
    const pharmacyUnit = (await rows("SELECT id::text AS id FROM unit WHERE code = 'PHARMACY'"))[0];
    // A pharmacist granted only on the PHARMACY unit cannot dispense: the dispensing routes need the role hospital-wide.
    const pharmacyOnly = await loginAs(ctx, { roles: ["pharmacist"], unitId: pharmacyUnit.id });
    expect((await pharmacyOnly.browser.get(`${P}/prescriptions/${randomUUID()}/dispense-plan`)).status).toBe(403);
    const pharmacist = await loginAs(ctx, { roles: ["pharmacist"] });

    const ot = await newOtStore();
    const otNurse = await loginAs(ctx, { roles: ["ot_nurse"], unitId: ot.unitId });
    const d = await newDrug({ inFormulary: true });
    await stockIn(mainId, d.id, 30);
    const raised = await otNurse.browser.post(`${P}/indents`, indentBody(ot.unitId, d, 30), key());
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    const issued = await issueAll(raised.body.indent);
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const t = issued.body.issue;
    expect(t.status).toBe("IN_TRANSIT");

    expect([403, 404], "a pharmacist opens the OT store's transfer").toContain((await pharmacist.browser.get(`${P}/transfers/${t.id}`)).status);
    const received = await pharmacist.browser.post(`${P}/transfers/${t.id}/receive`, { version: t.version, rows: t.rows.map((r) => ({ rowId: r.id, receivedUnits: r.units })), reason: null }, key());
    expect([403, 404], "a pharmacist receives the OT store's transfer").toContain(received.status);
    const count = await pharmacist.browser.post(`${P}/counts`, { storeCode: ot.code, itemKind: null }, key());
    expect([403, 404], "a pharmacist starts a count of the OT store").toContain(count.status);
    const own = await otNurse.browser.post(`${P}/transfers/${t.id}/receive`, { version: t.version, rows: t.rows.map((r) => ({ rowId: r.id, receivedUnits: r.units })), reason: null }, key());
    expect(own.status, JSON.stringify(own.body)).toBe(200);
  });

  it("the OT nurse reads the expired list of the OT store (and no other store's)", async () => {
    const ot = await newOtStore();
    const otNurse = await loginAs(ctx, { roles: ["ot_nurse"], unitId: ot.unitId });
    expect((await otNurse.browser.get(`${P}/expired?storeCode=${ot.code}`)).status).toBe(200);
    expect((await otNurse.browser.get(`${P}/expired?storeCode=MAIN`)).status).toBe(404);
    expect((await otNurse.browser.get(`${P}/expired`)).status).toBe(403);
  });
});

describe("ST-P3: the issuer of a transfer never receives it", () => {
  it("the store keeper who issued a transfer to the pharmacy cannot receive it (nor declare a transit loss) for the pharmacy", async () => {
    const store = await newStore();
    // The pharmacy's own staff: a role holding the stores permissions, granted on the store's unit only.
    const ownRole = await createTestRole(ctx.prisma, ["pharmacy.indent.create", "pharmacy.indent.read", "pharmacy.count.do"]);
    const storeStaff = await loginAs(ctx, { roles: [ownRole.code], unitId: store.unitId });
    const d = await newDrug({ inFormulary: true });
    await stockIn(mainId, d.id, 30);
    const raised = await storeStaff.browser.post(`${P}/indents`, indentBody(store.unitId, d, 30), key());
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    const issued = await issueAll(raised.body.indent);
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const t = issued.body.issue;
    expect(t.status).toBe("IN_TRANSIT");
    const res = await keeper.browser.post(`${P}/transfers/${t.id}/receive`, { version: t.version, rows: t.rows.map((r) => ({ rowId: r.id, receivedUnits: r.units - 4 })), reason: "Carton torn on the way" }, key());
    expect([403, 404, 409], `the issuer received the transfer: ${res.status}`).toContain(res.status);
    const after = (await rows("SELECT status::text AS status FROM pharmacy_issue WHERE id = $1::uuid", [t.id]))[0];
    expect(after.status).toBe("IN_TRANSIT");
    const own = await storeStaff.browser.post(`${P}/transfers/${t.id}/receive`, { version: t.version, rows: t.rows.map((r) => ({ rowId: r.id, receivedUnits: r.units })), reason: null }, key());
    expect(own.status, JSON.stringify(own.body)).toBe(200);
  });

  it("an issuer who also holds the receiving store's count grant is refused by the service and by the database", async () => {
    const store = await newStore();
    // Someone who issues (pharmacy.issue) and counts the store (count.do): the issuer of the transfer.
    const both = await createTestRole(ctx.prisma, ["pharmacy.indent.read", "pharmacy.issue", "pharmacy.count.do"]);
    const issuer = await loginAs(ctx, { roles: [both.code] });
    const d = await newDrug({ inFormulary: true });
    await stockIn(mainId, d.id, 30);
    const staff = await loginAs(ctx, { roles: ["unit_stores"], unitId: store.unitId });
    const raised = await staff.browser.post(`${P}/indents`, indentBody(store.unitId, d, 30), key());
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    const ind = raised.body.indent;
    const issued = await issuer.browser.post(`${P}/indents/${ind.id}/issues`, { version: ind.version, lines: [{ lineId: ind.lines[0].id, units: 30 }] }, key());
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const t = issued.body.issue;
    expect(t.youCan?.receive).toBe(false);
    const res = await issuer.browser.post(`${P}/transfers/${t.id}/receive`, { version: t.version, rows: t.rows.map((r) => ({ rowId: r.id, receivedUnits: r.units })), reason: null }, key());
    expect(res.status).toBe(403);
    // Raw, as the application role: the database refuses it too.
    const failure = await rawAsApp(issuer.user.id, async () => {
      await app.query("UPDATE pharmacy_issue_row SET received_units = units WHERE issue_id = $1::uuid", [t.id]);
      await app.query("UPDATE pharmacy_issue SET status = 'RECEIVED', version = version + 1 WHERE id = $1::uuid", [t.id]);
    });
    expect(failure?.code).toBe("HIS38");
    const done = await staff.browser.post(`${P}/transfers/${t.id}/receive`, { version: t.version, rows: t.rows.map((r) => ({ rowId: r.id, receivedUnits: r.units })), reason: null }, key());
    expect(done.status, JSON.stringify(done.body)).toBe(200);
  });
});

describe("ST-V1  the counter cannot learn the system quantity from a cancelled count or a withdrawn count adjustment", () => {
  /** A PHARMACY-kind store of its own with `units` of one new batch on record, and a counter granted unit_stores on its unit only. */
  async function world(units) {
    const store = await newStore();
    const d = await newDrug({ inFormulary: true });
    const s = await stockIn(store.id, d.id, units);
    const counter = await loginAs(ctx, { roles: ["unit_stores"], unitId: store.unitId });
    return { store, d, s, counter };
  }

  it("a cancelled count shows no system quantity, so a recount cannot close a shortage with no adjustment", async () => {
    const w = await world(20);
    const who = w.counter.browser;
    const first = await who.post(`${P}/counts`, { storeCode: w.store.code, itemKind: null }, key());
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const c1 = first.body.count;
    expect((await who.put(`${P}/counts/${c1.id}/lines`, { entries: [{ lineId: c1.lines[0].id, countedUnits: 0 }] })).status).toBe(200);
    const cancelled = await who.post(`${P}/counts/${c1.id}/cancel`, { version: c1.version, reason: "Started on the wrong shelf" });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.count.lines[0].systemUnits).toBeUndefined();
    expect(cancelled.body.count.lines[0].differenceUnits).toBeUndefined();
  });

  it("the counter cannot withdraw their count's adjustment (only an approver rejects it)", async () => {
    const w = await world(20);
    const who = w.counter.browser;
    const c1 = (await who.post(`${P}/counts`, { storeCode: w.store.code, itemKind: null }, key())).body.count;
    const rec = await who.put(`${P}/counts/${c1.id}/lines`, { entries: [{ lineId: c1.lines[0].id, countedUnits: 17 }] });
    const sub = await who.post(`${P}/counts/${c1.id}/submit`, { version: rec.body.count.version, reasons: [{ lineId: c1.lines[0].id, reason: "MISSING", note: null }] }, key());
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    const withdrawn = await who.post(`${APPROVALS}/${sub.body.approvalRequest.id}/withdraw`, { note: "Recount needed" });
    expect(withdrawn.status).toBe(409);
    const again = await who.post(`${P}/counts`, { storeCode: w.store.code, itemKind: null }, key());
    expect(again.status).toBe(409); // the count still waits for its adjustment
    expect(await onHand(w.store.id, w.s.batchId)).toBe(20);
    await withTriggersOff("approval_request", ["approval_request_guard"], (c) =>
      c.query("UPDATE approval_request SET status = 'REJECTED', decision_note = 'Test cleanup', decided_by_id = $1::uuid, decided_at = now() WHERE id = $2::uuid", [ms.user.id, sub.body.approvalRequest.id]),
    ).catch(() => {});
  });
});

describe("ST-V2  on-hand stays out of the approval detail and the OT item search while the caller counts the store", () => {
  it("the approval detail of an adjustment shows onHandNow to an approver only", async () => {
    const store = await newStore();
    const d = await newDrug({ inFormulary: true });
    const s = await stockIn(store.id, d.id, 20);
    const c1 = (await keeper.browser.post(`${P}/counts`, { storeCode: store.code, itemKind: null }, key())).body.count;
    const rec = await keeper.browser.put(`${P}/counts/${c1.id}/lines`, { entries: [{ lineId: c1.lines[0].id, countedUnits: 17 }] });
    const sub = await keeper.browser.post(`${P}/counts/${c1.id}/submit`, { version: rec.body.count.version, reasons: [{ lineId: c1.lines[0].id, reason: "MISSING", note: null }] }, key());
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    const id = sub.body.approvalRequest.id;
    const mine = await keeper.browser.get(`${APPROVALS}/${id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.request.detail.adjustment.lines[0].onHandNow).toBeUndefined();
    const theirs = await ms.browser.get(`${APPROVALS}/${id}`);
    expect(theirs.body.request.detail.adjustment.lines[0].onHandNow).toBe(20);
    expect((await decide(ms, id)).status).toBe(200);
    expect(await onHand(store.id, s.batchId)).toBe(17);
  });

  it("the OT store item search leaves out on-hand while the nurse counts the OT store", async () => {
    const [ot] = await rows("SELECT id::text AS id, unit_id::text AS \"unitId\" FROM pharmacy_store WHERE code = 'OT'");
    const nurse = await loginAs(ctx, { roles: ["ot_nurse"], unitId: ot.unitId });
    const d = await newDrug({ inFormulary: true });
    await stockIn(ot.id, d.id, 13);
    const start = await nurse.browser.post(`${P}/counts`, { storeCode: "OT", itemKind: null }, key());
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    const c = start.body.count;
    try {
      const found = await nurse.browser.post(`${OTAPI}/store-items/search`, { q: d.code });
      expect(found.status).toBe(200);
      expect(found.body.rows[0].batches).toHaveLength(1);
      expect(found.body.rows[0].batches[0].onHand).toBeUndefined();
      expect(found.body.rows[0].onHand).toBeUndefined();
    } finally {
      await nurse.browser.post(`${P}/counts/${c.id}/cancel`, { version: c.version, reason: "Probe cleanup" });
    }
  });
});

describe("ST-V4  a purchase-order request with no order behind it does not crash the Inbox", () => {
  it("the medical superintendent's Inbox answers 200", async () => {
    const maker = await loginAs(ctx, { roles: ["purchase_officer"] });
    await withTriggersOff("approval_request", ["approval_request_guard"], async (c) => {
      await c.query("SELECT set_config('app.user_id', $1, true)", [maker.user.id]);
      await c.query("INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ('pharmacy.purchase_order', $1::uuid, 'Orphan probe', $2)", [randomUUID(), randomUUID().replaceAll("-", "").repeat(2)]);
    });
    try {
      const inbox = await ms.browser.get("/api/v1/approvals/inbox");
      expect(inbox.status, JSON.stringify(inbox.body)).toBe(200);
    } finally {
      await withTriggersOff("approval_request", ["approval_request_guard"], (c) =>
        c.query("UPDATE approval_request SET status = 'REJECTED', decision_note = 'Test cleanup', decided_by_id = $1::uuid, decided_at = now() WHERE summary = 'Orphan probe' AND status = 'PENDING'", [ms.user.id]),
      );
    }
  });
});
