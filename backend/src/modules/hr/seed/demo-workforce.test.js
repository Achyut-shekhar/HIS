// The pure parts of the workforce demo seed: the week planner (no rest under 8 hours, no more than 48 hours, one shift a day) and the punch file (AT-B).
import { parsePunchCsv } from "@his/shared/attendance-rules";
import { addDays } from "@his/shared/dates";
import { rosterShiftBounds, rosterWarnings, weekDates } from "@his/shared/roster-rules";
import { describe, expect, it } from "vitest";
import { DOCTOR_POOL, ICU_POOL, WARD_POOL, demoPunchCsv, planWeek } from "./demo-workforce.js";

const MONDAY = "2026-12-21";
const days = weekDates(MONDAY);
const wantOf = (counts) => days.flatMap((date) => Object.entries(counts).map(([shift, count]) => ({ date, shift, count })));
const withTimes = (entries) => entries.map((e) => ({ ...e, status: "ON_DUTY", ...(({ start, end }) => ({ startsAt: start, endsAt: end }))(rosterShiftBounds(e)) }));

describe("planWeek", () => {
  it("fills a ward's week (2 morning, 2 evening, 1 night) with no warning, and leaves exactly the one slot omitted short", () => {
    const plan = planWeek({ pool: WARD_POOL, want: wantOf({ MORNING: 2, EVENING: 2, NIGHT: 1 }), omit: [`${days[6]}|EVENING`] });
    expect(plan.entries).toHaveLength(34);
    expect(plan.unfilled).toEqual([{ date: days[6], shift: "EVENING", short: 1 }]);
    expect(rosterWarnings(withTimes(plan.entries))).toEqual([]);
  });
  it("copied a week on (next week's shifts after this week's) it still has no rest warning", () => {
    const plan = planWeek({ pool: WARD_POOL, want: wantOf({ MORNING: 2, EVENING: 2, NIGHT: 1 }), omit: [`${days[6]}|EVENING`] });
    const next = plan.entries.map((e) => ({ ...e, date: addDays(e.date, 7) }));
    expect(rosterWarnings(withTimes([...plan.entries, ...next])).filter((w) => w.kind === "REST_UNDER_8H")).toEqual([]);
  });
  it("fills the ICU's partial week and the department's doctors (2 general, 1 night) without a warning or a gap", () => {
    const icu = planWeek({ pool: ICU_POOL, want: wantOf({ MORNING: 2, EVENING: 2, NIGHT: 1 }) });
    expect(icu.unfilled).toEqual([]);
    expect(rosterWarnings(withTimes(icu.entries))).toEqual([]);
    const doctors = planWeek({ pool: DOCTOR_POOL, want: wantOf({ GENERAL: 2, NIGHT: 1 }) });
    expect(doctors.entries).toHaveLength(21);
    expect(doctors.unfilled).toEqual([]);
    expect(rosterWarnings(withTimes(doctors.entries))).toEqual([]);
  });
  it("never puts a person on two shifts in a day or beyond the pool", () => {
    const plan = planWeek({ pool: WARD_POOL, want: wantOf({ MORNING: 6, EVENING: 6, NIGHT: 6 }) });
    const keys = plan.entries.map((e) => `${e.staffId}|${e.date}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(plan.unfilled.length).toBeGreaterThan(0);
  });
});

describe("demoPunchCsv (AT-B)", () => {
  it("parses to 12 good rows and 2 refused ones, all yesterday's or the morning after, never later than today", () => {
    const { csv, added, refused } = demoPunchCsv({ today: "2026-12-22" });
    const parsed = parsePunchCsv(csv);
    expect(parsed.error).toBeNull();
    expect(parsed.rows).toHaveLength(added + 1); // the unknown employee number is read as a row and refused by the server
    expect(parsed.refused.map((r) => r.reason).sort()).toEqual(["BAD_TIME"]);
    expect(refused).toBe(2); // the second (an unknown employee number) is refused by the server, not the parser
    expect(csv).toContain("EMP-9999");
    for (const row of parsed.rows) expect(row.at < new Date("2026-12-22T00:00:00+05:30").toISOString()).toBe(true);
  });
  it("carries the day before whatever day it is given", () => {
    expect(demoPunchCsv({ today: "2027-03-01" }).csv).toContain("2027-02-28 07:52:10");
  });
});
