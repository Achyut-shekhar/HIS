// What the diet and kitchen screens say in plain words (slice 21, Inpatient care 7). A code without words here falls back
// to the ward-care words, then to the server's own words; it is never shown raw. Pure.
import { PROBLEM } from "@his/shared/problems";
import { DIET_FLAG_LABELS, DIET_MODIFIER_LABELS, DIET_ORDERED_BY_LABELS, DIET_TYPE_LABELS, FOOD_PREFERENCE_LABELS } from "@his/shared/contracts/handover-diet";
import { wardCareRefusalText } from "../words.js";

export const dietTypeWords = (t) => DIET_TYPE_LABELS[t] ?? "Unknown";
export const dietModifierWords = (m) => DIET_MODIFIER_LABELS[m] ?? "Unknown";
export const foodPreferenceWords = (f) => FOOD_PREFERENCE_LABELS[f] ?? "Unknown";
export const dietFlagWords = (f) => DIET_FLAG_LABELS[f] ?? "Unknown";
export const orderedByWords = (r) => DIET_ORDERED_BY_LABELS[r] ?? "Unknown";

const WORDS = Object.freeze({
  [PROBLEM.DIET_ORDER_CHANGED]: "The diet was changed on another screen just now. The page has been read again: check the current diet, then change it again.",
  [PROBLEM.NOT_IN_WARD]: "This patient is no longer in a bed of the ward. The page has been read again.",
  [PROBLEM.ADMISSION_NOT_IN_WARD]: "This patient is no longer in a bed of the ward. The page has been read again.",
  [PROBLEM.IDEMPOTENCY_KEY_REUSED]: "This was already saved. The page has been read again.",
});

/** The words for a refused diet or kitchen read or write, else the ward-care words. */
export function dietRefusalText(err) {
  if (!err) return null;
  return WORDS[err.code] ?? wardCareRefusalText(err);
}
