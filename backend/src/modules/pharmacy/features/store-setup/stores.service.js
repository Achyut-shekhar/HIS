// GET /pharmacy/store-directory, /store-items, /store-vendors, /non-formulary/items (slice 29): lookups for the stores screens. Reference data without patients or prices.
import { STORE_ITEM_LIMIT } from "./limits-constants.js";
import * as repo from "./stores.repo.js";

const unitRef = (s) => (s.unitId === null ? null : { id: s.unitId, code: s.unitCode, name: s.unitName });

/** { stores: [Store] } */
export async function storeDirectory(db) {
  return { stores: (await repo.allStores(db)).map((s) => ({ id: s.id, code: s.code, name: s.name, kind: s.kind, unit: unitRef(s), active: s.active })) };
}

/** { items: [StoreItem] }: active items of the item master. */
export async function storeItems(db, { q, kind }) {
  return { items: await repo.searchItems(db, { q: q ?? null, kind: kind ?? null, limit: STORE_ITEM_LIMIT }) };
}

/** { items: [StoreItem] }: active medicines that are not in the formulary. */
export async function nonFormularyItems(db, { q }) {
  return { items: await repo.searchNonFormulary(db, { q: q ?? null, limit: STORE_ITEM_LIMIT }) };
}

/** { vendors: [{ id, name }] } */
export async function storeVendors(db, { q }) {
  return { vendors: await repo.searchVendors(db, { q: q ?? null, limit: STORE_ITEM_LIMIT }) };
}
