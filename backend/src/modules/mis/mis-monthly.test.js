// The monthly MIS (slice 37): the KPI dictionary and its signing through the approvals engine, building the pack (numbers only for a signed KPI, scorecards, department figures from 3 doctors, alerts), who sees what
// (shadow, live before and after release, a doctor's own scorecard, a head of department's department), Release now and the release job, queries and answers, the audience setting, the two jobs and the digest's
// derived figures. The app is built with fake monthly measures of our own, so the other builders' data cannot change these answers. Synthetic data; months are in the past, each its own.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOB_NAMES } from "@his/shared/census-rules";
import {
  answerQueryRequest,
  kpiVersionsAnswer,
  kpisAnswer,
  monthlySettingAnswer,
  packAnswer,
  packsAnswer,
  proposalAnswer,
  queriesAnswer,
  queryAnswer,
  raiseQueryRequest,
  releaseAnswer,
  scorecardAnswer,
  scorecardsAnswer,
} from "@his/shared/contracts/mis";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { monthlyAudienceProblem, previousMonth } from "@his/shared/kpi-rules";
import { PROBLEM } from "@his/shared/problems";
import { cancelAlerts, createAlertsModule, raiseAlert } from "#platform/alerts/index.js";
import { createApprovals } from "#platform/approvals/index.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { runJob } from "#platform/jobs/index.js";
import { createDepartment, createTestContext, loginAs, ownerClient, ownerExec, probeModule } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { buildMonthlyRegistry } from "./registry.js";
import { createMisModule } from "./index.js";
import { buildDigest } from "./features/digest/digest.service.js";
import { buildPack } from "./features/monthly/pack.build.js";
import { releaseDuePacks } from "./features/monthly/monthly.service.js";
import * as monthlyRepo from "./features/monthly/monthly.repo.js";

const MIS = "/api/v1/mis";
const APPROVALS = "/api/v1/approvals";
const key = () => ({ "Idempotency-Key": randomUUID() });
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
const quiet = pino({ level: "silent" });
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;

// ---- Fake measures
const staff = {}; // name -> staffId, filled in beforeAll
const state = { opdVisits: 5, admissionsFromOpd: 1 };
const daily = [
  { code: "opd.visits", count: async () => state.opdVisits },
  { code: "ipd.admissions_from_opd", count: async () => state.admissionsFromOpd },
  { code: "ipd.beds_occupied", count: async () => null },
  { code: "billing.collections", count: async () => 0 },
];
const by = (entries) => async () => new Map(entries.filter(([, v]) => v > 0));
const monthly = [
  { code: "opd.consultations", hospital: async () => 65, byDoctor: by([["a1", 10], ["a2", 20], ["a3", 30], ["b1", 5]]) },
  { code: "ip.admissions", hospital: async () => 3, byDoctor: by([["a1", 2], ["a2", 1]]) },
  { code: "ip.stays_ended", hospital: async () => 4, byDoctor: by([["a1", 2], ["a2", 2]]) },
  { code: "ip.stay_days_tenths", hospital: async () => 80, byDoctor: by([["a1", 30], ["a2", 50]]) },
  { code: "qa.feedback_answers", hospital: async () => 10, byDoctor: by([["a1", 6], ["a2", 4]]) },
  { code: "qa.feedback_score_sum", hospital: async () => 44, byDoctor: by([["a1", 27], ["a2", 17]]) },
  { code: "qa.complaints_linked", hospital: async () => 0, byDoctor: by([]) },
  { code: "ot.cases_closed", hospital: async () => 0, byDoctor: by([]) },
];
// The by-doctor fakes are keyed by name; swap in the staff ids once they exist.
const withIds = () =>
  monthly.map((m) => (m.byDoctor ? { ...m, byDoctor: async (...args) => new Map([...(await m.byDoctor(...args))].map(([name, v]) => [staff[name], v])) } : m));

// ---- The app
const approvals = createApprovals();
let mis;
let ctx;
let ms;
let quality;
let president;
let hodA; // head of department A
let hodB;
let plain;
const docs = {}; // a1 a2 a3 (department A), b1 (department B): { user, browser, staffId }
let deptA;
let deptB;
let dayN = 0;
const futureDate = () => addDays(hospitalDate(new Date()), 700 + (dayN += 1));
const fresh = (who) => who.browser.login(who.user.username, who.user.password);
const sys = (fn) => withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, fn);
const build = (month, now = new Date()) => buildPack({ db: ctx.prisma, runTx: sys, monthly: mis.registries.monthly, measures: mis.registries.measures, month, now, logger: quiet });
const idOf = async (month) => (await rows("SELECT id::text AS id FROM mis_monthly_pack WHERE month = $1", [month]))[0].id;
const cardOf = async (month, who) => (await rows("SELECT c.id::text AS id FROM mis_scorecard c JOIN mis_monthly_pack p ON p.id = c.pack_id WHERE p.month = $1 AND c.staff_id = $2::uuid", [month, who.staffId]))[0]?.id;

const MEANING = "How many patients were seen in the outpatient department in the month";
/** The quality team proposes a definition of `code` and the medical superintendent signs it. Returns the proposal answer. */
async function sign(code, over = {}) {
  const res = await quality.browser.post(`${MIS}/kpis/${code}/proposals`, { meaning: MEANING, reason: "First definition for the monthly MIS", ...over }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  await fresh(ms);
  const detail = await ms.browser.get(`${APPROVALS}/${res.body.approvalId}`);
  const ok = await ms.browser.post(`${APPROVALS}/${res.body.approvalId}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  return res.body;
}

beforeAll(async () => {
  mis = createMisModule({ measures: daily, monthly: [], approvals }); // the first build below is with no monthly definitions at all (its KPIs have no data)
  ctx = await createTestContext({
    config: { ACCESS_TOKEN_TTL_SEC: 9 * 24 * 3600, SESSION_IDLE_SEC: 9 * 24 * 3600, SESSION_MAX_SEC: 9 * 24 * 3600 },
    modules: [mis, createAlertsModule(), probeModule, approvals.module()],
  });
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  quality = await loginAs(ctx, { roles: ["quality_team"] });
  president = await loginAs(ctx, { roles: ["president"] });
  plain = await loginAs(ctx, { roles: [] });
  deptA = await createDepartment(ctx.prisma);
  deptB = await createDepartment(ctx.prisma);
  hodA = await loginAs(ctx, { roles: ["head_of_department"], departmentId: deptA.id });
  hodB = await loginAs(ctx, { roles: ["head_of_department"], departmentId: deptB.id });
  for (const [name, dept] of [["a1", deptA], ["a2", deptA], ["a3", deptA], ["b1", deptB]]) docs[name] = await loginAs(ctx, { roles: ["doctor"], departmentId: dept.id });
  for (const who of [ms, quality, president, plain, hodA, hodB, ...Object.values(docs)]) who.staffId = await staffIdOf(who.user.id);
  for (const [name, who] of Object.entries(docs)) staff[name] = who.staffId;
}, 300_000);
afterAll(async () => {
  await ctx?.close();
});

describe("registration at start", () => {
  it("refuses a code that is not in the catalogue, a duplicate and a definition with no function", () => {
    expect(() => buildMonthlyRegistry([{ code: "made.up", hospital: async () => 1 }])).toThrow(/not in the catalogue/);
    const one = { code: "ip.stays_ended", hospital: async () => 1 };
    expect(() => buildMonthlyRegistry([one, one])).toThrow(/twice/);
    expect(() => buildMonthlyRegistry([{ code: "ip.stays_ended" }])).toThrow(/hospital/);
    expect(() => buildMonthlyRegistry([{ code: "ip.stays_ended", hospital: async () => 1, byDoctor: 5 }])).toThrow(/byDoctor/);
    expect(() => createMisModule({ monthly: [{ code: "alerts.critical_raised", hospital: async () => 1 }] })).toThrow(/twice/); // the alert counts are the module's own
  });
  it("the module's own alert counts are registered, and the rest are listed as missing", () => {
    expect(mis.registered.monthly).toEqual(expect.arrayContaining(["alerts.critical_raised", "alerts.critical_on_time"]));
    expect(mis.missing.monthly).toContain("ip.stays_ended");
  });
});

describe("the KPI dictionary", () => {
  it("lists every KPI for the readers, with the unsigned status, and refuses anyone else", async () => {
    for (const who of [ms, quality, president, hodA]) {
      const res = await who.browser.get(`${MIS}/kpis`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = kpisAnswer.parse(res.body);
      expect(body.kpis).toHaveLength(42);
      expect(body.kpis.find((k) => k.code === "clabsi_rate").formulaKind).toBe("NO_SOURCE");
      expect(body.youCan).toEqual({ propose: who === quality, sign: who === ms });
    }
    expect((await plain.browser.get(`${MIS}/kpis`)).status).toBe(403);
    expect((await docs.a1.browser.get(`${MIS}/kpis`)).status).toBe(403);
  });

  it("the quality team proposes, the formula version is the catalogue's, and the request waits for the medical superintendent", async () => {
    const res = await quality.browser.post(`${MIS}/kpis/new_patients/proposals`, { meaning: MEANING, reason: "First definition for the monthly MIS", target: null }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(proposalAnswer.parse(res.body)).toMatchObject({ code: "new_patients", formulaVersion: 1 });
    const list = kpisAnswer.parse((await ms.browser.get(`${MIS}/kpis`)).body);
    const k = list.kpis.find((x) => x.code === "new_patients");
    expect(k.status).toBe("UNSIGNED");
    expect(k.pending).toMatchObject({ approvalId: res.body.approvalId, proposedBy: { staffId: quality.staffId } });
    const inbox = await ms.browser.get(`${APPROVALS}/inbox`);
    expect(inbox.status).toBe(200);
    expect(JSON.stringify(inbox.body)).toContain(res.body.approvalId);
  });

  it("refuses: a second proposal while one waits, an unknown KPI, a client's formula version, a target out of range, other roles", async () => {
    const body = { meaning: MEANING, reason: "A second try at the same time" };
    const pending = await quality.browser.post(`${MIS}/kpis/new_patients/proposals`, body, key());
    expect([pending.status, pending.body.code]).toEqual([409, PROBLEM.KPI_PROPOSAL_PENDING]);
    const unknown = await quality.browser.post(`${MIS}/kpis/no_such_kpi/proposals`, body, key());
    expect([unknown.status, unknown.body.code]).toEqual([404, PROBLEM.KPI_UNKNOWN]);
    expect((await quality.browser.post(`${MIS}/kpis/opd_visits/proposals`, { ...body, formulaVersion: 9 }, key())).status).toBe(422); // strict: the client never sets it
    const range = await quality.browser.post(`${MIS}/kpis/opd_to_inpatient/proposals`, { ...body, target: 5000 }, key());
    expect([range.status, range.body.code, range.body.min, range.body.max, range.body.unit]).toEqual([422, PROBLEM.KPI_TARGET_OUT_OF_RANGE, 0, 1000, "PERCENT_TENTHS"]);
    const noRange = await quality.browser.post(`${MIS}/kpis/opd_visits/proposals`, { ...body, target: 5 }, key());
    expect([noRange.status, noRange.body.code]).toEqual([422, PROBLEM.KPI_TARGET_OUT_OF_RANGE]); // a KPI with no range takes no target
    for (const who of [ms, president, plain, docs.a1]) expect((await who.browser.post(`${MIS}/kpis/opd_visits/proposals`, body, key())).status).toBe(403);
    expect((await quality.browser.post(`${MIS}/kpis/opd_visits/proposals`, body)).status).toBe(400); // a key is required
  });

  it("the proposer cannot sign; the medical superintendent signs with a recent login and the next version is written", async () => {
    const res = await quality.browser.post(`${MIS}/kpis/opd_visits/proposals`, { meaning: MEANING, reason: "First definition for the monthly MIS", target: null }, key());
    expect(res.status).toBe(201);
    const detail = await ms.browser.get(`${APPROVALS}/${res.body.approvalId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.request.kind).toBe("mis.kpi_definition");
    expect(detail.body.request.detail.proposed.meaning).toBe(MEANING);
    expect(detail.body.request.detail.current).toBeNull();
    const own = await quality.browser.post(`${APPROVALS}/${res.body.approvalId}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
    expect(own.status).toBe(403);
    await fresh(ms);
    const ok = await ms.browser.post(`${APPROVALS}/${res.body.approvalId}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const versions = kpiVersionsAnswer.parse((await quality.browser.get(`${MIS}/kpis/opd_visits/versions`)).body);
    expect(versions.versions).toHaveLength(1);
    expect(versions.versions[0]).toMatchObject({ version: 1, formulaVersion: 1, meaning: MEANING, proposedBy: { staffId: quality.staffId }, signedBy: { staffId: ms.staffId }, approvalId: res.body.approvalId });
    expect(versions.kpi.status).toBe("SIGNED");
    expect(versions.kpi.pending).toBeNull();
  });

  it("a repeat of the signed text is refused as unchanged; a change is proposed, rejected, and leaves the dictionary as it was", async () => {
    const same = await quality.browser.post(`${MIS}/kpis/opd_visits/proposals`, { meaning: MEANING, reason: "The same text once more" }, key());
    expect([same.status, same.body.code]).toEqual([422, PROBLEM.KPI_DEFINITION_UNCHANGED]);
    const next = await quality.browser.post(`${MIS}/kpis/opd_visits/proposals`, { meaning: `${MEANING}, excluding review visits`, reason: "Review visits are not new work" }, key());
    expect(next.status).toBe(201);
    const detail = await ms.browser.get(`${APPROVALS}/${next.body.approvalId}`);
    expect(detail.body.request.detail.current.version).toBe(1);
    await fresh(ms);
    const rej = await ms.browser.post(`${APPROVALS}/${next.body.approvalId}/reject`, { note: "Keep review visits" });
    expect(rej.status, JSON.stringify(rej.body)).toBe(200);
    const versions = kpiVersionsAnswer.parse((await ms.browser.get(`${MIS}/kpis/opd_visits/versions`)).body);
    expect(versions.versions).toHaveLength(1);
    expect(versions.kpi.pending).toBeNull();
  });

  it("a second signature is version 2; a NO_SOURCE KPI can be defined and shows that status", async () => {
    await sign("opd_visits", { meaning: `${MEANING}, counting completed visits only` });
    const v = kpiVersionsAnswer.parse((await ms.browser.get(`${MIS}/kpis/opd_visits/versions`)).body);
    expect(v.versions.map((x) => x.version)).toEqual([2, 1]);
    await sign("clabsi_rate", { meaning: "Central line infections per 1000 device-days, once the hospital records them" });
    const list = kpisAnswer.parse((await ms.browser.get(`${MIS}/kpis`)).body);
    expect(list.kpis.find((k) => k.code === "clabsi_rate").status).toBe("NO_SOURCE");
    expect((await ms.browser.get(`${MIS}/kpis/no_such_kpi/versions`)).body.code).toBe(PROBLEM.KPI_UNKNOWN);
    expect((await ms.browser.get(`${MIS}/kpis/NOT-A-CODE/versions`)).status).toBe(422);
  });

  it("a target inside the range is kept with the version", async () => {
    await sign("opd_to_inpatient", { meaning: "Admissions from OPD divided by OPD visits, over the month", target: 80 });
    const v = kpiVersionsAnswer.parse((await ms.browser.get(`${MIS}/kpis/opd_to_inpatient/versions`)).body);
    expect(v.versions[0].target).toBe(80);
  });
});

describe("the digest's derived figures (MM17)", () => {
  it("a digest built while the KPI is signed shows the figure; one built before shows 'not signed'; an old one stays readable", async () => {
    const asOf = async (date) => {
      const out = await buildDigest({ db: ctx.prisma, runTx: sys, signals: mis.registries.signals, measures: mis.registries.measures, date, now: new Date(startOfHospitalDay(date).getTime() + 9 * 3600_000), logger: quiet });
      expect(out.built).toBe(true);
      const id = (await rows("SELECT id::text AS id FROM mis_digest WHERE date = $1::date", [date]))[0].id;
      return (await ms.browser.get(`${MIS}/digests/${id}`)).body.numbers.derived;
    };
    // opd_to_inpatient is signed (above), emergency_conversion and bed_occupancy are not.
    const signedNow = await asOf(futureDate());
    expect(signedNow.find((d) => d.code === "opd_to_inpatient")).toMatchObject({ tenthsPercent: 200, signed: true, provisional: false });
    expect(signedNow.find((d) => d.code === "emergency_conversion")).toMatchObject({ tenthsPercent: null, signed: false });
    expect(signedNow.find((d) => d.code === "bed_occupancy")).toMatchObject({ tenthsPercent: null, signed: false });
    // A digest of the old kind (no `derived` stored) shows what it always showed.
    const date = futureDate();
    await ownerExec(
      "INSERT INTO mis_digest (date, built_at, audience, late, numbers, restatements) VALUES ($1::date, now(), 'SHADOW', false, $2::jsonb, '[]')",
      [date, JSON.stringify([{ code: "opd.visits", value: 10, averageTenths: null, averageWhole: null }, { code: "ipd.admissions_from_opd", value: 5, averageTenths: null, averageWhole: null }])],
    );
    const id = (await rows("SELECT id::text AS id FROM mis_digest WHERE date = $1::date", [date]))[0].id;
    const legacy = (await ms.browser.get(`${MIS}/digests/${id}`)).body.numbers.derived;
    expect(legacy.find((d) => d.code === "opd_to_inpatient")).toMatchObject({ tenthsPercent: 500, provisional: true, signed: false });
  });
});

describe("building a pack with no signed definition of most KPIs", () => {
  const MONTH = "2019-05";
  it("builds once, as the SHADOW pack the audience gives, and writes a number only where a definition is signed", async () => {
    const out = await build(MONTH);
    expect(out).toMatchObject({ built: true, audience: "SHADOW", late: true, scorecards: 0 });
    expect((await build(MONTH)).existed).toBe(true); // a second build changes nothing
    const id = await idOf(MONTH);
    const stored = await rows("SELECT kpi_code, status, value, numerator, denominator FROM mis_monthly_value WHERE pack_id = $1::uuid", [id]);
    expect(stored).toHaveLength(32);
    const by = Object.fromEntries(stored.map((r) => [r.kpi_code, r]));
    expect(by.opd_visits).toMatchObject({ status: "SIGNED", value: "155" }); // 31 days of 5, frozen by the build itself
    expect(by.new_patients.status).toBe("UNSIGNED"); // its proposal was never signed: no number, not even a numerator
    expect(by.new_patients.value).toBeNull();
    expect(by.clabsi_rate.status).toBe("NO_SOURCE");
    expect(by.opd_to_inpatient).toMatchObject({ status: "SIGNED", value: "200", numerator: "31", denominator: "155" });
    expect(by.avg_length_of_stay.status).toBe("UNSIGNED");
    for (const r of stored) if (r.status !== "SIGNED") expect([r.value, r.numerator, r.denominator]).toEqual([null, null, null]);
    expect((await rows("SELECT count(*)::int AS n FROM mis_daily_value WHERE date BETWEEN '2019-05-01' AND '2019-05-31'"))[0].n).toBe(31 * daily.length);
  });

  it("the medical superintendent is told of the build (shadow), no doctor is, and nobody else can see the pack", async () => {
    const id = await idOf(MONTH);
    const alerts = await rows("SELECT a.kind, a.title, ar.staff_id::text AS staff FROM alert a JOIN alert_recipient ar ON ar.alert_id = a.id WHERE a.source_id = $1::uuid", [id]);
    // Every medical superintendent is told, those other test files made on this database too: look at the people this file made.
    expect(alerts.every((a) => a.kind === "mis.monthly_built"), JSON.stringify(alerts)).toBe(true);
    const toMs = alerts.filter((a) => a.staff === ms.staffId);
    expect(toMs).toHaveLength(1);
    expect(toMs[0].title).toContain("May 2019");
    const others = new Set([...Object.values(staff), quality.staffId, president.staffId, hodA.staffId, hodB.staffId, plain.staffId]);
    expect(alerts.filter((a) => others.has(a.staff))).toEqual([]);
    const asMs = await ms.browser.get(`${MIS}/monthly/packs/${id}`);
    expect(asMs.status, JSON.stringify(asMs.body)).toBe(200);
    const pack = packAnswer.parse(asMs.body);
    expect(pack).toMatchObject({ month: MONTH, audience: "SHADOW", late: true, release: null, youCan: { release: false } });
    expect(pack.summary.kpiCount).toBe(32);
    expect(pack.summary.noNumberCount).toBeGreaterThan(20);
    expect(pack.values.find((v) => v.code === "opd_visits")).toMatchObject({ status: "SIGNED", value: 155, definitionVersion: 2, target: null });
    expect(pack.values.find((v) => v.code === "opd_to_inpatient")).toMatchObject({ target: 80 });
    for (const who of [plain, docs.a1]) expect((await who.browser.get(`${MIS}/monthly/packs/${id}`)).status).toBe(403);
    for (const who of [quality, president, hodA]) expect((await who.browser.get(`${MIS}/monthly/packs/${id}`)).body.code).toBe("not_found");
    const list = packsAnswer.parse((await ms.browser.post(`${MIS}/monthly/packs/search`, {})).body);
    expect(list.packs.find((p) => p.month === MONTH)).toMatchObject({ audience: "SHADOW", released: false, kpiCount: 32 });
    for (const who of [quality, president, hodA]) expect((await who.browser.post(`${MIS}/monthly/packs/search`, {})).body.packs.find((p) => p.month === MONTH)).toBeUndefined();
    expect((await plain.browser.post(`${MIS}/monthly/packs/search`, {})).status).toBe(403);
  });

  it("Release now is refused on a shadow pack", async () => {
    const id = await idOf(MONTH);
    await fresh(ms);
    const res = await ms.browser.post(`${MIS}/monthly/packs/${id}/release`, { reason: "The window is not needed" }, key());
    expect([res.status, res.body.code]).toEqual([409, PROBLEM.MONTHLY_PACK_SHADOW]);
  });
});

describe("the audience setting", () => {
  it("shows the next pack's audience; refuses a month in the past; sets this month or later with a recent login", async () => {
    const now = new Date();
    const thisMonth = hospitalDate(now).slice(0, 7);
    const get = monthlySettingAnswer.parse((await ms.browser.get(`${MIS}/monthly/setting`)).body);
    expect(get).toMatchObject({ current: null, nextPackMonth: thisMonth, nextPackAudience: "SHADOW" });
    await fresh(ms);
    const past = await ms.browser.post(`${MIS}/monthly/setting`, { liveFromMonth: previousMonth(thisMonth), reason: "Start with the live pack" }, key());
    expect([past.status, past.body.code, past.body.reason]).toEqual([422, PROBLEM.MONTHLY_AUDIENCE_MONTH_NOT_ALLOWED, "IN_THE_PAST"]);
    expect(monthlyAudienceProblem("nope", thisMonth)).toBe("INVALID");
    expect((await ms.browser.post(`${MIS}/monthly/setting`, { liveFromMonth: "2026-13", reason: "Start with the live pack" }, key())).status).toBe(422);
    const ok = await ms.browser.post(`${MIS}/monthly/setting`, { liveFromMonth: thisMonth, reason: "Start with the live pack" }, key());
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const body = monthlySettingAnswer.parse(ok.body);
    expect(body.current).toMatchObject({ liveFromMonth: thisMonth, setBy: { staffId: ms.staffId } });
    expect(body.nextPackAudience).toBe("LIVE");
    expect(body.history).toHaveLength(1);
    for (const who of [quality, president, plain]) expect((await who.browser.get(`${MIS}/monthly/setting`)).status).toBe(403);
    expect((await quality.browser.post(`${MIS}/monthly/setting`, { liveFromMonth: thisMonth, reason: "Start with the live pack" }, key())).status).toBe(403);
    expect((await ms.browser.post(`${MIS}/monthly/setting`, { liveFromMonth: thisMonth, reason: "Start with the live pack" })).status).toBe(400); // a key is required
  });

  it("a stale confirmation of who it is is refused", async () => {
    ctx.clock.advance(20 * 60_000);
    try {
      const res = await ms.browser.post(`${MIS}/monthly/setting`, { liveFromMonth: hospitalDate(new Date()).slice(0, 7), reason: "Start with the live pack" }, key());
      expect([res.status, res.body.code]).toEqual([403, PROBLEM.REAUTH_REQUIRED]);
    } finally {
      ctx.clock.advance(-20 * 60_000);
    }
  });
});

describe("a LIVE pack with scorecards", () => {
  const MONTH = "2019-06";
  let packId;
  let built;
  beforeAll(async () => {
    // The system user (the demo seed's way) makes the audience LIVE from an old month; then the doctors' measures are registered and more KPIs signed.
    const [ms0] = await rows("SELECT id::text AS id FROM staff WHERE id = $1::uuid", [ms.staffId]);
    await sys((tx) => monthlyRepo.insertSetting(tx, { liveFromMonth: "2019-06", reason: "Backdated live month for the tests", setAt: new Date(), setById: ms0.id }));
    mis = createMisModule({ measures: daily, monthly: withIds(), approvals: createApprovals() });
    for (const code of ["doc_opd_consultations", "doc_admissions", "doc_stays_ended", "doc_avg_length_of_stay", "doc_feedback_score"]) await sign(code, { meaning: "The doctor's own figure for the month, as counted by the system" });
    built = await build(MONTH);
    packId = await idOf(MONTH);
  }, 120_000);

  it("is LIVE, with a scorecard for each doctor who has activity, and alerts only to doctors with a login", async () => {
    expect(built).toMatchObject({ built: true, audience: "LIVE", scorecards: 4 });
    const alerts = await rows("SELECT a.kind, ar.staff_id::text AS staff FROM alert a JOIN alert_recipient ar ON ar.alert_id = a.id WHERE a.kind IN ('mis.scorecard_ready', 'mis.monthly_built') AND a.created_at > now() - interval '5 minutes' AND a.title LIKE '%June 2019%'");
    const builtTo = alerts.filter((a) => a.kind === "mis.monthly_built").map((a) => a.staff); // every medical superintendent, other files' too
    expect(builtTo.filter((s) => s === ms.staffId)).toHaveLength(1);
    expect(builtTo.filter((s) => Object.values(staff).includes(s))).toEqual([]);
    expect(alerts.filter((a) => a.kind === "mis.scorecard_ready").map((a) => a.staff).sort()).toEqual(Object.values(staff).sort());
    expect((await rows("SELECT count(*)::int AS n FROM mis_scorecard WHERE pack_id = $1::uuid", [packId]))[0].n).toBe(4);
  });

  it("a doctor sees their own scorecard from the build, with the department figure of a department of 3, and nobody else's", async () => {
    const a1 = await cardOf(MONTH, docs.a1);
    const res = await docs.a1.browser.get(`${MIS}/scorecards/${a1}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const card = scorecardAnswer.parse(res.body);
    const v = (code) => card.values.find((x) => x.code === code);
    expect(v("doc_opd_consultations")).toMatchObject({ status: "SIGNED", value: 10 });
    expect(v("doc_admissions")).toMatchObject({ status: "SIGNED", value: 2 });
    expect(v("doc_avg_length_of_stay")).toMatchObject({ status: "SIGNED", value: 15, numerator: 30, denominator: 2 }); // 30 tenths of a day over 2 stays: 15 tenths (1.5 days)
    expect(v("doc_feedback_score")).toMatchObject({ status: "SIGNED", value: 45 });
    expect(v("doc_deaths")).toMatchObject({ status: "UNSIGNED", value: null, numerator: null }); // not signed: no number at all
    expect(card).toMatchObject({ released: false, queries: [], youCan: { raiseQuery: true }, department: { shown: true, doctorCount: 3 } });
    expect(card.department.values.find((d) => d.code === "doc_opd_consultations")).toMatchObject({ value: 60, doctorCount: 3 });
    expect(card.department.values.find((d) => d.code === "doc_deaths")).toBeUndefined();
    const a2 = await cardOf(MONTH, docs.a2);
    expect((await docs.a1.browser.get(`${MIS}/scorecards/${a2}`)).body.code).toBe("not_found");
    expect((await docs.a1.browser.get(`${MIS}/scorecards/${randomUUID()}`)).body.code).toBe("not_found");
    expect(JSON.stringify((await docs.a2.browser.get(`${MIS}/scorecards/${a2}`)).body)).not.toContain(docs.a1.staffId);
  });

  it("a doctor in a department of one sees no department figure; a doctor whose feedback is under 5 answers has none", async () => {
    const b1 = scorecardAnswer.parse((await docs.b1.browser.get(`${MIS}/scorecards/${await cardOf(MONTH, docs.b1)}`)).body);
    expect(b1.department).toEqual({ shown: false, doctorCount: 1, values: [] });
    const a2 = scorecardAnswer.parse((await docs.a2.browser.get(`${MIS}/scorecards/${await cardOf(MONTH, docs.a2)}`)).body);
    expect(a2.values.find((x) => x.code === "doc_feedback_score")).toMatchObject({ status: "NO_DATA", value: null });
    const stored = await rows("SELECT count(*)::int AS n FROM mis_scorecard_department_value WHERE pack_id = $1::uuid AND department_id = $2::uuid", [packId, deptB.id]);
    expect(stored[0].n).toBe(0); // never stored for fewer than 3 doctors
  });

  it("the doctor lists their own scorecards; the others' lists refuse them", async () => {
    const mine = scorecardsAnswer.parse((await docs.a1.browser.post(`${MIS}/scorecards/mine/search`, {})).body);
    expect(mine.scorecards.map((s) => s.month)).toContain(MONTH);
    expect(mine.scorecards.every((s) => s.doctor.staffId === docs.a1.staffId)).toBe(true);
    expect((await plain.browser.post(`${MIS}/scorecards/mine/search`, {})).status).toBe(403);
    expect((await docs.a1.browser.post(`${MIS}/scorecards/search`, { packId })).status).toBe(403);
    expect((await quality.browser.post(`${MIS}/scorecards/search`, { packId })).status).toBe(403);
  });

  it("before the release only the medical superintendent and the doctor see anything; readers get 404", async () => {
    const asMs = packAnswer.parse((await ms.browser.get(`${MIS}/monthly/packs/${packId}`)).body);
    expect(asMs).toMatchObject({ audience: "LIVE", release: null, youCan: { release: true } });
    expect(asMs.values.find((x) => x.code === "opd_visits").previousValue).toBe(155); // the month before (the shadow pack) is the medical superintendent's to see
    const all = scorecardsAnswer.parse((await ms.browser.post(`${MIS}/scorecards/search`, { packId })).body);
    expect(all.scorecards).toHaveLength(4);
    for (const who of [quality, president, hodA]) expect((await who.browser.get(`${MIS}/monthly/packs/${packId}`)).body.code).toBe("not_found");
    for (const who of [president, hodA]) expect((await who.browser.get(`${MIS}/scorecards/${await cardOf(MONTH, docs.a1)}`)).body.code).toBe("not_found");
    expect((await quality.browser.get(`${MIS}/scorecards/${await cardOf(MONTH, docs.a1)}`)).status).toBe(403); // no scorecard permission at all
    for (const who of [president, hodA]) expect((await who.browser.post(`${MIS}/scorecards/search`, { packId })).body.code).toBe("not_found");
  });

  it("a doctor raises up to 3 queries on their own scorecard (the contract is strict); the 4th is refused", async () => {
    const a1 = await cardOf(MONTH, docs.a1);
    expect(raiseQueryRequest.safeParse({ text: "Please check my admissions", extra: 1 }).success).toBe(false);
    const post = (who, id, text) => who.browser.post(`${MIS}/scorecards/${id}/queries`, { text }, key());
    expect((await post(docs.a1, a1, "no")).status).toBe(422);
    const first = await post(docs.a1, a1, "Please check my admissions count");
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    queryAnswer.parse(first.body);
    expect((await post(docs.a1, a1, "Second query on the stays")).status).toBe(201);
    expect((await post(docs.a1, a1, "Third query on feedback")).status).toBe(201);
    const fourth = await post(docs.a1, a1, "A fourth one");
    expect([fourth.status, fourth.body.code]).toEqual([409, PROBLEM.SCORECARD_QUERY_LIMIT]);
    expect((await post(docs.a2, a1, "This is not my scorecard")).body.code).toBe("not_found");
    expect((await post(ms, a1, "The MS has no scorecard")).status).toBe(403);
    const card = scorecardAnswer.parse((await docs.a1.browser.get(`${MIS}/scorecards/${a1}`)).body);
    expect(card.queries).toHaveLength(3);
    expect(card.youCan.raiseQuery).toBe(false);
    const k = key();
    const a2 = await cardOf(MONTH, docs.a2);
    const one = await docs.a2.browser.post(`${MIS}/scorecards/${a2}/queries`, { text: "Please check my stays" }, k);
    const again = await docs.a2.browser.post(`${MIS}/scorecards/${a2}/queries`, { text: "Please check my stays" }, k);
    expect([one.status, again.status, again.headers["idempotent-replayed"], again.body.id]).toEqual([201, 201, "true", one.body.id]);
  });

  it("the medical superintendent lists the queries and answers each once; the doctor then sees the answer; the others see no queries", async () => {
    const open = queriesAnswer.parse((await ms.browser.post(`${MIS}/scorecard-queries/search`, { state: "OPEN" })).body);
    expect(open.queries.length).toBeGreaterThanOrEqual(4);
    expect(open.queries.every((q) => q.state === "OPEN" && q.answer === null)).toBe(true);
    const q = open.queries.find((x) => x.doctor.staffId === docs.a2.staffId);
    expect(JSON.stringify(q)).not.toMatch(/uhid|patient/i);
    expect((await docs.a2.browser.post(`${MIS}/scorecard-queries/search`, {})).status).toBe(403);
    expect(answerQueryRequest.safeParse({ text: "The count follows the dictionary", extra: 1 }).success).toBe(false);
    const post = (who, id, text, k = key()) => who.browser.post(`${MIS}/scorecard-queries/${id}/answer`, { text }, k);
    expect((await post(docs.a2, q.id, "I answer my own query")).status).toBe(403);
    const k = key();
    const ans = await post(ms, q.id, "The count follows the signed definition", k);
    expect(ans.status, JSON.stringify(ans.body)).toBe(201);
    expect(queryAnswer.parse(ans.body).answer).toMatchObject({ text: "The count follows the signed definition", answeredBy: { staffId: ms.staffId } });
    const replay = await post(ms, q.id, "The count follows the signed definition", k);
    expect([replay.status, replay.headers["idempotent-replayed"]]).toEqual([201, "true"]);
    const second = await post(ms, q.id, "Another answer to the same query");
    expect([second.status, second.body.code]).toEqual([409, PROBLEM.SCORECARD_QUERY_ANSWERED]);
    expect((await post(ms, randomUUID(), "An answer to nothing at all")).body.code).toBe("not_found");
    const card = scorecardAnswer.parse((await docs.a2.browser.get(`${MIS}/scorecards/${await cardOf(MONTH, docs.a2)}`)).body);
    expect(card.queries[0].answer.text).toBe("The count follows the signed definition");
    expect(card.values.find((x) => x.code === "doc_opd_consultations").value).toBe(20); // an answer never changes a number
    const answered = queriesAnswer.parse((await ms.browser.post(`${MIS}/scorecard-queries/search`, { state: "ANSWERED" })).body);
    expect(answered.queries.map((x) => x.id)).toContain(q.id);
  });

  it("Release now needs a recent login, a reason and a key; one release; the readers are told; queries close", async () => {
    const url = `${MIS}/monthly/packs/${packId}/release`;
    ctx.clock.advance(20 * 60_000);
    try {
      expect((await ms.browser.post(url, { reason: "The window is not needed" }, key())).body.code).toBe(PROBLEM.REAUTH_REQUIRED);
    } finally {
      ctx.clock.advance(-20 * 60_000);
    }
    await fresh(ms);
    expect((await ms.browser.post(url, { reason: "no" }, key())).status).toBe(422);
    expect((await ms.browser.post(url, { reason: "The window is not needed" })).status).toBe(400);
    for (const who of [quality, president, hodA, docs.a1]) expect((await who.browser.post(url, { reason: "Let me release it" }, key())).status).toBe(403);
    expect((await ms.browser.post(`${MIS}/monthly/packs/${randomUUID()}/release`, { reason: "The window is not needed" }, key())).status).toBe(404);
    const k = key();
    const ok = await ms.browser.post(url, { reason: "The window is not needed" }, k);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(releaseAnswer.parse(ok.body)).toMatchObject({ packId, early: true, reason: "The window is not needed", releasedBy: { staffId: ms.staffId } });
    const replay = await ms.browser.post(url, { reason: "The window is not needed" }, k);
    expect([replay.status, replay.headers["idempotent-replayed"]]).toEqual([201, "true"]);
    const again = await ms.browser.post(url, { reason: "Another try at releasing" }, key());
    expect([again.status, again.body.code]).toEqual([409, PROBLEM.MONTHLY_PACK_RELEASED]);
    expect((await rows("SELECT count(*)::int AS n FROM mis_monthly_release WHERE pack_id = $1::uuid", [packId]))[0].n).toBe(1);
    const told = await rows("SELECT DISTINCT r.code FROM alert a JOIN alert_recipient ar ON ar.alert_id = a.id JOIN staff s ON s.id = ar.staff_id JOIN app_user u ON u.staff_id = s.id JOIN user_role ur ON ur.user_id = u.id JOIN role r ON r.id = ur.role_id WHERE a.kind = 'mis.monthly_released' AND a.source_id = $1::uuid", [packId]);
    expect(told.map((r) => r.code).sort()).toEqual(["head_of_department", "president", "quality_team"]);
    const late = await docs.a1.browser.post(`${MIS}/scorecards/${await cardOf(MONTH, docs.a1)}/queries`, { text: "One more after the release" }, key());
    expect([late.status, late.body.code]).toEqual([409, PROBLEM.SCORECARD_QUERY_CLOSED]);
    expect(scorecardAnswer.parse((await docs.a1.browser.get(`${MIS}/scorecards/${await cardOf(MONTH, docs.a1)}`)).body)).toMatchObject({ released: true, youCan: { raiseQuery: false } });
  });

  it("after the release the readers see the pack and the scorecards in their scope: the president and the MS all, a head only their department; never the queries", async () => {
    for (const who of [quality, president, hodA, hodB]) {
      const res = await who.browser.get(`${MIS}/monthly/packs/${packId}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(packAnswer.parse(res.body)).toMatchObject({ release: { early: true }, youCan: { release: false } });
    }
    const a1 = await cardOf(MONTH, docs.a1);
    const b1 = await cardOf(MONTH, docs.b1);
    expect(scorecardsAnswer.parse((await president.browser.post(`${MIS}/scorecards/search`, { packId })).body).scorecards).toHaveLength(4);
    const hodAList = scorecardsAnswer.parse((await hodA.browser.post(`${MIS}/scorecards/search`, { packId })).body);
    expect(hodAList.scorecards.map((s) => s.doctor.staffId).sort()).toEqual([docs.a1, docs.a2, docs.a3].map((d) => d.staffId).sort());
    expect(hodAList.scorecards.every((s) => s.queryCount === 0)).toBe(true);
    expect((await hodA.browser.get(`${MIS}/scorecards/${a1}`)).status).toBe(200);
    expect((await hodA.browser.get(`${MIS}/scorecards/${b1}`)).body.code).toBe("not_found"); // another department's
    expect((await hodB.browser.get(`${MIS}/scorecards/${a1}`)).body.code).toBe("not_found");
    expect((await president.browser.get(`${MIS}/scorecards/${b1}`)).status).toBe(200);
    expect(scorecardAnswer.parse((await president.browser.get(`${MIS}/scorecards/${a1}`)).body).queries).toBeNull();
    expect(scorecardAnswer.parse((await hodA.browser.get(`${MIS}/scorecards/${a1}`)).body).queries).toBeNull();
    expect((await quality.browser.get(`${MIS}/scorecards/${a1}`)).status).toBe(403); // the quality team reads packs, not scorecards
    const list = packsAnswer.parse((await quality.browser.post(`${MIS}/monthly/packs/search`, {})).body);
    expect(list.packs.find((p) => p.month === MONTH)).toMatchObject({ released: true });
    expect(list.packs.find((p) => p.month === "2019-05")).toBeUndefined(); // the shadow pack stays hidden
  });
});

describe("release by time and by the job", () => {
  it("a LIVE pack past its release time is released by the job once, with one alert; before then it is not", async () => {
    const MONTH = "2019-07";
    const builtAt = new Date();
    expect((await build(MONTH, builtAt)).audience).toBe("LIVE");
    const id = await idOf(MONTH);
    const before = await releaseDuePacks({ db: ctx.prisma, runTx: sys, now: new Date(builtAt.getTime() + 2 * 86_400_000) });
    expect(before).toBe(0);
    const job = mis.jobs.find((j) => j.name === JOB_NAMES.MIS_MONTHLY_RELEASE);
    const later = new Date(builtAt.getTime() + 3 * 86_400_000 + 60_000);
    const today = hospitalDate(later);
    const run = await runJob({ prisma: ctx.prisma, config, logger: quiet, job, runKey: today, workerId: "w", clock: { now: () => later } });
    expect(run.outcome).toBe("SUCCEEDED");
    expect((await rows("SELECT early, released_by_staff_id, reason FROM mis_monthly_release WHERE pack_id = $1::uuid", [id]))).toEqual([{ early: false, released_by_staff_id: null, reason: null }]);
    expect((await rows("SELECT count(*)::int AS n FROM alert WHERE kind = 'mis.monthly_released' AND source_id = $1::uuid", [id]))[0].n).toBe(1);
    expect(await releaseDuePacks({ db: ctx.prisma, runTx: sys, now: later })).toBe(0); // a repeat changes nothing
  });

  it("a reader sees a pack once its release time has come, even before the job has written the row", async () => {
    const MONTH = "2019-08";
    expect((await build(MONTH)).audience).toBe("LIVE");
    const id = await idOf(MONTH);
    expect((await president.browser.get(`${MIS}/monthly/packs/${id}`)).body.code).toBe("not_found"); // inside the window
    ctx.clock.advance(4 * 86_400_000); // the window is over, the row is not written yet
    try {
      const seen = await president.browser.get(`${MIS}/monthly/packs/${id}`);
      expect(seen.status, JSON.stringify(seen.body)).toBe(200);
      expect(packAnswer.parse(seen.body).release).toMatchObject({ early: false, releasedBy: null });
      expect((await president.browser.post(`${MIS}/monthly/packs/search`, {})).body.packs.find((p) => p.month === MONTH)).toMatchObject({ released: true });
      await fresh(ms);
      const ok = await ms.browser.post(`${MIS}/monthly/packs/${id}/release`, { reason: "Releasing after the window" }, key());
      expect([ok.status, ok.body.early]).toEqual([201, false]); // after the window it is the ordinary release, written by a person
    } finally {
      ctx.clock.advance(-4 * 86_400_000);
    }
  });
});

describe("the monthly pack job", () => {
  it("builds the month BEFORE the key's month, once, and does nothing for a month that has a pack; a future key is skipped", async () => {
    const job = mis.jobs.find((j) => j.name === JOB_NAMES.MIS_MONTHLY_PACK);
    const runKey = (k) => runJob({ prisma: ctx.prisma, config, logger: quiet, job, runKey: k, workerId: "w" });
    const first = await runKey("2019-10"); // builds 2019-09
    expect(first.outcome).toBe("SUCCEEDED");
    expect(first.counts).toMatchObject({ built: 1 });
    expect((await rows("SELECT month FROM mis_monthly_pack WHERE month = '2019-09'")).length).toBe(1);
    const next = hospitalDate(new Date()).slice(0, 7);
    expect((await runKey("2999-01")).outcome).toBe("SKIPPED");
    expect(next >= "2019-10").toBe(true);
    const preBuilt = await build("2019-11");
    expect(preBuilt.built).toBe(true);
    const again = await runKey("2019-12"); // builds 2019-11 again: it exists
    expect(again.counts).toMatchObject({ built: 0 });
    expect((await rows("SELECT count(*)::int AS n FROM mis_monthly_pack WHERE month = '2019-11'"))[0].n).toBe(1);
  });
});

describe("the critical-value alert counts (MM12)", () => {
  it("counts the lab and radiology critical alerts of the month and those acknowledged before their first level was due; a cancelled one and another month's are left out", async () => {
    const raised = mis.registries.monthly.get("alerts.critical_raised");
    const onTime = mis.registries.monthly.get("alerts.critical_on_time");
    const range = { from: "2018-03-01", to: "2018-03-31" };
    expect(await raised.hospital(ctx.prisma, range)).toBe(0);
    const sources = new Map();
    const raise = async (kind, at) => {
      const sourceId = randomUUID();
      const id = await sys((tx) => raiseAlert(tx, { kind, sourceId, title: "A critical value", namedStaffId: docs.a1.staffId, now: new Date(at) })); // level 1 is the ordering doctor
      sources.set(id, sourceId);
      return id;
    };
    const ack = async (id, at) => {
      const owner = await ownerClient();
      try {
        await owner.query("BEGIN");
        await owner.query("SELECT set_config('app.user_id', $1, true)", [docs.a1.user.id]);
        await owner.query("UPDATE alert SET status = 'ACKNOWLEDGED', acknowledged_by_staff_id = $2::uuid, acknowledged_at = $3::timestamptz WHERE id = $1::uuid", [id, docs.a1.staffId, at]);
        await owner.query("COMMIT");
      } finally {
        await owner.end();
      }
    };
    const a = await raise("lab.critical_value", "2018-03-05T05:00:00Z");
    await ack(a, "2018-03-05T05:05:00Z"); // on time
    const b = await raise("radiology.critical_finding", "2018-03-06T05:00:00Z");
    await ack(b, "2018-03-06T15:00:00Z"); // after the first level's due time, before anyone escalated it
    await raise("lab.critical_value", "2018-03-07T05:00:00Z"); // never acknowledged
    const d = await raise("lab.critical_value", "2018-03-08T05:00:00Z");
    await ownerExec("INSERT INTO alert_event (alert_id, kind, level, at) VALUES ($1::uuid, 'ESCALATED', 2, '2018-03-08T05:41:00Z')", [d]);
    await ack(d, "2018-03-08T05:50:00Z"); // acknowledged after the alert had been escalated by the clock
    const e = await raise("lab.critical_value", "2018-03-09T05:00:00Z");
    await sys((tx) => cancelAlerts(tx, { kind: "lab.critical_value", sourceId: sources.get(e), now: new Date("2018-03-09T05:05:00Z") })); // its source was withdrawn
    await raise("lab.critical_value", "2018-04-02T05:00:00Z"); // another month
    expect(await raised.hospital(ctx.prisma, range)).toBe(4);
    expect(await onTime.hospital(ctx.prisma, range)).toBe(1);
  });
});
