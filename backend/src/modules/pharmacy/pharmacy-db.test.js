// The database's own guarantees for slice 8 (migrations opd_dispensing*), tried directly in SQL as
// the app role: stock moves only through the ledger (HIS17), the ledger, receipts and registers are
// insert-only, no negative stock, one active dispense per prescription, a hand-over only once paid and
// with its register row, a paid dispense is never cancelled, a medicine charge has no service or tariff
// and never an exception, and a doctor's cancel of a prescription with an active dispense is refused.
// Uses CET-10 and AMOX-500 (each file of this slice keeps to its own batches).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerClient, testDb } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { dispense, inDays, payMedicines, pharmacyWorld, receiptLine, signedRx, stockUp } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let o;
let owner;
let app;
let pharmacistId;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await pharmacyWorld(ctx);
  o = await opdWorld(ctx);
  pharmacistId = w.pharmacist.user.id;
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  expect((await openSession(o.cashier.browser)).status).toBe(201);
  await stockUp(w, [receiptLine(w, "CET-10", "ZB-1", { quantity: 300 }), receiptLine(w, "AMOX-500", "PB-1", { quantity: 300 })]);
});
afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

async function inTx(client, userId, fn) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(client);
    await client.query("COMMIT");
    return null;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}
const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;
const app_ = (fn, userId = pharmacistId) => inTx(app, userId, fn);
const prepared = async (code = "CET-10", quantity = 10) => {
  const rx = await signedRx(ctx, w, o, [[code]]);
  const res = await dispense(w.pharmacist.browser, rx, [[code, { quantity }]]);
  expect(res.status).toBe(201);
  return { rx, d: res.body.dispense };
};

describe("stock", () => {
  it("is moved only by the ledger: a direct balance write is refused for the app and the owner alike", async () => {
    const batch = (await q(owner, "SELECT b.id::text AS id FROM drug_batch b WHERE b.batch_no = 'ZB-1'"))[0].id;
    expect(await app_((c) => c.query("UPDATE stock_balance SET on_hand = 999999 WHERE batch_id = $1", [batch]))).toBe("HIS17");
    expect(await app_((c) => c.query("INSERT INTO stock_balance (store_id, batch_id, on_hand) SELECT store_id, $1, 5 FROM stock_balance LIMIT 1", [batch]))).not.toBeNull();
    expect(await inTx(owner, pharmacistId, (c) => c.query("UPDATE stock_balance SET on_hand = -1 WHERE batch_id = $1", [batch]))).toBe("HIS17");
  });

  it("has an append-only ledger: no update, no delete, and a movement must match its document", async () => {
    const [row] = await q(owner, "SELECT l.id::text AS id, l.store_id::text AS store, l.batch_id::text AS batch, l.source_id::text AS source FROM stock_ledger l JOIN drug_batch b ON b.id = l.batch_id WHERE b.batch_no = 'ZB-1' LIMIT 1");
    expect(await app_((c) => c.query("UPDATE stock_ledger SET quantity = 1 WHERE id = $1", [row.id]))).toBe("42501");
    expect(await app_((c) => c.query("DELETE FROM stock_ledger WHERE id = $1", [row.id]))).toBe("42501");
    // A second receipt movement for a line already received, or of another size, is not its document.
    expect(await app_((c) => c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1, $2, 7, 'RECEIPT', $3)", [row.store, row.batch, row.source]))).not.toBeNull();
    expect(await app_((c) => c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1, $2, -50, 'DISPENSE', $3)", [row.store, row.batch, row.source]))).not.toBeNull();
  });

  it("has insert-only receipts and batches whose identity cannot change", async () => {
    expect(await app_((c) => c.query("UPDATE goods_receipt SET invoice_no = 'X1'"))).toBe("42501");
    expect(await app_((c) => c.query("DELETE FROM goods_receipt_line"))).toBe("42501");
    expect(await app_((c) => c.query("UPDATE drug_batch SET expiry_date = expiry_date + 400 WHERE batch_no = 'ZB-1'"))).not.toBeNull();
    expect(await app_((c) => c.query("UPDATE drug_batch SET mrp_pack_paise = 1 WHERE batch_no = 'ZB-1'"))).not.toBeNull();
  });

  it("refuses a goods receipt line that expires within 90 days, even in SQL", async () => {
    const [line] = await q(owner, "SELECT l.receipt_id::text AS receipt, l.batch_id::text AS batch, l.item_id::text AS item FROM goods_receipt_line l JOIN drug_batch b ON b.id = l.batch_id WHERE b.batch_no = 'ZB-1' LIMIT 1");
    const near = await app_(async (c) => {
      const [b] = await q(c, "INSERT INTO drug_batch (item_id, batch_no, expiry_date, pack_size, mrp_pack_paise, cost_pack_paise) VALUES ($1, 'ZB-NEAR', $2::date, 10, 2500, 1500) RETURNING id::text AS id", [line.item, inDays(30)]);
      await c.query("INSERT INTO goods_receipt_line (receipt_id, batch_id, item_id, quantity, pack_size, mrp_pack_paise, cost_pack_paise, expiry_date) VALUES ($1, $2, $3, 10, 10, 2500, 1500, $4::date)", [line.receipt, b.id, line.item, inDays(30)]);
    });
    expect(near).not.toBeNull();
  });
});

describe("dispense", () => {
  it("allows one active dispense per prescription, even in SQL", async () => {
    const { rx, d } = await prepared();
    const err = await app_((c) =>
      c.query("INSERT INTO dispense (prescription_id, encounter_id, patient_id, store_id) SELECT prescription_id, encounter_id, patient_id, store_id FROM dispense WHERE id = $1", [d.id]),
    );
    expect(err).toBe("23505");
    expect(rx.rxId).toBe(d.prescriptionId);
  });

  it("is handed over only once paid: an unpaid hand-over is refused", async () => {
    const { d } = await prepared();
    expect(await app_((c) => c.query("UPDATE dispense SET status = 'HANDED_OVER', version = version + 1 WHERE id = $1", [d.id]))).toBe("HIS17");
    expect((await q(owner, "SELECT status::text AS s FROM dispense WHERE id = $1", [d.id]))[0].s).toBe("PREPARED");
  });

  it("is never cancelled once a charge is paid, and a cancel needs its stock put back in the same transaction", async () => {
    const { d } = await prepared("AMOX-500", 10);
    expect(await app_((c) => c.query("UPDATE dispense SET status = 'CANCELLED', version = version + 1, cancel_reason = 'No stock put back' WHERE id = $1", [d.id]))).toBe("HIS17");
    const paid = await payMedicines(o.cashier.browser, d.id, { mode: "CASH", expectedAmountPaise: d.payment.amountPaise });
    expect(paid.status).toBe(201);
    expect(await app_((c) => c.query("UPDATE dispense SET status = 'CANCELLED', version = version + 1, cancel_reason = 'Too late' WHERE id = $1", [d.id]))).toBe("HIS17");
  });

  it("refuses a hand-over of an H1 line without its register row, at commit", async () => {
    await inTx(owner, pharmacistId, (c) => c.query("UPDATE drug_item SET schedule = 'H1' WHERE code = 'AMOX-500'"));
    try {
      const { d } = await prepared("AMOX-500", 10);
      expect((await payMedicines(o.cashier.browser, d.id, { mode: "CASH", expectedAmountPaise: d.payment.amountPaise })).status).toBe(201);
      expect(await app_((c) => c.query("UPDATE dispense SET status = 'HANDED_OVER', version = version + 1 WHERE id = $1", [d.id]))).toBe("HIS17");
    } finally {
      await inTx(owner, pharmacistId, (c) => c.query("UPDATE drug_item SET schedule = 'H' WHERE code = 'AMOX-500'"));
    }
  });

  it("keeps the registers insert-only, and refuses a hand-written row for a dispense not handed over", async () => {
    const { d } = await prepared();
    const lineId = (await q(owner, "SELECT id::text AS id FROM dispense_line WHERE dispense_id = $1", [d.id]))[0].id;
    expect(await app_((c) => c.query("INSERT INTO h1_register (dispense_line_id) VALUES ($1)", [lineId]))).not.toBeNull();
    expect(await app_((c) => c.query("UPDATE h1_register SET quantity = 1"))).toBe("42501");
    expect(await app_((c) => c.query("DELETE FROM h1_register"))).toBe("42501");
    expect(await app_((c) => c.query("UPDATE narcotic_register SET quantity = 1"))).toBe("42501");
    expect(await app_((c) => c.query("DELETE FROM narcotic_register"))).toBe("42501");
  });

  it("keeps a dispense's lines, batches and bounces insert-only", async () => {
    const { d } = await prepared();
    expect(await app_((c) => c.query("DELETE FROM dispense_line WHERE dispense_id = $1", [d.id]))).toBe("42501");
    expect(await app_((c) => c.query("UPDATE dispense_line_batch SET quantity = 1"))).toBe("42501");
    expect(await app_((c) => c.query("DELETE FROM dispense_bounce"))).toBe("42501");
  });

  it("refuses the doctor's cancel of a prescription with an active dispense, in SQL too", async () => {
    const { rx } = await prepared();
    const err = await app_((c) => c.query("UPDATE prescription SET status = 'CANCELLED', version = version + 1, cancel_reason = 'Changed mind' WHERE id = $1", [rx.rxId]), o.doctor.userId);
    expect(err).toBe("HIS15");
    expect((await q(owner, "SELECT status::text AS s FROM prescription WHERE id = $1", [rx.rxId]))[0].s).toBe("SIGNED");
  });
});

describe("the medicine charge", () => {
  it("has no service, tariff or doctor, can never get a charge exception, and is never changed", async () => {
    const { rx } = await prepared();
    const [c] = await q(owner, "SELECT id::text AS id FROM charge WHERE source_type = 'PHARMACY_DISPENSE_LINE' AND encounter_id = $1 AND entry_type = 'CHARGE'", [rx.visit.id]);
    const service = (await q(owner, "SELECT id::text AS id FROM billable_service LIMIT 1"))[0].id;
    expect(await inTx(owner, pharmacistId, (x) => x.query("UPDATE charge SET service_id = $2 WHERE id = $1", [c.id, service]))).not.toBeNull();
    expect(await app_((x) => x.query("UPDATE charge SET amount_paise = 1 WHERE id = $1", [c.id]))).not.toBeNull();
    expect(await app_((x) => x.query("DELETE FROM charge WHERE id = $1", [c.id]))).toBe("42501");
    expect(
      await inTx(owner, pharmacistId, (x) =>
        x.query("INSERT INTO charge_exception (charge_id, source_type, source_id) SELECT id, source_type, source_id FROM charge WHERE id = $1", [c.id]),
      ),
    ).not.toBeNull();
  });
});
