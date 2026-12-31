// What other parts of slice 20 add to an order on the screens. Each function answers for a set of orders at once and is read by
// medication.service.js (loadViews).
//   supplyOf(db, orderIds, { now })       -> Map order id -> supply { supplied, given, returned, unitsLeft, coversNext24h, lines: [...] }   (dispensing: modules/pharmacy)
//   recordsOf(db, orderIds, { from, to }) -> Map order id -> Map scheduledFor (ISO) -> AdministrationRecord (active, else the latest entered in error)                             (charting)
//   sosOf(db, orders, { now })            -> Map order id -> { lastGivenAt, nextAllowedAt }                                              (charting)
import { sosNextAllowedAt } from "@his/shared/medication-rules";
import { supplyOfOrders } from "#modules/pharmacy/index.js";
import { iso } from "../../internal/common.js";
import * as repo from "./administration.repo.js";
import { toRecord } from "./administration.views.js";

const NO_SUPPLY = Object.freeze({ supplied: 0, given: 0, returned: 0, unitsLeft: 0, coversNext24h: null, lines: [] });

/** The supply of each order (units dispensed to the ward, charted given, returned, left, and the dispense lines). */
export async function supplyOf(db, orderIds, opts) {
  const supplies = await supplyOfOrders(db, orderIds, opts);
  return new Map(orderIds.map((id) => [id, supplies.get(id) ?? { ...NO_SUPPLY, lines: [] }]));
}

/** The charted records of each order inside the window: Map order id -> Map scheduledFor ISO -> record (SOS orders have no slots: none). */
export async function recordsOf(db, orderIds, window) {
  const out = new Map(orderIds.map((id) => [id, new Map()]));
  const rows = await repo.recordsInWindow(db, orderIds, window);
  // One record a slot: the active one, else the latest entered in error (rows come oldest first, so a later row replaces an earlier one unless it
  // would replace an active record with an in-error one).
  for (const r of rows) {
    const slots = out.get(r.orderId);
    const key = iso(r.scheduledFor);
    if (r.status !== "ACTIVE" && slots.get(key)?.status === "ACTIVE") continue;
    slots.set(key, toRecord(r));
  }
  return out;
}

/** For SOS orders: the last dose given and when the next may be given. */
export async function sosOf(db, orders, _opts) {
  const sos = orders.filter((o) => o.frequency === "SOS");
  const last = await repo.lastGivenOfOrders(db, sos.map((o) => o.id));
  return new Map(
    sos.map((o) => {
      const at = last.get(o.id) ? iso(last.get(o.id)) : null;
      return [o.id, { lastGivenAt: at, nextAllowedAt: sosNextAllowedAt(at, o.minIntervalHours) }];
    }),
  );
}
