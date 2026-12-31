import { describe, expect, it } from "vitest";
import { hospitalDate } from "./dates.js";
import {
  ACK_NOTE_MIN,
  allowedWeekRange,
  canTransition,
  GENERAL_START_MINUTES,
  isAllowedWeekStart,
  isMonday,
  isTerminal,
  leaveCancellable,
  leaveDateProblem,
  leaveDecider,
  leaveFirstDate,
  leavesOverlap,
  mondayOf,
  normInForce,
  requiredStaff,
  rosterCoverage,
  rosterShiftBounds,
  rosterShortfalls,
  rosterWarnings,
  shiftAllowedInScope,
  shiftHours,
  swapLeadOk,
  unacknowledgedShortfalls,
  weekDates,
} from "./roster-rules.js";
import { shiftBounds } from "./shifts.js";

describe("shift bounds", () => {
  it("reuse shifts.js for the three nursing shifts", () => {
    for (const shift of ["MORNING", "EVENING", "NIGHT"]) expect(rosterShiftBounds({ date: "2026-12-22", shift })).toEqual(shiftBounds({ date: "2026-12-22", shift }));
  });
  it("a NIGHT shift on 31 December crosses midnight IST and the year, and belongs to the day it starts", () => {
    expect(rosterShiftBounds({ date: "2026-12-31", shift: "NIGHT" })).toEqual({ date: "2026-12-31", shift: "NIGHT", start: "2026-12-31T14:30:00.000Z", end: "2027-01-01T02:30:00.000Z" });
    expect(shiftHours("NIGHT")).toBe(12);
  });
  it("GENERAL is 09:00 to 17:00 hospital time", () => {
    expect(GENERAL_START_MINUTES).toBe(540);
    expect(rosterShiftBounds({ date: "2026-12-22", shift: "GENERAL" })).toEqual({ date: "2026-12-22", shift: "GENERAL", start: "2026-12-22T03:30:00.000Z", end: "2026-12-22T11:30:00.000Z" });
    expect([shiftHours("MORNING"), shiftHours("EVENING"), shiftHours("GENERAL")]).toEqual([6, 6, 8]);
  });
  it("a GENERAL shift at 00:00 IST of a Monday starts on the Sunday in UTC only for the night shift of the day before", () => {
    expect(rosterShiftBounds({ date: "2026-12-20", shift: "NIGHT" }).end).toBe("2026-12-21T02:30:00.000Z");
  });
  it("refuse a malformed key", () => {
    for (const k of [null, undefined, {}, { date: "2026-02-30", shift: "NIGHT" }, { date: "2026-12-22", shift: "LATE" }, { date: "2026-12-22" }, { date: 5, shift: "NIGHT" }]) {
      expect(() => rosterShiftBounds(k)).toThrow(TypeError);
    }
  });
  it("scopes allow their shifts: a unit never GENERAL", () => {
    expect(shiftAllowedInScope("UNIT", "GENERAL")).toBe(false);
    expect(shiftAllowedInScope("UNIT", "NIGHT")).toBe(true);
    expect(shiftAllowedInScope("DEPARTMENT", "GENERAL")).toBe(true);
    expect(shiftAllowedInScope("DEPARTMENT", "NIGHT")).toBe(true);
    expect(shiftAllowedInScope("OTHER", "NIGHT")).toBe(false);
  });
});

describe("weeks", () => {
  it("finds the Monday of any date", () => {
    expect(mondayOf("2026-12-21")).toBe("2026-12-21");
    expect(mondayOf("2026-12-22")).toBe("2026-12-21");
    expect(mondayOf("2026-12-27")).toBe("2026-12-21"); // a Sunday belongs to the week before the next Monday
    expect(mondayOf("2026-12-28")).toBe("2026-12-28");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28"); // across the year
    expect(mondayOf("2024-03-01")).toBe("2024-02-26"); // across a leap day
  });
  it("00:00 IST on a Monday is still Sunday in UTC, and is that Monday", () => {
    const instant = new Date("2026-12-20T18:30:00Z");
    expect(instant.getUTCDay()).toBe(0);
    expect(hospitalDate(instant)).toBe("2026-12-21");
    expect(mondayOf(hospitalDate(instant))).toBe("2026-12-21");
    expect(mondayOf(hospitalDate(new Date("2026-12-20T18:29:59Z")))).toBe("2026-12-14");
  });
  it("isMonday and weekDates", () => {
    expect(isMonday("2026-12-21")).toBe(true);
    expect(isMonday("2026-12-22")).toBe(false);
    expect(isMonday("nonsense")).toBe(false);
    expect(weekDates("2026-12-28")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(() => weekDates("2026-12-22")).toThrow(TypeError);
    expect(() => mondayOf("2026-13-01")).toThrow(TypeError);
  });
  it("the allowed range is this week to 8 weeks ahead, both Mondays included", () => {
    expect(allowedWeekRange("2026-12-22")).toEqual({ first: "2026-12-21", last: "2027-02-15" });
    expect(isAllowedWeekStart("2026-12-21", "2026-12-22")).toBe(true);
    expect(isAllowedWeekStart("2027-02-15", "2026-12-22")).toBe(true);
    expect(isAllowedWeekStart("2027-02-22", "2026-12-22")).toBe(false);
    expect(isAllowedWeekStart("2026-12-14", "2026-12-22")).toBe(false);
    expect(isAllowedWeekStart("2026-12-22", "2026-12-22")).toBe(false); // not a Monday
    expect(isAllowedWeekStart("2026-12-21", "2026-12-21")).toBe(true); // on the Monday itself
  });
});

describe("required staff", () => {
  it("is the larger of the minimum and ceil(beds / patients per staff)", () => {
    expect(requiredStaff({ patientsPerStaff: 6, minimumStaff: 1 }, 20)).toBe(4);
    expect(requiredStaff({ patientsPerStaff: 6, minimumStaff: 1 }, 12)).toBe(2);
    expect(requiredStaff({ patientsPerStaff: 6, minimumStaff: 3 }, 12)).toBe(3);
    expect(requiredStaff({ patientsPerStaff: 1, minimumStaff: 0 }, 8)).toBe(8);
    expect(requiredStaff({ patientsPerStaff: 2, minimumStaff: 0 }, 5)).toBe(3);
  });
  it("uses the minimum alone with no ratio, no beds or an odd count", () => {
    expect(requiredStaff({ patientsPerStaff: null, minimumStaff: 3 }, 40)).toBe(3);
    expect(requiredStaff({ patientsPerStaff: 6, minimumStaff: 2 }, 0)).toBe(2);
    expect(requiredStaff({ patientsPerStaff: 6, minimumStaff: 2 }, null)).toBe(2);
    expect(requiredStaff({ patientsPerStaff: 6, minimumStaff: 2 }, -4)).toBe(2);
    expect(requiredStaff({ patientsPerStaff: 0, minimumStaff: 1 }, 10)).toBe(1);
    expect(requiredStaff(null, 10)).toBe(0);
    expect(requiredStaff({ patientsPerStaff: 6, minimumStaff: -3 }, 0)).toBe(0);
  });
  it("takes the norm in force on the date, the latest valid-from winning", () => {
    const norms = [
      { id: "a", shift: "NIGHT", validFrom: "2026-01-01", patientsPerStaff: 8, minimumStaff: 1 },
      { id: "b", shift: "NIGHT", validFrom: "2026-12-24", patientsPerStaff: 6, minimumStaff: 1 },
      { id: "c", shift: "MORNING", validFrom: "2026-01-01", patientsPerStaff: 6, minimumStaff: 1 },
    ];
    expect(normInForce(norms, "NIGHT", "2026-12-23").id).toBe("a");
    expect(normInForce(norms, "NIGHT", "2026-12-24").id).toBe("b");
    expect(normInForce(norms, "NIGHT", "2025-12-31")).toBeNull();
    expect(normInForce(norms, "EVENING", "2026-12-24")).toBeNull();
    expect(normInForce(undefined, "NIGHT", "2026-12-24")).toBeNull();
  });
});

describe("coverage and shortfalls", () => {
  const norms = [
    { shift: "MORNING", validFrom: "2026-01-01", patientsPerStaff: 6, minimumStaff: 1 },
    { shift: "NIGHT", validFrom: "2026-01-01", patientsPerStaff: 8, minimumStaff: 1 },
  ];
  const duty = (staffId, date, shift, status = "ON_DUTY") => ({ staffId, date, shift, status });
  it("counts ON_DUTY entries against the required number per date and shift", () => {
    const entries = [duty("a", "2026-12-21", "MORNING"), duty("b", "2026-12-21", "MORNING"), duty("c", "2026-12-21", "MORNING", "ON_LEAVE"), duty("a", "2026-12-21", "EVENING")];
    const cov = rosterCoverage({ weekStart: "2026-12-21", entries, norms, activeBeds: 12 });
    expect(cov).toHaveLength(14); // two shifts with a norm x seven dates
    expect(cov[0]).toEqual({ date: "2026-12-21", shift: "MORNING", required: 2, rostered: 2 });
    expect(cov[1]).toEqual({ date: "2026-12-21", shift: "NIGHT", required: 2, rostered: 0 }); // ceil(12/8)
    expect(rosterShortfalls({ weekStart: "2026-12-21", entries, norms, activeBeds: 12 })).toHaveLength(13);
  });
  it("a norm that starts midweek applies from its date", () => {
    const later = [{ shift: "NIGHT", validFrom: "2026-12-23", patientsPerStaff: null, minimumStaff: 2 }];
    const cov = rosterCoverage({ weekStart: "2026-12-21", entries: [], norms: later, activeBeds: null });
    expect(cov.map((c) => c.date)).toEqual(["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]);
  });
  it("a norm with required 0 never makes a shortfall", () => {
    expect(rosterShortfalls({ weekStart: "2026-12-21", entries: [], norms: [{ shift: "NIGHT", validFrom: "2026-01-01", patientsPerStaff: null, minimumStaff: 0 }], activeBeds: 0 })).toEqual([]);
  });
  it("needs a Monday", () => {
    expect(() => rosterCoverage({ weekStart: "2026-12-22", entries: [], norms, activeBeds: 1 })).toThrow(TypeError);
  });
  it("acknowledgements need the same date and shift and a note of 10 characters or more", () => {
    const s = [{ date: "2026-12-21", shift: "NIGHT" }, { date: "2026-12-22", shift: "NIGHT" }];
    expect(ACK_NOTE_MIN).toBe(10);
    expect(unacknowledgedShortfalls(s, [])).toEqual(s);
    expect(unacknowledgedShortfalls(s, undefined)).toEqual(s);
    expect(unacknowledgedShortfalls(s, [{ date: "2026-12-21", shift: "NIGHT", note: "Locum arrives" }])).toEqual([s[1]]);
    expect(unacknowledgedShortfalls(s, [{ date: "2026-12-21", shift: "NIGHT", note: "123456789" }])).toEqual(s); // 9 characters
    expect(unacknowledgedShortfalls(s, [{ date: "2026-12-21", shift: "NIGHT", note: "1234567890" }])).toEqual([s[1]]); // exactly 10
    expect(unacknowledgedShortfalls(s, [{ date: "2026-12-21", shift: "NIGHT", note: "   short   " }])).toEqual(s); // trimmed
    expect(unacknowledgedShortfalls(s, [{ date: "2026-12-21", shift: "EVENING", note: "Wrong shift here" }])).toEqual(s);
  });
});

describe("warnings", () => {
  const duty = (staffId, date, shift, status = "ON_DUTY") => ({ staffId, date, shift, status });
  it("flags less than 8 hours between two shifts, on the later one", () => {
    // NIGHT ends 08:00; the next MORNING starts 08:00: no rest at all.
    expect(rosterWarnings([duty("a", "2026-12-21", "NIGHT"), duty("a", "2026-12-22", "MORNING")])).toEqual([{ kind: "REST_UNDER_8H", staffId: "a", date: "2026-12-22", shift: "MORNING", hours: 0 }]);
    // EVENING ends 20:00, next MORNING 08:00: 12 hours, fine; EVENING to the next NIGHT 20:00 same day: back to back.
    expect(rosterWarnings([duty("a", "2026-12-21", "EVENING"), duty("a", "2026-12-22", "MORNING")])).toEqual([]);
    expect(rosterWarnings([duty("a", "2026-12-21", "EVENING"), duty("a", "2026-12-21", "NIGHT")])).toMatchObject([{ kind: "REST_UNDER_8H", shift: "NIGHT", hours: 0 }]);
  });
  it("counts the rest from the end of one shift to the start of the next", () => {
    // GENERAL ends 17:00, the NIGHT starts 20:00: 3 hours. MORNING ends 14:00, the NIGHT starts 20:00: 6 hours.
    expect(rosterWarnings([duty("a", "2026-12-21", "GENERAL"), duty("a", "2026-12-21", "NIGHT")])).toMatchObject([{ kind: "REST_UNDER_8H", hours: 3 }]);
    expect(rosterWarnings([duty("a", "2026-12-21", "MORNING"), duty("a", "2026-12-21", "NIGHT")])).toMatchObject([{ kind: "REST_UNDER_8H", hours: 6 }]);
    // A night then the next night: 12 hours. A night then the next day GENERAL: 1 hour.
    expect(rosterWarnings([duty("a", "2026-12-21", "NIGHT"), duty("a", "2026-12-22", "NIGHT")])).toEqual([]);
    expect(rosterWarnings([duty("a", "2026-12-21", "NIGHT"), duty("a", "2026-12-22", "GENERAL")])).toMatchObject([{ hours: 1 }]);
  });
  it("is silent about ON_LEAVE entries and about different people", () => {
    expect(rosterWarnings([duty("a", "2026-12-21", "NIGHT"), duty("a", "2026-12-22", "MORNING", "ON_LEAVE")])).toEqual([]);
    expect(rosterWarnings([duty("a", "2026-12-21", "NIGHT"), duty("b", "2026-12-22", "MORNING")])).toEqual([]);
    expect(rosterWarnings(undefined)).toEqual([]);
  });
  it("flags more than 48 hours in the week: exactly 48 is fine", () => {
    const nights = (n) => Array.from({ length: n }, (_, i) => duty("a", weekDates("2026-12-21")[i], "NIGHT"));
    expect(rosterWarnings(nights(4))).toEqual([]); // 48 hours exactly, and a night then a night has 12 hours of rest
    expect(rosterWarnings(nights(5))).toEqual([{ kind: "OVER_48H", staffId: "a", date: null, shift: null, hours: 60 }]);
  });
});

describe("state machines", () => {
  it("roster: DRAFT to PUBLISHED only", () => {
    expect(canTransition("roster", "DRAFT", "PUBLISHED")).toBe(true);
    expect(canTransition("roster", "PUBLISHED", "DRAFT")).toBe(false);
    expect(isTerminal("roster", "PUBLISHED")).toBe(true);
  });
  it("leave: waiting is decided or withdrawn, approved is cancelled, the rest are final", () => {
    for (const to of ["APPROVED", "REJECTED", "WITHDRAWN"]) expect(canTransition("leave", "WAITING", to)).toBe(true);
    expect(canTransition("leave", "APPROVED", "CANCELLED")).toBe(true);
    expect(canTransition("leave", "WAITING", "CANCELLED")).toBe(false);
    expect(canTransition("leave", "APPROVED", "WITHDRAWN")).toBe(false);
    for (const from of ["REJECTED", "WITHDRAWN", "CANCELLED"]) {
      expect(isTerminal("leave", from)).toBe(true);
      expect(canTransition("leave", from, "APPROVED")).toBe(false);
    }
    expect(isTerminal("leave", "WAITING")).toBe(false);
  });
  it("swap: proposed, then agreed, then decided; withdrawn until decided", () => {
    expect(canTransition("swap", "PROPOSED", "AGREED")).toBe(true);
    expect(canTransition("swap", "PROPOSED", "DECLINED")).toBe(true);
    expect(canTransition("swap", "PROPOSED", "APPROVED")).toBe(false); // B must agree first
    expect(canTransition("swap", "AGREED", "APPROVED")).toBe(true);
    expect(canTransition("swap", "AGREED", "REJECTED")).toBe(true);
    expect(canTransition("swap", "AGREED", "WITHDRAWN")).toBe(true);
    expect(canTransition("swap", "AGREED", "DECLINED")).toBe(false);
    for (const from of ["DECLINED", "WITHDRAWN", "APPROVED", "REJECTED"]) expect(isTerminal("swap", from)).toBe(true);
  });
  it("is false for anything unknown, never throwing", () => {
    expect(canTransition("nope", "A", "B")).toBe(false);
    expect(canTransition("leave", "constructor", "APPROVED")).toBe(false);
    expect(canTransition("leave", "WAITING", "toString")).toBe(false);
    expect(canTransition("__proto__", "WAITING", "APPROVED")).toBe(false);
    expect(isTerminal("leave", "constructor")).toBe(false);
  });
});

describe("leave rules", () => {
  it("sick leave starts up to 7 days back, other leave today", () => {
    expect(leaveFirstDate("SICK", "2026-12-22")).toBe("2026-12-15");
    expect(leaveFirstDate("CASUAL", "2026-12-22")).toBe("2026-12-22");
    expect(leaveDateProblem("SICK", "2026-12-15", "2026-12-16", "2026-12-22")).toBeNull();
    expect(leaveDateProblem("SICK", "2026-12-14", "2026-12-16", "2026-12-22")).toBe("TOO_EARLY");
    expect(leaveDateProblem("CASUAL", "2026-12-21", "2026-12-23", "2026-12-22")).toBe("TOO_EARLY");
    expect(leaveDateProblem("CASUAL", "2026-12-22", "2026-12-22", "2026-12-22")).toBeNull();
  });
  it("at most 180 days, from and to included, and to not before from", () => {
    expect(leaveDateProblem("EARNED", "2026-12-22", "2027-06-19", "2026-12-22")).toBeNull(); // 180 days
    expect(leaveDateProblem("EARNED", "2026-12-22", "2027-06-20", "2026-12-22")).toBe("TOO_LONG");
    expect(leaveDateProblem("EARNED", "2026-12-23", "2026-12-22", "2026-12-22")).toBe("TO_BEFORE_FROM");
    expect(leaveDateProblem("EARNED", "2026-02-30", "2026-12-22", "2026-12-22")).toBe("BAD_DATES");
  });
  it("overlap is inclusive of the end days", () => {
    expect(leavesOverlap({ from: "2026-12-22", to: "2026-12-24" }, { from: "2026-12-24", to: "2026-12-25" })).toBe(true);
    expect(leavesOverlap({ from: "2026-12-22", to: "2026-12-23" }, { from: "2026-12-24", to: "2026-12-25" })).toBe(false);
  });
  it("an approved leave is cancelled only before its first day", () => {
    expect(leaveCancellable({ status: "APPROVED", from: "2026-12-23" }, "2026-12-22")).toBe(true);
    expect(leaveCancellable({ status: "APPROVED", from: "2026-12-22" }, "2026-12-22")).toBe(false);
    expect(leaveCancellable({ status: "WAITING", from: "2026-12-30" }, "2026-12-22")).toBe(false);
  });
  it("the decider is the nursing superintendent for nurses, then the head of department, then the HR manager", () => {
    expect(leaveDecider({ isNursing: true, hasDepartment: true })).toBe("NURSING_SUPERINTENDENT");
    expect(leaveDecider({ isNursing: false, hasDepartment: true })).toBe("HEAD_OF_DEPARTMENT");
    expect(leaveDecider({ isNursing: false, hasDepartment: false })).toBe("HR_MANAGER");
  });
});

describe("swap lead time", () => {
  const now = new Date("2026-12-22T06:00:00Z");
  it("needs a start MORE than 2 hours away", () => {
    expect(swapLeadOk("2026-12-22T08:00:00.001Z", now)).toBe(true);
    expect(swapLeadOk("2026-12-22T08:00:00.000Z", now)).toBe(false);
    expect(swapLeadOk("2026-12-22T07:59:59Z", now)).toBe(false);
    expect(swapLeadOk("not a time", now)).toBe(false);
  });
});
