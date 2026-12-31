// Fixtures of the indent, issue, transfer and count tests (slice 29, part 3): units, stores, items and stock of their own, planted as the owner.
import { addDays } from "@his/shared/dates";
import { P, hex, key, newDrug, rows, withTriggersOff } from "../store-setup/store-setup-fixtures.js";
import { newVendor, today } from "../purchasing/purchasing-fixtures.js";

export { P, hex, key, newDrug, rows, today, withTriggersOff };

/** A new unit of the kind: { id, code }. */
export async function newUnit(kind = "WARD") {
  const code = `ST3${kind.slice(0, 2)}${hex()}${hex()}`;
  const [u] = await withTriggersOff("unit", [], (c) => c.query("INSERT INTO unit (code, name, kind) VALUES ($1, $2, $3::platform_unit_kind) RETURNING id::text AS id", [code, `Unit ${code}`, kind]).then((r) => r.rows));
  return { id: u.id, code };
}
/** A new active PHARMACY-kind store on a unit of its own: { id, code, unitId }. */
export async function newStore() {
  const unit = await newUnit("PHARMACY");
  const code = `ST3${hex()}X${hex()}`; // the X: never a run of 10 digits, which an approval summary refuses (it names the store)
  const [s] = await withTriggersOff("pharmacy_store", [], (c) =>
    c.query("INSERT INTO pharmacy_store (code, name, kind, unit_id) VALUES ($1, $2, 'PHARMACY', $3::uuid) RETURNING id::text AS id", [code, `Store ${code}`, unit.id]).then((r) => r.rows),
  );
  return { id: s.id, code, unitId: unit.id };
}
export const storeId = async (code) => (await rows("SELECT id::text AS id FROM pharmacy_store WHERE code = $1", [code]))[0].id;

let vendor;
/**
 * Plants `units` of a new batch of the item into the store as a receipt (the rule that a receipt into the main store needs an order is switched off for this insert only): { batchId, batchNo, expiryDate }.
 */
export async function stockIn(store, itemId, units, { expiryDays = 400, batchNo = `B${hex()}${hex()}`, costPackPaise = 1000, packSize = 10 } = {}) {
  vendor ??= await newVendor();
  const expiryDate = addDays(today(), expiryDays);
  return withTriggersOff("goods_receipt", ["goods_receipt_guard"], async (c) => {
    c.settle = () => c.query("SET CONSTRAINTS ALL IMMEDIATE"); // the deferred checks run now: a table cannot be altered with events pending
    const q = async (sql, p) => (await c.query(sql, p)).rows[0];
    const b = await q(
      "INSERT INTO drug_batch (item_id, batch_no, expiry_date, pack_size, mrp_pack_paise, cost_pack_paise) VALUES ($1::uuid, $2, $3::date, $4, $5, $6) RETURNING id::text AS id",
      [itemId, batchNo, expiryDate, packSize, costPackPaise * 2, costPackPaise],
    );
    const r = await q("INSERT INTO goods_receipt (store_id, vendor_id, invoice_no, invoice_date) VALUES ($1::uuid, $2::uuid, $3, $4::date) RETURNING id::text AS id", [store, vendor.id, `INV-${hex()}${hex()}`, today()]);
    const l = await q(
      "INSERT INTO goods_receipt_line (receipt_id, item_id, batch_id, quantity, pack_size, mrp_pack_paise, cost_pack_paise) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7) RETURNING id::text AS id",
      [r.id, itemId, b.id, units, packSize, costPackPaise * 2, costPackPaise],
    );
    await c.query("INSERT INTO stock_ledger (store_id, batch_id, quantity, reason, source_id) VALUES ($1::uuid, $2::uuid, $3, 'RECEIPT', $4::uuid)", [store, b.id, units, l.id]);
    await c.settle();
    return { batchId: b.id, batchNo, expiryDate };
  });
}
export const onHand = async (store, batchId) => Number((await rows("SELECT coalesce((SELECT on_hand FROM stock_balance WHERE store_id = $1::uuid AND batch_id = $2::uuid), 0)::int AS n", [store, batchId]))[0].n);
/** Moves the batch's expiry date to `days` from today (planted as the owner: a batch's expiry never changes through the application). */
export const setExpiry = (batchId, days) =>
  withTriggersOff("drug_batch", ["drug_batch_guard"], (c) => c.query("UPDATE drug_batch SET expiry_date = $2::date WHERE id = $1::uuid", [batchId, addDays(today(), days)]));
