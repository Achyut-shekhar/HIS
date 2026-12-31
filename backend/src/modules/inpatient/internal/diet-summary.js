// The diet of admissions in words, for the places that show it next to other things (the handover's frozen facts and page, My ward, the
// Inpatients rows, the chart banner, the kitchen list). One shared function for the words (shared/diet-rules.js dietInWords); the answer's
// shape is the contract's DietSummary: { words, flag: "NO_DIET_ORDER" | "DIET_TO_CONFIRM" | null, nilByMouth, orderId }.
import { NO_DIET_ORDER_TEXT, dietFlag, dietInWords, nbmState } from "@his/shared/diet-rules";

/** The ACTIVE order of each admission: Map admission id -> the order columns (camelCase) the summary and the screens read. */
export async function activeDietOrders(db, admissionIds) {
  const out = new Map();
  if (admissionIds.length === 0) return out;
  const rows = await db.$queryRaw`
    SELECT o.id::text AS id, o.admission_id::text AS "admissionId", o.diet_type AS "dietType", o.modifiers, o.food_preference AS "foodPreference",
           o.food_allergies AS "foodAllergies", o.fluid_limit_ml AS "fluidLimitMl", o.energy_kcal AS "energyKcal", o.protein_g AS "proteinG",
           o.instructions, o.nbm_reason AS "nbmReason", o.nbm_until AS "nbmUntil", o.ordered_at AS "orderedAt", o.ordered_by_role AS "orderedByRole"
      FROM ip_diet_order o WHERE o.admission_id = ANY(${admissionIds}::uuid[]) AND o.status = 'ACTIVE'`;
  for (const r of rows) out.set(r.admissionId, r);
  return out;
}

/** The summary of one order (or none) at `now`. */
export function dietSummaryOf(order, now) {
  const o = order ? { ...order, nbmUntil: order.nbmUntil ? new Date(order.nbmUntil).toISOString() : null } : null;
  return {
    words: o ? dietInWords(o, now) : NO_DIET_ORDER_TEXT,
    flag: dietFlag(o, now),
    nilByMouth: o !== null && nbmState(o, now) === "ACTIVE" && o.dietType === "NIL_BY_MOUTH",
    orderId: o?.id ?? null,
  };
}

/** Map admission id -> DietSummary for these admissions as of `now`. */
export async function dietSummaries(db, admissionIds, now) {
  const orders = await activeDietOrders(db, admissionIds);
  return new Map(admissionIds.map((id) => [id, dietSummaryOf(orders.get(id) ?? null, now)]));
}
