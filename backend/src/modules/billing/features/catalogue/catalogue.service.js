// The service catalogue, read side (spec section 4.1): search and open
// services, and list departments for the catalogue form. Reads only: prices
// and services are not patient data, so nothing is logged per read.
import { fromDbPaise } from "#platform/db/money.js";
import { problems } from "#platform/http/problem.js";
import { BILLING_LIMITS } from "../../billing.limits.js";
import * as repo from "./catalogue.repo.js";

// A page cursor is the last service code shown (codes are unique and the order).
const CURSOR = /^[A-Z0-9][A-Z0-9-]{1,23}$/;

/** A service row -> ServiceSummary. */
export function toServiceSummary(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    category: row.category,
    department: row.departmentId ? { id: row.departmentId, code: row.departmentCode, name: row.departmentName } : null,
    doctorPricing: row.doctorPricing,
    active: row.active,
  };
}

/**
 * GET /billing/services: { data: [ServiceSummary & { cashTodayPaise }],
 * nextCursor }, BILLING_LIMITS.servicesPage per page, by code. Deactivated
 * services are listed too, marked by `active`. A cursor this server did not
 * make is 422.
 */
export async function listServices(db, { q, category, cursor, today }) {
  if (cursor !== undefined && cursor !== null && !CURSOR.test(cursor)) {
    throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const page = BILLING_LIMITS.servicesPage;
  const rows = await repo.searchServices(db, { q: q ?? null, category: category ?? null, afterCode: cursor ?? null, today, limit: page + 1 });
  const shown = rows.slice(0, page);
  return {
    data: shown.map((r) => ({ ...toServiceSummary(r), cashTodayPaise: fromDbPaise(r.cashTodayPaise) })),
    nextCursor: rows.length > page ? shown.at(-1).code : null,
  };
}

/** One service as ServiceSummary, or null. */
export async function findService(db, id) {
  const row = await repo.findService(db, id);
  return row ? toServiceSummary(row) : null;
}

/** GET /billing/services/:id: the ServiceSummary, or 404. */
export async function getService(db, id) {
  const service = await findService(db, id);
  if (!service) throw problems.notFound();
  return service;
}

/** GET /billing/departments: active departments by name. */
export const listDepartments = (db) => repo.activeDepartments(db);
