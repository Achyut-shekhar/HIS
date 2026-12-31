// What is on its way to a store, for Below reorder level (slice 29, E2): units on order (approved purchase orders not yet received; the MAIN store only) and units in transit
// (issues to the store not yet received). The purchase-order and issue features own those tables and register their readers when their module loads; until one is
// registered its column is zero. A reader is (db, storeId) => Promise<Map<itemId, units>>.
let onOrder = null;
let inTransit = null;

export function registerOnOrderReader(fn) {
  if (typeof fn !== "function") throw new TypeError("registerOnOrderReader needs a function");
  onOrder = fn;
}
export function registerInTransitReader(fn) {
  if (typeof fn !== "function") throw new TypeError("registerInTransitReader needs a function");
  inTransit = fn;
}

/** { onOrder: Map, inTransit: Map } for the store (empty maps when no reader is registered). */
export async function pipelineOf(db, store) {
  return {
    onOrder: onOrder && store.kind === "MAIN" ? await onOrder(db, store.id) : new Map(),
    inTransit: inTransit ? await inTransit(db, store.id) : new Map(),
  };
}
