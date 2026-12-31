// Fixtures of the purchase order and receipt tests (slice 29, E4 and E5): a vendor, contracts and items no other test file touches (each call makes its own with a unique code).
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { P, hex, key, newDrug, rows, withTriggersOff } from "../store-setup/store-setup-fixtures.js";

export { P, hex, key, newDrug, rows, withTriggersOff };
export const today = () => hospitalDate(new Date());

/** A new active vendor: { id, name }. */
export async function newVendor() {
  const name = `Purchasing vendor ${hex()}-${hex()}`; // the hyphen: never a run of 10 digits (raising an order puts the name in its summary)
  const [v] = await rows("INSERT INTO vendor (name) VALUES ($1) RETURNING id::text AS id", [name]);
  return { id: v.id, name };
}

/** A contract planted as the owner (open ended from 30 days ago unless said): { id }. */
export function plantContract({ vendorId, itemId, packSize, ratePackPaise, validFrom = addDays(today(), -30), validTo = null }) {
  return withTriggersOff("pharmacy_rate_contract", ["pharmacy_rate_contract_guard"], async (c) => {
    const { rows: r } = await c.query(
      "INSERT INTO pharmacy_rate_contract (vendor_id, item_id, pack_size, rate_pack_paise, valid_from, valid_to) VALUES ($1::uuid, $2::uuid, $3, $4, $5::date, $6::date) RETURNING id::text AS id",
      [vendorId, itemId, packSize, ratePackPaise, validFrom, validTo],
    );
    return r[0];
  });
}

/** Ends the open contract of the vendor and item yesterday (planted). */
export const endContract = (vendorId, itemId) =>
  withTriggersOff("pharmacy_rate_contract", ["pharmacy_rate_contract_guard"], (c) =>
    c.query("UPDATE pharmacy_rate_contract SET valid_to = hospital_today() - 1 WHERE vendor_id = $1::uuid AND item_id = $2::uuid AND valid_to IS NULL", [vendorId, itemId]),
  );

/** A vendor with a contract for each of `specs` ([{ packSize, ratePackPaise }]) on its own new medicines: { vendor, items: [{ id, code, packSize, ratePackPaise }] }. */
export async function vendorWithContracts(specs, { inFormulary = true } = {}) {
  const vendor = await newVendor();
  const items = [];
  for (const s of specs) {
    const d = await newDrug({ inFormulary });
    await plantContract({ vendorId: vendor.id, itemId: d.id, packSize: s.packSize, ratePackPaise: s.ratePackPaise });
    items.push({ ...d, ...s });
  }
  return { vendor, items };
}

/** The raise body of an order for `items` with `packs` each. */
export const orderBody = (vendor, packsPerItem, { expectedDate = addDays(today(), 7), note = null } = {}) => ({
  vendorId: vendor.id,
  expectedDate,
  note,
  lines: packsPerItem.map(([item, packs]) => ({ itemId: item.id, packs })),
});

export const batchNo = () => `B${hex()}${hex()}`.toUpperCase();
export const invoiceNo = () => `INV-${hex()}${hex()}`;
export { randomUUID };
