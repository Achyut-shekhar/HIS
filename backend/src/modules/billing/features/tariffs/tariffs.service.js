// Prices, read side (spec section 4.2): one service's current, future and past
// prices in every price list, with the changes waiting for approval; and one
// price list's prices in force on a date.
import { fromDbPaise } from "#platform/db/money.js";
import { problems } from "#platform/http/problem.js";
import { BILLING_LIMITS } from "../../billing.limits.js";
import { doctorOf, toTariffRow } from "../../internal/tariff-view.js";
import { findService } from "../catalogue/catalogue.service.js";
import { findPriceList, listPriceLists } from "../price-lists/price-lists.service.js";
import { changeBlockedBy } from "../tariff-changes/tariff-change.policy.js";
import { TARIFF_STATE } from "./tariffs.policy.js";
import * as repo from "./tariffs.repo.js";

/** Rows read for one service's history, newest first: far more than any service has, so the past is cut per list, not here. */
const SERVICE_ROWS_MAX = 10_000;

const byDoctor = (a, b) => (a.doctor === null ? -1 : 0) - (b.doctor === null ? -1 : 0) || (a.doctor?.employeeNo ?? "").localeCompare(b.doctor?.employeeNo ?? "");

/**
 * GET /billing/services/:id/tariffs: { today, service, lists, pending }. Every
 * price list appears, even with no rows. `current` and `future` hold the rows
 * in those states (future by start date); `past` the ENDED and CANCELLED
 * rows, newest first, at most BILLING_LIMITS.pastRowsPerList per list.
 * `pending` holds the lines of PENDING changes; one whose date has passed
 * stays listed (it is still waiting for a decision) with blockedBy
 * effective_date_passed, as the inbox marks it: it can only be rejected or
 * withdrawn. 404 for an unknown service.
 */
export async function serviceTariffs(db, serviceId, { today }) {
  const service = await findService(db, serviceId);
  if (!service) throw problems.notFound();
  const [lists, rows, pending] = await Promise.all([
    listPriceLists(db),
    repo.rowsOfService(db, serviceId, { limit: SERVICE_ROWS_MAX }),
    repo.pendingLinesOfService(db, serviceId),
  ]);
  const byList = new Map(lists.map((p) => [p.id, { priceList: p, current: [], future: [], past: [] }]));
  for (const r of rows) {
    const group = byList.get(r.priceListId);
    const row = toTariffRow(r, today);
    if (row.state === TARIFF_STATE.CURRENT) group.current.push(row);
    else if (row.state === TARIFF_STATE.FUTURE) group.future.push(row);
    else if (group.past.length < BILLING_LIMITS.pastRowsPerList) group.past.push(row);
  }
  for (const g of byList.values()) {
    g.current.sort(byDoctor);
    g.future.sort((a, b) => a.validFrom.localeCompare(b.validFrom) || byDoctor(a, b));
  }
  return {
    today,
    service: { id: service.id, code: service.code, name: service.name, doctorPricing: service.doctorPricing },
    lists: [...byList.values()],
    pending: pending.map((p) => ({
      approvalRequestId: p.approvalRequestId,
      line: p.line,
      priceListId: p.priceListId,
      doctor: doctorOf(p),
      action: p.action,
      amountPaise: fromDbPaise(p.amountPaise),
      effectiveFrom: p.effectiveFrom,
      blockedBy: changeBlockedBy(p.effectiveFrom, today),
    })),
  };
}

/**
 * GET /billing/price-lists/:id/tariffs: { on, priceList, data } with every
 * row in force on `on`, by service code, then generic before doctors, at most
 * BILLING_LIMITS.listTariffsMax rows. 404 for an unknown list.
 */
export async function listTariffs(db, priceListId, { on }) {
  const priceList = await findPriceList(db, priceListId);
  if (!priceList) throw problems.notFound();
  const rows = await repo.rowsInForce(db, priceListId, on, { limit: BILLING_LIMITS.listTariffsMax });
  return {
    on,
    priceList,
    data: rows.map((r) => ({
      service: { id: r.serviceId, code: r.serviceCode, name: r.serviceName },
      doctor: doctorOf(r),
      amountPaise: fromDbPaise(r.amountPaise),
      validFrom: r.validFrom,
    })),
  };
}
