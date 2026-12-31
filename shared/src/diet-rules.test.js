import { describe, expect, it } from "vitest";
import { changedToday, dietFlag, dietInWords, hospitalTimeText, isLateChange, isNewSince, mealOn, MEAL_TIMES, mealsOfDay, nbmState, nbmUntilLimit, nextMealAt } from "./diet-rules.js";

// Hospital time is UTC+5:30. Breakfast 08:00 (02:30Z), cut-off 06:30 (01:00Z).
const D = "2026-12-18";
describe("meals and cut-offs", () => {
  it("holds the H10 defaults", () => {
    expect(MEAL_TIMES).toEqual({
      BREAKFAST: { time: "08:00", cutoff: "06:30" },
      LUNCH: { time: "13:00", cutoff: "11:00" },
      EVENING_TEA: { time: "16:30", cutoff: "15:30" },
      DINNER: { time: "19:30", cutoff: "17:30" },
    });
  });
  it("places each meal and cut-off in hospital time", () => {
    expect(mealOn(D, "BREAKFAST")).toEqual({ date: D, meal: "BREAKFAST", label: "Breakfast", at: "2026-12-18T02:30:00.000Z", cutoffAt: "2026-12-18T01:00:00.000Z" });
    expect(mealOn(D, "DINNER")).toMatchObject({ at: "2026-12-18T14:00:00.000Z", cutoffAt: "2026-12-18T12:00:00.000Z" });
    expect(mealsOfDay(D).map((m) => m.meal)).toEqual(["BREAKFAST", "LUNCH", "EVENING_TEA", "DINNER"]);
    expect(() => mealOn("2026-02-30", "LUNCH")).toThrow(TypeError);
    expect(() => mealOn(D, "SUPPER")).toThrow(TypeError);
  });
  it("picks the next meal at an instant, with the edge", () => {
    expect(nextMealAt("2026-12-18T02:29:59Z")).toMatchObject({ date: D, meal: "BREAKFAST" });
    expect(nextMealAt("2026-12-18T02:30:00Z")).toMatchObject({ date: D, meal: "LUNCH" }); // 08:00 sharp: breakfast is being served
    expect(nextMealAt("2026-12-18T10:59:59Z")).toMatchObject({ meal: "EVENING_TEA" });
    expect(nextMealAt("2026-12-18T13:59:59Z")).toMatchObject({ meal: "DINNER" });
    expect(nextMealAt("2026-12-18T14:00:00Z")).toMatchObject({ date: "2026-12-19", meal: "BREAKFAST" });
    expect(nextMealAt("2026-12-18T18:29:59Z")).toMatchObject({ date: "2026-12-19", meal: "BREAKFAST" }); // 23:59 hospital
    expect(nextMealAt("2026-12-18T18:30:00Z")).toMatchObject({ date: "2026-12-19", meal: "BREAKFAST" }); // 00:00 on the 19th
  });
  it("marks a Late change only strictly between the cut-off and the meal", () => {
    const b = mealOn(D, "BREAKFAST");
    expect(isLateChange("2026-12-18T01:00:00Z", b)).toBe(false); // at the cut-off: in time
    expect(isLateChange("2026-12-18T01:00:01Z", b)).toBe(true);
    expect(isLateChange("2026-12-18T02:29:59Z", b)).toBe(true);
    expect(isLateChange("2026-12-18T02:30:00Z", b)).toBe(false);
    expect(isLateChange("2026-12-17T20:00:00Z", b)).toBe(false);
  });
  it("marks New after the last acknowledgement, and everything New before the first", () => {
    expect(isNewSince("2026-12-18T05:00:01Z", "2026-12-18T05:00:00Z")).toBe(true);
    expect(isNewSince("2026-12-18T05:00:00Z", "2026-12-18T05:00:00Z")).toBe(false);
    expect(isNewSince("2026-12-18T04:00:00Z", "2026-12-18T05:00:00Z")).toBe(false);
    expect(isNewSince("2026-12-18T04:00:00Z", null)).toBe(true);
    expect(() => isNewSince("later", null)).toThrow(TypeError);
  });
});

describe("nil by mouth", () => {
  const nbm = (nbmUntil) => ({ dietType: "NIL_BY_MOUTH", nbmUntil });
  it("is active until its end, ended from the end instant", () => {
    expect(nbmState(nbm("2026-12-18T08:30:00Z"), "2026-12-18T08:29:59Z")).toBe("ACTIVE");
    expect(nbmState(nbm("2026-12-18T08:30:00Z"), "2026-12-18T08:30:00Z")).toBe("ENDED");
    expect(nbmState(nbm(null), "2030-01-01T00:00:00Z")).toBe("ACTIVE");
    expect(nbmState({ dietType: "SOFT" }, "2026-12-18T08:30:00Z")).toBe("NONE");
    expect(nbmState(null, "2026-12-18T08:30:00Z")).toBe("NONE");
  });
  it("limits a new end to 72 hours ahead", () => {
    expect(nbmUntilLimit("2026-12-18T08:30:00Z")).toBe("2026-12-21T08:30:00.000Z");
  });
});

describe("diet in words", () => {
  const now = "2026-12-18T05:00:00Z"; // 10:30 hospital
  it("joins type, modifiers and preference", () => {
    expect(dietInWords({ dietType: "SOFT", modifiers: ["DIABETIC", "LOW_SALT"], foodPreference: "VEG" }, now)).toBe("Soft, diabetic, low salt, vegetarian");
    expect(dietInWords({ dietType: "NORMAL", modifiers: ["HIGH_PROTEIN"], foodPreference: "NON_VEG" }, now)).toBe("Normal, high protein, non-vegetarian");
    expect(dietInWords({ dietType: "CLEAR_LIQUID", modifiers: [], foodPreference: null }, now)).toBe("Clear liquid");
    expect(dietInWords({ dietType: "SEMI_SOLID", modifiers: ["SOFT_BLAND"], foodPreference: "JAIN" }, now)).toBe("Semi-solid, bland, Jain");
    expect(dietInWords({ dietType: "FULL_LIQUID", foodPreference: "EGG" }, now)).toBe("Full liquid, vegetarian with egg");
  });
  it("says nil by mouth with its end, ended, or no end", () => {
    expect(dietInWords({ dietType: "NIL_BY_MOUTH", nbmUntil: "2026-12-18T08:30:00Z" }, now)).toBe("Nil by mouth until 14:00");
    expect(dietInWords({ dietType: "NIL_BY_MOUTH", nbmUntil: "2026-12-19T08:30:00Z" }, now)).toBe("Nil by mouth until 14:00 on 2026-12-19");
    expect(dietInWords({ dietType: "NIL_BY_MOUTH", nbmUntil: "2026-12-18T04:30:00Z" }, now)).toBe("Nil by mouth ended at 10:00: diet to confirm");
    expect(dietInWords({ dietType: "NIL_BY_MOUTH", nbmUntil: null }, now)).toBe("Nil by mouth");
  });
  it("says no diet order, and never throws on an unknown value", () => {
    expect(dietInWords(null, now)).toBe("No diet order");
    expect(dietInWords({ dietType: "MYSTERY", modifiers: ["X"], foodPreference: "Y" }, now)).toBe("MYSTERY, x, Y");
  });
  it("flags no order, diet to confirm and changed today", () => {
    expect(dietFlag(null, now)).toBe("NO_DIET_ORDER");
    expect(dietFlag({ dietType: "NIL_BY_MOUTH", nbmUntil: "2026-12-18T04:30:00Z" }, now)).toBe("DIET_TO_CONFIRM");
    expect(dietFlag({ dietType: "SOFT" }, now)).toBe(null);
    expect(changedToday("2026-12-17T18:29:59Z", now)).toBe(false); // 23:59 on the 17th
    expect(changedToday("2026-12-17T18:30:00Z", now)).toBe(true); // 00:00 on the 18th
  });
  it("tells the hospital's clock time", () => {
    expect(hospitalTimeText("2026-12-18T18:29:00Z")).toBe("23:59");
    expect(hospitalTimeText("2026-12-18T18:30:00Z")).toBe("00:00");
  });
});
