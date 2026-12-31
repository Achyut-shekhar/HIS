// The president's red flags, the frozen daily numbers and the digest (slice 36): registration checks, the rules API (permissions, versions, refusals, idempotency, a race), the live evaluation, building
// the digest (shadow then live, late, once, the rule version it fired under, who is told), the snapshot job with restatements, the numbers API, the two platform signals and the overdue and catch-up rule of
// both jobs. The app is built with fake signals and measures of our own, so the other builders' data cannot change these answers. Synthetic data; digest dates are far ahead of the real day.
import { Writable } from "node:stream";
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ALERT_KINDS } from "@his/shared/alert-rules";
import { JOB_NAMES } from "@his/shared/census-rules";
import { digestAnswer, digestSettingAnswer, digestsAnswer, nowAnswer, numbersAnswer, ownerOptionsAnswer, ruleVersion, rulesAnswer } from "@his/shared/contracts/mis";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { createAlertsModule, raiseAlert } from "#platform/alerts/index.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { alarmOverdue, candidateKeys, listJobs, recordRun, runJob } from "#platform/jobs/index.js";
import { createDepartment, createTestContext, ownerExec, probeModule } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { buildSignalRegistry } from "./registry.js";
import { createMisModule } from "./index.js";
import { buildDigest } from "./features/digest/digest.service.js";
import { jobMissedSignal } from "./signals/platform-job-missed.js";
import { alertUnacknowledgedSignal } from "./signals/platform-alert-unacknowledged.js";

const MIS = "/api/v1/mis";
const key = () => ({ "Idempotency-Key": randomUUID() });
const config = { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 };
const quiet = pino({ level: "silent" });

// ---- Fake signals and measures
const state = { review: 0, notBilled: 0, throws: false, badItems: false, ownerStaffId: null, visits: new Map(), collections: 0 };
const item = (over = {}) => ({ ref: "RV-1", label: "Death review, Medicine", ownerStaffId: null, since: "2026-12-01", linkKey: "reviews", linkId: null, ...over });
const signals = [
  { code: "quality.review_overdue", evaluate: async () => ({ count: state.review, items: state.review > 0 ? [item({ ownerStaffId: state.ownerStaffId })] : [] }) },
  { code: "billing.not_billed", evaluate: async () => { if (state.throws) throw new Error("boom"); return { count: state.notBilled, items: state.notBilled ? [item({ ref: "NB-1", linkKey: "not_billed" })] : [] }; } },
  { code: "opd.visits_left_open", evaluate: async () => (state.badItems ? { count: 2, items: [{ ref: "", label: "x" }] } : { count: 0, items: [] }) },
];
const measures = [
  { code: "opd.visits", count: async (db, { date }) => state.visits.get(date) ?? 5 },
  { code: "ipd.beds_occupied", count: async () => null },
  { code: "billing.collections", count: async () => state.collections },
];

// The app's clock follows the real one (a rule or a setting is valid from now, and the database checks it against its own clock) with an offset a test can move.
let offset = 0;
const clock = { now: () => new Date(Date.now() + offset), advance: (ms) => { offset += ms; }, set: () => {} };
let ctx;
let mis;
let ms;
let president;
let quality;
let plain;
let gone;
let logs;
const today = hospitalDate(new Date());
// Digest dates far ahead of the real day, each its own.
let dayN = 0;
const nextDate = () => addDays(today, 500 + (dayN += 1));
const at9 = (date, minutes = 0) => new Date(startOfHospitalDay(date).getTime() + (9 * 60 + minutes) * 60_000);
const sys = (fn) => withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, fn);
const build = (date, now = at9(date), logger = quiet) => buildDigest({ db: ctx.prisma, runTx: sys, signals: mis.registries.signals, measures: mis.registries.measures, date, now, logger });
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const versionBody = (over = {}) => ({ basedOnVersion: 1, threshold: 9, severity: "HIGH", owner: { kind: "ROLE", roleCode: "quality_team" }, enabled: true, reason: "Raised after the first month's review", ...over });
const fresh = (who) => who.browser.login(who.user.username, who.user.password); // "confirm it is you": a recent sign-in
const latestOf = async (who, code) => (await who.browser.get(`${MIS}/red-flags/rules`)).body.rules.find((r) => r.code === code).current;

beforeAll(async () => {
  logs = [];
  const logger = pino({ level: "info" }, new Writable({ write(chunk, _e, cb) { logs.push(chunk.toString()); cb(); } }));
  mis = createMisModule({ signals, measures });
  ctx = await createTestContext({
    clock,
    logger,
    config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 },
    modules: [mis, createAlertsModule(), probeModule],
  });
  const { loginAs, createStaffUser } = await import("#test/helpers.js");
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  president = await loginAs(ctx, { roles: ["president"] });
  quality = await loginAs(ctx, { roles: ["quality_team"] });
  plain = await loginAs(ctx, { roles: [] });
  for (const who of [ms, president, quality, plain]) who.staffId = await staffIdOf(who.user.id);
  const g = await createStaffUser(ctx.prisma, { roles: [], staffStatus: "EXITED" });
  gone = { staffId: await staffIdOf(g.id) };
  await createDepartment(ctx.prisma);
}, 300_000);
afterAll(async () => {
  await ctx?.close();
});

describe("registration at start", () => {
  it("refuses a code that is not in the catalogue, a duplicate and a definition with no function", () => {
    expect(() => buildSignalRegistry([{ code: "made.up", evaluate: async () => ({ count: 0 }) }])).toThrow(/not in the catalogue/);
    const one = { code: "opd.visits_left_open", evaluate: async () => ({ count: 0 }) };
    expect(() => buildSignalRegistry([one, one])).toThrow(/twice/);
    expect(() => buildSignalRegistry([{ code: "opd.visits_left_open" }])).toThrow(/evaluate/);
    expect(() => createMisModule({ measures: [{ code: "opd.nothing", count: async () => 1 }] })).toThrow(/not in the catalogue/);
    expect(() => createMisModule({ signals: [{ code: "platform.job_missed", evaluate: async () => ({ count: 0 }) }] })).toThrow(/twice/); // the platform signals are the module's own
  });
  it("a catalogue code with no definition does not stop the app: it is listed as missing", () => {
    expect(mis.missing.signals).toContain("hr.registration_expired");
    expect(mis.registered.signals).toEqual(expect.arrayContaining(["platform.job_missed", "platform.alert_unacknowledged"]));
  });
});

describe("the rules API", () => {
  beforeEach(async () => { await fresh(ms); });
  it("lists the twelve signals with their history for the three readers and refuses anyone else", async () => {
    for (const who of [ms, president, quality]) {
      const res = await who.browser.get(`${MIS}/red-flags/rules`);
      expect(res.status).toBe(200);
      const body = rulesAnswer.parse(res.body);
      expect(body.rules).toHaveLength(12);
      expect(body.youCan.manage).toBe(who === ms);
      expect(body.rules[0].current.version).toBeGreaterThanOrEqual(1);
    }
    expect((await plain.browser.get(`${MIS}/red-flags/rules`)).status).toBe(403);
  });

  it("the medical superintendent makes a new version; the others cannot", async () => {
    const before = await latestOf(ms, "quality.review_overdue");
    const res = await ms.browser.post(`${MIS}/red-flags/rules/quality.review_overdue/versions`, versionBody({ basedOnVersion: before.version }), key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const v = ruleVersion.parse(res.body);
    expect(v.version).toBe(before.version + 1);
    expect(v.threshold).toBe(9);
    expect(v.createdBy.staffId).toBe(ms.staffId);
    expect(v.owner.kind).toBe("ROLE");
    expect((await latestOf(quality, "quality.review_overdue")).id).toBe(v.id);
    for (const who of [president, quality, plain]) {
      expect((await who.browser.post(`${MIS}/red-flags/rules/quality.review_overdue/versions`, versionBody({ basedOnVersion: v.version, threshold: 10 }), key())).status).toBe(403);
    }
  });

  it("refuses an unchanged rule, a stale one, a threshold out of range, an unknown signal, an owner that does not exist, with their extras at the top level", async () => {
    const cur = await latestOf(ms, "quality.review_overdue");
    const post = (code, body) => ms.browser.post(`${MIS}/red-flags/rules/${code}/versions`, body, key());
    const same = await post("quality.review_overdue", versionBody({ basedOnVersion: cur.version, threshold: cur.threshold, severity: cur.severity, owner: { kind: "ROLE", roleCode: cur.owner.roleCode }, enabled: cur.enabled }));
    expect([same.status, same.body.code]).toEqual([422, PROBLEM.REDFLAG_RULE_UNCHANGED]);
    const stale = await post("quality.review_overdue", versionBody({ basedOnVersion: cur.version - 1, threshold: 11 }));
    expect([stale.status, stale.body.code]).toEqual([409, PROBLEM.REDFLAG_RULE_STALE]);
    const range = await post("quality.review_overdue", versionBody({ basedOnVersion: cur.version, threshold: 31 }));
    expect([range.status, range.body.code, range.body.min, range.body.max, range.body.unit]).toEqual([422, PROBLEM.REDFLAG_THRESHOLD_OUT_OF_RANGE, 1, 30, "DAYS"]);
    expect((await post("quality.review_overdue", versionBody({ basedOnVersion: cur.version, threshold: 0 }))).body.code).toBe(PROBLEM.REDFLAG_THRESHOLD_OUT_OF_RANGE); // min is 1
    const unknown = await post("made.up_code", versionBody());
    expect([unknown.status, unknown.body.code]).toEqual([404, PROBLEM.REDFLAG_SIGNAL_UNKNOWN]);
    expect((await post("Not A Code", versionBody())).status).toBe(422);
    const noRole = await post("quality.review_overdue", versionBody({ basedOnVersion: cur.version, owner: { kind: "ROLE", roleCode: "no_such_role" } }));
    expect([noRole.status, noRole.body.code]).toEqual([422, PROBLEM.REDFLAG_OWNER_NOT_FOUND]);
    const left = await post("quality.review_overdue", versionBody({ basedOnVersion: cur.version, owner: { kind: "STAFF", staffId: gone.staffId } }));
    expect([left.status, left.body.code]).toEqual([422, PROBLEM.REDFLAG_OWNER_NOT_FOUND]);
    const ghost = await post("quality.review_overdue", versionBody({ basedOnVersion: cur.version, owner: { kind: "STAFF", staffId: randomUUID() } }));
    expect(ghost.body.code).toBe(PROBLEM.REDFLAG_OWNER_NOT_FOUND);
    expect((await post("quality.review_overdue", versionBody({ basedOnVersion: cur.version, extra: 1 }))).status).toBe(422); // strict
    expect((await latestOf(ms, "quality.review_overdue")).id).toBe(cur.id); // nothing was written
  });

  it("a repeat with the same key answers the same version; the key used for another request is refused; a key is required", async () => {
    const cur = await latestOf(ms, "billing.not_billed");
    const k = key();
    const body = versionBody({ basedOnVersion: cur.version, threshold: 3, severity: "LOW", owner: { kind: "STAFF", staffId: ms.staffId } });
    const first = await ms.browser.post(`${MIS}/red-flags/rules/billing.not_billed/versions`, body, k);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.owner).toMatchObject({ kind: "STAFF", staffId: ms.staffId });
    const again = await ms.browser.post(`${MIS}/red-flags/rules/billing.not_billed/versions`, body, k);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.id).toBe(first.body.id);
    const other = await ms.browser.post(`${MIS}/red-flags/rules/billing.not_billed/versions`, { ...body, threshold: 4 }, k);
    expect(other.body.code).toBe(PROBLEM.IDEMPOTENCY_KEY_REUSED);
    expect((await ms.browser.post(`${MIS}/red-flags/rules/billing.not_billed/versions`, body)).status).toBe(400);
    const n = await rows("SELECT count(*)::int AS n FROM mis_red_flag_rule_version WHERE code = 'billing.not_billed' AND version = $1::int", [cur.version + 1]);
    expect(n[0].n).toBe(1);
  });

  it("two changes at once on one signal: one wins, the other is stale (409)", async () => {
    const cur = await latestOf(ms, "opd.visits_left_open");
    const post = (threshold) => ms.browser.post(`${MIS}/red-flags/rules/opd.visits_left_open/versions`, versionBody({ basedOnVersion: cur.version, threshold }), key());
    const [a, b] = await Promise.all([post(3), post(4)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((r) => r.status === 409).body.code).toBe(PROBLEM.REDFLAG_RULE_STALE);
  });

  it("a change needs a recent confirmation of who it is", async () => {
    const cur = await latestOf(ms, "hr.registration_expired");
    ctx.clock.advance(20 * 60_000);
    try {
      const res = await ms.browser.post(`${MIS}/red-flags/rules/hr.registration_expired/versions`, versionBody({ basedOnVersion: cur.version, threshold: 2 }), key());
      expect([res.status, res.body.code]).toEqual([403, PROBLEM.REAUTH_REQUIRED]);
    } finally {
      ctx.clock.advance(-20 * 60_000);
    }
  });

  it("owner options: the medical superintendent only; roles by name, staff who have not left", async () => {
    const res = await ms.browser.get(`${MIS}/red-flags/owner-options`);
    expect(res.status).toBe(200);
    const body = ownerOptionsAnswer.parse(res.body);
    expect(body.roles.map((r) => r.code)).toEqual(expect.arrayContaining(["president", "quality_team", "it_admin"]));
    expect(body.roles.map((r) => r.name)).toEqual([...body.roles.map((r) => r.name)].sort((a, b) => a.localeCompare(b)));
    expect(body.staff.map((s) => s.id)).toContain(ms.staffId);
    expect(body.staff.map((s) => s.id)).not.toContain(gone.staffId);
    for (const who of [president, quality, plain]) expect((await who.browser.get(`${MIS}/red-flags/owner-options`)).status).toBe(403);
  });
});

describe("red flags now", () => {
  it("evaluates every enabled signal at the moment of the request and stores nothing", async () => {
    state.review = 4;
    state.notBilled = 0;
    state.ownerStaffId = quality.staffId;
    const before = (await rows("SELECT count(*)::int AS n FROM mis_digest"))[0].n;
    const res = await president.browser.post(`${MIS}/red-flags/now`, {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = nowAnswer.parse(res.body);
    const f = body.flags.find((x) => x.code === "quality.review_overdue");
    expect(f).toMatchObject({ count: 4, severity: "HIGH" });
    expect(f.items[0].ownerName).toBeTruthy(); // the item's own owner, by name
    expect(f.rule.version).toBeGreaterThanOrEqual(2);
    expect(body.flags.find((x) => x.code === "billing.not_billed")).toBeUndefined();
    expect((await rows("SELECT count(*)::int AS n FROM mis_digest"))[0].n).toBe(before);
    expect((await plain.browser.post(`${MIS}/red-flags/now`, {})).status).toBe(403);
    expect((await quality.browser.post(`${MIS}/red-flags/now`, {})).status).toBe(200);
  });

  it("a signal that fails or answers badly is left out and the rest still show; flags come sorted by severity", async () => {
    state.throws = true;
    state.badItems = true;
    state.notBilled = 1;
    try {
      const res = await ms.browser.post(`${MIS}/red-flags/now`, {});
      expect(res.status).toBe(200);
      expect(res.body.flags.map((f) => f.code)).not.toContain("billing.not_billed");
      expect(res.body.flags.map((f) => f.code)).not.toContain("opd.visits_left_open");
      expect(res.body.flags.map((f) => f.code)).toContain("quality.review_overdue");
    } finally {
      state.throws = false;
      state.badItems = false;
    }
    const sev = (await ms.browser.post(`${MIS}/red-flags/now`, {})).body.flags.map((f) => f.severity);
    const order = ["HIGH", "MEDIUM", "LOW"];
    expect(sev).toEqual([...sev].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    expect(logs.join("")).toContain("not registered");
  });
});

describe("building the digest", () => {
  it("starts in shadow: only the medical superintendent reads it; the president gets 404 and an empty list", async () => {
    state.review = 2;
    state.notBilled = 1;
    const date = nextDate();
    const out = await build(date);
    expect(out).toMatchObject({ built: true, audience: "SHADOW", late: false });
    const id = (await rows("SELECT id::text AS id FROM mis_digest WHERE date = $1::date", [date]))[0].id;
    const asMs = await ms.browser.get(`${MIS}/digests/${id}`);
    expect(asMs.status, JSON.stringify(asMs.body)).toBe(200);
    const d = digestAnswer.parse(asMs.body);
    expect(d).toMatchObject({ date, audience: "SHADOW", late: false });
    expect(d.numbers.date).toBe(addDays(date, -1));
    expect(d.numbers.measures.find((m) => m.code === "opd.visits").value).toBe(5);
    expect(d.numbers.measures.find((m) => m.code === "ipd.beds_occupied").value).toBeNull();
    expect(d.flags.map((f) => f.code)).toEqual(expect.arrayContaining(["quality.review_overdue", "billing.not_billed"]));
    expect(d.flags[0].severity).toBe("HIGH");
    const pres = await president.browser.get(`${MIS}/digests/${id}`);
    expect([pres.status, pres.body.code]).toEqual([404, PROBLEM.NOT_FOUND]);
    expect((await plain.browser.get(`${MIS}/digests/${id}`)).status).toBe(403);
    const list = digestsAnswer.parse((await president.browser.post(`${MIS}/digests/search`, {})).body);
    expect(list.digests.map((x) => x.id)).not.toContain(id);
    expect((await president.browser.post(`${MIS}/digests/search`, { audience: "SHADOW" })).body.digests).toEqual([]);
    expect(digestsAnswer.parse((await ms.browser.post(`${MIS}/digests/search`, {})).body).digests.map((x) => x.id)).toContain(id);
  });

  it("tells only the medical superintendent of a shadow digest, never a holder of the president role", async () => {
    const date = nextDate();
    await build(date);
    const id = (await rows("SELECT id::text AS id FROM mis_digest WHERE date = $1::date", [date]))[0].id;
    const told = await rows(
      `SELECT DISTINCT r.code FROM alert a JOIN alert_recipient ar ON ar.alert_id = a.id JOIN app_user u ON u.staff_id = ar.staff_id JOIN user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL JOIN role r ON r.id = ur.role_id
        WHERE a.kind = 'mis.digest' AND a.source_id = $1::uuid`,
      [id],
    );
    expect(told.map((t) => t.code)).toContain("medical_superintendent");
    expect(told.map((t) => t.code)).not.toContain("president");
    const mine = await rows("SELECT 1 FROM alert a JOIN alert_recipient ar ON ar.alert_id = a.id WHERE a.source_id = $1::uuid AND ar.staff_id = $2::uuid", [id, president.staffId]);
    expect(mine).toHaveLength(0);
  });

  it("a digest is built once per date; a repeat changes nothing", async () => {
    const date = nextDate();
    expect((await build(date)).built).toBe(true);
    expect(await build(date)).toEqual({ built: false, existed: true });
    expect((await rows("SELECT count(*)::int AS n FROM mis_digest WHERE date = $1::date", [date]))[0].n).toBe(1);
  });

  it("freezes yesterday's numbers if the snapshot has not run, and the frozen value never changes after", async () => {
    const date = nextDate();
    const yesterday = addDays(date, -1);
    state.visits.set(yesterday, 7);
    await build(date);
    const frozen = async () => (await rows("SELECT value::int AS v FROM mis_daily_value WHERE date = $1::date AND measure_code = 'opd.visits'", [yesterday]))[0].v;
    expect(await frozen()).toBe(7);
    state.visits.set(yesterday, 9); // a record entered later
    const again = nextDate();
    await build(again);
    expect(await frozen()).toBe(7);
  });

  it("a digest built after 09:15 says it is late", async () => {
    const date = nextDate();
    expect(await build(date, at9(date, 20))).toMatchObject({ built: true, late: true });
    const date2 = nextDate();
    expect(await build(date2, at9(date2, 15))).toMatchObject({ built: true, late: false });
  });

  it("an old digest built long after its day raises no alert", async () => {
    const date = nextDate();
    await build(date, at9(addDays(date, 5)));
    const id = (await rows("SELECT id::text AS id FROM mis_digest WHERE date = $1::date", [date]))[0].id;
    expect(await rows("SELECT 1 FROM alert WHERE source_id = $1::uuid", [id])).toHaveLength(0);
  });

  it("a signal that throws fails the build and writes nothing; a signal with bad items is left out and logged", async () => {
    const date = nextDate();
    state.throws = true;
    state.notBilled = 1;
    await expect(build(date)).rejects.toThrow("boom");
    expect((await rows("SELECT count(*)::int AS n FROM mis_digest WHERE date = $1::date", [date]))[0].n).toBe(0);
    state.throws = false;
    state.badItems = true;
    try {
      expect(await build(date)).toMatchObject({ built: true });
    } finally {
      state.badItems = false;
    }
    const id = (await rows("SELECT id::text AS id FROM mis_digest WHERE date = $1::date", [date]))[0].id;
    expect((await rows("SELECT 1 FROM mis_digest_flag WHERE digest_id = $1::uuid AND signal_code = 'opd.visits_left_open'", [id]))).toHaveLength(0);
  });

  it("each flag keeps the rule version it fired under: an older digest shows version before the change, a later one the new version", async () => {
    state.review = 3;
    const d1 = nextDate();
    await build(d1, new Date());
    const cur = await latestOf(ms, "quality.review_overdue");
    const changed = await ms.browser.post(`${MIS}/red-flags/rules/quality.review_overdue/versions`, versionBody({ basedOnVersion: cur.version, threshold: 12, reason: "Quality team asked for a longer limit" }), key());
    expect(changed.status).toBe(201);
    ctx.clock.advance(1000);
    const d2 = nextDate();
    await build(d2, new Date(Date.now() + 60_000));
    const ruleOf = async (date) => (await rows("SELECT v.version FROM mis_digest_flag f JOIN mis_digest d ON d.id = f.digest_id JOIN mis_red_flag_rule_version v ON v.id = f.rule_version_id WHERE d.date = $1::date AND f.signal_code = 'quality.review_overdue'", [date]))[0].version;
    expect(await ruleOf(d1)).toBe(cur.version);
    expect(await ruleOf(d2)).toBe(cur.version + 1);
    const id = (await rows("SELECT id::text AS id FROM mis_digest WHERE date = $1::date", [d1]))[0].id;
    const old = (await ms.browser.get(`${MIS}/digests/${id}`)).body;
    expect(old.flags.find((f) => f.code === "quality.review_overdue").rule.version).toBe(cur.version);
  });

  it("a disabled rule does not fire", async () => {
    const cur = await latestOf(ms, "billing.not_billed");
    const res = await ms.browser.post(`${MIS}/red-flags/rules/billing.not_billed/versions`, versionBody({ basedOnVersion: cur.version, threshold: cur.threshold, severity: cur.severity, owner: cur.owner.kind === "ROLE" ? { kind: "ROLE", roleCode: cur.owner.roleCode } : { kind: "STAFF", staffId: cur.owner.staffId }, enabled: false, reason: "Switched off while the list is cleaned" }), key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    state.notBilled = 5;
    const out = (await ms.browser.post(`${MIS}/red-flags/now`, {})).body;
    expect(out.flags.map((f) => f.code)).not.toContain("billing.not_billed");
  });
});

describe("the audience setting and the live digest", () => {
  beforeEach(async () => { await fresh(ms); });
  it("shows shadow until a date is set; refuses a date in the past (with its reason at the top level); allows today", async () => {
    const before = digestSettingAnswer.parse((await ms.browser.get(`${MIS}/digest-setting`)).body);
    expect(before.current).toBeNull();
    expect(before.audienceToday).toBe("SHADOW");
    const past = await ms.browser.post(`${MIS}/digest-setting`, { liveFrom: addDays(today, -1), reason: "Two weeks of shadow are done" }, key());
    expect([past.status, past.body.code, past.body.reason]).toEqual([422, PROBLEM.DIGEST_AUDIENCE_DATE_NOT_ALLOWED, "IN_THE_PAST"]);
    for (const who of [president, quality, plain]) {
      expect((await who.browser.get(`${MIS}/digest-setting`)).status).toBe(403);
      expect((await who.browser.post(`${MIS}/digest-setting`, { liveFrom: today, reason: "Two weeks of shadow are done" }, key())).status).toBe(403);
    }
    const k = key();
    const set = await ms.browser.post(`${MIS}/digest-setting`, { liveFrom: today, reason: "Two weeks of shadow are done" }, k);
    expect(set.status, JSON.stringify(set.body)).toBe(201);
    const body = digestSettingAnswer.parse(set.body);
    expect(body).toMatchObject({ audienceToday: "LIVE" });
    expect(body.current.setBy.staffId).toBe(ms.staffId);
    const again = await ms.browser.post(`${MIS}/digest-setting`, { liveFrom: today, reason: "Two weeks of shadow are done" }, k);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(digestSettingAnswer.parse(again.body).history).toHaveLength(1);
  });

  it("from then on a digest is LIVE: the president reads it, is the one told, and the medical superintendent still sees both", async () => {
    const date = nextDate();
    expect(await build(date)).toMatchObject({ built: true, audience: "LIVE" });
    const id = (await rows("SELECT id::text AS id FROM mis_digest WHERE date = $1::date", [date]))[0].id;
    expect((await president.browser.get(`${MIS}/digests/${id}`)).status).toBe(200);
    const list = digestsAnswer.parse((await president.browser.post(`${MIS}/digests/search`, {})).body);
    expect(list.digests.every((d) => d.audience === "LIVE")).toBe(true);
    expect(list.digests.map((d) => d.id)).toContain(id);
    expect(list.digests[0].date >= list.digests[list.digests.length - 1].date).toBe(true); // newest first
    const told = await rows("SELECT ar.staff_id::text AS s FROM alert a JOIN alert_recipient ar ON ar.alert_id = a.id WHERE a.kind = 'mis.digest' AND a.source_id = $1::uuid", [id]);
    expect(told.map((t) => t.s)).toContain(president.staffId);
    expect(told.map((t) => t.s)).not.toContain(ms.staffId);
    const both = digestsAnswer.parse((await ms.browser.post(`${MIS}/digests/search`, {})).body).digests.map((d) => d.audience);
    expect(both).toEqual(expect.arrayContaining(["LIVE", "SHADOW"]));
    expect((await president.browser.post(`${MIS}/digests/search`, { cursor: "!!" })).status).toBe(422);
    expect(ALERT_KINDS["mis.digest"].open()).toBe("/mis/digest");
  });
});

describe("the daily snapshot job, restatements and the numbers", () => {
  const snapshot = () => mis.jobs.find((j) => j.name === JOB_NAMES.MIS_DAILY_SNAPSHOT);
  const runKey = (job, runKey, now) => runJob({ prisma: ctx.prisma, config, logger: quiet, job, runKey, workerId: "w", clock: { now: () => now } });

  it("freezes the key date and counts the seven dates before it again: a back-dated record is a restatement, the frozen value stays", async () => {
    const k0 = addDays(today, 700);
    const k1 = addDays(k0, 1);
    const k2 = addDays(k0, 2);
    state.visits.set(k0, 14);
    expect((await runKey(snapshot(), k0, at9(k1))).outcome).toBe("SUCCEEDED");
    const frozen = () => rows("SELECT value::int AS v FROM mis_daily_value WHERE date = $1::date AND measure_code = 'opd.visits'", [k0]);
    expect((await frozen())[0].v).toBe(14);
    expect((await rows("SELECT count(*)::int AS n FROM mis_daily_value WHERE date = $1::date", [k0]))[0].n).toBe(3); // the three measures we define
    expect((await frozen())).toHaveLength(1);
    // a record entered later: the date now counts 15
    state.visits.set(k0, 15);
    expect((await runKey(snapshot(), k1, at9(k2))).outcome).toBe("SUCCEEDED");
    expect((await frozen())[0].v).toBe(14);
    const r = await rows("SELECT frozen_value::int AS f, new_value::int AS n, found_on::text AS on FROM mis_restatement WHERE date = $1::date AND measure_code = 'opd.visits'", [k0]);
    expect(r).toEqual([{ f: 14, n: 15, on: hospitalDate(at9(k2)) }]);
    // the same key again, and the next key with no new change: nothing more
    expect((await runKey(snapshot(), k1, at9(k2))).outcome).toBe("NOT_CLAIMED");
    await runKey(snapshot(), k2, at9(addDays(k2, 1)));
    expect(await rows("SELECT 1 FROM mis_restatement WHERE date = $1::date AND measure_code = 'opd.visits'", [k0])).toHaveLength(1);
    // it changes again: reported again
    state.visits.set(k0, 16);
    await runKey(snapshot(), addDays(k0, 3), at9(addDays(k0, 4)));
    expect((await rows("SELECT new_value::int AS n FROM mis_restatement WHERE date = $1::date AND measure_code = 'opd.visits' ORDER BY found_on", [k0])).map((x) => x.n)).toEqual([15, 16]);
    expect((await frozen())[0].v).toBe(14);
  });

  it("a null found to be a number is a restatement too; a date that is not over is skipped", async () => {
    const k = addDays(today, 720);
    let value = null;
    const reg = createMisModule({ measures: [{ code: "ipd.beds_occupied", count: async () => value }] });
    const job = reg.jobs.find((j) => j.name === JOB_NAMES.MIS_DAILY_SNAPSHOT);
    await runKey(job, k, at9(addDays(k, 1)));
    value = 41;
    await runKey(job, addDays(k, 1), at9(addDays(k, 2)));
    const r = await rows("SELECT frozen_value, new_value::int AS n FROM mis_restatement WHERE date = $1::date AND measure_code = 'ipd.beds_occupied'", [k]);
    expect(r).toEqual([{ frozen_value: null, n: 41 }]);
    const early = await runKey(job, today, new Date());
    expect([early.outcome, early.errorCode]).toEqual(["SKIPPED", "MIS_DATE_NOT_OVER"]);
  });

  it("the numbers search shows frozen values, restated ones with both, derived figures, and refuses a range over 92 days", async () => {
    const k0 = addDays(today, 700);
    const res = await president.browser.post(`${MIS}/numbers/search`, { from: addDays(k0, -1), to: addDays(k0, 1) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = numbersAnswer.parse(res.body);
    expect(body.days.map((d) => d.date)).toEqual([addDays(k0, -1), k0, addDays(k0, 1)]);
    const day = body.days[1];
    expect(day.frozen).toBe(true);
    expect(day.values.find((v) => v.code === "opd.visits")).toMatchObject({ value: 14, restated: { newValue: 16 } });
    expect(body.days[0].frozen).toBe(false);
    expect(body.restatements.filter((r) => r.date === k0).length).toBe(2);
    expect(day.derived).toHaveLength(3);
    const wide = await president.browser.post(`${MIS}/numbers/search`, { from: k0, to: addDays(k0, 92) });
    expect(wide.status).toBe(422);
    expect((await president.browser.post(`${MIS}/numbers/search`, { from: k0, to: addDays(k0, 91) })).status).toBe(200);
    expect((await plain.browser.post(`${MIS}/numbers/search`, { from: k0, to: k0 })).status).toBe(403);
  });

  it("the digest carries yesterday's numbers, the average of the seven days before and the restatements since the previous digest", async () => {
    const k = addDays(today, 740);
    for (let i = 8; i >= 1; i -= 1) { state.visits.set(addDays(k, -i), 10 + i); }
    // freeze D-8 to D-2 (each run also recounts the seven dates before it); D-5 is then back-dated, and the run for D-1 finds it
    for (let i = 8; i >= 2; i -= 1) await runKey(snapshot(), addDays(k, -i), at9(addDays(k, -i + 1)));
    state.visits.set(addDays(k, -5), 99); // back-dated: found at the recounts of the later keys
    await runKey(snapshot(), addDays(k, -1), at9(k));
    await build(k, at9(k));
    const id = (await rows("SELECT id::text AS id FROM mis_digest WHERE date = $1::date", [k]))[0].id;
    const d = (await ms.browser.get(`${MIS}/digests/${id}`)).body;
    const visits = d.numbers.measures.find((m) => m.code === "opd.visits");
    expect(visits.value).toBe(11); // 10 + 1: the day before the digest
    expect(visits.averageWhole).toBe(15); // the frozen values of the seven days before it: (18+17+16+15+14+13+12) / 7
    expect(d.restatements.some((r) => r.code === "opd.visits" && r.date === addDays(k, -5) && r.newValue === 99)).toBe(true);
  });
});

describe("the two platform signals", () => {
  it("jobs missed: a daily job with no success by its deadline is listed (the run, never a person); a success removes it; the digest's own job is left out", async () => {
    const now = at9(addDays(today, 800), 0);
    const date = hospitalDate(now);
    const first = await jobMissedSignal.evaluate(ctx.prisma, { now, threshold: 0 });
    const names = first.items.map((i) => i.ref);
    expect(names).toContain("hr.staff_exit");
    expect(names).not.toContain(JOB_NAMES.MIS_DIGEST);
    expect(first.count).toBe(names.length);
    expect(first.items.every((i) => i.linkKey === "background_jobs" && i.linkId === null && i.ownerStaffId === null)).toBe(true);
    await recordRun(ctx.prisma, { job: "hr.staff_exit", runKey: date, status: "SUCCEEDED", startedAt: now, finishedAt: now });
    const second = await jobMissedSignal.evaluate(ctx.prisma, { now, threshold: 0 });
    expect(second.items.map((i) => i.ref)).not.toContain("hr.staff_exit");
    // a larger threshold waits longer: right after the deadline nothing is late yet
    const shortly = await jobMissedSignal.evaluate(ctx.prisma, { now: new Date(startOfHospitalDay(date).getTime() + 8 * 3600_000 + 60_000), threshold: 0 });
    const later = await jobMissedSignal.evaluate(ctx.prisma, { now: new Date(startOfHospitalDay(date).getTime() + 8 * 3600_000 + 60_000), threshold: 24 });
    // 24 hours of grace: the key judged is the one before, so every item's key is a day earlier than with no grace
    expect(Math.min(...later.items.map((i) => i.since.length ? 1 : 0))).toBe(1);
    expect(later.items.every((i) => i.since < date)).toBe(true);
    expect(shortly.items.some((i) => i.since === date)).toBe(true);
  });

  it("alerts nobody acknowledged: lists the kind and level only, after the threshold, never the title or the digest's own alert", async () => {
    const t0 = new Date(Date.now() - 5 * 3600_000);
    const sourceId = randomUUID();
    const title = "Critical value: Potassium for Mr Secretname";
    const dept = await createDepartment(ctx.prisma);
    await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => raiseAlert(tx, { kind: "quality.serious_incident", sourceId, title, namedStaffId: ms.staffId, departmentId: dept.id, now: t0 }));
    const out = await alertUnacknowledgedSignal.evaluate(ctx.prisma, { now: new Date(), threshold: 2 });
    const mine = out.items.find((i) => i.linkId && i.since === t0.toISOString());
    expect(mine).toBeTruthy();
    expect(JSON.stringify(mine)).not.toContain("Secretname");
    expect(JSON.stringify(mine)).not.toContain("Potassium");
    expect(mine).toMatchObject({ linkKey: "alert", ownerStaffId: null });
    expect(out.items.some((i) => i.ref === ALERT_KINDS["mis.digest"].label)).toBe(false);
    const fresh = await alertUnacknowledgedSignal.evaluate(ctx.prisma, { now: new Date(), threshold: 72 });
    expect(fresh.items.find((i) => i.since === t0.toISOString())).toBeUndefined();
  });
});

describe("both jobs are overdue and caught up after their deadline", () => {
  const registry = () => new Map(mis.jobs.map((j) => [j.name, j]));
  it("their catch-up has a first date (the day the rules were first written), so the overdue rule applies", async () => {
    for (const job of mis.jobs.filter((j) => j.firstDate)) expect(await job.firstDate({ prisma: ctx.prisma })).toBe((await rows("SELECT to_char(public.hospital_date(min(created_at)), 'YYYY-MM-DD') AS d FROM mis_red_flag_rule_version"))[0].d);
  });

  it("after the deadline the digest of today and the snapshot of yesterday are candidates and overdue; before it, not; a success clears it", async () => {
    const day = addDays(today, 900);
    // the first date is the real day the rules were written: far behind `day`, so the 31-day window applies
    const after = new Date(startOfHospitalDay(day).getTime() + 10 * 3600_000); // 10:00, after 09:15 and 08:00
    const digestJob = registry().get(JOB_NAMES.MIS_DIGEST);
    const snapJob = registry().get(JOB_NAMES.MIS_DAILY_SNAPSHOT);
    expect(await candidateKeys(JOB_NAMES.MIS_DIGEST, { now: after, prisma: ctx.prisma, job: digestJob })).toContain(day);
    expect(await candidateKeys(JOB_NAMES.MIS_DAILY_SNAPSHOT, { now: after, prisma: ctx.prisma, job: snapJob })).toContain(addDays(day, -1));
    const early = new Date(startOfHospitalDay(day).getTime() + 3600_000);
    expect(await candidateKeys(JOB_NAMES.MIS_DIGEST, { now: early, prisma: ctx.prisma, job: digestJob })).not.toContain(day);
    const jobs = await listJobs({ prisma: ctx.prisma, now: () => after, jobs: [...registry().values()] });
    for (const name of [JOB_NAMES.MIS_DIGEST, JOB_NAMES.MIS_DAILY_SNAPSHOT]) {
      const j = jobs.jobs.find((x) => x.name === name);
      expect(j.overdue, name).toBe(true);
    }
    const lines = [];
    const alarm = await alarmOverdue({ registry: registry(), prisma: ctx.prisma, logger: { error: (o) => lines.push(o.job) }, now: after, workerStartedAt: null, alarmed: new Set() });
    expect(alarm).toBeGreaterThan(0);
    expect(lines).toEqual(expect.arrayContaining([JOB_NAMES.MIS_DIGEST, JOB_NAMES.MIS_DAILY_SNAPSHOT]));
    // a caught-up run builds the digest, marked late
    const run = await runJob({ prisma: ctx.prisma, config, logger: quiet, job: digestJob, runKey: day, workerId: "sweeper", triggeredBy: "SWEEPER", clock: { now: () => after } });
    expect(run.outcome).toBe("SUCCEEDED");
    expect((await rows("SELECT late FROM mis_digest WHERE date = $1::date", [day]))[0].late).toBe(true);
    const done = await candidateKeys(JOB_NAMES.MIS_DIGEST, { now: after, prisma: ctx.prisma, job: digestJob });
    expect(done).toContain(day); // candidates are listed; the sweeper drops the succeeded ones
    const afterRun = await listJobs({ prisma: ctx.prisma, now: () => after, jobs: [...registry().values()] });
    expect(afterRun.jobs.find((x) => x.name === JOB_NAMES.MIS_DIGEST).overdueKeys).not.toContain(day);
  });
});
