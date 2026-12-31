import { describe, expect, it } from "vitest";
import { censusDateParams, censusDetailQuery, censusListQuery, censusRerunRequest, jobNameParams, jobRunsQuery, jobRunCounts, rerunChanges, JOB_NAMES } from "./census.js";

const ok = (schema, v) => schema.safeParse(v).success;
const RLM = String.fromCharCode(0x200f);
const ZWSP = String.fromCharCode(0x200b);
const NUL = String.fromCharCode(0);

describe("censusDateParams", () => {
  it("takes a real date only", () => {
    expect(ok(censusDateParams, { date: "2026-12-17" })).toBe(true);
    for (const d of ["2026-02-30", "17-12-2026", "2026-12-17T00:00:00Z", "", " 2026-12-17", "2026-12-17\n", null, 20261217, "../etc"]) expect(ok(censusDateParams, { date: d }), String(d)).toBe(false);
    expect(ok(censusDateParams, {})).toBe(false);
    expect(ok(censusDateParams, { date: "2026-12-17", version: 1 })).toBe(false);
  });
});

describe("censusListQuery", () => {
  it("accepts none, one or both dates, from not after to, under 366 days", () => {
    expect(ok(censusListQuery, {})).toBe(true);
    expect(ok(censusListQuery, { from: "2026-12-01" })).toBe(true);
    expect(ok(censusListQuery, { from: "2026-12-01", to: "2026-12-01" })).toBe(true);
    expect(ok(censusListQuery, { from: "2026-01-01", to: "2026-12-31" })).toBe(true);
  });
  it("refuses a reversed, too long or unreal range and unknown keys", () => {
    expect(ok(censusListQuery, { from: "2026-12-02", to: "2026-12-01" })).toBe(false);
    expect(ok(censusListQuery, { from: "2025-01-01", to: "2026-12-31" })).toBe(false);
    expect(ok(censusListQuery, { from: "2026-13-01" })).toBe(false);
    expect(ok(censusListQuery, { to: "x" })).toBe(false);
    expect(ok(censusListQuery, { text: "Anita" })).toBe(false);
  });
});

describe("censusDetailQuery", () => {
  it("takes a version as digits", () => {
    expect(censusDetailQuery.parse({ version: "2" })).toEqual({ version: 2 });
    expect(censusDetailQuery.parse({})).toEqual({});
    for (const v of ["0", "-1", "1.5", "1e3", "", "abc", "1 ", "9999999999", 2, null]) expect(ok(censusDetailQuery, { version: v }), String(v)).toBe(false);
    expect(ok(censusDetailQuery, { date: "2026-12-17" })).toBe(false);
  });
});

describe("jobNameParams and jobRunsQuery", () => {
  it("takes only a known job name", () => {
    for (const n of Object.values(JOB_NAMES)) expect(ok(jobNameParams, { name: n }), n).toBe(true);
    for (const n of ["", "census", "../x", "inpatient.midnight_census ", null, "constructor", "__proto__"]) expect(ok(jobNameParams, { name: n }), String(n)).toBe(false);
  });
  it("limits runs to 1..100, default 20", () => {
    expect(jobRunsQuery.parse({})).toEqual({ limit: 20 });
    expect(jobRunsQuery.parse({ limit: "100" })).toEqual({ limit: 100 });
    for (const v of ["0", "101", "-5", "x", "1.0", " 5"]) expect(ok(jobRunsQuery, { limit: v }), v).toBe(false);
    expect(ok(jobRunsQuery, { limit: "5", status: "FAILED" })).toBe(false);
  });
});

describe("censusRerunRequest", () => {
  it("needs a reason of 10 to 300 characters after trimming", () => {
    expect(censusRerunRequest.parse({ reason: "  Stay start corrected   on the 16th " })).toEqual({ reason: "Stay start corrected on the 16th" });
    expect(ok(censusRerunRequest, { reason: "x".repeat(300) })).toBe(true);
    expect(ok(censusRerunRequest, { reason: "x".repeat(301) })).toBe(false);
    expect(ok(censusRerunRequest, { reason: "123456789" })).toBe(false);
    expect(ok(censusRerunRequest, { reason: "1234567890" })).toBe(true);
    expect(ok(censusRerunRequest, { reason: "         short " })).toBe(false);
  });
  it("refuses a missing or non-text reason, hidden characters and any extra key (an amount, a version, a status)", () => {
    for (const r of [undefined, null, 12345678901, {}, [], "", "          "]) expect(ok(censusRerunRequest, { reason: r })).toBe(false);
    expect(ok(censusRerunRequest, { reason: `Corrected${RLM} stay start` })).toBe(false);
    expect(ok(censusRerunRequest, { reason: `Corrected${NUL} stay start` })).toBe(false);
    expect(ok(censusRerunRequest, { reason: `Corrected${ZWSP} stay start` })).toBe(false);
    for (const k of ["amountPaise", "pricePaise", "version", "status", "date", "force"]) expect(ok(censusRerunRequest, { reason: "A good enough reason", [k]: 1 }), k).toBe(false);
    expect(ok(censusRerunRequest, {})).toBe(false);
  });
});

describe("answer helpers", () => {
  it("jobRunCounts: names in lower snake case, whole counts", () => {
    expect(ok(jobRunCounts, { deleted: 5, lines: 0 })).toBe(true);
    expect(ok(jobRunCounts, { Deleted: 5 })).toBe(false);
    expect(ok(jobRunCounts, { deleted: -1 })).toBe(false);
    expect(ok(jobRunCounts, { deleted: 1.5 })).toBe(false);
  });
  it("rerunChanges is strict and non-negative", () => {
    const v = { carried: 1, added: 0, removed: 0, changed: 0, chargesPosted: 0, chargesReversed: 0 };
    expect(ok(rerunChanges, v)).toBe(true);
    expect(ok(rerunChanges, { ...v, added: -1 })).toBe(false);
    expect(ok(rerunChanges, { ...v, extra: 1 })).toBe(false);
  });
});
