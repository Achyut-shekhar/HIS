// The formulary search and what a prescription is checked against.
import { MAX_FORMULARY_ITEMS } from "@his/shared/contracts/prescriptions";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "#platform/http/problem.js";
import { searchTargetOf } from "../store-setup/non-formulary.service.js";
import * as repo from "./formulary.repo.js";

/**
 * GET /pharmacy/items?q=&visitId=&admissionId=: up to MAX_FORMULARY_ITEMS active formulary items. With the visit or admission being prescribed for (slice 29, E2) the answer also lists that
 * patient's approved, unexpired non-formulary medicines, each marked nonFormularyApproved: true. The visit must be the caller's own and the admission one the caller may order medicines for:
 * anything else is a 404 (another patient's approvals are never revealed).
 */
export async function searchFormulary(prisma, query, caller = null) {
  const q = query.q ?? null;
  const items = await repo.searchItems(prisma, { q, limit: MAX_FORMULARY_ITEMS });
  if (!query.visitId && !query.admissionId) return { items };
  const target = await searchTargetOf(prisma, query, caller);
  const approved = await repo.searchApprovedNonFormulary(prisma, { q, patientId: target.patientId, encounterId: target.encounterId, limit: MAX_FORMULARY_ITEMS });
  return { items: [...items, ...approved] };
}

/**
 * The active formulary items among `ids` as a Map by id (opd's checks; an id not in the Map is not prescribable). An id of a consumable or an
 * implant is refused here with 422 item_not_a_drug (slice 22, O2: only medicines are prescribed, ordered or dispensed; the database refuses too, HIS30).
 * `patientEncounter` ({ patientId, encounterId }, slice 29) also admits a medicine outside the formulary that has an approved, unexpired non-formulary use for that patient and encounter.
 */
export async function prescribableItems(db, ids, patientEncounter = {}) {
  const notDrugs = await repo.nonDrugIds(db, ids);
  if (notDrugs.length > 0) throw new HttpProblem(422, PROBLEM.ITEM_NOT_A_DRUG, "Only medicines are prescribed or ordered: this item is a consumable or an implant", { itemIds: notDrugs });
  return new Map((await repo.itemsByIds(db, ids, patientEncounter)).map((r) => [r.id, r]));
}

/**
 * Of the ids `prescribableItems` did not give back: the ones that are active medicines outside the formulary with no approved use for this patient and encounter (slice 29, E2). The
 * caller refuses those with 409 non_formulary_not_approved (the doctor can ask for approval) and the rest, unknown or inactive, with 422 not_in_formulary.
 */
export async function nonFormularyIdsAmong(db, ids) {
  return new Set(await repo.nonFormularyIds(db, ids));
}

/** The dose rule set a prescription is checked against (the newest): { id, version, status }, or null when none exists. */
export const currentDoseRuleSet = (db) => repo.newestRuleSet(db);

/** The rules of a set for these items, as a Map keyed "genericId|route|unit" to { id, minSingle, maxSingle, maxDaily, unit } (limits as decimal text). */
export async function doseRulesFor(db, ruleSetId, keys) {
  const rows = await repo.rulesFor(db, ruleSetId, keys);
  return new Map(rows.map((r) => [`${r.genericId}|${r.route}|${r.doseUnit}`, { id: r.id, minSingle: r.minSingle, maxSingle: r.maxSingle, maxDaily: r.maxDaily, unit: r.doseUnit }]));
}
