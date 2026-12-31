// Synthetic data and a strict fake API for the governance screens' tests (slice 36). Every answer is parsed with the shared answer schema
// (shared/src/contracts/mis.js), so a fixture the contract would not send fails the test; every route the fake answers must be one of the header's exact paths,
// and a call to anything else fails the test.
import { expect } from "vitest";
import { DERIVED, DERIVED_CODES, MEASURES, MEASURE_CODES, RED_FLAG_SIGNALS } from "@his/shared/contracts/mis";
import { ownerOptionsAnswer, digestAnswer, digestSettingAnswer, digestsAnswer, nowAnswer, numbersAnswer, ruleVersion, rulesAnswer } from "@his/shared/contracts/mis";
import { kpisAnswer, kpiVersionsAnswer, monthlySettingAnswer, packAnswer, packsAnswer, proposalAnswer, queriesAnswer, queryAnswer, releaseAnswer, scorecardAnswer, scorecardsAnswer } from "@his/shared/contracts/mis";
import { KPI_BY_CODE } from "@his/shared/kpi-rules";
import { mockApi } from "../../test/render.jsx";

export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
export const person = (n, fullName) => ({ staffId: uuid(`5b${n}`), fullName });
export const ASHA = person("1", "Zq Asha Quality");
export const BHAVNA = person("2", "Zq Bhavna Quality");

export const roleOwner = (roleCode = "quality_team", roleName = "Quality team", holders = [ASHA, BHAVNA]) => ({ kind: "ROLE", roleCode, roleName, holders });
export const staffOwner = (p = ASHA) => ({ kind: "STAFF", staffId: p.staffId, fullName: p.fullName });

export const version = (code, over = {}) => ({
  id: uuid(`7${Object.keys(RED_FLAG_SIGNALS).indexOf(code)}1`),
  code,
  version: 1,
  threshold: RED_FLAG_SIGNALS[code].defaultThreshold,
  severity: RED_FLAG_SIGNALS[code].defaultSeverity,
  owner: roleOwner(RED_FLAG_SIGNALS[code].defaultOwnerRole, RED_FLAG_SIGNALS[code].defaultOwnerRole === "quality_team" ? "Quality team" : "Zq Other role", []),
  enabled: true,
  validFrom: "2026-12-01T00:00:00.000Z",
  reason: null,
  createdBy: null,
  ...over,
});
export const ruleRow = (code, over = {}) => {
  const s = RED_FLAG_SIGNALS[code];
  const current = over.current ?? version(code);
  return { code, label: s.label, module: s.module, thresholdUnit: s.thresholdUnit, min: s.min, max: s.max, defaultThreshold: s.defaultThreshold, linkKey: s.linkKey, current, history: [current], ...over };
};
export const RULES = [ruleRow("quality.review_overdue"), ruleRow("facilities.licence_expired")];

export const item = (over = {}) => ({
  ref: "IR-2627-000004",
  label: "Fall in Zq Ward A, action overdue",
  ownerStaffId: ASHA.staffId,
  ownerName: ASHA.fullName,
  since: "2026-12-20",
  linkKey: "incident",
  linkId: uuid("c01"),
  ...over,
});
export const flag = (code = "quality.incident_overdue", over = {}) => ({
  code,
  label: RED_FLAG_SIGNALS[code].label,
  severity: RED_FLAG_SIGNALS[code].defaultSeverity,
  count: 1,
  owner: roleOwner(),
  rule: { id: uuid("7f1"), version: 2, validFrom: "2026-12-20T05:00:00.000Z" },
  items: [item()],
  ...over,
});

export const numbers = (over = {}) => ({
  date: "2026-12-23",
  measures: MEASURE_CODES.map((code) => ({
    code,
    label: MEASURES[code].label,
    unit: MEASURES[code].unit,
    value: code === "opd.visits" ? 200 : code === "billing.collections" ? 12345600 : code === "ipd.beds_occupied" ? null : 5,
    averageTenths: MEASURES[code].unit === "PAISE" ? null : 145,
    averageWhole: MEASURES[code].unit === "PAISE" ? 10000000 : null,
  })),
  derived: DERIVED_CODES.map((code) => ({ code, label: DERIVED[code].label, tenthsPercent: code === "opd_to_inpatient" ? 125 : null, provisional: true, signed: false })),
  ...over,
});
export const restatement = (over = {}) => ({ date: "2026-12-19", code: "ipd.admissions", label: "Admissions", unit: "COUNT", frozenValue: 14, newValue: 15, foundOn: "2026-12-21", ...over });

export const digest = (over = {}) => ({
  id: uuid("d01"),
  date: "2026-12-24",
  audience: "LIVE",
  builtAt: "2026-12-24T03:30:00.000Z",
  late: false,
  numbers: numbers(),
  restatements: [],
  flags: [flag(), flag("quality.complaint_overdue", { severity: "MEDIUM", items: [item({ ref: "CMP-2627-000002", label: "Reply due 18 Dec, Zq Medicine", linkKey: "complaint", linkId: uuid("c02") })] })],
  ...over,
});
export const digestRow = (over = {}) => ({ id: uuid("d01"), date: "2026-12-24", audience: "LIVE", builtAt: "2026-12-24T03:30:00.000Z", late: false, flagCount: 2, highCount: 1, ...over });

export const setting = (over = {}) => ({ id: uuid("e01"), liveFrom: "2026-12-20", reason: "Two weeks of shadow done", setAt: "2026-12-19T06:00:00.000Z", setBy: person("3", "Zq Medical Superintendent"), ...over });

// ---- The monthly MIS (slice 37) ----
export const MS_PERSON = person("3", "Zq Medical Superintendent");
export const DOCTOR = person("4", "Zq Dr Doctor");
export const definition = (code = "opd_visits", over = {}) => ({
  id: uuid("a01"),
  code,
  version: 1,
  meaning: "The number of outpatient visits completed in the month.",
  numerator: null,
  denominator: null,
  exclusions: null,
  target: null,
  formulaVersion: KPI_BY_CODE[code].formulaVersion,
  reason: "Starting definition",
  proposedBy: ASHA,
  signedBy: MS_PERSON,
  signedAt: "2026-12-10T05:00:00.000Z",
  approvalId: uuid("a02"),
  ...over,
});
export const kpiRow = (code = "opd_visits", over = {}) => {
  const k = KPI_BY_CODE[code];
  return { code, label: k.label, category: k.category, unit: k.unit, direction: k.direction, formulaVersion: k.formulaVersion, formulaKind: k.formula.kind, source: k.source, targetRange: k.targetRange ?? null, status: "SIGNED", current: definition(code), pending: null, ...over };
};
export const packValue = (code = "opd_visits", over = {}) => {
  const k = KPI_BY_CODE[code];
  return { code, label: k.label, category: k.category, unit: k.unit, direction: k.direction, status: "SIGNED", value: 1234, numerator: null, denominator: null, definitionVersion: 1, target: null, previousValue: 1100, ...over };
};
const NO_NUMBER = { value: null, definitionVersion: null, previousValue: null };
export const PACK_VALUES = [
  packValue("opd_visits"),
  packValue("emergency_arrivals", { ...NO_NUMBER, status: "UNSIGNED" }),
  packValue("admissions", { ...NO_NUMBER, status: "NEEDS_RESIGNING", definitionVersion: 1 }),
  packValue("collections", { value: 98765400, previousValue: 90000000, target: 100000000 }),
  packValue("bed_occupancy", { value: 725, previousValue: null, target: 800 }),
  packValue("mortality_rate", { ...NO_NUMBER, status: "NO_DATA", definitionVersion: 1 }),
  packValue("clabsi_rate", { ...NO_NUMBER, status: "NO_SOURCE", definitionVersion: 1 }),
];
export const packRow = (over = {}) => ({ id: uuid("b01"), month: "2026-11", audience: "LIVE", builtAt: "2026-12-01T01:00:00.000Z", late: false, releaseAt: "2026-12-04T01:00:00.000Z", releasedAt: null, released: false, kpiCount: 32, noNumberCount: 5, ...over });
export const pack = (over = {}) => ({
  id: uuid("b01"),
  month: "2026-11",
  audience: "LIVE",
  builtAt: "2026-12-01T01:00:00.000Z",
  late: false,
  releaseAt: "2026-12-04T01:00:00.000Z",
  release: null,
  summary: { kpiCount: 32, noNumberCount: 5 },
  values: PACK_VALUES,
  youCan: { release: false },
  ...over,
});
export const scValue = (code = "doc_opd_consultations", over = {}) => {
  const k = KPI_BY_CODE[code];
  return { code, label: k.label, category: "SCORECARD", unit: k.unit, direction: k.direction, status: "SIGNED", value: 210, numerator: null, denominator: null, definitionVersion: 1, target: null, ...over };
};
export const scorecard = (over = {}) => ({
  id: uuid("c11"),
  packId: uuid("b01"),
  month: "2026-11",
  doctor: DOCTOR,
  departmentName: "Zq Medicine",
  builtAt: "2026-12-01T01:00:00.000Z",
  releaseAt: "2026-12-04T01:00:00.000Z",
  releasedAt: null,
  released: false,
  values: [scValue(), scValue("doc_feedback_score", { status: "NO_DATA", value: null, definitionVersion: 1 }), scValue("doc_deaths", { status: "UNSIGNED", value: null, definitionVersion: null })],
  department: { shown: false, doctorCount: 2, values: [] },
  queries: [],
  youCan: { raiseQuery: true },
  ...over,
});
export const scorecardRow = (over = {}) => ({ id: uuid("c11"), packId: uuid("b01"), month: "2026-11", doctor: DOCTOR, departmentName: "Zq Medicine", released: false, releaseAt: "2026-12-04T01:00:00.000Z", releasedAt: null, queryCount: 0, ...over });
export const query = (over = {}) => ({ id: uuid("d11"), text: "The OPD count looks low for my clinic days.", raisedAt: "2026-12-02T05:00:00.000Z", raisedBy: DOCTOR, answer: null, ...over });
export const queryRow = (over = {}) => ({ ...query(), scorecardId: uuid("c11"), month: "2026-11", doctor: DOCTOR, state: "OPEN", ...over });
export const monthlySetting = (over = {}) => ({ id: uuid("e11"), liveFromMonth: "2026-11", reason: "Shadow month checked", setAt: "2026-12-01T05:00:00.000Z", setBy: MS_PERSON, ...over });

const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
export const answers = {
  ownerOptions: (over = {}) =>
    ok(ownerOptionsAnswer, {
      roles: [{ code: "billing_head", name: "Billing head" }, { code: "quality_team", name: "Quality team" }, { code: "hr_manager", name: "HR manager" }],
      staff: [{ id: uuid("5b2"), name: "Zq Bhavna Quality", staffNumber: "EMP-2002", designation: "Quality officer" }, { id: uuid("5b9"), name: "Zq Chetan Billing", staffNumber: "EMP-2009", designation: "Accountant" }],
      ...over,
    }),
  rules: (rules = RULES, manage = false) => ok(rulesAnswer, { rules, youCan: { manage } }),
  version: (v) => ok(ruleVersion, v, 201),
  now: (flags = [], over = {}) => ok(nowAnswer, { checkedAt: "2026-12-24T05:12:00.000Z", today: "2026-12-24", flags, ...over }),
  digests: (digests = [], nextCursor = null) => ok(digestsAnswer, { digests, nextCursor }),
  digest: (d = digest()) => ok(digestAnswer, d),
  setting: (over = {}) => ok(digestSettingAnswer, { current: null, history: [], audienceToday: "SHADOW", ...over }),
  settingSaved: (over = {}) => ok(digestSettingAnswer, { current: setting(), history: [setting()], audienceToday: "SHADOW", ...over }, 201),
  kpis: (kpis = [kpiRow()], youCan = { propose: false, sign: false }) => ok(kpisAnswer, { kpis, youCan }),
  kpiVersions: (kpi = kpiRow(), versions = [definition(kpi.code)]) => ok(kpiVersionsAnswer, { kpi, versions }),
  proposed: (code = "opd_visits") => ok(proposalAnswer, { approvalId: uuid("a09"), code, formulaVersion: 1 }, 201),
  packs: (packs = [packRow()], nextCursor = null) => ok(packsAnswer, { packs, nextCursor }),
  pack: (p = pack()) => ok(packAnswer, p),
  released: (over = {}) => ok(releaseAnswer, { packId: uuid("b01"), releasedAt: "2026-12-24T06:00:00.000Z", early: true, reason: "Doctors had their window", releasedBy: MS_PERSON, ...over }, 201),
  monthlySetting: (over = {}) => ok(monthlySettingAnswer, { current: null, history: [], nextPackMonth: "2026-12", nextPackAudience: "SHADOW", ...over }),
  monthlySettingSaved: (over = {}) => ok(monthlySettingAnswer, { current: monthlySetting(), history: [monthlySetting()], nextPackMonth: "2026-12", nextPackAudience: "LIVE", ...over }, 201),
  scorecards: (scorecards = [scorecardRow()], nextCursor = null) => ok(scorecardsAnswer, { scorecards, nextCursor }),
  scorecard: (sc = scorecard()) => ok(scorecardAnswer, sc),
  queryRaised: (q = query()) => ok(queryAnswer, q, 201),
  queries: (queries = [queryRow()], nextCursor = null) => ok(queriesAnswer, { queries, nextCursor }),
  numbers: (over = {}) =>
    ok(numbersAnswer, {
      from: "2026-12-22",
      to: "2026-12-23",
      measures: MEASURE_CODES.map((code) => ({ code, label: MEASURES[code].label, unit: MEASURES[code].unit })),
      days: ["2026-12-22", "2026-12-23"].map((date) => ({
        date,
        frozen: true,
        values: MEASURE_CODES.map((code) => ({ code, value: code === "billing.collections" ? 12345600 : code === "ipd.beds_occupied" ? null : 14, restated: null })),
        derived: DERIVED_CODES.map((code) => ({ code, label: DERIVED[code].label, tenthsPercent: code === "opd_to_inpatient" ? 125 : null })),
      })),
      restatements: [],
      ...over,
    }),
};
export const problem = (status, code, title = "Refused", extra = {}) => ({ status, body: { code, title, ...extra } });

const ID = "[0-9a-f-]{36}";
const KNOWN = [
  /^GET \/auth\/me$/,
  /^GET \/alerts\/mine\/count$/,
  /^GET \/mis\/red-flags\/rules$/,
  new RegExp(`^POST /mis/red-flags/rules/[a-z_.]+/versions$`),
  /^GET \/mis\/red-flags\/owner-options$/,
  /^POST \/mis\/red-flags\/now$/,
  /^POST \/mis\/digests\/search$/,
  new RegExp(`^GET /mis/digests/${ID}$`),
  /^(GET|POST) \/mis\/digest-setting$/,
  /^POST \/mis\/numbers\/search$/,
  /^POST \/auth\/reauth$/,
  // The monthly MIS (slice 37).
  /^GET \/mis\/kpis$/,
  /^GET \/mis\/kpis\/[a-z0-9_]+\/versions$/,
  /^POST \/mis\/kpis\/[a-z0-9_]+\/proposals$/,
  /^POST \/mis\/monthly\/packs\/search$/,
  new RegExp(`^GET /mis/monthly/packs/${ID}$`),
  new RegExp(`^POST /mis/monthly/packs/${ID}/release$`),
  /^(GET|POST) \/mis\/monthly\/setting$/,
  /^POST \/mis\/scorecards\/mine\/search$/,
  /^POST \/mis\/scorecards\/search$/,
  new RegExp(`^GET /mis/scorecards/${ID}$`),
  new RegExp(`^POST /mis/scorecards/${ID}/queries$`),
  /^POST \/mis\/scorecard-queries\/search$/,
  new RegExp(`^POST /mis/scorecard-queries/${ID}/answer$`),
  /^GET \/approvals\/[0-9a-f-]{36}$/,
];
export const isKnownRoute = (key) => KNOWN.some((re) => re.test(key));

export function strictApi(routes) {
  for (const key of Object.keys(routes)) expect(isKnownRoute(key), `${key} is not a route of the contract header`).toBe(true);
  const api = mockApi(routes);
  return {
    ...api,
    check: () => {
      for (const c of api.calls) if (c.path !== "/auth/csrf") expect(isKnownRoute(`${c.method} ${c.path}`), `unexpected call ${c.method} ${c.path}`).toBe(true);
    },
  };
}
