// Diet rules (Phase 2 slice 21, workflows Inpatient care 7), pure and shared. Values, words, meals with their cut-offs
// (DT5, hospital decision), the diet in words (one function for every screen), nil by mouth state and the kitchen's
// Late change and New marks. Nothing here reads the clock: callers pass `now` (Date or ISO string, UTC). Dates are
// YYYY-MM-DD hospital dates; times of day are "HH:MM" hospital time.
import { addDays, hospitalDate, HOSPITAL_TIME_ZONE, isDateOnly, startOfHospitalDay } from "./dates.js";

const MIN = 60_000;
const HOUR = 3_600_000;

// ---- Values (H6)
export const DIET_TYPES = Object.freeze(["NORMAL", "SOFT", "SEMI_SOLID", "FULL_LIQUID", "CLEAR_LIQUID", "TUBE_FEED", "NIL_BY_MOUTH"]);
export const DIET_TYPE_LABELS = Object.freeze({
  NORMAL: "Normal",
  SOFT: "Soft",
  SEMI_SOLID: "Semi-solid",
  FULL_LIQUID: "Full liquid",
  CLEAR_LIQUID: "Clear liquid",
  TUBE_FEED: "Tube feed",
  NIL_BY_MOUTH: "Nil by mouth",
});
export const DIET_MODIFIERS = Object.freeze(["DIABETIC", "LOW_SALT", "LOW_FAT", "RENAL", "HIGH_PROTEIN", "SOFT_BLAND"]);
export const DIET_MODIFIER_LABELS = Object.freeze({
  DIABETIC: "Diabetic",
  LOW_SALT: "Low salt",
  LOW_FAT: "Low fat",
  RENAL: "Renal",
  HIGH_PROTEIN: "High protein",
  SOFT_BLAND: "Bland",
});
export const FOOD_PREFERENCES = Object.freeze(["VEG", "EGG", "NON_VEG", "JAIN"]);
export const FOOD_PREFERENCE_LABELS = Object.freeze({ VEG: "Vegetarian", EGG: "Vegetarian with egg", NON_VEG: "Non-vegetarian", JAIN: "Jain" });
export const DIET_STATUSES = Object.freeze(["ACTIVE", "SUPERSEDED"]);
export const DIET_ORDERED_BY_ROLES = Object.freeze(["WARD_NURSE", "DIETICIAN"]);
export const DIET_ORDERED_BY_LABELS = Object.freeze({ WARD_NURSE: "Ward nurse", DIETICIAN: "Dietician" });
export const NO_DIET_ORDER_TEXT = "No diet order";
export const DIET_TO_CONFIRM_TEXT = "Diet to confirm";

/** H6 ranges and lengths (the database CHECKs repeat them). */
export const FLUID_LIMIT_RANGE = Object.freeze({ min: 100, max: 5000 }); // mL a day
export const ENERGY_RANGE = Object.freeze({ min: 500, max: 5000 }); // kcal
export const PROTEIN_RANGE = Object.freeze({ min: 10, max: 300 }); // g
export const FOOD_ALLERGIES_MAX = 200;
export const DIET_INSTRUCTIONS_MAX = 300;
export const NBM_REASON_MAX = 100;
export const NBM_MAX_HOURS = 72;

// ---- Meals and cut-offs (H10, DT5)
export const MEALS = Object.freeze(["BREAKFAST", "LUNCH", "EVENING_TEA", "DINNER"]);
export const MEAL_LABELS = Object.freeze({ BREAKFAST: "Breakfast", LUNCH: "Lunch", EVENING_TEA: "Evening tea", DINNER: "Dinner" });
/** Meal times and the cut-off before each (orders written after the cut-off and before the meal are a Late change). */
export const MEAL_TIMES = Object.freeze({
  BREAKFAST: Object.freeze({ time: "08:00", cutoff: "06:30" }),
  LUNCH: Object.freeze({ time: "13:00", cutoff: "11:00" }),
  EVENING_TEA: Object.freeze({ time: "16:30", cutoff: "15:30" }),
  DINNER: Object.freeze({ time: "19:30", cutoff: "17:30" }),
});
/** The kitchen screen refreshes this often. */
export const KITCHEN_REFRESH_SECONDS = 30;

// ---- Hospital time helpers
function ms(value, what = "instant") {
  const t = value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(t)) throw new TypeError(`${what} must be a valid instant`);
  return t;
}
const iso = (t) => new Date(t).toISOString();
const atTime = (date, hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return startOfHospitalDay(date).getTime() + (h * 60 + m) * MIN;
};
const TIME_FORMAT = new Intl.DateTimeFormat("en-GB", { timeZone: HOSPITAL_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "HH:mm" in hospital time. */
export const hospitalTimeText = (instant) => TIME_FORMAT.format(new Date(ms(instant)));

/** The meal at its date: { date, meal, label, at (the meal's instant), cutoffAt }. */
export function mealOn(date, meal) {
  if (!isDateOnly(date) || !MEALS.includes(meal)) throw new TypeError("expected a date and a meal");
  const t = MEAL_TIMES[meal];
  return { date, meal, label: MEAL_LABELS[meal], at: iso(atTime(date, t.time)), cutoffAt: iso(atTime(date, t.cutoff)) };
}
/** The day's four meals, in order. */
export const mealsOfDay = (date) => MEALS.map((m) => mealOn(date, m));

/**
 * The next meal at an instant: the first meal whose time is after it (a meal at exactly 08:00 is not "next" at 08:00),
 * else the next day's breakfast. Returns { date, meal, label, at, cutoffAt }.
 */
export function nextMealAt(now) {
  const t = ms(now, "now");
  const today = hospitalDate(new Date(t));
  for (const m of mealsOfDay(today)) if (Date.parse(m.at) > t) return m;
  return mealOn(addDays(today, 1), "BREAKFAST");
}

/** Late change: the active order was written after the meal's cut-off and before the meal (both bounds exclusive). */
export function isLateChange(orderedAt, meal) {
  const t = ms(orderedAt, "orderedAt");
  return t > Date.parse(meal.cutoffAt) && t < Date.parse(meal.at);
}
/** New: written after the greatest seen_up_to (the asOf of the list the kitchen saw when it marked changes seen); with no mark yet, every order is new. */
export function isNewSince(orderedAt, lastAckAt) {
  const t = ms(orderedAt, "orderedAt");
  return lastAckAt === null || lastAckAt === undefined || t > ms(lastAckAt, "lastAckAt");
}

// ---- Nil by mouth
/** The latest `nbm_until` a new order may carry: 72 hours after `now`. */
export const nbmUntilLimit = (now) => iso(ms(now, "now") + NBM_MAX_HOURS * HOUR);
/**
 * The nil by mouth state of an order at an instant: "NONE" (another diet type), "ACTIVE" (no end, or the end is ahead) or
 * "ENDED" (the end has passed, at or before now: the diet is to be confirmed until a new order is written).
 */
export function nbmState(order, now) {
  if (!order || order.dietType !== "NIL_BY_MOUTH") return "NONE";
  if (!order.nbmUntil) return "ACTIVE";
  return Date.parse(order.nbmUntil) > ms(now, "now") ? "ACTIVE" : "ENDED";
}

// ---- Diet in words (H6.5)
const PREFERENCE_WORDS = Object.freeze({ VEG: "vegetarian", EGG: "vegetarian with egg", NON_VEG: "non-vegetarian", JAIN: "Jain" });
/**
 * One sentence for every screen: "Soft, diabetic, low salt, vegetarian"; nil by mouth "Nil by mouth until 14:00" (with the
 * day when it is not today: "until 14:00 on 2026-12-20"), "Nil by mouth" (no end), "Nil by mouth ended at 14:00: diet to
 * confirm"; no order "No diet order". `order` is { dietType, modifiers, foodPreference, nbmUntil } or null.
 */
export function dietInWords(order, now) {
  if (!order) return NO_DIET_ORDER_TEXT;
  if (order.dietType === "NIL_BY_MOUTH") {
    const state = nbmState(order, now);
    if (state === "ACTIVE" && !order.nbmUntil) return DIET_TYPE_LABELS.NIL_BY_MOUTH;
    const at = hospitalTimeText(order.nbmUntil);
    if (state === "ENDED") return `${DIET_TYPE_LABELS.NIL_BY_MOUTH} ended at ${at}: diet to confirm`;
    const day = hospitalDate(new Date(order.nbmUntil));
    return day === hospitalDate(new Date(ms(now, "now"))) ? `${DIET_TYPE_LABELS.NIL_BY_MOUTH} until ${at}` : `${DIET_TYPE_LABELS.NIL_BY_MOUTH} until ${at} on ${day}`;
  }
  const parts = [DIET_TYPE_LABELS[order.dietType] ?? String(order.dietType)];
  for (const m of order.modifiers ?? []) parts.push((DIET_MODIFIER_LABELS[m] ?? String(m)).toLowerCase());
  if (order.foodPreference) parts.push(PREFERENCE_WORDS[order.foodPreference] ?? String(order.foodPreference));
  return parts.join(", ");
}

/** The list flags of an order at an instant: "NO_DIET_ORDER" (null order), "DIET_TO_CONFIRM" (nil by mouth ended) or null. */
export function dietFlag(order, now) {
  if (!order) return "NO_DIET_ORDER";
  return nbmState(order, now) === "ENDED" ? "DIET_TO_CONFIRM" : null;
}
export const DIET_FLAGS = Object.freeze(["NO_DIET_ORDER", "DIET_TO_CONFIRM", "CHANGED_TODAY"]);
export const DIET_FLAG_LABELS = Object.freeze({ NO_DIET_ORDER: NO_DIET_ORDER_TEXT, DIET_TO_CONFIRM: DIET_TO_CONFIRM_TEXT, CHANGED_TODAY: "Changed today" });

/** Whether an order was written today (hospital date), for the Changed today flag. */
export const changedToday = (orderedAt, now) => hospitalDate(new Date(ms(orderedAt, "orderedAt"))) === hospitalDate(new Date(ms(now, "now")));
