// Blind counts (slice 29, ST13): while a count of a store is OPEN, whoever counts that store (holds pharmacy.count.do for its unit) must not read the system quantity of its batches
// from any other list (Stock, Near expiry, Expired, Below reorder level). Everyone else reads as before.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { covers } from "./doc-scope.js";

/** The stores with an OPEN count the caller counts: [{ storeId, countId }]. */
export async function storesBeingCounted(db, caller) {
  const rows = await db.$queryRaw`SELECT c.store_id::text AS "storeId", c.id::text AS "countId", st.unit_id::text AS "unitId" FROM pharmacy_stock_count c JOIN pharmacy_store st ON st.id = c.store_id WHERE c.status = 'OPEN'`;
  return rows.filter((r) => covers(caller, "pharmacy.count.do", r.unitId)).map((r) => ({ storeId: r.storeId, countId: r.countId }));
}

/** 409 count_open when the caller is counting this store right now (the stock lists would show the system quantity). */
export async function refuseWhileCounting(db, caller, storeId) {
  const open = (await storesBeingCounted(db, caller)).find((s) => s.storeId === storeId);
  if (open) throw new HttpProblem(409, PROBLEM.COUNT_OPEN, "You are counting this store: its stock lists are shown once the count is submitted or cancelled", { countId: open.countId });
}
