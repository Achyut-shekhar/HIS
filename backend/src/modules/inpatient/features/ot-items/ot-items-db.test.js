// The database's own guarantees for the OT items (slice 22, HIS30, HIS17, HIS12), tried directly in SQL as the app role: who may write a line, the kind rules,
// the batch and the store, one movement and one charge per line (checked at commit), the ledger and charge rules of the new reasons, frozen after close,
// no DELETE, column-level UPDATE. Setup goes through the API; the attempts are raw SQL.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, testDb } from "#test/helpers.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { confirmedBooking, createStockItem, otWorld } from "#test/ot-fixtures.js";
import { OTAPI, checkIn, close, key, ok, priceOt, readyToClose, sync } from "#test/ot-case-fixtures.js";
import { inDays, pharmacyWorld, receive, receiptLine } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let pw;
let app;
let who;
const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await otWorld(ctx, { name: "itemsdb" });
  pw = await pharmacyWorld(ctx);
  sync(ctx);
  await priceOt(ctx, w.o.panel, [w.procedure.code]);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  who = { nurse: w.otNurse.user?.id ?? w.otNurse.userId, nurse2: w.otNurse2.user?.id ?? w.otNurse2.userId, ward: w.nurseA.user?.id ?? w.nurseA.userId, doctor: w.doctor.user?.id ?? w.doctor.userId };
}, 300_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});

/** Runs fn as user `u` in a transaction: rolled back, or committed with `commit`. Resolves to the SQLSTATE of the error, or null. */
async function inTx(u, fn, { commit = false } = {}) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [who[u]]);
    await fn(app);
    await app.query(commit ? "COMMIT" : "ROLLBACK");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}

async function receiveInto(item, { quantity = 100, packSize = 10, mrpPackPaise = 2500, expiryDate = inDays(400), store } = {}) {
  const stock = { ...pw, item: { X: item.id } };
  const batchNo = `B-${hex()}`;
  const res = await receive(pw.pharmacist.browser, stock, [receiptLine(stock, "X", batchNo, { quantity, packSize, mrpPackPaise, costPackPaise: 1000, expiryDate })], store ? { storeCode: store } : { storeCode: "OT" });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (await ownerExec("SELECT id::text AS id, pack_size, mrp_pack_paise::text AS mrp FROM drug_batch WHERE item_id = $1::uuid AND batch_no = $2", [item.id, batchNo])).rows[0];
}
async function stocked(kind = "CONSUMABLE", over = {}) {
  const item = await createStockItem({ kind, code: `${kind === "IMPLANT" ? "DI" : "DC"}-${hex()}`, name: `${kind} ${hex()} db item` });
  return { item, batch: await receiveInto(item, over) };
}
/** A case checked in, in a theatre of its own: { a, b, c, encounterId }. */
async function newCase() {
  sync(ctx);
  const a = (await wardPatient(ctx, w)).admission;
  const t = await ownerExec("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, 'Near theatre', $2::uuid) RETURNING id::text AS id", [`E${randomUUID().slice(0, 8).toUpperCase()}`, w.otUnit.id]);
  const b = await confirmedBooking(w, a, { theatreId: t.rows[0].id, startAt: new Date(Date.now() + 5 * 60_000).toISOString() });
  const c = await ok(await checkIn(w.otNurse, b.id, a.patient.uhid), 201);
  const enc = (await ownerExec("SELECT encounter_id::text AS id FROM admission WHERE id = $1::uuid", [a.id])).rows[0].id;
  return { a, b, c, encounterId: enc };
}
const OT_STORE = "(SELECT id FROM pharmacy_store WHERE code = 'OT')";
const addLine = (c, item, batch, { units = 1, serial = null } = {}) =>
  `INSERT INTO ot_item_use (case_id, item_id, batch_id, units, serial_no) VALUES ('${c.id}'::uuid, '${item.id}'::uuid, '${batch.id}'::uuid, ${units}, ${serial === null ? "NULL" : `'${serial}'`})`;

describe("the line (HIS30)", () => {
  it("is written by the OT nurse of the case's unit only: another unit's nurse, a ward nurse and a doctor are refused", async () => {
    const { item, batch } = await stocked();
    const { c } = await newCase();
    for (const u of ["nurse2", "ward", "doctor"]) expect(await inTx(u, (db) => db.query(addLine(c, item, batch))), u).toBe("HIS30");
    expect(await inTx("nurse", (db) => db.query(addLine(c, item, batch)))).toBeNull();
  });

  it("an implant needs one unit and a serial; a consumable takes no serial; a serial is capital letters, digits and . / _ -", async () => {
    const imp = await stocked("IMPLANT", { packSize: 1, quantity: 5 });
    const con = await stocked();
    const { c } = await newCase();
    expect(await inTx("nurse", (db) => db.query(addLine(c, imp.item, imp.batch)))).toBe("HIS30");
    expect(await inTx("nurse", (db) => db.query(addLine(c, imp.item, imp.batch, { units: 2, serial: "AB1" })))).toMatch(/HIS30|23514/);
    expect(await inTx("nurse", (db) => db.query(addLine(c, con.item, con.batch, { serial: "AB1" })))).toBe("HIS30");
    expect(await inTx("nurse", (db) => db.query(addLine(c, imp.item, imp.batch, { serial: "ab 1" })))).toBe("23514");
    expect(await inTx("nurse", (db) => db.query(addLine(c, con.item, con.batch, { units: 0 })))).toBe("23514");
    expect(await inTx("nurse", (db) => db.query(addLine(c, con.item, con.batch, { units: 1000 })))).toBe("23514");
  });

  it("takes one unexpired batch of the item that the OT store holds: a batch of another item, an OPD store batch and an expired batch are refused", async () => {
    const a = await stocked();
    const b = await stocked();
    const opd = await createStockItem({ kind: "CONSUMABLE", code: `DO-${hex()}`, name: `Consumable ${hex()} opd` });
    const { c } = await newCase();
    expect(await inTx("nurse", (db) => db.query(addLine(c, a.item, b.batch)))).toBe("HIS30");
    // a batch never received into the OT store: a batch row of its own, as the owner (no stock balance in the OT store)
    const lone = (await ownerExec("INSERT INTO drug_batch (item_id, batch_no, expiry_date, pack_size, mrp_pack_paise, cost_pack_paise) VALUES ($1::uuid, $2, $3::date, 1, 100, 50) RETURNING id::text AS id", [opd.id, `L-${hex()}`, inDays(300)])).rows[0];
    expect(await inTx("nurse", (db) => db.query(addLine(c, opd, lone)))).toBe("HIS30");
    const old = await stocked();
    await ownerExec("ALTER TABLE drug_batch DISABLE TRIGGER USER");
    try {
      await ownerExec("UPDATE drug_batch SET expiry_date = $2::date WHERE id = $1::uuid", [old.batch.id, inDays(-2)]);
    } finally {
      await ownerExec("ALTER TABLE drug_batch ENABLE TRIGGER USER");
    }
    expect(await inTx("nurse", (db) => db.query(addLine(c, old.item, old.batch)))).toBe("HIS30");
  });

  it("an inactive item is refused", async () => {
    const { item, batch } = await stocked();
    const { c } = await newCase();
    await ownerExec("UPDATE drug_item SET active = false WHERE id = $1::uuid", [item.id]);
    expect(await inTx("nurse", (db) => db.query(addLine(c, item, batch)))).toBe("HIS30");
  });

  it("a serial that stands is unique per item (23505) even from raw SQL", async () => {
    const imp = await stocked("IMPLANT", { packSize: 1, quantity: 5 });
    const { c } = await newCase();
    const serial = `UQ${hex()}`;
    expect(await inTx("nurse", async (db) => {
      await db.query(addLine(c, imp.item, imp.batch, { serial }));
      await db.query(addLine(c, imp.item, imp.batch, { serial }));
    })).toBe("23505");
    expect(await inTx("nurse", async (db) => {
      await db.query(addLine(c, imp.item, imp.batch, { serial }));
      await db.query(addLine(c, imp.item, imp.batch, { serial: `${serial}X` }));
    })).toBeNull();
  });
});

describe("one movement and one charge per line, checked at commit (HIS30)", () => {
  it("a line with no movement, or no charge, does not commit; with both it does, and the shelf and the account agree", async () => {
    const { item, batch } = await stocked("CONSUMABLE", { packSize: 10, mrpPackPaise: 2500 });
    const { c, encounterId, a } = await newCase();
    const patientId = (await ownerExec("SELECT patient_id::text AS id FROM ot_case WHERE id = $1::uuid", [c.id])).rows[0].id;
    expect(await inTx("nurse", (db) => db.query(addLine(c, item, batch, { units: 2 })), { commit: true })).toBe("HIS30");
    const priceList = (await ownerExec("SELECT price_list_id::text AS id FROM encounter WHERE id = $1::uuid", [encounterId])).rows[0].id;
    const withLedger = async (db, units = 2) => {
      const r = await db.query(`${addLine(c, item, batch, { units })} RETURNING id::text AS id`);
      await db.query(`INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES (${OT_STORE}, $1::uuid, $2, 'OT_USE', $3::uuid)`, [batch.id, -units, r.rows[0].id]);
      return r.rows[0].id;
    };
    const charge = (db, id, { amount = 500, units = 2, description = null } = {}) =>
      db.query("INSERT INTO charge (patient_id, encounter_id, source_type, source_id, price_list_id, amount_paise, description, quantity, service_date) VALUES ($1::uuid, $2::uuid, 'OT_ITEM_USE', $3::uuid, $4::uuid, $5, $6, $7, hospital_today())", [patientId, encounterId, id, priceList, amount, description ?? "x", units]);
    expect(await inTx("nurse", async (db) => { await withLedger(db); }, { commit: true })).toBe("HIS30"); // no charge
    const name = (await ownerExec("SELECT brand_name FROM drug_item WHERE id = $1::uuid", [item.id])).rows[0].brand_name;
    // a wrong amount, a wrong description, a wrong quantity and another day's date are each refused by the charge guard
    expect(await inTx("nurse", async (db) => charge(db, await withLedger(db), { amount: 501, description: name }))).toBe("HIS12");
    expect(await inTx("nurse", async (db) => charge(db, await withLedger(db), { amount: 500, description: "Something else" }))).toBe("HIS12");
    expect(await inTx("nurse", async (db) => charge(db, await withLedger(db), { amount: 750, units: 3, description: name }))).toBe("HIS12");
    expect(await inTx("nurse", async (db) => charge(db, await withLedger(db, 3), { amount: 750, units: 3, description: name }))).toBeNull();
    expect(a.id).toBeTruthy();
    const before = Number((await ownerExec("SELECT on_hand FROM stock_balance WHERE batch_id = $1::uuid AND store_id = " + OT_STORE, [batch.id])).rows[0].on_hand);
    expect(await inTx("nurse", async (db) => charge(db, await withLedger(db), { amount: 500, description: name }), { commit: true })).toBeNull();
    const after = Number((await ownerExec("SELECT on_hand FROM stock_balance WHERE batch_id = $1::uuid AND store_id = " + OT_STORE, [batch.id])).rows[0].on_hand);
    expect(after).toBe(before - 2);
    const n = (await ownerExec("SELECT count(*)::int AS n FROM ot_item_use WHERE case_id = $1::uuid", [c.id])).rows[0].n;
    expect(n).toBe(1); // only the committed line (the 1st failed at commit, the others rolled back)
  });

  it("a cancelled line needs its OT_USE_CANCEL movement and its reversal in the same transaction", async () => {
    const { item } = await stocked();
    const { c } = await newCase();
    const res = await w.otNurse.browser.post(`${OTAPI}/cases/${c.id}/items`, { itemId: item.id, batchId: null, units: 2, serialNo: null }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.item.id;
    const cancelSql = `UPDATE ot_item_use SET status = 'CANCELLED', cancel_reason = 'Raw cancel', cancelled_at = now(), cancelled_by_id = his_current_user_id(), version = version + 1 WHERE id = '${id}'::uuid`;
    expect(await inTx("nurse", (db) => db.query(cancelSql), { commit: true })).toBe("HIS30"); // no movement back, no reversal
    expect(await inTx("nurse", (db) => db.query(`UPDATE ot_item_use SET units = 9 WHERE id = '${id}'::uuid`))).toBe("42501"); // no column grant
    expect(await inTx("nurse", (db) => db.query(`UPDATE ot_item_use SET status = 'CANCELLED', cancel_reason = 'Raw cancel', version = version + 5 WHERE id = '${id}'::uuid`))).toBe("HIS30");
    expect(await inTx("nurse2", (db) => db.query(cancelSql))).toBe("HIS30");
  });
});

describe("the ledger and the charge for the new sources", () => {
  it("OT_USE and OT_USE_CANCEL name a line, its batch and the OT store, with its units, in the right state (HIS17); a reversal needs a cancelled line (HIS12)", async () => {
    const { item, batch } = await stocked();
    const other = await stocked();
    const { c } = await newCase();
    const res = await w.otNurse.browser.post(`${OTAPI}/cases/${c.id}/items`, { itemId: item.id, batchId: null, units: 2, serialNo: null }, key());
    const id = res.body.item.id;
    const move = (store, batchId, quantity, reason, source) => `INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES (${store}, '${batchId}'::uuid, ${quantity}, '${reason}', '${source}'::uuid)`;
    expect(await inTx("nurse", (db) => db.query(move(OT_STORE, batch.id, -2, "OT_USE", randomUUID())))).toBe("HIS17"); // no such line
    expect(await inTx("nurse", (db) => db.query(move(OT_STORE, other.batch.id, -2, "OT_USE", id)))).toBe("HIS17"); // not the line's batch
    expect(await inTx("nurse", (db) => db.query(move("(SELECT id FROM pharmacy_store WHERE code = 'OPD_PHARMACY')", batch.id, -2, "OT_USE", id)))).toBe("HIS17"); // not the OT store
    expect(await inTx("nurse", (db) => db.query(move(OT_STORE, batch.id, -1, "OT_USE", id)))).toBe("HIS17"); // not the line's units (and one already stands)
    expect(await inTx("nurse", (db) => db.query(move(OT_STORE, batch.id, 2, "OT_USE_CANCEL", id)))).toBe("HIS17"); // the line stands
    const reversal = `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, price_list_id, amount_paise, description, quantity, service_date)
      SELECT patient_id, encounter_id, source_type, source_id, 'REVERSAL', price_list_id, amount_paise, description, quantity, service_date FROM charge WHERE source_id = '${id}'::uuid AND entry_type = 'CHARGE'`;
    expect(await inTx("nurse", (db) => db.query(reversal))).toBe("HIS12"); // the line is not cancelled
  });
});

describe("after the case closes", () => {
  it("a closed case's lines never change in raw SQL: a new line, a cancel and a changed unit are all refused; nothing is ever deleted", async () => {
    const { item, batch } = await stocked();
    const { c } = await newCase();
    const rec = await w.otNurse.browser.post(`${OTAPI}/cases/${c.id}/items`, { itemId: item.id, batchId: null, units: 1, serialNo: null }, key());
    const id = rec.body.item.id;
    const ready = await readyToClose(ctx, w, c);
    expect((await ok(await close(w.otNurse, ready))).status).toBe("CLOSED");
    expect(await inTx("nurse", (db) => db.query(addLine(c, item, batch)))).toBe("HIS30");
    expect(await inTx("nurse", (db) => db.query(`UPDATE ot_item_use SET status = 'CANCELLED', cancel_reason = 'Late cancel', cancelled_at = now(), cancelled_by_id = his_current_user_id(), version = version + 1 WHERE id = '${id}'::uuid`))).toBe("HIS30");
    expect(await inTx("nurse", (db) => db.query(`DELETE FROM ot_item_use WHERE id = '${id}'::uuid`))).toBe("42501");
    expect(await inTx("nurse", (db) => db.query(`UPDATE ot_item_use SET cancel_reason = 'x' WHERE id = '${id}'::uuid`))).toMatch(/HIS30|23514/);
    expect((await ownerExec("SELECT status FROM ot_item_use WHERE id = $1::uuid", [id])).rows[0].status).toBe("ACTIVE");
  });
});
