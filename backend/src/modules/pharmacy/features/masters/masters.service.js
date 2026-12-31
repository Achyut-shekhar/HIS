// The formulary masters' reads (slice 13): items, generics, the dose rules and vendors, each row with the requests waiting for
// approval. Searches are POSTs (a query is free text); ids go in the path. Nothing is logged but the route.
import { PHARMACY_FORMULARY_CHANGE } from "@his/shared/contracts/masters";
import { decodeOffset, MASTERS_PAGE, pageOf, pendingByTarget, pendingOf } from "#platform/masters/master-change.js";
import { problems } from "#platform/http/problem.js";
import * as repo from "./masters.repo.js";

const withPending = async (db, rows) => {
  const pending = await pendingByTarget(db, PHARMACY_FORMULARY_CHANGE, { targetIds: rows.map((r) => r.id) });
  return rows.map((r) => ({ ...r, pending: pendingOf(pending, r.id) }));
};

/** POST /pharmacy/masters/formulary/search: { items, generics, nextCursor }; `kind` fills one of the two lists. */
export async function searchFormulary(db, { q = null, kind = "ITEMS", includeInactive = false, cursor }) {
  const offset = decodeOffset(cursor);
  const args = { q: q ?? null, includeInactive, offset, limit: MASTERS_PAGE + 1 };
  if (kind === "GENERICS") {
    const { rows, nextCursor } = pageOf(await repo.searchGenerics(db, args), offset);
    return { items: [], generics: await withPending(db, rows), nextCursor };
  }
  const { rows, nextCursor } = pageOf(await repo.searchItems(db, args), offset);
  return { items: await withPending(db, rows), generics: [], nextCursor };
}

/** GET /pharmacy/masters/generics/:id: { generic, items }; 404 for an unknown id. */
export async function getGeneric(db, id) {
  const g = await repo.genericById(db, id);
  if (!g) throw problems.notFound();
  const [generic] = await withPending(db, [g]);
  return { generic, items: await withPending(db, await repo.itemsOfGeneric(db, id)) };
}

/** GET /pharmacy/masters/items/:id: { item }; 404 for an unknown id. */
export async function getItem(db, id) {
  const i = await repo.itemById(db, id);
  if (!i) throw problems.notFound();
  return { item: (await withPending(db, [i]))[0] };
}

/** GET /pharmacy/masters/dose-rules: { doseRules } the newest set with its rules and the waiting DOSE_RULES requests. */
export async function getDoseRules(db) {
  const set = await repo.newestRuleSet(db);
  if (!set) throw new Error("pharmacy: no dose rule set is seeded"); // the platform seed makes one
  const pending = await pendingByTarget(db, PHARMACY_FORMULARY_CHANGE, { ops: ["DOSE_RULES"] });
  return {
    doseRules: {
      version: set.version,
      status: set.status,
      effectiveFrom: set.effectiveFrom,
      note: set.note ?? null,
      rules: await repo.rulesOfSet(db, set.id),
      pending: pendingOf(pending, ""),
    },
  };
}

/** POST /pharmacy/masters/vendors/search: { vendors, nextCursor }. */
export async function searchVendors(db, { q = null, includeInactive = false, cursor }) {
  const offset = decodeOffset(cursor);
  const { rows, nextCursor } = pageOf(await repo.searchVendors(db, { q: q ?? null, includeInactive, offset, limit: MASTERS_PAGE + 1 }), offset);
  return { vendors: await withPending(db, rows), nextCursor };
}
