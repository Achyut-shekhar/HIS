import { describe, expect, it } from "vitest";
import { startOfHospitalDay } from "./dates.js";
import {
  administeredAtProblem,
  DEFAULT_FREQUENCY_TIMES,
  duplicateOrder,
  frequencyLabelText,
  generateSlots,
  hasUnitsFor,
  inpatientDoseCheck,
  interactionFindings,
  isLabelCode,
  isSlotOf,
  LABEL_CODE_ALPHABET,
  makeLabelCode,
  maxReturnUnits,
  orderOverrideProblems,
  orderStatusAt,
  parseLabelCode,
  prefillQuantity,
  returnCheckAddsUp,
  shiftOf,
  slotState,
  sosIntervalOk,
  sosNextAllowedAt,
  startAtProblem,
  stopAtFor,
  supplyCoversNext24h,
  timingReasonNeeded,
  unitsLeft,
} from "./medication-rules.js";

const DAY_START = startOfHospitalDay("2026-12-18").toISOString(); // 2026-12-17T18:30:00.000Z
const DAY_END = startOfHospitalDay("2026-12-19").toISOString(); // 2026-12-18T18:30:00.000Z
const EARLIER = "2026-12-10T00:00:00.000Z";
const day = (frequency, extra = {}) => generateSlots({ frequency, startAt: EARLIER, stopAt: "2027-01-01T00:00:00.000Z", from: DAY_START, to: DAY_END, ...extra });

describe("the frequency table", () => {
  it("holds the M3.4 times", () => {
    expect(DEFAULT_FREQUENCY_TIMES.OD).toEqual(["09:00"]);
    expect(DEFAULT_FREQUENCY_TIMES.BD).toEqual(["09:00", "21:00"]);
    expect(DEFAULT_FREQUENCY_TIMES.TDS).toEqual(["06:00", "14:00", "22:00"]);
    expect(DEFAULT_FREQUENCY_TIMES.QID).toEqual(["06:00", "12:00", "18:00", "00:00"]);
    expect(DEFAULT_FREQUENCY_TIMES.HS).toEqual(["22:00"]);
    expect(DEFAULT_FREQUENCY_TIMES.SOS).toEqual([]);
    expect(Object.isFrozen(DEFAULT_FREQUENCY_TIMES)).toBe(true);
  });
});

describe("slot generation (hospital day 2026-12-18 = 2026-12-17T18:30Z to 2026-12-18T18:30Z)", () => {
  it("gives each frequency its times", () => {
    expect(day("OD")).toEqual(["2026-12-18T03:30:00.000Z"]);
    expect(day("BD")).toEqual(["2026-12-18T03:30:00.000Z", "2026-12-18T15:30:00.000Z"]);
    expect(day("TDS")).toEqual(["2026-12-18T00:30:00.000Z", "2026-12-18T08:30:00.000Z", "2026-12-18T16:30:00.000Z"]);
    // 00:00 hospital time is 18:30 UTC of the day before: the first slot of the hospital day, not the last.
    expect(day("QID")).toEqual(["2026-12-17T18:30:00.000Z", "2026-12-18T00:30:00.000Z", "2026-12-18T06:30:00.000Z", "2026-12-18T12:30:00.000Z"]);
    expect(day("HS")).toEqual(["2026-12-18T16:30:00.000Z"]);
  });
  it("has no slot for SOS, and the STAT slot is its start", () => {
    expect(day("SOS")).toEqual([]);
    expect(day("STAT", { startAt: "2026-12-18T05:00:00.000Z" })).toEqual(["2026-12-18T05:00:00.000Z"]);
    expect(day("STAT", { startAt: "2026-12-20T05:00:00.000Z" })).toEqual([]);
    expect(day("STAT", { startAt: "2026-12-18T05:00:00.000Z", firstDoseNow: true })).toEqual(["2026-12-18T05:00:00.000Z"]);
  });
  it("includes the 00:00 slot from 18:29:59 UTC and drops it after 18:30:00 UTC (from inclusive, to exclusive)", () => {
    const slot = "2026-12-18T18:30:00.000Z";
    const q = (from, to) => generateSlots({ frequency: "QID", startAt: EARLIER, from, to });
    expect(q("2026-12-18T18:29:59.000Z", "2026-12-18T18:30:01.000Z")).toEqual([slot]);
    expect(q("2026-12-18T18:30:00.000Z", "2026-12-18T18:30:01.000Z")).toEqual([slot]);
    expect(q("2026-12-18T18:30:01.000Z", "2026-12-18T19:00:00.000Z")).toEqual([]);
    expect(q("2026-12-18T18:29:59.000Z", "2026-12-18T18:30:00.000Z")).toEqual([]);
  });
  it("starts at startAt (a slot equal to it counts) and not before", () => {
    expect(day("TDS", { startAt: "2026-12-18T08:30:00.000Z" })).toEqual(["2026-12-18T08:30:00.000Z", "2026-12-18T16:30:00.000Z"]);
    expect(day("TDS", { startAt: "2026-12-18T08:30:01.000Z" })).toEqual(["2026-12-18T16:30:00.000Z"]);
  });
  it("adds the first dose now beside the times, never twice", () => {
    const start = "2026-12-18T05:00:00.000Z";
    expect(day("BD", { startAt: start, firstDoseNow: true })).toEqual([start, "2026-12-18T15:30:00.000Z"]);
    expect(day("BD", { startAt: "2026-12-18T03:30:00.000Z", firstDoseNow: true })).toEqual(["2026-12-18T03:30:00.000Z", "2026-12-18T15:30:00.000Z"]);
  });
  it("stops mid-day: a dose at the stop time is not a slot", () => {
    expect(day("TDS", { stopAt: "2026-12-18T08:30:00.000Z" })).toEqual(["2026-12-18T00:30:00.000Z"]);
    expect(day("TDS", { stopAt: "2026-12-18T08:30:01.000Z" })).toEqual(["2026-12-18T00:30:00.000Z", "2026-12-18T08:30:00.000Z"]);
    expect(day("TDS", { stopAt: EARLIER })).toEqual([]);
  });
  it("runs a whole course: 3 days of BD from a start gives 6 doses", () => {
    const start = "2026-12-18T05:00:00.000Z";
    const stopAt = stopAtFor({ startAt: start, days: 3, frequency: "BD" });
    expect(stopAt).toBe("2026-12-21T05:00:00.000Z");
    const all = generateSlots({ frequency: "BD", startAt: start, stopAt, from: "2026-12-18T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z" });
    expect(all).toHaveLength(6);
  });
  it("accepts Dates, refuses bad input and huge ranges", () => {
    expect(generateSlots({ frequency: "OD", startAt: new Date(EARLIER), from: new Date(DAY_START), to: new Date(DAY_END) })).toHaveLength(1);
    expect(() => generateSlots({ frequency: "XX", startAt: EARLIER, from: DAY_START, to: DAY_END })).toThrow(TypeError);
    expect(() => generateSlots({ frequency: "OD", startAt: "nope", from: DAY_START, to: DAY_END })).toThrow(TypeError);
    expect(() => generateSlots({ frequency: "OD", startAt: EARLIER, from: DAY_START, to: "2027-03-01T00:00:00.000Z" })).toThrow(RangeError);
    expect(() => generateSlots({ frequency: "constructor", startAt: EARLIER, from: DAY_START, to: DAY_END })).toThrow(TypeError);
  });
  it("reads the times as data", () => {
    const times = { ...DEFAULT_FREQUENCY_TIMES, OD: ["10:15"] };
    expect(day("OD", { times })).toEqual(["2026-12-18T04:45:00.000Z"]);
  });
  it("tells whether an instant is a slot of the order", () => {
    const order = { frequency: "BD", startAt: EARLIER, stopAt: null };
    expect(isSlotOf(order, "2026-12-18T03:30:00.000Z")).toBe(true);
    expect(isSlotOf(order, "2026-12-18T03:31:00.000Z")).toBe(false);
  });
});

describe("slot states, every window edge", () => {
  const slot = "2026-12-18T03:30:00.000Z"; // 09:00 hospital time, morning shift (to 08:30Z)
  const at = (now, extra = {}) => slotState({ scheduledFor: slot, frequency: "OD", now, ...extra });
  it("NOT_DUE, DUE, OVERDUE, MISSED around a 09:00 dose", () => {
    expect(at("2026-12-18T02:29:59.000Z")).toBe("NOT_DUE");
    expect(at("2026-12-18T02:30:00.000Z")).toBe("DUE");
    expect(at("2026-12-18T03:30:00.000Z")).toBe("DUE");
    expect(at("2026-12-18T04:30:00.000Z")).toBe("DUE");
    expect(at("2026-12-18T04:30:01.000Z")).toBe("OVERDUE");
    expect(at("2026-12-18T08:29:59.000Z")).toBe("OVERDUE");
    expect(at("2026-12-18T08:30:00.000Z")).toBe("MISSED");
  });
  it("a STAT dose is due from its start to 30 minutes after", () => {
    const s = (now) => slotState({ scheduledFor: slot, frequency: "STAT", now });
    expect(s("2026-12-18T03:29:59.000Z")).toBe("NOT_DUE");
    expect(s("2026-12-18T03:30:00.000Z")).toBe("DUE");
    expect(s("2026-12-18T04:00:00.000Z")).toBe("DUE");
    expect(s("2026-12-18T04:00:01.000Z")).toBe("OVERDUE");
    expect(s("2026-12-18T08:30:00.000Z")).toBe("MISSED");
  });
  it("a dose near the end of a shift stays DUE to the end of its window", () => {
    const late = "2026-12-18T08:00:00.000Z"; // 13:30 hospital time; shift ends 08:30Z, window ends 09:00Z
    const s = (now) => slotState({ scheduledFor: late, frequency: "OD", now });
    expect(s("2026-12-18T08:30:00.000Z")).toBe("DUE");
    expect(s("2026-12-18T09:00:00.000Z")).toBe("DUE");
    expect(s("2026-12-18T09:00:01.000Z")).toBe("MISSED");
  });
  it("shows the charted outcome instead", () => {
    expect(at("2026-12-18T05:00:00.000Z", { outcome: "GIVEN" })).toBe("GIVEN");
    expect(at("2026-12-18T05:00:00.000Z", { outcome: "HELD" })).toBe("HELD");
    expect(at("2026-12-18T05:00:00.000Z", { outcome: "REFUSED" })).toBe("REFUSED");
    expect(at("2026-12-18T20:00:00.000Z", { outcome: "MISSED" })).toBe("MISSED_CLOSED");
  });
  it("names the timing reason a dose outside the window needs", () => {
    const t = (a) => timingReasonNeeded({ scheduledFor: slot, frequency: "OD", at: a });
    expect(t("2026-12-18T02:29:59.000Z")).toBe("GIVEN_EARLY");
    expect(t("2026-12-18T02:30:00.000Z")).toBeNull();
    expect(t("2026-12-18T04:30:00.000Z")).toBeNull();
    expect(t("2026-12-18T04:30:01.000Z")).toBe("GIVEN_LATE");
  });
  it("checks the time a dose is charted as given", () => {
    const now = "2026-12-18T10:00:00.000Z";
    expect(administeredAtProblem("2026-12-18T10:03:00.000Z", now)).toBeNull();
    expect(administeredAtProblem("2026-12-18T10:03:01.000Z", now)).toBe("in_future");
    expect(administeredAtProblem("2026-12-18T08:00:00.000Z", now)).toBeNull();
    expect(administeredAtProblem("2026-12-18T07:59:59.000Z", now)).toBe("too_old");
  });
});

describe("shifts: 08:00, 14:00 and 20:00 hospital time", () => {
  const s = (t) => shiftOf(t);
  it("switches at 02:29:59/02:30:00 UTC (08:00)", () => {
    expect(s("2026-12-18T02:29:59.000Z")).toEqual({ shift: "NIGHT", start: "2026-12-17T14:30:00.000Z", end: "2026-12-18T02:30:00.000Z" });
    expect(s("2026-12-18T02:30:00.000Z")).toEqual({ shift: "MORNING", start: "2026-12-18T02:30:00.000Z", end: "2026-12-18T08:30:00.000Z" });
  });
  it("switches at 08:29:59/08:30:00 UTC (14:00)", () => {
    expect(s("2026-12-18T08:29:59.000Z").shift).toBe("MORNING");
    expect(s("2026-12-18T08:30:00.000Z")).toEqual({ shift: "EVENING", start: "2026-12-18T08:30:00.000Z", end: "2026-12-18T14:30:00.000Z" });
  });
  it("switches at 14:29:59/14:30:00 UTC (20:00) and the night runs past midnight", () => {
    expect(s("2026-12-18T14:29:59.000Z").shift).toBe("EVENING");
    expect(s("2026-12-18T14:30:00.000Z")).toEqual({ shift: "NIGHT", start: "2026-12-18T14:30:00.000Z", end: "2026-12-19T02:30:00.000Z" });
    expect(s("2026-12-18T18:30:00.000Z")).toEqual({ shift: "NIGHT", start: "2026-12-18T14:30:00.000Z", end: "2026-12-19T02:30:00.000Z" });
    expect(s("2026-12-18T18:29:59.000Z").shift).toBe("NIGHT");
  });
});

describe("SOS", () => {
  it("allows a dose at the minimum interval and after, not before", () => {
    const last = "2026-12-18T04:00:00.000Z";
    expect(sosNextAllowedAt(last, 4)).toBe("2026-12-18T08:00:00.000Z");
    expect(sosNextAllowedAt(null, 4)).toBeNull();
    expect(sosIntervalOk({ lastGivenAt: last, minIntervalHours: 4, at: "2026-12-18T07:59:59.000Z" })).toBe(false);
    expect(sosIntervalOk({ lastGivenAt: last, minIntervalHours: 4, at: "2026-12-18T08:00:00.000Z" })).toBe(true);
    expect(sosIntervalOk({ lastGivenAt: null, minIntervalHours: 4, at: last })).toBe(true);
  });
  it("checks the daily total of an SOS order against 24 / interval doses", () => {
    const rule = { minSingle: 500, maxSingle: 1000, maxDaily: 4000 };
    expect(inpatientDoseCheck({ dose: 1000, frequency: "SOS", minIntervalHours: 4, rule, adult: true })).toEqual({ result: "OUT_OF_RANGE", dailyDose: 6000 });
    expect(inpatientDoseCheck({ dose: 1000, frequency: "SOS", minIntervalHours: 6, rule, adult: true })).toEqual({ result: "IN_RANGE", dailyDose: 4000 });
    expect(inpatientDoseCheck({ dose: 1000, frequency: "SOS", minIntervalHours: 6, rule: null, adult: true }).result).toBe("NO_RULE");
    expect(inpatientDoseCheck({ dose: 1000, frequency: "TDS", rule, adult: true }).result).toBe("IN_RANGE");
  });
});

describe("units", () => {
  it("counts tablets: supplied - given - returned; vials ignore given", () => {
    expect(unitsLeft({ supplied: 10, givenMilli: 3000, returned: 2, counted: true })).toBe(5);
    expect(unitsLeft({ supplied: 10, givenMilli: 1500, returned: 0, counted: true })).toBe(8.5);
    expect(unitsLeft({ supplied: 3, givenMilli: 2000, returned: 1, counted: false })).toBe(2);
  });
  it("tells whether a dose still fits", () => {
    expect(hasUnitsFor({ supplied: 2, givenMilli: 1500, dose: 0.5, doseUnit: "TABLET" })).toBe(true);
    expect(hasUnitsFor({ supplied: 2, givenMilli: 1500, dose: 1, doseUnit: "TABLET" })).toBe(false);
    expect(hasUnitsFor({ supplied: 1, dose: 5, doseUnit: "MG", returned: 1 })).toBe(false);
    expect(hasUnitsFor({ supplied: 1, dose: 5, doseUnit: "MG" })).toBe(true);
  });
  it("limits a return and checks it adds up", () => {
    expect(maxReturnUnits({ supplied: 10, givenMilli: 3500, counted: true })).toBe(6);
    expect(maxReturnUnits({ supplied: 1, returned: 1, counted: false })).toBe(0);
    expect(returnCheckAddsUp({ units: 5, restocked: 3, discarded: 2 })).toBe(true);
    expect(returnCheckAddsUp({ units: 5, restocked: 3, discarded: 1 })).toBe(false);
    expect(returnCheckAddsUp({ units: 5, restocked: 6, discarded: -1 })).toBe(false);
    expect(returnCheckAddsUp({ units: 5.5, restocked: 5.5, discarded: 0 })).toBe(false);
  });
  const now = "2026-12-18T00:00:00.000Z";
  it("pre-fills 24 hours of counted doses", () => {
    expect(prefillQuantity({ dose: 1, doseUnit: "TABLET", frequency: "TDS", startAt: EARLIER, now })).toBe(3);
    expect(prefillQuantity({ dose: 0.5, doseUnit: "TABLET", frequency: "BD", startAt: EARLIER, now })).toBe(1);
    expect(prefillQuantity({ dose: 2, doseUnit: "CAPSULE", frequency: "OD", startAt: EARLIER, now })).toBe(2);
    expect(prefillQuantity({ dose: 500, doseUnit: "MG", frequency: "BD", startAt: EARLIER, now })).toBeNull();
    expect(prefillQuantity({ dose: 500, doseUnit: "MG", frequency: "STAT", startAt: now, now })).toBe(1);
    expect(prefillQuantity({ dose: 1, doseUnit: "TABLET", frequency: "SOS", startAt: EARLIER, now })).toBe(3);
    expect(prefillQuantity({ dose: 5, doseUnit: "ML", frequency: "SOS", startAt: EARLIER, now })).toBeNull();
    expect(prefillQuantity({ dose: 1, doseUnit: "TABLET", frequency: "TDS", startAt: EARLIER, stopAt: "2026-12-18T00:10:00.000Z", now })).toBeNull();
  });
  it("tells whether the supply covers the next 24 hours", () => {
    const o = { dose: 1, doseUnit: "TABLET", frequency: "TDS", startAt: EARLIER, now };
    expect(supplyCoversNext24h({ ...o, supplied: 3 })).toBe(true);
    expect(supplyCoversNext24h({ ...o, supplied: 3, givenMilli: 1000 })).toBe(false);
    expect(supplyCoversNext24h({ ...o, doseUnit: "MG", supplied: 3 })).toBeNull();
  });
});

describe("label code", () => {
  it("uses an alphabet with no look-alikes and 10 characters", () => {
    expect(LABEL_CODE_ALPHABET).toHaveLength(32);
    for (const c of "01IO") expect(LABEL_CODE_ALPHABET).not.toContain(c);
    expect(isLabelCode("ABCDEFGHJK")).toBe(true);
    expect(isLabelCode("2345678923")).toBe(true);
    for (const bad of ["ABCDEFGHJ", "ABCDEFGHJKL", "ABCDEFGHJ0", "ABCDEFGHJO", "abcdefghjk", "ABCDEFGHI1", "", null, 7, "ABCDEFGHJK\n"]) expect(isLabelCode(bad), String(bad)).toBe(false);
  });
  it("normalises what a scanner gives and makes codes from a random source", () => {
    expect(parseLabelCode(" abcdefghjk ")).toBe("ABCDEFGHJK");
    expect(parseLabelCode("abc")).toBeNull();
    expect(parseLabelCode(null)).toBeNull();
    let n = 0;
    const code = makeLabelCode((max) => n++ % max);
    expect(isLabelCode(code)).toBe(true);
  });
});

describe("order checks", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const now = "2026-12-18T10:00:00.000Z";
  it("computes COMPLETED after the stop and keeps the other statuses", () => {
    expect(orderStatusAt({ status: "VERIFIED", stopAt: "2026-12-18T10:00:00.000Z" }, now)).toBe("COMPLETED");
    expect(orderStatusAt({ status: "VERIFIED", stopAt: "2026-12-18T10:00:01.000Z" }, now)).toBe("VERIFIED");
    expect(orderStatusAt({ status: "VERIFIED", stopAt: null }, now)).toBe("VERIFIED");
    expect(orderStatusAt({ status: "STOPPED", stopAt: "2026-12-01T00:00:00.000Z" }, now)).toBe("STOPPED");
    expect(orderStatusAt({ status: "REJECTED", stopAt: "2026-12-01T00:00:00.000Z" }, now)).toBe("REJECTED");
  });
  it("finds a duplicate of the same generic, allows STAT beside a regular order", () => {
    const active = [{ id: "o1", genericId: A, frequency: "BD", status: "VERIFIED", stopAt: "2026-12-20T00:00:00.000Z" }];
    expect(duplicateOrder({ genericId: A, frequency: "OD" }, active, now)?.id).toBe("o1");
    expect(duplicateOrder({ genericId: A, frequency: "SOS" }, active, now)?.id).toBe("o1");
    expect(duplicateOrder({ genericId: A, frequency: "STAT" }, active, now)).toBeNull();
    expect(duplicateOrder({ genericId: B, frequency: "OD" }, active, now)).toBeNull();
    expect(duplicateOrder({ genericId: A, frequency: "OD" }, [{ ...active[0], status: "STOPPED" }], now)).toBeNull();
    expect(duplicateOrder({ genericId: A, frequency: "OD" }, [{ ...active[0], stopAt: "2026-12-18T09:00:00.000Z" }], now)).toBeNull();
    expect(duplicateOrder({ genericId: A, frequency: "OD" }, [{ ...active[0], frequency: "STAT" }], now)).toBeNull();
  });
  it("lists interaction findings, MAJOR first, either order of the pair", () => {
    const pairs = [
      { id: "p1", genericAId: A, genericBId: B, severity: "MODERATE", advice: "m" },
      { id: "p2", genericAId: "C", genericBId: A, severity: "MAJOR", advice: "M" },
    ];
    const f = interactionFindings(A, [{ id: "x", genericId: B }, { id: "y", genericId: "C" }, { id: "z", genericId: "D" }, { id: "self", genericId: A }], pairs);
    expect(f.map((r) => [r.otherOrderId, r.severity])).toEqual([["y", "MAJOR"], ["x", "MODERATE"]]);
    expect(interactionFindings(B, [{ id: "x", genericId: A }], pairs)[0].interactionId).toBe("p1");
    expect(interactionFindings(A, [], pairs)).toEqual([]);
  });
  it("says what overrides an order still needs", () => {
    const checks = { allergyCheck: "MATCH", doseCheck: "OUT_OF_RANGE", interactions: [{ otherOrderId: "x", severity: "MAJOR" }, { otherOrderId: "y", severity: "MODERATE" }] };
    expect(orderOverrideProblems(checks).map((p) => p.code)).toEqual(["allergy_reason_required", "dose_reason_required", "interaction_reason_required"]);
    expect(orderOverrideProblems(checks, { allergyOverrideReason: "r", doseOverrideReason: "r", interactionOverrides: [{ otherOrderId: "x", reason: "r" }] })).toEqual([]);
    expect(orderOverrideProblems(checks, { allergyOverrideReason: "r", doseOverrideReason: "r", interactionOverrides: [{ otherOrderId: "y", reason: "r" }] })).toHaveLength(1);
    expect(orderOverrideProblems({ allergyCheck: "NONE", doseCheck: "NO_RULE", interactions: [{ otherOrderId: "y", severity: "MODERATE" }] })).toEqual([]);
  });
  it("checks the start time and the stop", () => {
    expect(startAtProblem("2026-12-18T09:45:00.000Z", now)).toBeNull();
    expect(startAtProblem("2026-12-18T09:44:59.000Z", now)).toBe("in_past");
    expect(startAtProblem("2026-12-19T10:00:00.000Z", now)).toBeNull();
    expect(startAtProblem("2026-12-19T10:00:01.000Z", now)).toBe("too_far_ahead");
    expect(stopAtFor({ startAt: now, days: null, frequency: "STAT" })).toBeNull();
    expect(stopAtFor({ startAt: now, days: 1, frequency: "OD" })).toBe("2026-12-19T10:00:00.000Z");
  });
  it("words the frequency on a label", () => {
    expect(frequencyLabelText({ frequency: "STAT" })).toBe("STAT");
    expect(frequencyLabelText({ frequency: "TDS" })).toBe("TDS");
    expect(frequencyLabelText({ frequency: "SOS", indication: "Fever above 38.5", minIntervalHours: 6 })).toBe("When needed: Fever above 38.5, at least 6 h apart");
  });
});
