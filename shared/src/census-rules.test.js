import { describe, expect, it } from "vitest";
import {
  CENSUS_CATCH_UP_DAYS,
  JOB_CATALOGUE,
  JOB_NAMES,
  bedDayStays,
  bedDayStaysOn,
  censusCatchUpDates,
  censusDateAllowed,
  censusInstant,
  censusInstantIso,
  describeCron,
  isCensusDateAllowed,
  isStayOpenAt,
  jobDeadline,
  jobScheduleText,
  overdueRuns,
  supersedeDiff,
  supersedeSummary,
} from "./census-rules.js";

describe("censusInstant", () => {
  it("is 00:00 hospital time of the next date, 18:30:00Z of the date", () => {
    expect(censusInstantIso("2026-12-16")).toBe("2026-12-16T18:30:00.000Z");
    expect(censusInstantIso("2026-12-31")).toBe("2026-12-31T18:30:00.000Z");
    expect(censusInstantIso("2027-02-28")).toBe("2027-02-28T18:30:00.000Z");
  });
  it("refuses a date that is not real", () => {
    expect(() => censusInstant("2026-02-30")).toThrow(TypeError);
    expect(() => censusInstant("16-12-2026")).toThrow(TypeError);
  });
});

describe("isStayOpenAt: the boundary at 18:30:00Z", () => {
  const T = "2026-12-16T18:30:00.000Z";
  const stay = (startedAt, endedAt = null, voidedAt = null) => ({ startedAt, endedAt, voidedAt });
  it("counts a stay started at 18:29:59, and exactly at the instant, but not at 18:30:01", () => {
    expect(isStayOpenAt(stay("2026-12-16T18:29:59Z"), T)).toBe(true);
    expect(isStayOpenAt(stay("2026-12-16T18:30:00Z"), T)).toBe(true);
    expect(isStayOpenAt(stay("2026-12-16T18:30:01Z"), T)).toBe(false);
  });
  it("is closed by an end at or before the instant, open for an end after it", () => {
    expect(isStayOpenAt(stay("2026-12-15T10:00:00Z", "2026-12-16T18:29:59Z"), T)).toBe(false);
    expect(isStayOpenAt(stay("2026-12-15T10:00:00Z", "2026-12-16T18:30:00Z"), T)).toBe(false);
    expect(isStayOpenAt(stay("2026-12-15T10:00:00Z", "2026-12-16T18:30:01Z"), T)).toBe(true);
  });
  it("never counts a voided stay, and a transfer at the instant counts only the new stay", () => {
    expect(isStayOpenAt(stay("2026-12-15T10:00:00Z", null, "2026-12-16T01:00:00Z"), T)).toBe(false);
    const stays = [stay("2026-12-15T10:00:00Z", T), stay(T)];
    expect(bedDayStays(stays, T)).toEqual([stays[1]]);
  });
  it("a stay that starts and ends between two midnights is no bed-day", () => {
    expect(bedDayStaysOn([stay("2026-12-16T02:00:00Z", "2026-12-16T09:00:00Z")], "2026-12-16")).toEqual([]);
  });
  it("accepts Date objects and refuses a bad instant", () => {
    expect(isStayOpenAt(stay(new Date("2026-12-16T00:00:00Z")), new Date(T))).toBe(true);
    expect(() => isStayOpenAt(stay("nope"), T)).toThrow(TypeError);
  });
});

describe("censusDateAllowed", () => {
  it("allows a date before today and on or after the first date", () => {
    expect(censusDateAllowed("2026-12-17", "2026-12-18", "2026-12-17")).toEqual({ ok: true });
    expect(isCensusDateAllowed("2026-12-10", "2026-12-18", "2026-12-01")).toBe(true);
  });
  it("refuses today, a future date, a date before the first date, no start date and bad values", () => {
    expect(censusDateAllowed("2026-12-18", "2026-12-18", "2026-12-01").reason).toBe("NOT_YET");
    expect(censusDateAllowed("2026-12-19", "2026-12-18", "2026-12-01").reason).toBe("NOT_YET");
    expect(censusDateAllowed("2026-11-30", "2026-12-18", "2026-12-01").reason).toBe("BEFORE_START");
    expect(censusDateAllowed("2026-12-17", "2026-12-18", null).reason).toBe("NOT_SWITCHED_ON");
    expect(censusDateAllowed("2026-12-17", "2026-12-18", undefined).reason).toBe("NOT_SWITCHED_ON");
    expect(censusDateAllowed("2026-02-30", "2026-12-18", "2026-12-01").reason).toBe("INVALID");
    expect(censusDateAllowed("2026-12-17", "x", "2026-12-01").reason).toBe("INVALID");
    expect(censusDateAllowed("2026-12-17", "2026-12-18", "x").reason).toBe("INVALID");
    expect(censusDateAllowed(null, "2026-12-18", "2026-12-01").ok).toBe(false);
  });
});

describe("censusCatchUpDates", () => {
  it("runs from the first date to yesterday, oldest first", () => {
    expect(censusCatchUpDates("2026-12-18", "2026-12-15")).toEqual(["2026-12-15", "2026-12-16", "2026-12-17"]);
  });
  it("is empty when the first date is today, later, or missing", () => {
    expect(censusCatchUpDates("2026-12-18", "2026-12-18")).toEqual([]);
    expect(censusCatchUpDates("2026-12-18", "2026-12-25")).toEqual([]);
    expect(censusCatchUpDates("2026-12-18", null)).toEqual([]);
  });
  it("looks back at most 31 days", () => {
    const dates = censusCatchUpDates("2026-12-18", "2026-01-01");
    expect(dates).toHaveLength(CENSUS_CATCH_UP_DAYS);
    expect(dates[0]).toBe("2026-11-17");
    expect(dates.at(-1)).toBe("2026-12-17");
  });
});

describe("supersedeDiff", () => {
  const line = (admissionId, bedClass = "GENERAL", priceListId = "pl1") => ({ admissionId, bedClass, priceListId });
  it("carries unchanged lines", () => {
    const d = supersedeDiff([line("a")], [line("a")]);
    expect(d.carried).toHaveLength(1);
    expect([d.removed, d.added, d.changed].map((x) => x.length)).toEqual([0, 0, 0]);
  });
  it("removes a line that is gone", () => {
    expect(supersedeDiff([line("a"), line("b")], [line("a")]).removed).toEqual([line("b")]);
  });
  it("adds a new line", () => {
    expect(supersedeDiff([line("a")], [line("a"), line("c")]).added).toEqual([line("c")]);
  });
  it("changes a line whose class or price list differs", () => {
    const d = supersedeDiff([line("a", "GENERAL"), line("b", "ICU", "pl1")], [line("a", "PRIVATE"), line("b", "ICU", "pl2")]);
    expect(d.changed.map((c) => c.after.admissionId)).toEqual(["a", "b"]);
    expect(d.carried).toEqual([]);
  });
  it("treats a missing price list as null", () => {
    expect(supersedeDiff([{ admissionId: "a", bedClass: "ICU" }], [{ admissionId: "a", bedClass: "ICU", priceListId: null }]).carried).toHaveLength(1);
  });
  it("handles every kind at once and summarises the charges", () => {
    const d = supersedeDiff([line("a"), line("b"), line("c", "ICU")], [line("a"), line("c", "HDU"), line("d")]);
    expect(supersedeSummary(d)).toEqual({ carried: 1, added: 1, removed: 1, changed: 1, chargesPosted: 2, chargesReversed: 2 });
  });
  it("handles empty lists and refuses two lines for one admission", () => {
    expect(supersedeSummary(supersedeDiff([], []))).toEqual({ carried: 0, added: 0, removed: 0, changed: 0, chargesPosted: 0, chargesReversed: 0 });
    expect(() => supersedeDiff([line("a"), line("a")], [])).toThrow(TypeError);
    expect(() => supersedeDiff([], [line("a"), line("a")])).toThrow(TypeError);
  });
});

describe("describeCron and jobScheduleText", () => {
  it("describes each form the jobs use", () => {
    expect(describeCron("5 0 * * *")).toBe("Every day at 00:05");
    expect(describeCron("*/5 * * * *")).toBe("Every 5 minutes");
    expect(describeCron("*/1 * * * *")).toBe("Every minute");
    expect(describeCron("20 * * * *")).toBe("Every hour at 20 minutes past");
    expect(describeCron("0 * * * *")).toBe("Every hour on the hour");
    expect(describeCron("0 2 1 * *")).toBe("On day 1 of every month at 02:00");
  });
  it("shows anything else as a custom schedule, bounded in length, and survives non-strings", () => {
    expect(describeCron("0 0 * * 1")).toBe("Custom schedule (0 0 * * 1)");
    expect(describeCron("*/0 * * * *")).toContain("Custom schedule");
    expect(describeCron("0 24 * * *")).toContain("Custom schedule");
    expect(describeCron("x".repeat(500)).length).toBeLessThan(70);
    expect(describeCron(undefined)).toContain("Custom schedule");
  });
  it("gives every catalogue job words", () => {
    for (const name of Object.values(JOB_NAMES)) {
      expect(JOB_CATALOGUE[name], name).toBeTruthy();
      expect(jobScheduleText(name)).not.toContain("Custom");
    }
    expect(jobScheduleText("unknown")).toBe("Not scheduled");
  });
});

describe("jobDeadline and overdueRuns", () => {
  it("the census of D is due 02:00 hospital time the next day (D+1 02:00 = D 20:30Z)", () => {
    expect(jobDeadline(JOB_NAMES.CENSUS, "2026-12-16").toISOString()).toBe("2026-12-16T20:30:00.000Z");
    expect(jobDeadline(JOB_NAMES.EXPIRE_HOLDS, "x")).toBeNull();
    // Slice 36: the snapshot of key K is due 08:00 on K+1 (02:30Z); the digest of key K is due 09:15 on K (03:45Z).
    expect(jobDeadline(JOB_NAMES.MIS_DAILY_SNAPSHOT, "2026-12-23").toISOString()).toBe("2026-12-24T02:30:00.000Z");
    expect(jobDeadline(JOB_NAMES.MIS_DIGEST, "2026-12-24").toISOString()).toBe("2026-12-24T03:45:00.000Z");
    expect(JOB_CATALOGUE[JOB_NAMES.MIS_DAILY_SNAPSHOT]).toMatchObject({ cron: "30 0 * * *", keyKind: "DATE", keyIsDayBefore: true, catchUp: true });
    expect(JOB_CATALOGUE[JOB_NAMES.MIS_DIGEST]).toMatchObject({ cron: "0 9 * * *", keyKind: "DATE", catchUp: true });
    expect(JOB_CATALOGUE[JOB_NAMES.MIS_DIGEST].keyIsDayBefore).toBeUndefined();
    expect(JOB_CATALOGUE[JOB_NAMES.MIS_MONTHLY_PACK]).toMatchObject({ cron: "0 6 1 * *", keyKind: "MONTH", deadline: { dayOffset: 0, minutes: 720 } });
    expect(JOB_CATALOGUE[JOB_NAMES.MIS_MONTHLY_RELEASE]).toMatchObject({ cron: "15 6 * * *", keyKind: "DATE", deadline: { dayOffset: 0, minutes: 720 } });
    expect(jobDeadline(JOB_NAMES.MIS_MONTHLY_PACK, "2027-01").toISOString()).toBe("2027-01-01T06:30:00.000Z");
    expect(jobDeadline(JOB_NAMES.MIS_MONTHLY_RELEASE, "2027-01-04").toISOString()).toBe("2027-01-04T06:30:00.000Z");
    expect(jobDeadline(JOB_NAMES.AUDIT_PARTITIONS, "2026-12").toISOString()).toBe("2026-12-01T02:30:00.000Z");
    expect(() => jobDeadline(JOB_NAMES.CENSUS, "nope")).toThrow(TypeError);
  });
  const base = { firstDate: "2026-12-15" };
  it("is not overdue before the deadline, and overdue one second after", () => {
    // Census of 12-16: deadline 2026-12-16T20:30:00Z.
    const done = ["2026-12-15"];
    expect(overdueRuns(JOB_NAMES.CENSUS, { ...base, now: "2026-12-16T20:29:59Z", succeededKeys: done }).overdue).toBe(false);
    expect(overdueRuns(JOB_NAMES.CENSUS, { ...base, now: "2026-12-16T20:30:00Z", succeededKeys: done }).overdue).toBe(false); // exactly at the deadline
    expect(overdueRuns(JOB_NAMES.CENSUS, { ...base, now: "2026-12-16T20:30:01Z", succeededKeys: done })).toEqual({ overdue: true, keys: ["2026-12-16"] });
  });
  it("lists the unsucceeded dates whose deadline passed, oldest first", () => {
    const r = overdueRuns(JOB_NAMES.CENSUS, { ...base, now: "2026-12-17T21:00:00Z", succeededKeys: ["2026-12-16"] });
    expect(r).toEqual({ overdue: true, keys: ["2026-12-15", "2026-12-17"] }); // 12-17's deadline (02:00 on 12-18) has passed too
    expect(overdueRuns(JOB_NAMES.CENSUS, { ...base, now: "2026-12-17T21:00:00Z", succeededKeys: ["2026-12-15", "2026-12-16", "2026-12-17"] }).overdue).toBe(false);
  });
  it("is never overdue when the census is not switched on", () => {
    expect(overdueRuns(JOB_NAMES.CENSUS, { now: "2026-12-17T21:00:00Z", firstDate: null }).overdue).toBe(false);
  });
  it("does not go back before the first date", () => {
    expect(overdueRuns(JOB_NAMES.CENSUS, { now: "2026-12-18T10:00:00Z", firstDate: "2026-12-18" }).overdue).toBe(false);
  });
  it("a TICK job is overdue when its last success is too old", () => {
    const n = JOB_NAMES.EXPIRE_HOLDS;
    expect(overdueRuns(n, { now: "2026-12-18T10:30:00Z", lastSuccessAt: "2026-12-18T10:00:00Z" }).overdue).toBe(false);
    expect(overdueRuns(n, { now: "2026-12-18T10:30:01Z", lastSuccessAt: "2026-12-18T10:00:00Z" }).overdue).toBe(true);
    expect(overdueRuns(n, { now: "2026-12-18T10:30:00Z" }).overdue).toBe(false); // no reference at all: nothing to compare
    expect(overdueRuns(n, { now: "2026-12-18T10:31:00Z", workerUpSince: "2026-12-18T10:00:00Z" }).overdue).toBe(true);
  });
  it("a purge job only looks at yesterday and today, so a fresh install is not red", () => {
    const r = overdueRuns(JOB_NAMES.PURGE_REFRESH_TOKENS, { now: "2026-12-18T10:00:00Z" });
    expect(r.keys.every((k) => k >= "2026-12-17")).toBe(true);
  });
  it("a monthly job checks this and the previous month", () => {
    const r = overdueRuns(JOB_NAMES.AUDIT_PARTITIONS, { now: "2026-12-18T10:00:00Z", succeededKeys: ["2026-11", "2026-12"] });
    expect(r).toEqual({ overdue: false, keys: [] });
    expect(overdueRuns(JOB_NAMES.AUDIT_PARTITIONS, { now: "2026-12-18T10:00:00Z" }).keys).toEqual(["2026-11", "2026-12"]);
  });
  it("refuses an unknown job", () => {
    expect(() => overdueRuns("nope", { now: "2026-12-18T10:00:00Z" })).toThrow(TypeError);
  });
});
