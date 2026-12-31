// The database's own guarantees for dispensing to the ward, returns and credits (slice 20, migrations ward_dispensing_returns and
// ip_return_check_after_discharge), tried directly in SQL as the app role, every try rolled back (HIS28, HIS12, HIS17, 42501, 23514).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, testDb } from "#test/helpers.js";
import { IP, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";
import { P, pharmacyWorld, receiptLine, stockUp } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let pw;
let ph;
let app;
let storeId;
let adm; // an admission with a verified order, a line and a pending return
let pending; // an admission with an order PENDING_VERIFY
let batch; // { id, itemId, orderId, lineId, returnId }
let checked; // a checked return
let otherItemBatch;

const tag = () => randomUUID().slice(0, 8).toUpperCase();
async function batchOf(code, quantity) {
  const batchNo = `D${tag()}`;
  await stockUp(pw, [receiptLine(pw, code, batchNo, { quantity })]);
  return (await ownerExec("SELECT b.id::text AS id, b.item_id::text AS item FROM drug_batch b JOIN drug_item i ON i.id = b.item_id WHERE i.code = $1 AND b.batch_no = $2", [code, batchNo])).rows[0];
}
async function orderOf(code, verified) {
  const { admission } = await wardPatient(ctx, w);
  const res = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, { itemId: pw.item[code], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null }, key());
  expect(res.status).toBe(201);
  if (verified) expect((await ph.browser.post(`${P}/medication-orders/${res.body.order.id}/verify`, { version: res.body.order.version }, key())).status).toBe(200);
  return { admission, order: res.body.order };
}

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  pw = await pharmacyWorld(ctx);
  ph = pw.pharmacist;
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  storeId = (await ownerExec("SELECT id::text AS id FROM pharmacy_store WHERE code = 'OPD_PHARMACY'")).rows[0].id;
  const b = await batchOf("CET-10", 50);
  otherItemBatch = await batchOf("AMLO-5", 20);
  adm = await orderOf("CET-10", true);
  pending = await orderOf("CET-10", false);
  const d = await ph.browser.post(`${P}/ward-dispenses`, { admissionId: adm.admission.id, lines: [{ orderId: adm.order.id, quantity: 10, batchId: b.id }] }, key());
  expect(d.status, JSON.stringify(d.body)).toBe(201);
  const lineId = d.body.dispense.lines[0].id;
  const r = await w.nurseA.browser.post(`${IP}/admissions/${adm.admission.id}/medication-returns`, { lineId, labelCode: null, units: 3, reason: "NOT_NEEDED", note: null }, key());
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  batch = { id: b.id, itemId: b.item, orderId: adm.order.id, lineId, returnId: r.body.return.id };
  const r2 = await w.nurseA.browser.post(`${IP}/admissions/${adm.admission.id}/medication-returns`, { lineId, labelCode: null, units: 2, reason: "NOT_NEEDED", note: null }, key());
  const c = await ph.browser.post(`${P}/medication-returns/${r2.body.return.id}/check`, { version: 0, restocked: 2, discarded: 0, discardReason: null }, key());
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  checked = r2.body.return.id;
}, 300_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});

/** Runs fn as `userId` in a transaction that is always rolled back: the error's SQLSTATE, or null when fn succeeded. */
async function inTx(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    await app.query("ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}
const header = async (c, a) => {
  const s = await c.query(
    "INSERT INTO ip_dispense (dispense_no, admission_id, encounter_id, patient_id, store_id) VALUES ('WD' || lpad(nextval('ip_dispense_no_seq')::text, 7, '0'), $1, $2, $3, $4) RETURNING id::text AS id",
    [a.admission.id, a.admission.encounterId, a.admission.patient.id, storeId],
  );
  return s.rows[0].id;
};
const uid = (who) => who.user?.id ?? who.userId;
const code = () => Array.from({ length: 10 }, () => "ABCDEFGHJK"[Math.floor(Math.random() * 10)]).join("");
const lineSql = "INSERT INTO ip_dispense_line (dispense_id, order_id, item_id, batch_id, quantity, label_code) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::text AS id";

describe("ip_dispense and its lines (HIS28)", () => {
  it("lets only a pharmacist write a dispense, for an admission in the ward; nothing changes or is deleted", async () => {
    expect(await inTx(ph.user.id, (c) => header(c, adm))).toBeNull();
    for (const who of [w.nurseA, w.doctor, w.o.cashier]) expect(await inTx(uid(who), (c) => header(c, adm))).toBe("HIS28");
    const id = (await ownerExec("SELECT id::text AS id FROM ip_dispense LIMIT 1")).rows[0].id;
    expect(await inTx(ph.user.id, (c) => c.query("UPDATE ip_dispense SET store_id = store_id WHERE id = $1", [id]))).toBe("42501");
    expect(await inTx(ph.user.id, (c) => c.query("DELETE FROM ip_dispense WHERE id = $1", [id]))).toBe("42501");
    // the encounter and the patient must be the admission's own
    expect(await inTx(ph.user.id, (c) => c.query("INSERT INTO ip_dispense (dispense_no, admission_id, encounter_id, patient_id, store_id) VALUES ('WD' || lpad(nextval('ip_dispense_no_seq')::text, 7, '0'), $1, $2, $3, $4)", [adm.admission.id, adm.admission.encounterId, pending.admission.patient.id, storeId]))).toBe("HIS28");
  });

  it("refuses a line for an order that is not verified, of another admission, or for another drug; and one batch of another drug", async () => {
    const line = (orderId, itemId, batchId, over = {}) => async (c) => c.query(lineSql, [await header(c, adm), orderId, itemId, batchId, over.q ?? 2, over.code ?? code()]);
    expect(await inTx(ph.user.id, line(batch.orderId, batch.itemId, batch.id))).toBeNull();
    expect(await inTx(ph.user.id, async (c) => c.query(lineSql, [await header(c, pending), pending.order.id, batch.itemId, batch.id, 2, code()]))).toBe("HIS28"); // pending order
    expect(await inTx(ph.user.id, line(pending.order.id, batch.itemId, batch.id))).toBe("HIS28"); // an order of another admission
    expect(await inTx(ph.user.id, line(batch.orderId, otherItemBatch.item, otherItemBatch.id))).toBe("HIS28"); // another drug
    expect(await inTx(ph.user.id, line(batch.orderId, batch.itemId, otherItemBatch.id))).toBe("HIS28"); // a batch of another drug
    expect(await inTx(w.nurseA.user.id, line(batch.orderId, batch.itemId, batch.id))).toBe("HIS28"); // not a pharmacist
  });

  it("refuses a stopped order, a bad quantity, a bad or repeated label code, and a line outside its dispense's transaction", async () => {
    // a stopped order is no longer VERIFIED
    const stopped = await orderOf("CET-10", true);
    const stop = await w.doctor.browser.post(`${IP}/medication-orders/${stopped.order.id}/stop`, { version: stopped.order.version + 1, reason: "Not needed" }, key());
    expect(stop.status).toBe(200);
    expect(await inTx(ph.user.id, async (c) => c.query(lineSql, [await header(c, stopped), stopped.order.id, batch.itemId, batch.id, 2, code()]))).toBe("HIS28");
    const ok = (q, label) => async (c) => c.query(lineSql, [await header(c, adm), batch.orderId, batch.itemId, batch.id, q, label]);
    expect(await inTx(ph.user.id, ok(0, code()))).toBe("23514");
    expect(await inTx(ph.user.id, ok(2, "abcdefghjk"))).toBe("23514"); // lower case
    expect(await inTx(ph.user.id, ok(2, "ABCDEFGHI1"))).toBe("23514"); // I and 1 are not in the alphabet
    const existing = (await ownerExec("SELECT label_code FROM ip_dispense_line WHERE id = $1", [batch.lineId])).rows[0].label_code;
    expect(await inTx(ph.user.id, ok(2, existing))).toBe("23505");
    const oldHeader = (await ownerExec("SELECT dispense_id::text AS d FROM ip_dispense_line WHERE id = $1", [batch.lineId])).rows[0].d;
    expect(await inTx(ph.user.id, (c) => c.query(lineSql, [oldHeader, batch.orderId, batch.itemId, batch.id, 2, code()]))).toBe("HIS28"); // the header of an earlier transaction
  });

  it("makes a line complete in its own transaction: stock out, a charge, and for an H1 drug the register; the charge is the batch's price", async () => {
    const complete = (fn) => async (c) => {
      const lineId = (await c.query(lineSql, [await header(c, adm), batch.orderId, batch.itemId, batch.id, 2, code()])).rows[0].id;
      await fn(c, lineId);
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    };
    expect(await inTx(ph.user.id, complete(async () => {}))).toBe("HIS28"); // no stock row, no charge
    expect(await inTx(ph.user.id, complete((c, id) => c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1, $2, -2, 'IP_DISPENSE', $3)", [storeId, batch.id, id])))).toBe("HIS28"); // stock but no charge
    // the ledger refuses a movement that is not the line's, and stock never goes below zero
    expect(await inTx(ph.user.id, complete((c, id) => c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1, $2, -1, 'IP_DISPENSE', $3)", [storeId, batch.id, id])))).toBe("HIS17");
    expect(await inTx(ph.user.id, complete((c, id) => c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1, $2, 2, 'IP_DISPENSE_CANCEL', $3)", [storeId, batch.id, id])))).toBe("HIS17");
    expect(await inTx(ph.user.id, complete((c, id) => c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1, $2, -2, 'IP_DISPENSE', $3)", [storeId, otherItemBatch.id, id])))).toBe("HIS17");
    const price = (extra) => (c, id) =>
      c.query(
        `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, price_list_id, amount_paise, service_date, description, quantity)
         SELECT $1, $2, 'PHARMACY_IP_DISPENSE_LINE', $3, 'CHARGE', e.price_list_id, $4, hospital_today(), g.name || ' ' || i.strength, 2
           FROM encounter e, drug_item i JOIN drug_generic g ON g.id = i.generic_id WHERE e.id = $2 AND i.id = $5`,
        [adm.admission.patient.id, adm.admission.encounterId, id, 500 + extra, batch.itemId],
      );
    expect(await inTx(ph.user.id, complete(async (c, id) => { await c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1, $2, -2, 'IP_DISPENSE', $3)", [storeId, batch.id, id]); await price(1)(c, id); }))).toBe("HIS12");
    expect(await inTx(ph.user.id, complete(async (c, id) => { await c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1, $2, -2, 'IP_DISPENSE', $3)", [storeId, batch.id, id]); await price(0)(c, id); }))).toBeNull(); // Rs 5.00: 2 x Rs 2.50
  });

  it("cancels only once, by a pharmacist, and never changes any other column", async () => {
    const update = (sql) => (c) => c.query(sql, [batch.lineId]);
    expect(await inTx(ph.user.id, update("UPDATE ip_dispense_line SET quantity = 1 WHERE id = $1"))).toBe("42501");
    expect(await inTx(ph.user.id, update("UPDATE ip_dispense_line SET batch_id = batch_id, version = version WHERE id = $1"))).toBe("42501");
    expect(await inTx(ph.user.id, update("DELETE FROM ip_dispense_line WHERE id = $1"))).toBe("42501");
    // a line with a return is not cancelled, even by the pharmacist
    expect(await inTx(ph.user.id, update("UPDATE ip_dispense_line SET cancelled_at = now(), cancelled_by_id = public.his_current_user_id(), cancel_reason = 'Mistake', version = version + 1 WHERE id = $1"))).toBe("HIS28");
    expect(await inTx(w.nurseA.user.id, update("UPDATE ip_dispense_line SET cancelled_at = now(), cancelled_by_id = public.his_current_user_id(), cancel_reason = 'Mistake', version = version + 1 WHERE id = $1"))).toBe("HIS28");
  });
});

describe("ip_med_return (HIS28)", () => {
  const insert = (over = {}) => async (c) => {
    const v = { admission: adm.admission.id, enc: adm.admission.encounterId, patient: adm.admission.patient.id, line: batch.lineId, units: 1, ...over };
    return c.query("INSERT INTO ip_med_return (admission_id, encounter_id, patient_id, line_id, units, reason) VALUES ($1, $2, $3, $4, $5, 'NOT_NEEDED')", [v.admission, v.enc, v.patient, v.line, v.units]);
  };
  it("lets only a nurse of the ward the patient is in return units, within what is left (10 supplied, 5 already returned)", async () => {
    expect(await inTx(w.nurseA.user.id, insert({ units: 5 }))).toBeNull();
    expect(await inTx(w.nurseA.user.id, insert({ units: 6 }))).toBe("HIS28");
    expect(await inTx(w.nurseA.user.id, insert({ units: 0 }))).toBe("23514");
    expect(await inTx(w.nurseB.user.id, insert())).toBe("HIS28"); // another ward
    for (const who of [ph, w.doctor, w.o.cashier]) expect(await inTx(uid(who), insert())).toBe("HIS28");
    expect(await inTx(w.nurseA.user.id, insert({ patient: pending.admission.patient.id }))).toBe("HIS28");
  });

  it("checks once, by a pharmacist, the units adding up, and never changes anything else", async () => {
    const check = (set) => (c) => c.query(`UPDATE ip_med_return SET ${set} WHERE id = $1`, [batch.returnId]);
    const ok = "status = 'CHECKED', restocked = 2, discarded = 1, discard_reason = 'DAMAGED', version = 1";
    expect(await inTx(ph.user.id, async (c) => { await check(ok)(c); await c.query("SET CONSTRAINTS ALL IMMEDIATE"); })).toBe("HIS28"); // the credit and the ledger row of a checked return come in the same transaction
    expect(await inTx(w.nurseA.user.id, check(ok))).toBe("HIS28");
    expect(await inTx(ph.user.id, check("status = 'CHECKED', restocked = 1, discarded = 1, discard_reason = 'DAMAGED', version = 1"))).toBe("23514");
    expect(await inTx(ph.user.id, check("status = 'CHECKED', restocked = 3, discarded = 0, discard_reason = 'DAMAGED', version = 1"))).toBe("23514");
    expect(await inTx(ph.user.id, check("status = 'CHECKED', restocked = 2, discarded = 1, discard_reason = 'DAMAGED', version = 4"))).toBe("HIS28");
    expect(await inTx(ph.user.id, check("units = 1"))).toBe("42501");
    expect(await inTx(ph.user.id, check("restocked = 1"))).toBe("HIS28");
    expect(await inTx(ph.user.id, (c) => c.query("DELETE FROM ip_med_return WHERE id = $1", [batch.returnId]))).toBe("42501");
    // a checked return is final
    expect(await inTx(ph.user.id, (c) => c.query("UPDATE ip_med_return SET discarded = 0, restocked = 2, version = 2 WHERE id = $1", [checked]))).toBe("HIS28");
  });
});

describe("charge_credit (HIS28)", () => {
  const credit = (over = {}) => (c) => {
    const v = { charge: null, ret: checked, units: 2, amount: 500, ...over };
    return c.query(
      `INSERT INTO charge_credit (charge_id, patient_id, encounter_id, return_id, units, amount_paise)
       SELECT ch.id, ch.patient_id, ch.encounter_id, $2, $3, $4 FROM charge ch WHERE ch.source_id = $1 AND ch.entry_type = 'CHARGE'`,
      [batch.lineId, v.ret, v.units, v.amount],
    );
  };
  it("is for all the units of a CHECKED return at the batch price, once, and never changes", async () => {
    // the checked return (2 units) was credited by the service: its credit exists, so a second one is refused by the unique return id
    expect((await ownerExec("SELECT count(*) AS n FROM charge_credit WHERE return_id = $1", [checked])).rows[0].n).toBe("1");
    expect(await inTx(ph.user.id, credit())).toBe("23505");
    expect(await inTx(ph.user.id, credit({ ret: batch.returnId, units: 3, amount: 750 }))).toBe("HIS28"); // the return is not checked
    expect(await inTx(ph.user.id, credit({ units: 3, amount: 750 }))).toBe("HIS28"); // not the return's units
    const id = (await ownerExec("SELECT id::text AS id FROM charge_credit WHERE return_id = $1", [checked])).rows[0].id;
    expect(await inTx(ph.user.id, (c) => c.query("UPDATE charge_credit SET amount_paise = 1 WHERE id = $1", [id]))).toBe("42501");
    expect(await inTx(ph.user.id, (c) => c.query("DELETE FROM charge_credit WHERE id = $1", [id]))).toBe("42501");
  });
  it("is never another amount than the returned units at the batch price", async () => {
    // a second checked return inside a transaction, credited with a wrong amount
    const wrong = (amount) => async (c) => {
      await c.query("UPDATE ip_med_return SET status = 'CHECKED', restocked = 0, discarded = 3, discard_reason = 'OPENED', version = 1 WHERE id = $1", [batch.returnId]);
      await credit({ ret: batch.returnId, units: 3, amount })(c);
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    };
    expect(await inTx(ph.user.id, wrong(751))).toBe("HIS28");
    expect(await inTx(ph.user.id, wrong(749))).toBe("HIS28");
    expect(await inTx(ph.user.id, wrong(750))).toBeNull();
  });
});

describe("the registers hold a line of either kind", () => {
  it("refuses a row with neither line id or both, and a ward line of the wrong schedule", async () => {
    expect(await inTx(ph.user.id, (c) => c.query("INSERT INTO h1_register (dispensed_at) VALUES (now())"))).not.toBeNull();
    expect(await inTx(ph.user.id, (c) => c.query("INSERT INTO h1_register (ip_dispense_line_id) VALUES ($1)", [batch.lineId]))).toBe("HIS17"); // the line is not an H1 drug, and not made in this transaction
    expect(await inTx(ph.user.id, (c) => c.query("INSERT INTO narcotic_register (ip_dispense_line_id) VALUES ($1)", [batch.lineId]))).toBe("HIS17");
    expect(await inTx(ph.user.id, (c) => c.query("UPDATE h1_register SET quantity = 1"))).toBe("42501");
  });
});
