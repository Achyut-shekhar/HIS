import { describe, expect, it } from "vitest";
import {
  codeParams,
  digestAnswer,
  digestIdParams,
  digestSettingAnswer,
  digestSettingRequest,
  digestsAnswer,
  digestsSearchRequest,
  emptyRequest,
  flag,
  newVersionRequest,
  newVersionRequestFor,
  nowAnswer,
  numbersAnswer,
  numbersSearchRequest,
  ownerInput,
  ownerOptionsAnswer,
  ruleVersion,
  rulesAnswer,
  answerQueryRequest,
  departmentValue,
  kpiCodeParams,
  kpiVersionsAnswer,
  kpisAnswer,
  misKpiDefinitionPayload,
  monthlySettingAnswer,
  monthlySettingRequest,
  myScorecardsSearchRequest,
  packAnswer,
  packIdParams,
  packsAnswer,
  packsSearchRequest,
  proposalAnswer,
  proposeKpiRequest,
  proposeKpiRequestFor,
  queriesAnswer,
  queriesSearchRequest,
  queryAnswer,
  queryIdParams,
  raiseQueryRequest,
  releaseAnswer,
  releaseRequest,
  scorecardAnswer,
  scorecardIdParams,
  scorecardsAnswer,
  scorecardsSearchRequest,
} from "./mis.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const T = "2026-12-24T03:30:00.000Z";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
const HOSTILE = [null, undefined, "", " ", 0, -1, 1.5, NaN, Infinity, "\u202e", "a\u0000b", [], {}, true, "\u200b"];
const MARKUP = ["<script>", "' OR 1=1 --", "../../etc/passwd"];

describe("ids and params", () => {
  it("take a uuid and a well-formed code only", () => {
    ok(digestIdParams, { id: ID.toUpperCase() });
    for (const h of [...HOSTILE, ...MARKUP]) bad(digestIdParams, { id: h });
    bad(digestIdParams, { id: ID, extra: 1 });
    ok(codeParams, { code: "quality.review_overdue" });
    for (const h of [...HOSTILE, ...MARKUP, "nodot", "A.B", "a.b/../c", "a.b\n"]) bad(codeParams, { code: h });
  });
  it("empty request refuses any key", () => {
    ok(emptyRequest, {});
    bad(emptyRequest, { code: "x" });
  });
});

describe("owner input", () => {
  it("is a role or one person, nothing mixed", () => {
    ok(ownerInput, { kind: "ROLE", roleCode: "quality_team" });
    ok(ownerInput, { kind: "STAFF", staffId: ID });
    bad(ownerInput, { kind: "ROLE", roleCode: "quality_team", staffId: ID });
    bad(ownerInput, { kind: "STAFF", staffId: ID, roleCode: "x" });
    bad(ownerInput, { kind: "TEAM" });
    for (const h of HOSTILE) {
      bad(ownerInput, { kind: "ROLE", roleCode: h });
      bad(ownerInput, { kind: "STAFF", staffId: h });
    }
    for (const h of [...MARKUP, "Quality Team", "x"]) bad(ownerInput, { kind: "ROLE", roleCode: h });
    for (const h of MARKUP) bad(ownerInput, { kind: "STAFF", staffId: h });
  });
});

describe("a new rule version", () => {
  const good = { basedOnVersion: 1, threshold: 7, severity: "HIGH", owner: { kind: "ROLE", roleCode: "quality_team" }, enabled: true, reason: "Reviews were slow in December" };
  it("accepts a good request and collapses the reason", () => {
    expect(ok(newVersionRequest, { ...good, reason: "  Reviews   were slow  " }).reason).toBe("Reviews were slow");
  });
  it("refuses hostile values for every field and unknown keys", () => {
    for (const h of HOSTILE) {
      for (const k of ["basedOnVersion", "threshold", "severity", "owner", "enabled", "reason"]) {
        if (h === undefined) bad(newVersionRequest, Object.fromEntries(Object.entries(good).filter(([key]) => key !== k)));
        else if ((k === "threshold" && h === 0) || (k === "enabled" && h === true)) continue; // valid values for those fields
        else if (!(k === "reason" && typeof h === "string" && h.trim().length >= 5)) bad(newVersionRequest, { ...good, [k]: h });
      }
    }
    for (const h of MARKUP) bad(newVersionRequest, { ...good, severity: h });
    bad(newVersionRequest, { ...good, threshold: 1001 });
    bad(newVersionRequest, { ...good, threshold: -1 });
    bad(newVersionRequest, { ...good, basedOnVersion: 0 });
    bad(newVersionRequest, { ...good, severity: "CRITICAL" });
    bad(newVersionRequest, { ...good, reason: "four" });
    bad(newVersionRequest, { ...good, reason: "x".repeat(301) });
    bad(newVersionRequest, { ...good, reason: "bad\u202etext here" });
    bad(newVersionRequest, { ...good, code: "quality.review_overdue" });
    bad(newVersionRequest, { ...good, validFrom: T });
  });
  it("checks the threshold against the signal's range", () => {
    const s = newVersionRequestFor("quality.review_overdue");
    ok(s, { ...good, threshold: 1 });
    ok(s, { ...good, threshold: 30 });
    bad(s, { ...good, threshold: 0 });
    bad(s, { ...good, threshold: 31 });
    bad(newVersionRequestFor("nope.nope"), good);
    ok(newVersionRequestFor("facilities.waste_stored_long"), { ...good, threshold: 96 });
    bad(newVersionRequestFor("facilities.waste_stored_long"), { ...good, threshold: 23 });
  });
});

describe("digest searches and the setting", () => {
  it("search takes an audience and a cursor only", () => {
    ok(digestsSearchRequest, {});
    ok(digestsSearchRequest, { audience: "LIVE", cursor: "abc" });
    for (const h of HOSTILE.filter((v) => v !== undefined)) bad(digestsSearchRequest, { audience: h });
    bad(digestsSearchRequest, { audience: "LIVE", from: "2026-12-01" });
    bad(digestsSearchRequest, { cursor: "x".repeat(401) });
    bad(digestsSearchRequest, { cursor: 5 });
  });
  it("the setting takes a real date and a reason", () => {
    ok(digestSettingRequest, { liveFrom: "2027-01-02", reason: "Two weeks in shadow done" });
    for (const h of [...HOSTILE, ...MARKUP, "2026-02-30", "2026-13-01", "02/01/2027", "2027-1-2"]) bad(digestSettingRequest, { liveFrom: h, reason: "Two weeks in shadow done" });
    for (const h of HOSTILE) bad(digestSettingRequest, { liveFrom: "2027-01-02", reason: h });
    bad(digestSettingRequest, { liveFrom: "2027-01-02", reason: "ok" });
    bad(digestSettingRequest, { liveFrom: "2027-01-02", reason: "Two weeks in shadow done", audience: "LIVE" });
  });
});

describe("numbers search", () => {
  it("takes both dates, at most 92 days counting both ends", () => {
    ok(numbersSearchRequest, { from: "2026-12-01", to: "2026-12-24" });
    ok(numbersSearchRequest, { from: "2026-12-24", to: "2026-12-24" });
    ok(numbersSearchRequest, { from: "2026-09-24", to: "2026-12-24" }); // 92 days
    bad(numbersSearchRequest, { from: "2026-09-23", to: "2026-12-24" }); // 93 days
    bad(numbersSearchRequest, { from: "2026-12-25", to: "2026-12-24" });
    bad(numbersSearchRequest, { from: "2026-12-01" });
    bad(numbersSearchRequest, { to: "2026-12-01" });
    for (const h of [...HOSTILE, ...MARKUP, "2026-02-30"]) {
      bad(numbersSearchRequest, { from: h, to: "2026-12-24" });
      bad(numbersSearchRequest, { from: "2026-12-01", to: h });
    }
    bad(numbersSearchRequest, { from: "2026-12-01", to: "2026-12-24", measure: "opd.visits" });
  });
});

const owner = { kind: "ROLE", roleCode: "quality_team", roleName: "Quality team", holders: [{ staffId: ID, fullName: "A Person" }] };
const version = { id: ID, code: "quality.review_overdue", version: 2, threshold: 5, severity: "HIGH", owner, enabled: true, validFrom: T, reason: "Faster please", createdBy: { staffId: ID, fullName: "M S" } };
const item = { ref: "INC-12", label: "Fall in ward 3", ownerStaffId: ID, ownerName: "A Person", since: "2026-12-20", linkKey: "incident", linkId: ID };
const aFlag = { code: "quality.incident_overdue", label: "Incident investigations and actions overdue", severity: "HIGH", count: 3, owner, rule: { id: ID, version: 2, validFrom: T }, items: [item] };
const restatement = { date: "2026-12-19", code: "ipd.admissions", label: "Admissions", unit: "COUNT", frozenValue: 14, newValue: 15, foundOn: "2026-12-21" };

describe("answers", () => {
  it("accept the documented shapes", () => {
    ok(ruleVersion, version);
    ok(ruleVersion, { ...version, version: 1, reason: null, createdBy: null });
    ok(rulesAnswer, {
      rules: [{ code: "quality.review_overdue", label: "L", module: "quality", thresholdUnit: "DAYS", min: 1, max: 30, defaultThreshold: 7, linkKey: "review", current: version, history: [version] }],
      youCan: { manage: true },
    });
    ok(flag, aFlag);
    ok(flag, { ...aFlag, items: [{ ...item, since: T, linkId: null, ownerStaffId: null, ownerName: null }], owner: { kind: "STAFF", staffId: ID, fullName: "A Person" } });
    ok(nowAnswer, { checkedAt: T, today: "2026-12-24", flags: [aFlag] });
    ok(digestsAnswer, { digests: [{ id: ID, date: "2026-12-24", audience: "LIVE", builtAt: T, late: false, flagCount: 2, highCount: 1 }], nextCursor: null });
    ok(digestAnswer, {
      id: ID, date: "2026-12-24", audience: "SHADOW", builtAt: T, late: true,
      numbers: {
        date: "2026-12-23",
        measures: [{ code: "billing.collections", label: "Collections", unit: "PAISE", value: 1250000, averageTenths: 12000000, averageWhole: 1200000 }, { code: "ipd.beds_occupied", label: "B", unit: "COUNT", value: null, averageTenths: null, averageWhole: null }],
        derived: [{ code: "bed_occupancy", label: "Bed occupancy", tenthsPercent: null, provisional: true, signed: false }],
      },
      restatements: [restatement],
      flags: [aFlag],
    });
    ok(digestSettingAnswer, { current: null, history: [], audienceToday: "SHADOW" });
    ok(digestSettingAnswer, { current: { id: ID, liveFrom: "2027-01-02", reason: "Done", setAt: T, setBy: { staffId: ID, fullName: "M S" } }, history: [], audienceToday: "LIVE" });
    ok(numbersAnswer, {
      from: "2026-12-19", to: "2026-12-19",
      measures: [{ code: "ipd.admissions", label: "Admissions", unit: "COUNT" }],
      days: [{ date: "2026-12-19", frozen: true, values: [{ code: "ipd.admissions", value: 14, restated: { newValue: 15, foundOn: "2026-12-21" } }], derived: [{ code: "opd_to_inpatient", label: "x", tenthsPercent: 75 }] }],
      restatements: [restatement],
    });
  });
  it("refuse a drifting shape: unknown keys, a long or empty item, 51 items, a fractional money value", () => {
    bad(ruleVersion, { ...version, extra: 1 });
    bad(flag, { ...aFlag, extra: 1 });
    bad(flag, { ...aFlag, items: [{ ...item, label: "x".repeat(121) }] });
    bad(flag, { ...aFlag, items: [{ ...item, ref: "" }] });
    bad(flag, { ...aFlag, items: [{ ...item, patientName: "A" }] });
    bad(flag, { ...aFlag, items: [{ ...item, linkKey: "../x" }] });
    bad(flag, { ...aFlag, items: Array.from({ length: 51 }, () => item) });
    ok(flag, { ...aFlag, items: Array.from({ length: 50 }, () => item) });
    bad(flag, { ...aFlag, count: 0 });
    bad(flag, { ...aFlag, severity: "CRITICAL" });
    bad(flag, { ...aFlag, owner: { ...owner, holders: Array.from({ length: 4 }, () => ({ staffId: ID, fullName: "A" })) } });
    bad(digestsAnswer, { digests: [], nextCursor: undefined });
    bad(nowAnswer, { checkedAt: T, today: "2026-02-30", flags: [] });
    bad(numbersAnswer, { from: "2026-12-19", to: "2026-12-19", measures: [{ code: "ipd.nope", label: "x", unit: "COUNT" }], days: [], restatements: [] });
    bad(digestAnswer, { id: "x" });
    for (const h of HOSTILE) bad(nowAnswer, h);
  });
});

describe("owner options (the rule form's lookup)", () => {
  it("accepts every role and staff member, and refuses anything else", () => {
    const good = { roles: [{ code: "quality_team", name: "Quality team" }], staff: [{ id: ID, name: "Garima Rana", staffNumber: "EMP-1050", designation: "Quality coordinator" }] };
    ok(ownerOptionsAnswer, good);
    ok(ownerOptionsAnswer, { roles: [], staff: [] });
    bad(ownerOptionsAnswer, { ...good, extra: 1 });
    bad(ownerOptionsAnswer, { roles: good.roles });
    bad(ownerOptionsAnswer, { ...good, roles: [{ ...good.roles[0], extra: 1 }] });
    bad(ownerOptionsAnswer, { ...good, staff: [{ ...good.staff[0], id: "not-a-uuid" }] });
    bad(ownerOptionsAnswer, { ...good, staff: [{ ...good.staff[0], name: "" }] });
    bad(ownerOptionsAnswer, { ...good, staff: [{ ...good.staff[0], name: "x".repeat(201) }] });
    bad(ownerOptionsAnswer, { ...good, staff: [{ ...good.staff[0], phone: "9999999999" }] });
    for (const h of HOSTILE) bad(ownerOptionsAnswer, h);
  });
});

// ---- The monthly MIS (slice 37)
const P = { staffId: ID, fullName: "Dr Asha Rawat" };
const defVersion = {
  id: ID, code: "opd_visits", version: 1, meaning: "Visits completed in the month, counted once.", numerator: null, denominator: null, exclusions: null, target: null,
  formulaVersion: 1, reason: "First definition", proposedBy: P, signedBy: { ...P, fullName: "Dr Mahesh" }, signedAt: T, approvalId: ID,
};
const aKpi = {
  code: "opd_visits", label: "OPD visits", category: "ACTIVITY", unit: "COUNT", direction: "NEITHER", formulaVersion: 1, formulaKind: "DAILY_SUM", source: "The total of OPD visits.",
  targetRange: null, status: "SIGNED", current: defVersion, pending: null,
};
const sv = { code: "doc_deaths", label: "Deaths", unit: "COUNT", direction: "NEITHER", status: "SIGNED", value: 2, numerator: 2, denominator: null, definitionVersion: 1, target: null };
const pv = { ...sv, code: "opd_visits", category: "ACTIVITY", previousValue: 10 };
const aPack = {
  id: ID, month: "2026-11", audience: "LIVE", builtAt: T, late: false, releaseAt: T, release: null, summary: { kpiCount: 1, noNumberCount: 0 }, values: [pv], youCan: { release: true },
};
const query = { id: ID, text: "The count looks low", raisedAt: T, raisedBy: P, answer: null };
const aScorecard = {
  id: ID, packId: ID, month: "2026-11", doctor: P, departmentName: "Medicine", builtAt: T, releaseAt: T, releasedAt: null, released: false, values: [{ ...sv, category: "SCORECARD" }],
  department: { shown: false, doctorCount: 2, values: [] }, queries: [query], youCan: { raiseQuery: true },
};
const aProposal = { meaning: "Visits completed in the month, counted once.", target: null, reason: "First definition" };

describe("monthly MIS params", () => {
  it("take a uuid or a well-formed KPI code only", () => {
    for (const schema of [packIdParams, scorecardIdParams, queryIdParams]) {
      ok(schema, { id: ID.toUpperCase() });
      for (const h of [...HOSTILE, ...MARKUP]) bad(schema, { id: h });
      bad(schema, { id: ID, extra: 1 });
    }
    ok(kpiCodeParams, { code: "mortality_rate" });
    for (const h of [...HOSTILE, ...MARKUP, "A", "Mortality", "a.b", "a-b", "a\n", "1abc"]) bad(kpiCodeParams, { code: h });
  });
});

describe("propose a KPI definition", () => {
  it("takes text, a whole-number target and a reason", () => {
    ok(proposeKpiRequest, aProposal);
    const full = ok(proposeKpiRequest, { ...aProposal, numerator: "Deaths", denominator: " All  stays ", exclusions: "Day care", target: 50 });
    expect(full).toMatchObject({ denominator: "All stays", target: 50 });
    expect(ok(proposeKpiRequest, { meaning: aProposal.meaning, reason: "ok ok" })).toMatchObject({ numerator: null, denominator: null, exclusions: null, target: null });
    bad(proposeKpiRequest, { ...aProposal, formulaVersion: 2 });
    bad(proposeKpiRequest, { ...aProposal, extra: 1 });
    bad(proposeKpiRequest, { ...aProposal, meaning: "short" });
    bad(proposeKpiRequest, { ...aProposal, meaning: "x".repeat(1001) });
    ok(proposeKpiRequest, { ...aProposal, meaning: "x".repeat(1000) });
    bad(proposeKpiRequest, { ...aProposal, numerator: "x".repeat(301) });
    bad(proposeKpiRequest, { ...aProposal, denominator: "x".repeat(301) });
    bad(proposeKpiRequest, { ...aProposal, exclusions: "x".repeat(1001) });
    bad(proposeKpiRequest, { ...aProposal, reason: "four" });
    bad(proposeKpiRequest, { ...aProposal, reason: "x".repeat(301) });
    for (const h of [undefined, null, "", " ", 0, 1.5, "\u202e", "a\u0000b", [], {}, true, "\u200b"]) {
      bad(proposeKpiRequest, { ...aProposal, meaning: h });
      bad(proposeKpiRequest, { ...aProposal, reason: h });
    }
    for (const h of ["\u202e", "a\u0000b", "\u200b", 5, [], {}]) {
      bad(proposeKpiRequest, { ...aProposal, numerator: h });
      bad(proposeKpiRequest, { ...aProposal, exclusions: h });
    }
    for (const h of [-1, 1.5, NaN, Infinity, "5", [], {}, true, Number.MAX_SAFE_INTEGER + 1]) bad(proposeKpiRequest, { ...aProposal, target: h });
  });
  it("checks the target against the KPI's range", () => {
    ok(proposeKpiRequestFor("mortality_rate"), { ...aProposal, target: 50 });
    ok(proposeKpiRequestFor("mortality_rate"), { ...aProposal, target: null });
    bad(proposeKpiRequestFor("mortality_rate"), { ...aProposal, target: 1001 });
    bad(proposeKpiRequestFor("opd_visits"), { ...aProposal, target: 5 }); // a KPI with no range takes no target
    ok(proposeKpiRequestFor("opd_visits"), aProposal);
    bad(proposeKpiRequestFor("nope"), { ...aProposal, target: 5 });
  });
  it("has a strict approval payload", () => {
    const payload = {
      code: "mortality_rate", label: "Inpatient mortality rate", meaning: aProposal.meaning, numerator: "Deaths", denominator: "All stays", exclusions: null, target: 50, formulaVersion: 1,
      reason: "First definition", unit: "PERCENT_TENTHS", source: "Stays that ended in death divided by all stays.",
    };
    ok(misKpiDefinitionPayload, payload);
    bad(misKpiDefinitionPayload, { ...payload, extra: 1 });
    bad(misKpiDefinitionPayload, { ...payload, formulaVersion: 0 });
    bad(misKpiDefinitionPayload, { ...payload, target: -1 });
    bad(misKpiDefinitionPayload, { ...payload, unit: "KG" });
    bad(misKpiDefinitionPayload, { ...payload, meaning: "short" });
    for (const h of HOSTILE) bad(misKpiDefinitionPayload, h);
  });
  it("answers strictly", () => {
    ok(proposalAnswer, { approvalId: ID, code: "opd_visits", formulaVersion: 1 });
    bad(proposalAnswer, { approvalId: ID, code: "opd_visits", formulaVersion: 1, extra: 1 });
    bad(proposalAnswer, { approvalId: "x", code: "opd_visits", formulaVersion: 1 });
    ok(kpisAnswer, { kpis: [aKpi, { ...aKpi, status: "UNSIGNED", current: null, pending: { approvalId: ID, proposedBy: null, proposedAt: T } }], youCan: { propose: true, sign: false } });
    ok(kpiVersionsAnswer, { kpi: aKpi, versions: [defVersion] });
    bad(kpisAnswer, { kpis: [{ ...aKpi, status: "NO_DATA" }], youCan: { propose: true, sign: false } }); // a month's word, not a definition's
    bad(kpisAnswer, { kpis: [{ ...aKpi, category: "OTHER" }], youCan: { propose: true, sign: false } });
    bad(kpisAnswer, { kpis: [{ ...aKpi, owner: "x" }], youCan: { propose: true, sign: false } });
    bad(kpisAnswer, { kpis: [], youCan: { propose: true } });
    bad(kpiVersionsAnswer, { kpi: aKpi, versions: [{ ...defVersion, version: 0 }] });
    bad(kpiVersionsAnswer, { kpi: aKpi, versions: [{ ...defVersion, patientName: "A" }] });
    for (const h of HOSTILE) bad(kpisAnswer, h);
  });
});

describe("packs", () => {
  it("search takes an optional audience and cursor", () => {
    ok(packsSearchRequest, {});
    ok(packsSearchRequest, { audience: "LIVE", cursor: "abc" });
    bad(packsSearchRequest, { audience: "live" });
    bad(packsSearchRequest, { cursor: "x".repeat(401) });
    bad(packsSearchRequest, { month: "2026-11" });
    for (const h of HOSTILE.filter((x) => x !== undefined)) bad(packsSearchRequest, { audience: h });
  });
  it("answers a number only with a signed definition", () => {
    ok(packsAnswer, { packs: [{ id: ID, month: "2026-11", audience: "SHADOW", builtAt: T, late: true, releaseAt: T, releasedAt: null, released: false, kpiCount: 32, noNumberCount: 5 }], nextCursor: null });
    bad(packsAnswer, { packs: [{ id: ID, month: "2026-13", audience: "SHADOW", builtAt: T, late: true, releaseAt: T, releasedAt: null, released: false, kpiCount: 32, noNumberCount: 5 }], nextCursor: null });
    ok(packAnswer, aPack);
    ok(packAnswer, { ...aPack, release: { releasedAt: T, early: true, reason: "Doctors agreed", releasedBy: P } });
    ok(packAnswer, { ...aPack, values: [{ ...pv, status: "UNSIGNED", value: null }, { ...pv, status: "NO_SOURCE", value: null, previousValue: null }] });
    bad(packAnswer, { ...aPack, values: [{ ...pv, status: "UNSIGNED", value: 5 }] });
    bad(packAnswer, { ...aPack, values: [{ ...pv, status: "NEEDS_RESIGNING", value: 5 }] });
    bad(packAnswer, { ...aPack, values: [{ ...pv, status: "NO_DATA", value: 0 }] });
    bad(packAnswer, { ...aPack, values: [{ ...pv, category: "SCORECARD" }] });
    bad(packAnswer, { ...aPack, values: [{ ...pv, status: "MAYBE" }] });
    bad(packAnswer, { ...aPack, extra: 1 });
    bad(packAnswer, { ...aPack, month: "2026-11-01" });
    bad(packAnswer, { ...aPack, audience: "PUBLIC" });
    for (const h of HOSTILE) bad(packAnswer, h);
  });
  it("releases with a reason", () => {
    ok(releaseRequest, { reason: "All doctors replied" });
    bad(releaseRequest, { reason: "four" });
    bad(releaseRequest, { reason: "x".repeat(301) });
    bad(releaseRequest, { reason: "fine reason", extra: 1 });
    for (const h of [undefined, null, "", " ", 0, "\u202e", "a\u0000b", [], {}, "\u200b"]) bad(releaseRequest, { reason: h });
    ok(releaseAnswer, { packId: ID, releasedAt: T, early: true, reason: "All doctors replied", releasedBy: P });
    bad(releaseAnswer, { releasedAt: T, early: true, reason: null, releasedBy: null });
    bad(releaseAnswer, { packId: ID, releasedAt: T, early: true, reason: null, releasedBy: null, extra: 1 });
  });
});

describe("the monthly audience", () => {
  it("takes a real month and a reason", () => {
    ok(monthlySettingRequest, { liveFromMonth: "2027-01", reason: "Shadow run matched" });
    for (const h of [...HOSTILE, ...MARKUP, "2026-13", "2026-00", "2026-1", "2026-11-01", "202611", "2026-11\n"]) bad(monthlySettingRequest, { liveFromMonth: h, reason: "Shadow run matched" });
    bad(monthlySettingRequest, { liveFromMonth: "2027-01", reason: "four" });
    bad(monthlySettingRequest, { liveFromMonth: "2027-01" });
    bad(monthlySettingRequest, { liveFromMonth: "2027-01", reason: "Shadow run matched", extra: 1 });
  });
  it("answers strictly", () => {
    const setting = { id: ID, liveFromMonth: "2027-01", reason: "Shadow run matched", setAt: T, setBy: P };
    ok(monthlySettingAnswer, { current: setting, history: [setting], nextPackMonth: "2026-12", nextPackAudience: "SHADOW" });
    ok(monthlySettingAnswer, { current: null, history: [], nextPackMonth: "2026-12", nextPackAudience: "SHADOW" });
    bad(monthlySettingAnswer, { current: { ...setting, liveFromMonth: "2027-01-01" }, history: [], nextPackMonth: "2026-12", nextPackAudience: "SHADOW" });
    bad(monthlySettingAnswer, { current: null, history: [], nextPackMonth: "2026-12", nextPackAudience: "SOON" });
    bad(monthlySettingAnswer, { current: null, history: [], nextPackMonth: "2026-12", nextPackAudience: "LIVE", extra: 1 });
  });
});

describe("scorecards and queries", () => {
  it("search requests are strict", () => {
    ok(myScorecardsSearchRequest, {});
    ok(myScorecardsSearchRequest, { cursor: "abc" });
    bad(myScorecardsSearchRequest, { staffId: ID });
    ok(scorecardsSearchRequest, { packId: ID });
    bad(scorecardsSearchRequest, {});
    bad(scorecardsSearchRequest, { packId: ID, staffId: ID });
    for (const h of [...HOSTILE, ...MARKUP]) bad(scorecardsSearchRequest, { packId: h });
    ok(queriesSearchRequest, {});
    ok(queriesSearchRequest, { state: "OPEN" });
    bad(queriesSearchRequest, { state: "CLOSED" });
    bad(queriesSearchRequest, { state: "open" });
  });
  it("queries and answers are 5 to 500 clean characters", () => {
    for (const schema of [raiseQueryRequest, answerQueryRequest]) {
      ok(schema, { text: "Is this right" });
      ok(schema, { text: "x".repeat(500) });
      bad(schema, { text: "x".repeat(501) });
      bad(schema, { text: "four" });
      bad(schema, { text: "valid text", extra: 1 });
      bad(schema, {});
      for (const h of [undefined, null, "", " ", 0, "\u202e", "a\u0000b", [], {}, "\u200b", "    x    "]) bad(schema, { text: h });
    }
    expect(ok(raiseQueryRequest, { text: "  spaced   out   text " }).text).toBe("spaced out text");
  });
  it("answers strictly and never carries a patient field", () => {
    ok(scorecardAnswer, aScorecard);
    ok(scorecardAnswer, { ...aScorecard, queries: null, youCan: { raiseQuery: false } });
    ok(scorecardAnswer, { ...aScorecard, department: { shown: true, doctorCount: 3, values: [{ code: "doc_deaths", label: "Deaths", unit: "COUNT", value: 4, numerator: 4, denominator: null, doctorCount: 3 }] } });
    ok(scorecardsAnswer, { scorecards: [{ id: ID, packId: ID, month: "2026-11", doctor: P, departmentName: null, released: false, releaseAt: T, releasedAt: null, queryCount: 0 }], nextCursor: null });
    bad(scorecardAnswer, { ...aScorecard, values: [{ ...sv, category: "ACTIVITY" }] });
    bad(scorecardAnswer, { ...aScorecard, values: [{ ...sv, category: "SCORECARD", status: "NO_DATA", value: 3 }] });
    bad(scorecardAnswer, { ...aScorecard, patientName: "A" });
    bad(scorecardAnswer, { ...aScorecard, values: [{ ...sv, category: "SCORECARD", patientUhid: "x" }] });
    bad(scorecardAnswer, { ...aScorecard, department: { shown: true, values: [] } });
    bad(scorecardAnswer, { ...aScorecard, queries: [{ ...query, text: "x" }] });
    bad(scorecardAnswer, { ...aScorecard, queries: [{ ...query, raisedBy: { staffId: ID } }] });
    bad(departmentValue, { code: "doc_deaths", label: "Deaths", unit: "COUNT", value: 4, numerator: 4, denominator: null });
    for (const h of HOSTILE) bad(scorecardAnswer, h);
    const answered = { ...query, answer: { id: ID, text: "Checked: it is right", answeredAt: T, answeredBy: P } };
    ok(queryAnswer, answered);
    bad(queryAnswer, { ...answered, answer: { ...answered.answer, extra: 1 } });
    ok(queriesAnswer, { queries: [{ ...answered, scorecardId: ID, month: "2026-11", doctor: P, state: "ANSWERED" }], nextCursor: "c" });
    bad(queriesAnswer, { queries: [{ ...answered, scorecardId: ID, month: "2026-11", doctor: P, state: "DONE" }], nextCursor: null });
    bad(queriesAnswer, { queries: [{ ...answered, month: "2026-11", doctor: P, state: "OPEN" }], nextCursor: null });
  });
});
