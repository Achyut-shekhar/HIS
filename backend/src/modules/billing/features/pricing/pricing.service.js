// Price resolution (spec section 3.5), exported from billing's index.js for
// slice 3 (the OPD visit and its bill): what a service costs on one price
// list, for one doctor or none, on the hospital date it is given.
//
// A missing price never blocks care: it is a NO_TARIFF result, never an
// error, and slice 3 records a charge exception for it. What throws (a 500)
// is a bug in the caller: a malformed or unknown price list or service id, a
// date that is not YYYY-MM-DD, or 0 or more than 200 items.
//
// Reads only, and only rows in force on `on`; active flags are not read
// (validity dates govern). Two queries per call (pricing.repo.js), so it can
// run inside the caller's own transaction.
import { isDateOnly } from "@his/shared/dates";
import { fromDbPaise } from "#platform/db/money.js";
import { pickTariff } from "./pricing.policy.js";
import * as repo from "./pricing.repo.js";

/** Items one call may price. */
export const MAX_PRICE_ITEMS = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === "string" && UUID.test(v);

function checkQuery({ priceListId, on, items }) {
  if (priceListId !== null && !isUuid(priceListId)) throw new TypeError("resolvePrices: priceListId is a price list's uuid, or null for the CASH list");
  if (!isDateOnly(on)) throw new TypeError("resolvePrices: on is a hospital date, YYYY-MM-DD");
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_PRICE_ITEMS) {
    throw new RangeError(`resolvePrices: items holds 1 to ${MAX_PRICE_ITEMS} services`);
  }
  return items.map((item, i) => {
    if (item === null || typeof item !== "object" || !isUuid(item.serviceId)) throw new TypeError(`resolvePrices: item ${i + 1} needs a serviceId (a uuid)`);
    const doctorId = item.doctorId ?? null;
    if (doctorId !== null && !isUuid(doctorId)) throw new TypeError(`resolvePrices: item ${i + 1} has a doctorId that is not a uuid`);
    return { serviceId: item.serviceId, doctorId };
  });
}

/**
 * Prices services for one price list on one hospital date. Never throws
 * because a price is missing.
 * @param tx a Prisma transaction or client (reads only; slice 3 passes its own withTx tx)
 * @param {{ priceListId: string | null, on: string, items: Array<{ serviceId: string, doctorId?: string | null }> }} query
 *   priceListId null = the CASH list; on = YYYY-MM-DD, the date the service is given; 1-200 items
 * @returns {Promise<Array>} same length and order as items, each
 *   { serviceId, doctorId, status: "PRICED", amountPaise, tariffId, priceListId, basis: "LIST_DOCTOR" | "LIST" | "CASH_DOCTOR" | "CASH" }
 *   or { serviceId, doctorId, status: "NO_TARIFF", reason: "NOT_IN_LIST" | "NOT_IN_LIST_OR_CASH" }.
 */
export async function resolvePrices(tx, { priceListId = null, on, items } = {}) {
  const asked = checkQuery({ priceListId, on, items });
  const serviceIds = [...new Set(asked.map((i) => i.serviceId.toLowerCase()))];
  const found = await repo.listsAndServices(tx, { priceListId, serviceIds });

  const cash = found.find((r) => r.kind === "LIST" && r.payerType === "CASH");
  if (!cash) throw new Error("resolvePrices: the CASH price list is missing"); // the migration creates it and nothing deletes it
  const list = priceListId === null ? cash : found.find((r) => r.kind === "LIST" && r.id === priceListId.toLowerCase());
  if (!list) throw new Error("resolvePrices: no price list has this id");
  const known = new Set(found.filter((r) => r.kind === "SERVICE").map((r) => r.id));
  if (serviceIds.some((id) => !known.has(id))) throw new Error("resolvePrices: no service has one of these ids");

  const fallsBack = list.id !== cash.id && list.fallbackToCash === true;
  const rows = await repo.rowsInForce(tx, { listIds: fallsBack ? [list.id, cash.id] : [list.id], serviceIds, on });
  const byService = new Map();
  for (const r of rows) {
    const row = { id: r.id, priceListId: r.priceListId, doctorId: r.doctorId ?? null, amountPaise: fromDbPaise(r.amountPaise) };
    (byService.get(r.serviceId) ?? byService.set(r.serviceId, []).get(r.serviceId)).push(row);
  }

  return asked.map(({ serviceId, doctorId }) => ({
    serviceId,
    doctorId,
    ...pickTariff({
      rows: byService.get(serviceId.toLowerCase()) ?? [],
      priceListId: list.id,
      cashListId: cash.id,
      fallbackToCash: list.fallbackToCash === true,
      doctorId,
    }),
  }));
}

/** One item: resolvePrices(tx, { priceListId, on, items: [{ serviceId, doctorId }] })[0]. */
export async function resolvePrice(tx, { priceListId = null, on, serviceId, doctorId = null } = {}) {
  const [result] = await resolvePrices(tx, { priceListId, on, items: [{ serviceId, doctorId }] });
  return result;
}
