// Synthetic diet and kitchen data for frontend tests: made-up names, shaped as the API answers (the header comment of
// shared/src/contracts/handover-diet.js). assertDietShape and assertKitchenShape check the enums against the shared contract
// so a fake that drifts from it fails the test.
import { expect } from "vitest";
import { DIET_FLAGS, DIET_MODIFIERS, DIET_ORDERED_BY_ROLES, DIET_STATUSES, DIET_TYPES, FOOD_PREFERENCES, MEALS, mealOn } from "@his/shared/contracts/handover-diet";
import { ADMISSION_ID, PAT, UNIT_ID, uuid } from "../test-fixtures.js";

export { ADMISSION_ID, PAT, UNIT_ID, uuid };
export const DIETICIAN = Object.freeze({ staffId: uuid("d7"), fullName: "Dietician Rstu Vwx" });
export const NURSE = Object.freeze({ staffId: uuid("d8"), fullName: "Nurse Hjkl Mnb" });

export function dietOrder(over = {}) {
  return {
    id: uuid("d1"),
    admissionId: ADMISSION_ID,
    version: 1,
    status: "ACTIVE",
    dietType: "SOFT",
    modifiers: ["DIABETIC"],
    foodPreference: "VEG",
    foodAllergies: "No peanuts",
    fluidLimitMl: 1500,
    energyKcal: null,
    proteinG: null,
    instructions: "Small portions",
    nbmReason: null,
    nbmUntil: null,
    nbmState: "NONE",
    words: "Soft, diabetic, vegetarian",
    orderedAt: "2026-12-18T04:00:00.000Z",
    orderedBy: NURSE,
    orderedByRole: "WARD_NURSE",
    replacedById: null,
    supersededAt: null,
    ...over,
  };
}
export const summary = (over = {}) => ({ words: "Soft, diabetic, vegetarian", flag: null, nilByMouth: false, orderId: uuid("d1"), ...over });
export function dietPage(over = {}) {
  const current = over.current === undefined ? dietOrder() : over.current;
  return {
    admission: {
      id: ADMISSION_ID,
      ipNo: "IP-2627-000001",
      status: "IN_WARD",
      patient: { id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName, sex: PAT.sex, ageText: PAT.ageText },
      bed: { id: uuid("b1"), code: "MW-01" },
      unitName: "Medical ward",
      allergies: { reviewed: true, noKnownAllergies: false, items: [{ substance: "Peanut", reaction: "Rash", severity: "MILD" }] },
    },
    current,
    history: current ? [current] : [],
    youCan: { order: true },
    ...over,
  };
}
export function assertDietShape(order) {
  if (!order) return;
  expect(DIET_TYPES).toContain(order.dietType);
  expect(DIET_STATUSES).toContain(order.status);
  expect(DIET_ORDERED_BY_ROLES).toContain(order.orderedByRole);
  for (const m of order.modifiers) expect(DIET_MODIFIERS).toContain(m);
  if (order.foodPreference) expect(FOOD_PREFERENCES).toContain(order.foodPreference);
}
export const listRow = (over = {}) => ({
  admissionId: ADMISSION_ID,
  ipNo: "IP-2627-000001",
  unitId: UNIT_ID,
  unitName: "Medical ward",
  bed: { id: uuid("b1"), code: "MW-01" },
  patient: { id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName, sex: PAT.sex, ageText: PAT.ageText },
  diet: summary(),
  orderedAt: "2026-12-18T04:00:00.000Z",
  orderedByRole: "WARD_NURSE",
  flags: [],
  ...over,
});
export function assertListRow(r) {
  for (const f of r.flags) expect(DIET_FLAGS).toContain(f);
}

export const mealObj = (meal = "LUNCH", date = "2026-12-18") => mealOn(date, meal);
export const kitchenRow = (over = {}) => ({
  admissionId: ADMISSION_ID,
  bed: { id: uuid("b1"), code: "MW-01" },
  initials: "QA",
  dietType: "SOFT",
  words: "Soft, diabetic, vegetarian",
  nilByMouth: false,
  noOrder: false,
  toConfirm: false,
  foodAllergies: "No peanuts",
  fluidLimitMl: 1500,
  instructions: "Small portions",
  orderedAt: "2026-12-18T04:00:00.000Z",
  lateChange: false,
  isNew: false,
  ...over,
});
export function kitchenList(over = {}) {
  const meal = over.meal ?? mealObj();
  return {
    asOf: "2026-12-18T05:00:00.000Z",
    meal,
    meals: MEALS.map((m) => mealOn(meal.date, m)),
    lastSeenAt: null,
    units: [{ unitId: UNIT_ID, unitName: "Medical ward", rows: [kitchenRow()] }],
    totals: [{ unitId: UNIT_ID, unitName: "Medical ward", counts: [{ dietType: "SOFT", words: "Soft", count: 1 }] }],
    printedForMeal: meal,
    ...over,
  };
}
export function assertKitchenShape(list) {
  expect(MEALS).toContain(list.meal.meal);
  for (const u of list.units) for (const r of u.rows) expect(Object.keys(r)).not.toEqual(expect.arrayContaining(["patient", "uhid", "fullName"]));
}
