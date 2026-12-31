import { describe, expect, it } from "vitest";
import {
  ALERT_THRESHOLDS,
  EXTRA_WINDOW_MINUTES,
  LICENCE_KINDS,
  ROUND_TRANSITIONS,
  WASTE_CATEGORIES,
  alertLabel,
  alertSchedule,
  alertsToWrite,
  allowedRoundActions,
  authorisationCovers,
  calendarItems,
  calendarRangeProblem,
  complianceCounts,
  currentTerm,
  dateRangeProblem,
  daysExpired,
  dutyDaysOverdue,
  dutyDoneProblem,
  dutyFlags,
  extraRoundTimes,
  flaggedTerm,
  gramsToKg,
  groupByMonth,
  handoverLines,
  handoverRefusal,
  handoverTotals,
  hasLaterTerm,
  hospitalMinuteOfDay,
  isTimeOfDay,
  isWeekdayMask,
  kgToGrams,
  licenceFlags,
  licenceStanding,
  maskFromWeekdays,
  nextDueOn,
  onTimeShare,
  overlappingTerm,
  redoRoundTimes,
  renewalReminderOn,
  roundActionRefusal,
  roundDueAt,
  roundIsCounted,
  roundIsLate,
  roundOpensAt,
  roundShouldBeMissed,
  roundTransitionAllowed,
  roundWindowEnd,
  slotRunsOn,
  termProblem,
  termsOverlap,
  wasteAgeHours,
  wasteCorrectRefusal,
  wasteDateProblem,
  wasteEntryFlags,
  wasteEntryStatus,
  wasteGramsProblem,
  wasteIsOver48Hours,
  weekStart,
  weekdayIndex,
  weekdaysOfMask,
  weightDifference,
} from "./facilities-compliance-rules.js";

const ms = (s) => new Date(s).getTime();
const plus = (s, millis) => new Date(ms(s) + millis).toISOString();
const MIN = 60_000;
const HOUR = 3_600_000;

describe("weekdays and slots", () => {
  it("numbers the weekdays from Monday and builds masks", () => {
    expect(weekdayIndex("2026-12-21")).toBe(0); // Monday
    expect(weekdayIndex("2026-12-23")).toBe(2); // Wednesday
    expect(weekdayIndex("2026-12-27")).toBe(6); // Sunday
    expect(weekdayIndex("2028-02-29")).toBe(1); // Tuesday, a leap day
    expect(maskFromWeekdays([6])).toBe(64);
    expect(maskFromWeekdays([0, 1, 2, 3, 4, 5, 6])).toBe(127);
    expect(weekdaysOfMask(0b1000101)).toEqual([0, 2, 6]);
    expect(() => maskFromWeekdays([7])).toThrow(RangeError);
    expect(() => maskFromWeekdays([1.5])).toThrow(RangeError);
    for (const bad of [0, 128, -1, 1.5, "3", null, NaN]) expect(isWeekdayMask(bad)).toBe(false);
    expect(isWeekdayMask(1)).toBe(true);
    expect(isWeekdayMask(127)).toBe(true);
  });
  it("a slot runs on its weekdays, on every weekday of a week", () => {
    const sundayOnly = maskFromWeekdays([6]);
    expect(slotRunsOn(sundayOnly, "2026-12-27")).toBe(true);
    expect(slotRunsOn(sundayOnly, "2026-12-28")).toBe(false);
    for (let d = 21; d <= 27; d++) expect(slotRunsOn(127, `2026-12-${d}`)).toBe(true);
  });
  it("week starts on the Monday, across a month and a year end", () => {
    expect(weekStart("2026-12-23")).toBe("2026-12-21");
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
    expect(weekStart("2026-12-27")).toBe("2026-12-21");
    expect(weekStart("2027-01-01")).toBe("2026-12-28");
    expect(weekStart("2028-03-01")).toBe("2028-02-28");
  });
  it("times of day are HH:MM only", () => {
    for (const ok of ["00:00", "06:30", "23:59"]) expect(isTimeOfDay(ok)).toBe(true);
    for (const bad of ["24:00", "6:30", "06:60", "06:30:00", "0630", "", null, 630, " 06:30"]) expect(isTimeOfDay(bad)).toBe(false);
  });
  it("makes the due instant in hospital time", () => {
    expect(roundDueAt("2026-12-23", "06:30")).toBe("2026-12-23T01:00:00.000Z");
    expect(roundDueAt("2026-12-23", "00:00")).toBe("2026-12-22T18:30:00.000Z");
    expect(roundDueAt("2026-12-23", "23:59")).toBe("2026-12-23T18:29:00.000Z");
    expect(() => roundDueAt("2026-12-23", "24:00")).toThrow(TypeError);
  });
});

describe("round windows, Late and the early start", () => {
  const due = roundDueAt("2026-12-23", "06:30");
  const end = roundWindowEnd(due, 60);
  it("a round exactly at its window's end is not Late; one millisecond later is", () => {
    expect(end).toBe("2026-12-23T02:00:00.000Z");
    const open = { state: "DUE", dueAt: due, windowMinutes: 60, doneAt: null };
    expect(roundIsLate(open, end)).toBe(false);
    expect(roundIsLate(open, plus(end, 1))).toBe(true);
    expect(roundIsLate(open, due)).toBe(false);
    for (const state of ["DONE", "PASSED", "FAILED"]) {
      expect(roundIsLate({ ...open, state, doneAt: end }, plus(end, HOUR))).toBe(false);
      expect(roundIsLate({ ...open, state, doneAt: plus(end, 1) }, plus(end, HOUR))).toBe(true);
      expect(roundIsLate({ ...open, state, doneAt: plus(due, -20 * MIN) }, plus(end, HOUR))).toBe(false);
    }
    expect(roundIsLate({ ...open, state: "MISSED" }, plus(end, 99 * HOUR))).toBe(false);
    expect(roundIsLate({ ...open, state: "CANCELLED" }, plus(end, 99 * HOUR))).toBe(false);
  });
  it("a round may be done from exactly 30 minutes before it is due", () => {
    const opens = roundOpensAt(due);
    expect(opens).toBe(plus(due, -30 * MIN));
    const ctx = (now) => ({ actor: { staffId: "a", mayWork: true, mayManage: false }, round: { state: "DUE", dueAt: due, doneById: null }, now });
    expect(roundActionRefusal("DONE", ctx(plus(opens, -1)))).toBe("TOO_EARLY");
    expect(roundActionRefusal("DONE", ctx(opens))).toBeNull();
    expect(roundActionRefusal("DONE", ctx(plus(end, 5 * HOUR)))).toBeNull(); // after the window it can still be done (it counts Late)
  });
  it("the state is checked first, then the role", () => {
    const base = { dueAt: due, doneById: "doer" };
    const worker = { staffId: "w", mayWork: true, mayManage: false };
    const boss = { staffId: "b", mayWork: false, mayManage: true };
    expect(roundActionRefusal("DONE", { actor: worker, round: { ...base, state: "DONE" }, now: due })).toBe("WRONG_STATE");
    expect(roundActionRefusal("DONE", { actor: boss, round: { ...base, state: "DUE" }, now: due })).toBe("NOT_ALLOWED");
    expect(roundActionRefusal("INSPECT", { actor: worker, round: { ...base, state: "DONE" }, now: due })).toBe("NOT_ALLOWED");
    expect(roundActionRefusal("INSPECT", { actor: boss, round: { ...base, state: "DUE" }, now: due })).toBe("WRONG_STATE");
    expect(roundActionRefusal("INSPECT", { actor: boss, round: { ...base, state: "DONE" }, now: due })).toBeNull();
    expect(roundActionRefusal("INSPECT", { actor: { ...boss, staffId: "doer" }, round: { ...base, state: "DONE" }, now: due })).toBe("IS_DOER");
    expect(roundActionRefusal("CANCEL", { actor: boss, round: { ...base, state: "DUE" }, now: due })).toBeNull();
    expect(roundActionRefusal("CANCEL", { actor: worker, round: { ...base, state: "DUE" }, now: due })).toBe("NOT_ALLOWED");
    expect(roundActionRefusal("CANCEL", { actor: boss, round: { ...base, state: "PASSED" }, now: due })).toBe("WRONG_STATE");
    expect(() => roundActionRefusal("MISS", { actor: boss, round: base, now: due })).toThrow(TypeError);
    expect(allowedRoundActions({ actor: { staffId: "x", mayWork: true, mayManage: true }, round: { ...base, state: "DUE" }, now: due })).toEqual(["DONE", "CANCEL"]);
    expect(allowedRoundActions({ actor: { staffId: null, mayWork: false, mayManage: true }, round: { ...base, state: "DONE" }, now: due })).toEqual(["INSPECT"]);
  });
  it("the machine moves forward only and MISSED is for an earlier day", () => {
    expect(ROUND_TRANSITIONS.DUE).toEqual(["DONE", "MISSED", "CANCELLED"]);
    expect(roundTransitionAllowed("DONE", "PASSED")).toBe(true);
    expect(roundTransitionAllowed("DONE", "DUE")).toBe(false);
    expect(roundTransitionAllowed("DUE", "PASSED")).toBe(false);
    for (const end of ["PASSED", "FAILED", "MISSED", "CANCELLED"]) expect(ROUND_TRANSITIONS[end]).toEqual([]);
    const r = (state, roundOn) => ({ state, roundOn, dueAt: "2026-12-22T18:00:00.000Z", windowMinutes: 60 }); // due 23:30 IST on the 22nd, window to 00:30
    const after = "2026-12-22T19:01:00.000Z";
    expect(roundShouldBeMissed(r("DUE", "2026-12-22"), "2026-12-23", after)).toBe(true);
    expect(roundShouldBeMissed(r("DUE", "2026-12-22"), "2026-12-23", "2026-12-22T19:00:00.000Z")).toBe(false); // exactly at the window's end
    expect(roundShouldBeMissed(r("DUE", "2026-12-22"), "2026-12-23", "2026-12-22T18:40:00.000Z")).toBe(false); // window still open past midnight
    expect(roundShouldBeMissed(r("DUE", "2026-12-23"), "2026-12-23", after)).toBe(false);
    expect(roundShouldBeMissed(r("DONE", "2026-12-01"), "2026-12-23", after)).toBe(false);
  });
  it("redo and extra rounds are due now with their windows", () => {
    expect(redoRoundTimes("2026-12-23T05:00:00Z")).toEqual({ dueAt: "2026-12-23T05:00:00.000Z", windowMinutes: 60 });
    expect(extraRoundTimes("URGENT", "2026-12-23T05:00:00Z").windowMinutes).toBe(30);
    expect(extraRoundTimes("NORMAL", "2026-12-23T05:00:00Z").windowMinutes).toBe(120);
    expect(EXTRA_WINDOW_MINUTES).toEqual({ URGENT: 30, NORMAL: 120 });
    expect(() => extraRoundTimes("SOON", "2026-12-23T05:00:00Z")).toThrow(TypeError);
  });
});

describe("compliance counts", () => {
  const now = "2026-12-23T12:00:00.000Z";
  const mk = (state, dueAt, extra = {}) => ({ state, dueAt, windowMinutes: 60, doneAt: null, ...extra });
  it("counts a round only once its window has passed, MISSED and CANCELLED at once", () => {
    const due = plus(now, -61 * MIN - 1); // due 61 minutes and 1 ms ago: window passed
    expect(roundIsCounted(mk("DUE", due), now)).toBe(true);
    expect(roundIsCounted(mk("DUE", plus(now, -60 * MIN)), now)).toBe(false); // the window ends exactly now: not yet
    expect(roundIsCounted(mk("DUE", plus(now, -60 * MIN - 1)), now)).toBe(true);
    expect(roundIsCounted(mk("DONE", plus(now, -10 * MIN), { doneAt: plus(now, -5 * MIN) }), now)).toBe(false);
    expect(roundIsCounted(mk("MISSED", plus(now, 5 * HOUR)), now)).toBe(true);
    expect(roundIsCounted(mk("CANCELLED", plus(now, 5 * HOUR)), now)).toBe(true);
  });
  it("splits due into on time, late, missed and open, apart from cancelled", () => {
    const old = plus(now, -5 * HOUR);
    const rounds = [
      mk("DONE", old, { doneAt: plus(old, 10 * MIN) }), // on time
      mk("PASSED", old, { doneAt: plus(old, 60 * MIN) }), // exactly at the window's end: on time
      mk("FAILED", old, { doneAt: plus(old, 61 * MIN) }), // late
      mk("DONE", old, { doneAt: plus(old, 2 * HOUR) }), // late
      mk("MISSED", old),
      mk("DUE", old), // open
      mk("CANCELLED", old),
      mk("DONE", plus(now, -10 * MIN), { doneAt: plus(now, -5 * MIN) }), // window not over: not counted
    ];
    const c = complianceCounts(rounds, now);
    expect(c).toEqual({ due: 6, onTime: 2, late: 2, missed: 1, open: 1, cancelled: 1, inspected: 2, inspectionsFailed: 1 });
    expect(c.due).toBe(c.onTime + c.late + c.missed + c.open);
  });
  it("the share is null with nothing due and one decimal otherwise", () => {
    expect(onTimeShare({ onTime: 0, due: 0 })).toBeNull();
    expect(onTimeShare({ onTime: 1, due: 3 })).toBe(33.3);
    expect(onTimeShare({ onTime: 2, due: 3 })).toBe(66.7);
    expect(onTimeShare({ onTime: 3, due: 3 })).toBe(100);
    expect(onTimeShare({ onTime: 0, due: 4 })).toBe(0);
    expect(complianceCounts([], now).due).toBe(0);
  });
  it("a range is at most 92 days inclusive", () => {
    expect(dateRangeProblem("2026-01-01", "2026-04-02")).toBeNull(); // 92 days
    expect(dateRangeProblem("2026-01-01", "2026-04-03")).toBe("TOO_LONG");
    expect(dateRangeProblem("2026-01-01", "2026-01-01")).toBeNull();
    expect(dateRangeProblem("2026-01-02", "2026-01-01")).toBe("REVERSED");
    expect(dateRangeProblem("2026-02-30", "2026-03-01")).toBe("BAD_DATE");
    expect(dateRangeProblem("2026-01-01", "x")).toBe("BAD_DATE");
    expect(dateRangeProblem("2028-01-01", "2028-03-31")).toBeNull(); // 91 days in a leap year
  });
});

describe("kilograms and grams", () => {
  it("converts exactly", () => {
    expect(kgToGrams("0.001")).toEqual({ ok: true, grams: 1 });
    expect(kgToGrams("0.5")).toEqual({ ok: true, grams: 500 });
    expect(kgToGrams("1.25")).toEqual({ ok: true, grams: 1250 });
    expect(kgToGrams("2.5")).toEqual({ ok: true, grams: 2500 });
    expect(kgToGrams("200")).toEqual({ ok: true, grams: 200000 });
    expect(kgToGrams("200.000")).toEqual({ ok: true, grams: 200000 });
    expect(kgToGrams("0")).toEqual({ ok: true, grams: 0 });
    expect(kgToGrams("999999.999")).toEqual({ ok: true, grams: 999999999 });
    // 0.1 + 0.2 style floats never appear: every step is digit maths
    expect(kgToGrams("0.3").grams).toBe(300);
    expect(kgToGrams("19.999").grams).toBe(19999);
  });
  it("refuses everything that is not digits, a dot and 1 to 3 decimals", () => {
    for (const bad of ["", " ", ".5", "5.", "1.2345", "01", "00.5", "-1", "+1", " 1", "1 ", "1,5", "1e3", "0x10", "1.0.0", "NaN", "Infinity", "1_000", "\u0661", "1\n", "1000000", "1.", ".", "٣"]) {
      expect(kgToGrams(bad).ok, JSON.stringify(bad)).toBe(false);
    }
    for (const notText of [1, 1.5, null, undefined, {}, [], true, 10n]) expect(kgToGrams(notText).ok).toBe(false);
    expect(kgToGrams("x").message).toMatch(/kilograms/);
    expect(kgToGrams("-12.5").message).not.toContain("12.5");
  });
  it("prints grams with three decimals and throws on anything else", () => {
    expect(gramsToKg(0)).toBe("0.000");
    expect(gramsToKg(1)).toBe("0.001");
    expect(gramsToKg(1250)).toBe("1.250");
    expect(gramsToKg(200000)).toBe("200.000");
    expect(gramsToKg(999999999)).toBe("999999.999");
    for (const bad of [-1, 1.5, "1", null, NaN, Infinity, 2 ** 53]) expect(() => gramsToKg(bad)).toThrow(TypeError);
  });
  it("round-trips every gram from 0 to 5000 and the limits", () => {
    for (let g = 0; g <= 5000; g++) expect(kgToGrams(gramsToKg(g))).toEqual({ ok: true, grams: g });
    for (const g of [199999, 200000, 200001, 999999999]) expect(kgToGrams(gramsToKg(g)).grams).toBe(g);
  });
  it("the entry range is 1 g to 200 kg", () => {
    expect(wasteGramsProblem(0)).toBe("OUT_OF_RANGE");
    expect(wasteGramsProblem(1)).toBeNull();
    expect(wasteGramsProblem(200000)).toBeNull();
    expect(wasteGramsProblem(200001)).toBe("OUT_OF_RANGE");
    expect(wasteGramsProblem(1.5)).toBe("OUT_OF_RANGE");
    expect(wasteGramsProblem("5")).toBe("OUT_OF_RANGE");
  });
});

describe("the waste back-date rule (today, or yesterday until 10:00)", () => {
  it("allows yesterday only before 10:00 hospital time", () => {
    const before = "2026-12-23T04:29:59.999Z"; // 09:59:59.999 IST on the 23rd
    const at = "2026-12-23T04:30:00.000Z"; // 10:00:00.000
    expect(hospitalMinuteOfDay(before)).toBe(599);
    expect(hospitalMinuteOfDay(at)).toBe(600);
    expect(wasteDateProblem("2026-12-22", before)).toBeNull();
    expect(wasteDateProblem("2026-12-22", at)).toBe("TOO_OLD");
    expect(wasteDateProblem("2026-12-23", at)).toBeNull();
    expect(wasteDateProblem("2026-12-23", before)).toBeNull();
    expect(wasteDateProblem("2026-12-24", before)).toBe("IN_THE_FUTURE");
    expect(wasteDateProblem("2026-12-21", before)).toBe("TOO_OLD");
  });
  it("follows the hospital day, not UTC, at midnight and at a month's end", () => {
    const justAfterMidnightIst = "2026-12-22T18:30:00.000Z"; // 00:00 on the 23rd
    expect(wasteDateProblem("2026-12-22", justAfterMidnightIst)).toBeNull();
    expect(wasteDateProblem("2026-12-23", justAfterMidnightIst)).toBeNull();
    expect(wasteDateProblem("2026-12-21", justAfterMidnightIst)).toBe("TOO_OLD");
    const justBeforeMidnightIst = "2026-12-22T18:29:59.999Z"; // 23:59 on the 22nd
    expect(wasteDateProblem("2026-12-23", justBeforeMidnightIst)).toBe("IN_THE_FUTURE");
    expect(wasteDateProblem("2026-12-21", justBeforeMidnightIst)).toBe("TOO_OLD");
    const monthStart = "2027-03-01T01:00:00.000Z"; // 06:30 on 1 March 2027
    expect(wasteDateProblem("2027-02-28", monthStart)).toBeNull();
    const leap = "2028-03-01T01:00:00.000Z";
    expect(wasteDateProblem("2028-02-29", leap)).toBeNull();
    expect(wasteDateProblem("2028-02-28", leap)).toBe("TOO_OLD");
    expect(wasteDateProblem("not a date", leap)).toBe("TOO_OLD");
  });
});

describe("the 48-hour flag and the entry status", () => {
  const rec = "2026-12-20T05:00:00.000Z";
  it("flags an entry only when MORE than 48 hours old", () => {
    expect(wasteIsOver48Hours(rec, plus(rec, 48 * HOUR - 1))).toBe(false);
    expect(wasteIsOver48Hours(rec, plus(rec, 48 * HOUR))).toBe(false);
    expect(wasteIsOver48Hours(rec, plus(rec, 48 * HOUR + 1))).toBe(true);
    expect(wasteAgeHours(rec, plus(rec, 48 * HOUR))).toBe(48);
    expect(wasteAgeHours(rec, plus(rec, 48 * HOUR - 1))).toBe(47);
    expect(wasteAgeHours(rec, plus(rec, -HOUR))).toBe(0);
  });
  it("only a waiting entry carries it", () => {
    const now = plus(rec, 100 * HOUR);
    expect(wasteEntryFlags({ voided: false, handedOver: false, recordedAt: rec }, now)).toEqual(["OVER_48_HOURS"]);
    expect(wasteEntryFlags({ voided: true, handedOver: false, recordedAt: rec }, now)).toEqual([]);
    expect(wasteEntryFlags({ voided: false, handedOver: true, recordedAt: rec }, now)).toEqual([]);
    expect(wasteEntryStatus({ voided: true, handedOver: false })).toBe("VOIDED");
    expect(wasteEntryStatus({ voided: false, handedOver: true })).toBe("HANDED_OVER");
    expect(wasteEntryStatus({ voided: false, handedOver: false })).toBe("WAITING");
  });
});

describe("correcting an entry", () => {
  const entry = { voided: false, handedOver: false, recordedById: "nurse" };
  it("the recorder or the in-charge, never another, never after handover", () => {
    expect(wasteCorrectRefusal({ actor: { staffId: "nurse", isIncharge: false }, entry })).toBeNull();
    expect(wasteCorrectRefusal({ actor: { staffId: "other", isIncharge: false }, entry })).toBe("NOT_YOURS");
    expect(wasteCorrectRefusal({ actor: { staffId: "other", isIncharge: true }, entry })).toBeNull();
    expect(wasteCorrectRefusal({ actor: { staffId: null, isIncharge: false }, entry })).toBe("NOT_YOURS");
    expect(wasteCorrectRefusal({ actor: { staffId: "nurse", isIncharge: true }, entry: { ...entry, handedOver: true } })).toBe("HANDED_OVER");
    expect(wasteCorrectRefusal({ actor: { staffId: "nurse", isIncharge: true }, entry: { ...entry, voided: true } })).toBe("VOIDED");
    expect(wasteCorrectRefusal({ actor: { staffId: "other", isIncharge: false }, entry: { ...entry, handedOver: true } })).toBe("HANDED_OVER");
  });
});

describe("the operator's weight difference (over 5%)", () => {
  it("is flagged only when MORE than 5% of our weight, in integer grams", () => {
    expect(weightDifference(1000, 1050)).toEqual({ differenceGrams: 50, percent: 5, flagged: false });
    expect(weightDifference(1000, 1051)).toEqual({ differenceGrams: 51, percent: 5.1, flagged: true });
    expect(weightDifference(1000, 950)).toEqual({ differenceGrams: -50, percent: 5, flagged: false });
    expect(weightDifference(1000, 949).flagged).toBe(true);
    expect(weightDifference(1000, 1000)).toEqual({ differenceGrams: 0, percent: 0, flagged: false });
    expect(weightDifference(1, 1).flagged).toBe(false);
    expect(weightDifference(1, 2).flagged).toBe(true); // 100%
    expect(weightDifference(20, 21).flagged).toBe(false); // exactly 5%
    expect(weightDifference(20, 22).flagged).toBe(true);
    expect(weightDifference(123456789, 129629628).flagged).toBe(false); // 6172839 is just under 5% of 123456789: integer maths decides
    expect(weightDifference(1000, null)).toBeNull();
    expect(weightDifference(1000, undefined)).toBeNull();
    for (const [a, b] of [[0, 5], [1.5, 2], [5, -1], [5, 1.5]]) expect(() => weightDifference(a, b)).toThrow(TypeError);
  });
});

describe("handover rules", () => {
  const op = (o = {}) => ({ active: true, authorisedUntil: "2027-06-30", ...o });
  it("refuses an inactive operator, an ended authorisation and an empty handover, in that order", () => {
    expect(handoverRefusal({ operator: op({ active: false, authorisedUntil: "2020-01-01" }), handoverDate: "2026-12-23", entryCount: 0 })).toBe("OPERATOR_INACTIVE");
    expect(handoverRefusal({ operator: op({ authorisedUntil: "2026-12-22" }), handoverDate: "2026-12-23", entryCount: 0 })).toBe("AUTHORISATION_ENDED");
    expect(handoverRefusal({ operator: op({ authorisedUntil: "2026-12-23" }), handoverDate: "2026-12-23", entryCount: 0 })).toBe("NO_ENTRIES");
    expect(handoverRefusal({ operator: op({ authorisedUntil: "2026-12-23" }), handoverDate: "2026-12-23", entryCount: 3 })).toBeNull();
    expect(authorisationCovers("2026-12-31", "2026-12-31")).toBe(true);
    expect(authorisationCovers("2026-12-31", "2027-01-01")).toBe(false);
  });
  it("sums lines per category in category order and totals them", () => {
    const entries = [
      { category: "BLUE", bags: 1, grams: 300 },
      { category: "YELLOW", bags: 2, grams: 1500 },
      { category: "YELLOW", bags: 3, grams: 2500 },
      { category: "WHITE", bags: 4, grams: 100 },
    ];
    const lines = handoverLines(entries);
    expect(lines).toEqual([
      { category: "YELLOW", bags: 5, grams: 4000 },
      { category: "WHITE", bags: 4, grams: 100 },
      { category: "BLUE", bags: 1, grams: 300 },
    ]);
    expect(handoverTotals(lines)).toEqual({ bags: 10, grams: 4400 });
    expect(handoverLines([])).toEqual([]);
    expect(WASTE_CATEGORIES).toEqual(["YELLOW", "RED", "WHITE", "BLUE"]);
  });
});

describe("licence terms", () => {
  it("adjacent terms do not overlap, a shared day does", () => {
    const a = { validFrom: "2026-01-01", validUntil: "2026-12-31" };
    expect(termsOverlap(a, { validFrom: "2027-01-01", validUntil: "2027-12-31" })).toBe(false);
    expect(termsOverlap(a, { validFrom: "2026-12-31", validUntil: "2027-12-31" })).toBe(true);
    expect(termsOverlap(a, { validFrom: "2025-01-01", validUntil: "2026-01-01" })).toBe(true);
    expect(termsOverlap(a, { validFrom: "2025-01-01", validUntil: "2025-12-31" })).toBe(false);
    expect(termsOverlap(a, { validFrom: "2026-06-01", validUntil: "2026-06-02" })).toBe(true);
    expect(termsOverlap({ validFrom: "2026-01-01", validUntil: null }, { validFrom: "2099-01-01", validUntil: null })).toBe(true);
    expect(termsOverlap({ validFrom: "2026-01-01", validUntil: null }, { validFrom: "2025-01-01", validUntil: "2025-12-31" })).toBe(false);
    expect(overlappingTerm([a], { validFrom: "2026-05-05", validUntil: "2026-05-06" })).toBe(a);
    expect(overlappingTerm([a], { validFrom: "2027-05-05", validUntil: "2027-05-06" })).toBeNull();
  });
  it("a term needs a valid-until on or after valid-from, or a reason for no expiry", () => {
    expect(termProblem({ validFrom: "2026-01-01", validUntil: "2026-01-01", noExpiryReason: null })).toBeNull();
    expect(termProblem({ validFrom: "2026-01-02", validUntil: "2026-01-01", noExpiryReason: null })).toBe("ENDS_BEFORE_START");
    expect(termProblem({ validFrom: "2026-01-01", validUntil: null, noExpiryReason: null })).toBe("NO_EXPIRY_NEEDS_REASON");
    expect(termProblem({ validFrom: "2026-01-01", validUntil: null, noExpiryReason: "abcd" })).toBe("NO_EXPIRY_NEEDS_REASON");
    expect(termProblem({ validFrom: "2026-01-01", validUntil: null, noExpiryReason: "Perpetual by law" })).toBeNull();
    expect(termProblem({ validFrom: "2026-01-01", validUntil: "2027-01-01", noExpiryReason: "Perpetual by law" })).toBe("REASON_WITH_EXPIRY");
  });
  it("finds the term in force, ending today counts", () => {
    const terms = [
      { validFrom: "2025-01-01", validUntil: "2025-12-31" },
      { validFrom: "2026-01-01", validUntil: "2026-12-31" },
    ];
    expect(currentTerm(terms, "2026-12-31")).toBe(terms[1]);
    expect(currentTerm(terms, "2027-01-01")).toBeNull();
    expect(currentTerm(terms, "2024-12-31")).toBeNull();
    expect(currentTerm([{ validFrom: "2026-01-01", validUntil: null }], "2090-01-01")).not.toBeNull();
    expect(hasLaterTerm(terms, terms[0])).toBe(true);
    expect(hasLaterTerm(terms, terms[1])).toBe(false);
    expect(hasLaterTerm([{ validFrom: "2026-01-01", validUntil: null }, { validFrom: "2030-01-01", validUntil: null }], { validFrom: "2026-01-01", validUntil: null })).toBe(false);
  });
});

describe("licence flags", () => {
  const lic = (o = {}) => ({ state: "ACTIVE", leadDays: 90, hasOpenRenewal: false, ...o });
  const t = (validUntil, validFrom = "2020-01-01") => [{ validFrom, validUntil }];
  it("walks the thresholds day by day (90, 30, 7, 0 days left, then expired)", () => {
    const until = "2027-03-31";
    expect(licenceFlags(lic(), t(until), "2026-12-30")).toEqual([]); // 91 days left
    expect(licenceFlags(lic(), t(until), "2026-12-31")).toEqual(["RENEWAL_DUE"]); // 90 days left
    expect(licenceFlags(lic(), t(until), "2027-03-02")).toEqual(["EXPIRING_30", "RENEWAL_DUE"]); // 29 days left
    expect(licenceFlags(lic(), t("2027-01-30"), "2026-12-31")).toEqual(["EXPIRING_30", "RENEWAL_DUE"]); // 30 days left
    expect(licenceFlags(lic(), t("2027-01-31"), "2026-12-31")).toEqual(["RENEWAL_DUE"]); // 31 days left
    expect(licenceFlags(lic(), t("2027-01-07"), "2026-12-31")).toEqual(["EXPIRING_7", "RENEWAL_DUE"]); // 7 left
    expect(licenceFlags(lic(), t("2027-01-08"), "2026-12-31")).toEqual(["EXPIRING_30", "RENEWAL_DUE"]); // 8 left
    expect(licenceFlags(lic(), t("2026-12-31"), "2026-12-31")).toEqual(["EXPIRING_7", "RENEWAL_DUE"]); // the last valid day, the last day of a month
    expect(licenceFlags(lic(), t("2026-12-31"), "2027-01-01")).toEqual(["EXPIRED"]);
    expect(daysExpired(t("2026-12-31"), "2027-01-01")).toBe(1);
    expect(daysExpired(t("2026-12-31"), "2027-01-31")).toBe(31);
    expect(daysExpired(t("2026-12-31"), "2026-12-31")).toBeNull();
  });
  it("a licence ending on 28 February and on 29 February", () => {
    expect(licenceFlags(lic({ leadDays: 15 }), t("2027-02-28"), "2027-02-13")).toEqual(["EXPIRING_30", "RENEWAL_DUE"]); // 15 days left
    expect(licenceFlags(lic({ leadDays: 15 }), t("2027-02-28"), "2027-02-12")).toEqual(["EXPIRING_30"]); // 16 days left: inside 30 days, outside the 15-day lead time
    expect(licenceFlags(lic(), t("2028-02-29"), "2028-03-01")).toEqual(["EXPIRED"]);
    expect(renewalReminderOn("2027-02-28", 90)).toBe("2026-11-30");
    expect(renewalReminderOn("2028-02-29", 365)).toBe("2027-03-01");
  });
  it("a renewed term (a later term) raises no renewal flag; a gap is still expired", () => {
    const renewed = [
      { validFrom: "2026-01-01", validUntil: "2027-01-05" },
      { validFrom: "2027-01-06", validUntil: "2028-01-05" },
    ];
    expect(licenceFlags(lic(), renewed, "2027-01-01")).toEqual([]);
    expect(licenceFlags(lic(), renewed, "2027-01-06")).toEqual([]); // the new term is current, far from its end
    const gap = [
      { validFrom: "2026-01-01", validUntil: "2026-12-31" },
      { validFrom: "2027-02-01", validUntil: "2028-01-31" },
    ];
    expect(licenceFlags(lic(), gap, "2027-01-15")).toEqual(["EXPIRED"]);
    expect(licenceStanding(gap, "2027-01-15")).toBe("EXPIRED");
    expect(licenceStanding(gap, "2027-02-01")).toBe("CURRENT");
    expect(flaggedTerm(gap, "2027-01-15")).toBe(gap[0]);
  });
  it("renewal started, no expiry, surrendered, no term and not started", () => {
    expect(licenceFlags(lic({ hasOpenRenewal: true }), t("2027-01-07"), "2026-12-31")).toEqual(["EXPIRING_7", "RENEWAL_DUE", "RENEWAL_STARTED"]);
    expect(licenceFlags(lic({ hasOpenRenewal: true }), t("2027-12-31"), "2026-12-31")).toEqual(["RENEWAL_STARTED"]);
    expect(licenceFlags(lic(), t(null), "2090-01-01")).toEqual(["NO_EXPIRY"]);
    expect(licenceFlags(lic({ state: "SURRENDERED", hasOpenRenewal: true }), t("2026-12-31"), "2027-06-01")).toEqual([]);
    expect(licenceFlags(lic(), [], "2026-12-31")).toEqual([]);
    expect(licenceStanding([], "2026-12-31")).toBe("NO_TERM");
    expect(licenceStanding(t("2030-01-01", "2029-01-01"), "2026-12-31")).toBe("NOT_STARTED");
    expect(licenceFlags(lic(), t("2030-01-01", "2029-01-01"), "2026-12-31")).toEqual([]);
    expect(daysExpired([], "2026-12-31")).toBeNull();
  });
  it("a shorter lead time than 30 days does not suppress the 30-day flag (the flag is on the date, the alert on the schedule)", () => {
    expect(licenceFlags(lic({ leadDays: 15 }), t("2027-01-30"), "2026-12-31")).toEqual(["EXPIRING_30"]);
  });
  it("knows every licence kind", () => {
    expect(LICENCE_KINDS).toHaveLength(13);
  });
});

describe("alerts", () => {
  it("schedules a licence term's alerts within its lead time", () => {
    expect(alertSchedule("LICENCE", "2027-03-31", 90)).toEqual([
      { threshold: "LEAD", on: "2026-12-31" },
      { threshold: "DAYS_30", on: "2027-03-01" },
      { threshold: "DAYS_7", on: "2027-03-24" },
      { threshold: "EXPIRED", on: "2027-04-01" },
    ]);
    expect(alertSchedule("LICENCE", "2027-03-31", 30).map((a) => a.threshold)).toEqual(["LEAD", "DAYS_7", "EXPIRED"]); // 30 would repeat the lead day
    expect(alertSchedule("LICENCE", "2027-03-31", 15).map((a) => a.threshold)).toEqual(["LEAD", "DAYS_7", "EXPIRED"]);
    expect(alertSchedule("LICENCE", "2027-03-31", 31).map((a) => a.threshold)).toEqual(["LEAD", "DAYS_30", "DAYS_7", "EXPIRED"]);
    expect(alertSchedule("LICENCE", "2028-02-29", 15)[0].on).toBe("2028-02-14");
    expect(alertSchedule("DUTY", "2026-12-31", 30)).toEqual([
      { threshold: "LEAD", on: "2026-12-01" },
      { threshold: "OVERDUE", on: "2027-01-01" },
    ]);
    expect(() => alertSchedule("OTHER", "2026-12-31", 30)).toThrow(TypeError);
  });
  it("writes a threshold on its day, once, and catches up a missed day", () => {
    const base = { subjectKind: "LICENCE", dueOn: "2027-03-31", leadDays: 90, addedOn: "2026-01-01" };
    expect(alertsToWrite(base, "2026-12-30")).toEqual([]);
    expect(alertsToWrite(base, "2026-12-31")).toEqual([{ threshold: "LEAD", on: "2026-12-31" }]);
    expect(alertsToWrite({ ...base, written: ["LEAD"] }, "2026-12-31")).toEqual([]);
    expect(alertsToWrite({ ...base, written: ["LEAD"] }, "2027-03-02").map((a) => a.threshold)).toEqual(["DAYS_30"]);
    expect(alertsToWrite({ ...base, written: ["LEAD"] }, "2027-03-31")).toEqual([{ threshold: "DAYS_30", on: "2027-03-01" }, { threshold: "DAYS_7", on: "2027-03-24" }]);
    expect(alertsToWrite({ ...base, written: ["LEAD", "DAYS_30", "DAYS_7"] }, "2027-03-31")).toEqual([]);
    expect(alertsToWrite({ ...base, written: ["LEAD", "DAYS_30", "DAYS_7"] }, "2027-04-01")).toEqual([{ threshold: "EXPIRED", on: "2027-04-01" }]);
  });
  it("skips thresholds from before the item was added, except Expired and Overdue", () => {
    const added = { subjectKind: "LICENCE", dueOn: "2027-03-31", leadDays: 90, addedOn: "2027-03-10" };
    expect(alertsToWrite(added, "2027-03-10").map((a) => a.threshold)).toEqual([]); // LEAD and DAYS_30 days have gone
    expect(alertsToWrite(added, "2027-03-24").map((a) => a.threshold)).toEqual(["DAYS_7"]);
    const late = { subjectKind: "LICENCE", dueOn: "2027-03-31", leadDays: 90, addedOn: "2027-06-01" };
    expect(alertsToWrite(late, "2027-06-01")).toEqual([{ threshold: "EXPIRED", on: "2027-04-01" }]);
    const duty = { subjectKind: "DUTY", dueOn: "2026-12-13", leadDays: 30, addedOn: "2026-12-23" };
    expect(alertsToWrite(duty, "2026-12-23")).toEqual([{ threshold: "OVERDUE", on: "2026-12-14" }]);
    const dutyLead = { subjectKind: "DUTY", dueOn: "2027-01-22", leadDays: 30, addedOn: "2026-12-23" };
    expect(alertsToWrite(dutyLead, "2026-12-23")).toEqual([{ threshold: "LEAD", on: "2026-12-23" }]);
  });
  it("has words for every threshold, the duty's own for LEAD", () => {
    for (const th of ALERT_THRESHOLDS) expect(alertLabel("LICENCE", th)).not.toBe("Unknown");
    expect(alertLabel("DUTY", "LEAD")).toBe("Due soon");
    expect(alertLabel("LICENCE", "LEAD")).toBe("Renewal due");
    expect(alertLabel("DUTY", "OVERDUE")).toBe("Overdue");
    expect(alertLabel("DUTY", "x")).toBe("Unknown");
  });
});

describe("a duty's next due date", () => {
  it("From the date done: done plus the frequency, to the month's end", () => {
    expect(nextDueOn({ mode: "FROM_DONE", frequencyMonths: 3, dueOn: "2026-12-01", doneOn: "2026-12-23" })).toBe("2027-03-23");
    expect(nextDueOn({ mode: "FROM_DONE", frequencyMonths: 1, dueOn: "2026-01-31", doneOn: "2026-01-31" })).toBe("2026-02-28");
    expect(nextDueOn({ mode: "FROM_DONE", frequencyMonths: 1, dueOn: "2028-01-31", doneOn: "2028-01-31" })).toBe("2028-02-29");
    expect(nextDueOn({ mode: "FROM_DONE", frequencyMonths: 12, dueOn: "2028-02-29", doneOn: "2028-02-29" })).toBe("2029-02-28");
    expect(nextDueOn({ mode: "FROM_DONE", frequencyMonths: 48, dueOn: "2028-02-29", doneOn: "2028-02-29" })).toBe("2032-02-29");
    expect(nextDueOn({ mode: "FROM_DONE", frequencyMonths: 1, dueOn: "2026-12-31", doneOn: "2026-12-31" })).toBe("2027-01-31");
    expect(nextDueOn({ mode: "FROM_DONE", frequencyMonths: 60, dueOn: "2026-12-01", doneOn: "2026-12-31" })).toBe("2031-12-31");
  });
  it("Fixed dates: the due date plus the frequency, whenever it was done", () => {
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 12, dueOn: "2027-03-31", doneOn: "2027-03-10" })).toBe("2028-03-31"); // early
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 12, dueOn: "2027-03-31", doneOn: "2027-03-31" })).toBe("2028-03-31");
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 12, dueOn: "2027-03-31", doneOn: "2027-04-20" })).toBe("2028-03-31"); // late, the next date does not move
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 12, dueOn: "2028-02-29", doneOn: "2028-02-29" })).toBe("2029-02-28");
  });
  it("Fixed dates step from the first due date so a month's end does not drift", () => {
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 1, dueOn: "2026-01-31", doneOn: "2026-01-31" })).toBe("2026-02-28");
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 1, dueOn: "2026-02-28", doneOn: "2026-02-28", anchorOn: "2026-01-31" })).toBe("2026-03-31");
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 1, dueOn: "2026-03-31", doneOn: "2026-03-31", anchorOn: "2026-01-31" })).toBe("2026-04-30");
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 12, dueOn: "2029-02-28", doneOn: "2029-02-28", anchorOn: "2028-02-29" })).toBe("2030-02-28");
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 48, dueOn: "2028-02-29", doneOn: "2028-02-29" })).toBe("2032-02-29");
  });
  it("Fixed dates filed years late still land after the date done", () => {
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 12, dueOn: "2026-01-01", doneOn: "2028-06-01" })).toBe("2029-01-01");
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 12, dueOn: "2026-01-01", doneOn: "2028-01-01" })).toBe("2029-01-01");
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 12, dueOn: "2026-01-01", doneOn: "2027-12-31" })).toBe("2028-01-01");
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: 1, dueOn: "2020-01-15", doneOn: "2026-12-23" })).toBe("2027-01-15");
  });
  it("a Once duty has no next date and bad input throws", () => {
    expect(nextDueOn({ mode: "FROM_DONE", frequencyMonths: null, dueOn: "2026-12-01", doneOn: "2026-12-23" })).toBeNull();
    expect(nextDueOn({ mode: "FIXED", frequencyMonths: undefined, dueOn: "2026-12-01", doneOn: "2026-12-23" })).toBeNull();
    for (const f of [0, 61, 1.5, "3"]) expect(() => nextDueOn({ mode: "FROM_DONE", frequencyMonths: f, dueOn: "2026-12-01", doneOn: "2026-12-23" })).toThrow(RangeError);
    expect(() => nextDueOn({ mode: "WEEKLY", frequencyMonths: 3, dueOn: "2026-12-01", doneOn: "2026-12-23" })).toThrow(TypeError);
    expect(() => nextDueOn({ mode: "FROM_DONE", frequencyMonths: 3, dueOn: "2026-02-30", doneOn: "2026-12-23" })).toThrow(TypeError);
  });
  it("the next date is always after the date done, in both modes, for every month end of a year", () => {
    for (let m = 1; m <= 12; m++) {
      const day = new Date(Date.UTC(2027, m, 0)).getUTCDate();
      const d = `2027-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      for (const mode of ["FROM_DONE", "FIXED"]) for (const f of [1, 3, 12, 60]) expect(nextDueOn({ mode, frequencyMonths: f, dueOn: d, doneOn: d }) > d).toBe(true);
    }
  });
  it("flags due soon within the lead time and overdue after the due date", () => {
    const d = { active: true, dueOn: "2026-12-23", leadDays: 30 };
    expect(dutyFlags(d, "2026-12-23")).toEqual(["DUE_SOON"]);
    expect(dutyFlags(d, "2026-12-24")).toEqual(["OVERDUE"]);
    expect(dutyFlags(d, "2026-11-23")).toEqual(["DUE_SOON"]); // 30 days left
    expect(dutyFlags(d, "2026-11-22")).toEqual([]); // 31 days left
    expect(dutyFlags({ ...d, active: false }, "2026-12-24")).toEqual([]);
    expect(dutyFlags({ ...d, dueOn: null }, "2026-12-24")).toEqual([]);
    expect(dutyDaysOverdue(d, "2026-12-23")).toBeNull();
    expect(dutyDaysOverdue(d, "2026-12-24")).toBe(1);
    expect(dutyDaysOverdue({ ...d, dueOn: "2026-12-13" }, "2026-12-23")).toBe(10);
    expect(dutyDaysOverdue({ ...d, active: false }, "2027-12-23")).toBeNull();
    expect(dutyFlags({ active: true, dueOn: "2027-02-28", leadDays: 7 }, "2027-02-21")).toEqual(["DUE_SOON"]);
    expect(dutyFlags({ active: true, dueOn: "2027-02-28", leadDays: 7 }, "2027-02-20")).toEqual([]);
  });
  it("a record done is not in the future and not before the previous one", () => {
    expect(dutyDoneProblem("2026-12-23", "2026-12-23")).toBeNull();
    expect(dutyDoneProblem("2026-12-24", "2026-12-23")).toBe("IN_THE_FUTURE");
    expect(dutyDoneProblem("2026-12-01", "2026-12-23", "2026-12-02")).toBe("BEFORE_LAST_DONE");
    expect(dutyDoneProblem("2026-12-02", "2026-12-23", "2026-12-02")).toBeNull();
    expect(dutyDoneProblem("2026-12-24", "2026-12-23", "2026-12-30")).toBe("IN_THE_FUTURE");
  });
});

describe("the statutory calendar", () => {
  const licences = [
    { id: "l1", name: "Fire", kind: "FIRE_SAFETY", ownerId: "o1", unitId: null, state: "ACTIVE", leadDays: 45, terms: [{ validFrom: "2026-01-01", validUntil: "2027-01-31" }] },
    { id: "l2", name: "Old", kind: "DRUG", ownerId: "o2", unitId: null, state: "ACTIVE", leadDays: 90, terms: [{ validFrom: "2025-01-01", validUntil: "2026-12-31" }, { validFrom: "2027-01-01", validUntil: "2027-12-31" }] },
    { id: "l3", name: "Gone", kind: "TRADE", ownerId: "o1", unitId: null, state: "SURRENDERED", leadDays: 90, terms: [{ validFrom: "2025-01-01", validUntil: "2027-01-15" }] },
    { id: "l4", name: "Forever", kind: "OTHER", ownerId: "o1", unitId: "u1", state: "ACTIVE", leadDays: 90, terms: [{ validFrom: "2025-01-01", validUntil: null }] },
  ];
  const duties = [
    { id: "d1", name: "Drill", kind: "DRILL", ownerId: "o1", unitId: null, active: true, dueOn: "2027-01-31" },
    { id: "d2", name: "Stopped", kind: "TEST", ownerId: "o1", unitId: null, active: false, dueOn: "2027-01-10" },
    { id: "d3", name: "Complete", kind: "OTHER", ownerId: "o1", unitId: null, active: true, dueOn: null },
  ];
  it("lists expiries, reminders and due dates in range, oldest first, leaving out renewed terms, surrendered licences and inactive duties", () => {
    const items = calendarItems({ licences, duties }, "2026-12-01", "2027-02-28");
    expect(items.map((i) => `${i.on} ${i.kind} ${i.subjectId}`)).toEqual(["2026-12-17 RENEWAL_REMINDER l1", "2027-01-31 LICENCE_EXPIRY l1", "2027-01-31 DUTY_DUE d1"]);
    expect(items[0].subjectKind).toBe("LICENCE");
    expect(items[2].subjectKind).toBe("DUTY");
  });
  it("includes both ends of the range and a last-day-of-month expiry", () => {
    const only = calendarItems({ licences, duties }, "2027-01-31", "2027-01-31");
    expect(only.map((i) => i.kind)).toEqual(["LICENCE_EXPIRY", "DUTY_DUE"]);
    expect(calendarItems({ licences, duties }, "2027-02-01", "2027-02-28")).toEqual([]);
  });
  it("filters by owner, unit and kind", () => {
    expect(calendarItems({ licences, duties }, "2026-12-01", "2027-02-28", { ownerId: "o2" })).toEqual([]);
    expect(calendarItems({ licences, duties }, "2026-12-01", "2027-02-28", { kind: "DRILL" }).map((i) => i.subjectId)).toEqual(["d1"]);
    expect(calendarItems({ licences, duties }, "2026-12-01", "2027-02-28", { kind: "FIRE_SAFETY" }).map((i) => i.subjectId)).toEqual(["l1", "l1"]);
    expect(calendarItems({ licences, duties }, "2026-12-01", "2027-02-28", { unitId: "u1" })).toEqual([]);
  });
  it("groups by month in order", () => {
    const items = calendarItems({ licences, duties }, "2026-12-01", "2027-02-28");
    const months = groupByMonth(items);
    expect(months.map((m) => [m.month, m.items.length])).toEqual([["2026-12", 1], ["2027-01", 2]]);
    expect(groupByMonth([])).toEqual([]);
  });
  it("a range is at most 12 months, both ends inclusive", () => {
    expect(calendarRangeProblem("2026-01-01", "2026-12-31")).toBeNull();
    expect(calendarRangeProblem("2026-01-01", "2027-01-01")).toBe("TOO_LONG");
    expect(calendarRangeProblem("2026-02-28", "2027-02-27")).toBeNull();
    expect(calendarRangeProblem("2026-02-28", "2027-02-28")).toBe("TOO_LONG");
    expect(calendarRangeProblem("2028-02-29", "2029-02-27")).toBeNull();
    expect(calendarRangeProblem("2028-02-29", "2029-02-28")).toBe("TOO_LONG");
    expect(calendarRangeProblem("2026-01-02", "2026-01-01")).toBe("REVERSED");
    expect(calendarRangeProblem("2026-13-01", "2026-12-01")).toBe("BAD_DATE");
  });
});
