import { describe, expect, it } from "vitest";
import { CRITICAL_ESCALATION_MINUTES } from "./lab-rules.js";
import {
  ACK_MINUTES_MAX,
  ALERT_KINDS,
  ALERT_KIND_CODES,
  ALERT_SETTING_SLOTS,
  MAX_ALERT_LEVEL,
  TOP_LEVEL_OVERDUE_MINUTES,
  ackMinutesInForce,
  ackStats,
  alertOpenPath,
  alertOpenPathFor,
  defaultAckMinutes,
  hasNobodyToTell,
  isAlertOverdue,
  isLevelDue,
  isValidAckMinutes,
  lastLevel,
  levelDeadline,
  levelHasDeadline,
  levelSpec,
  minutesToAcknowledge,
  nextLevel,
  percentileCont,
  rangeProblem,
  shouldEscalate,
} from "./alert-rules.js";

const T0 = "2026-12-23T06:00:00.000Z";
const at = (min) => new Date(Date.parse(T0) + min * 60_000).toISOString();

describe("the catalogue", () => {
  it("holds the three kinds with E3's levels and minutes", () => {
    expect(ALERT_KIND_CODES).toEqual(["quality.serious_incident", "lab.critical_value", "radiology.critical_finding", "quality.complaint", "mis.digest", "mis.scorecard_ready", "mis.monthly_released", "mis.monthly_built"]);
    // Slice 37: one level, no deadline each, so no setting slot.
    expect(ALERT_KINDS["mis.scorecard_ready"].open()).toBe("/mis/my-scorecard");
    expect(ALERT_KINDS["mis.monthly_released"].open("p1")).toBe("/mis/monthly/p1");
    expect(ALERT_KINDS["mis.monthly_built"].open("p1")).toBe("/mis/monthly/p1");
    expect(ALERT_KINDS["mis.monthly_released"].levels.map((l) => [l.level, l.type, l.defaultMinutes, l.roles])).toEqual([[1, "ROLE_HOLDERS", null, ["head_of_department", "quality_team", "president"]]]);
    expect(ALERT_KINDS["mis.monthly_built"].levels.map((l) => [l.type, l.defaultMinutes, l.roles])).toEqual([["ROLE_HOLDERS", null, ["medical_superintendent"]]]);
    expect(ALERT_KINDS["mis.scorecard_ready"].levels.map((l) => [l.type, l.defaultMinutes])).toEqual([["NAMED", null]]);
    // Slice 36: one level, both roles listed (the digest job raises it for the right one), no deadline, so no setting slot.
    expect(ALERT_KINDS["mis.digest"]).toMatchObject({ sourceKind: "mis_digest", severity: "NORMAL" });
    expect(ALERT_KINDS["mis.digest"].levels.map((l) => [l.level, l.type, l.defaultMinutes, l.roles])).toEqual([[1, "ROLE_HOLDERS", null, ["president", "medical_superintendent"]]]);
    expect(ALERT_KINDS["quality.complaint"].levels.map((l) => [l.level, l.type, l.defaultMinutes, l.roles])).toEqual([
      [1, "DEPARTMENT_HEADS", 1440, ["head_of_department"]],
      [2, "ROLE_HOLDERS", null, ["medical_superintendent", "quality_team"]],
    ]);
    expect(ALERT_KINDS["quality.serious_incident"].levels.map((l) => [l.type, l.defaultMinutes])).toEqual([["ROLE_HOLDERS", 30]]);
    expect(ALERT_KINDS["quality.serious_incident"].levels[0].roles).toEqual(["medical_superintendent", "quality_team"]);
    for (const k of ["lab.critical_value", "radiology.critical_finding"]) {
      expect(ALERT_KINDS[k].levels.map((l) => [l.level, l.type, l.defaultMinutes])).toEqual([
        [1, "NAMED", CRITICAL_ESCALATION_MINUTES],
        [2, "DEPARTMENT_HEADS", 15],
        [3, "ROLE_HOLDERS", null],
      ]);
    }
    expect(CRITICAL_ESCALATION_MINUTES).toBe(30);
    expect(MAX_ALERT_LEVEL).toBe(3);
  });
  it("walks the levels", () => {
    expect(nextLevel("lab.critical_value", 1)).toBe(2);
    expect(nextLevel("lab.critical_value", 3)).toBeNull();
    expect(nextLevel("quality.serious_incident", 1)).toBeNull();
    expect(lastLevel("lab.critical_value")).toBe(3);
    expect(lastLevel("nope")).toBe(0);
    expect(levelSpec("lab.critical_value", 4)).toBeUndefined();
    expect(levelHasDeadline("lab.critical_value", 3)).toBe(false);
    expect(levelHasDeadline("lab.critical_value", 2)).toBe(true);
    expect(levelHasDeadline("nope", 1)).toBe(false);
    expect(defaultAckMinutes("lab.critical_value", 3)).toBeNull();
    expect(ALERT_SETTING_SLOTS.map((s) => `${s.kind}#${s.level}=${s.defaultMinutes}`)).toEqual([
      "quality.serious_incident#1=30",
      "lab.critical_value#1=30",
      "lab.critical_value#2=15",
      "radiology.critical_finding#1=30",
      "radiology.critical_finding#2=15",
      "quality.complaint#1=1440",
    ]);
  });
  it("opens the source", () => {
    expect(alertOpenPath("quality.serious_incident", "abc")).toBe("/quality/incidents/abc");
    expect(alertOpenPath("lab.critical_value", "abc")).toBe("/lab/critical");
    expect(alertOpenPath("radiology.critical_finding", "abc")).toBe("/lab/critical");
    expect(alertOpenPath("quality.complaint", "abc")).toBe("/quality/complaints/abc");
    expect(alertOpenPath("nope", "abc")).toBeNull();
    expect(alertOpenPath("__proto__", "abc")).toBeNull();
  });
});

describe("settings validity", () => {
  it("is 5 to 1440 minutes in steps of 5", () => {
    for (const ok of [5, 10, 15, 30, 1435, 1440]) expect(isValidAckMinutes(ok), ok).toBe(true);
    for (const bad of [0, 4, 6, 7, 1441, 1445, -5, 5.5, NaN, Infinity, "5", null, undefined, 2 ** 53]) expect(isValidAckMinutes(bad), String(bad)).toBe(false);
    expect(ACK_MINUTES_MAX).toBe(1440);
  });
  it("takes the latest version not after the level's start, the default when none", () => {
    const v = [
      { kind: "lab.critical_value", level: 1, minutes: 20, effectiveFrom: at(0) },
      { kind: "lab.critical_value", level: 1, minutes: 45, effectiveFrom: at(60) },
      { kind: "lab.critical_value", level: 2, minutes: 10, effectiveFrom: at(30) },
    ];
    expect(ackMinutesInForce(v, "lab.critical_value", 1, at(-1))).toBe(30);
    expect(ackMinutesInForce(v, "lab.critical_value", 1, at(0))).toBe(20);
    expect(ackMinutesInForce(v, "lab.critical_value", 1, at(59))).toBe(20);
    expect(ackMinutesInForce(v, "lab.critical_value", 1, at(60))).toBe(45);
    expect(ackMinutesInForce(v, "lab.critical_value", 2, at(61))).toBe(10);
    expect(ackMinutesInForce(v, "radiology.critical_finding", 2, at(61))).toBe(15);
    expect(ackMinutesInForce(v, "lab.critical_value", 3, at(61))).toBeNull();
    expect(ackMinutesInForce([...v, { kind: "lab.critical_value", level: 1, minutes: 50, effectiveFrom: at(60) }], "lab.critical_value", 1, at(60))).toBe(50);
  });
});

describe("the deadline", () => {
  it("is the level's start plus the minutes, null without minutes", () => {
    expect(levelDeadline(T0, 30)).toBe(at(30));
    expect(levelDeadline(new Date(T0), 15)).toBe(at(15));
    expect(levelDeadline(T0, null)).toBeNull();
  });
  it("is due AT the deadline, not a millisecond before", () => {
    const due = at(30);
    expect(isLevelDue(due, new Date(Date.parse(due) - 1))).toBe(false);
    expect(isLevelDue(due, due)).toBe(true);
    expect(isLevelDue(due, new Date(Date.parse(due) + 1))).toBe(true);
    expect(isLevelDue(null, due)).toBe(false);
  });
  it("shows overdue for an open alert at its deadline, or 15 minutes into a level with none", () => {
    const a = { status: "OPEN", levelStartedAt: T0, levelDueAt: at(30) };
    expect(isAlertOverdue(a, at(29))).toBe(false);
    expect(isAlertOverdue(a, at(30))).toBe(true);
    expect(isAlertOverdue({ ...a, status: "ACKNOWLEDGED" }, at(300))).toBe(false);
    const top = { status: "OPEN", levelStartedAt: T0, levelDueAt: null };
    expect(isAlertOverdue(top, at(TOP_LEVEL_OVERDUE_MINUTES - 1))).toBe(false);
    expect(isAlertOverdue(top, at(TOP_LEVEL_OVERDUE_MINUTES))).toBe(true);
  });
  it("escalates an open due alert with a level above, and leaves the top level alone", () => {
    const a = { kind: "lab.critical_value", status: "OPEN", level: 1, levelDueAt: at(30) };
    expect(shouldEscalate(a, at(29))).toBe(false);
    expect(shouldEscalate(a, at(30))).toBe(true);
    expect(shouldEscalate({ ...a, level: 3, levelDueAt: null }, at(999))).toBe(false);
    expect(shouldEscalate({ kind: "quality.serious_incident", status: "OPEN", level: 1, levelDueAt: at(30) }, at(999))).toBe(false);
    expect(shouldEscalate({ ...a, status: "SETTLED" }, at(999))).toBe(false);
  });
  it("has nobody to tell only when open with no recipient", () => {
    expect(hasNobodyToTell({ status: "OPEN" }, 0)).toBe(true);
    expect(hasNobodyToTell({ status: "OPEN" }, 1)).toBe(false);
    expect(hasNobodyToTell({ status: "SETTLED" }, 0)).toBe(false);
  });
});

describe("statistics", () => {
  it("measures minutes from the raise, never below 0", () => {
    expect(minutesToAcknowledge(T0, at(12.5))).toBe(12.5);
    expect(minutesToAcknowledge(at(5), T0)).toBe(0);
  });
  it("matches percentile_cont by interpolation", () => {
    expect(percentileCont([], 0.5)).toBeNull();
    expect(percentileCont([7], 0.9)).toBe(7);
    expect(percentileCont([4, 1, 3, 2], 0.5)).toBe(2.5);
    expect(percentileCont([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(percentileCont([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.9)).toBeCloseTo(91);
  });
  it("gives count, median and 90th percentile to one decimal, nulls for none", () => {
    expect(ackStats([])).toEqual({ count: 0, medianMinutes: null, p90Minutes: null });
    expect(ackStats([3, 1, 2])).toEqual({ count: 3, medianMinutes: 2, p90Minutes: 2.8 });
    expect(ackStats([1.04, 1.06])).toEqual({ count: 2, medianMinutes: 1.1, p90Minutes: 1.1 });
  });
});

describe("ranges (92 days, both ends counted)", () => {
  it("accepts 92 days and refuses 93, and a reversed range", () => {
    expect(rangeProblem("2026-12-23", "2026-12-23")).toBeNull();
    expect(rangeProblem("2026-09-23", "2026-12-23")).toBeNull(); // 92 days counting both ends
    expect(rangeProblem("2026-09-22", "2026-12-23")).toBe("TOO_LONG");
    expect(rangeProblem("2026-12-24", "2026-12-23")).toBe("REVERSED");
    expect(rangeProblem("2026-01-01", "2027-01-01", 366)).toBeNull();
    expect(rangeProblem("2026-01-01", "2027-01-02", 366)).toBe("TOO_LONG");
  });
});

describe("alertOpenPathFor (QG-A1)", () => {
  const src = "00000000-0000-4000-8000-000000000001";
  const visit = "00000000-0000-4000-8000-000000000002";
  it("a viewer who may not open the critical list goes to the outpatient visit, when there is one", () => {
    expect(alertOpenPathFor("lab.critical_value", src, { visitId: visit, canOpenCriticalList: false })).toBe(`/opd/visits/${visit}`);
    expect(alertOpenPathFor("radiology.critical_finding", src, { visitId: visit })).toBe(`/opd/visits/${visit}`);
  });
  it("a viewer who may open it, or an entry with no outpatient visit, keeps the list; other kinds are unchanged", () => {
    expect(alertOpenPathFor("lab.critical_value", src, { visitId: visit, canOpenCriticalList: true })).toBe("/lab/critical");
    expect(alertOpenPathFor("lab.critical_value", src, { visitId: null })).toBe("/lab/critical");
    expect(alertOpenPathFor("quality.serious_incident", src, { visitId: visit })).toBe(`/quality/incidents/${src}`);
  });
});
