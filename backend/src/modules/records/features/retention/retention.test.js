// Retention rules (slice 26, E8, E14): the rules in force and their history, a proposed change decided by the medical superintendent (kind records.retention_change), past closures
// unchanged, and the database refusing a rule that is not the approved content of a proposal. Dates far in the future keep every other test's closings on the default rules.
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, resetRateLimits, testDb } from "#test/helpers.js";
import { RECORDS, closeStay, decide, endedLama, key, ok, recordsWorld, rows } from "#test/records-fixtures.js";

let ctx;
let r;
const year = new Date().getFullYear();
const future = (n) => `${year + n}-03-15`;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  r = await recordsWorld(ctx);
}, 300_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const propose = (body, who = r.officer, headers = key()) => who.browser.post(`${RECORDS}/retention-rules/proposals`, body, headers);
const rules = async (who = r.officer) => ok(await who.browser.get(`${RECORDS}/retention-rules`));
const rule = (cls, effectiveFrom, over = {}) => ({ class: cls, hold: false, years: 12, minorUntilAge: null, effectiveFrom, reason: "The hospital's records policy was revised", ...over });

describe("reading the rules", () => {
  it("lists the four defaults, one in force per class, for the officer and the superintendent; a nurse is refused", async () => {
    for (const who of [r.officer, r.ms]) {
      const body = await rules(who);
      expect(body.inForce.map((x) => x.class).sort()).toEqual(["DEATH", "GENERAL", "MINOR", "MLC"]);
      const general = body.inForce.find((x) => x.class === "GENERAL");
      expect(general).toMatchObject({ years: 10, hold: false, approvedBy: null });
      expect(body.inForce.find((x) => x.class === "MLC")).toMatchObject({ hold: true, years: null });
      expect(body.inForce.find((x) => x.class === "MINOR")).toMatchObject({ years: 10, minorUntilAge: 21 });
    }
    expect((await r.w.nurseA.browser.get(`${RECORDS}/retention-rules`)).status).toBe(403);
  });
});

describe("proposing and deciding a change", () => {
  it("is refused for a past date, a duplicate date or while one waits; the superintendent approves; the officer and the maker cannot; past closures keep their dates", async () => {
    const { admission } = await endedLama(ctx, r);
    const closed = await closeStay(r, admission);
    const before = closed.chart.retainUntil;

    expect((await propose(rule("GENERAL", "2020-01-01"))).status).toBe(422); // from today or later
    expect((await propose(rule("GENERAL", future(5), { hold: true }))).status).toBe(422); // a hold has no years
    expect((await propose(rule("GENERAL", future(5), { years: 0 }))).status).toBe(422);
    expect((await propose(rule("GENERAL", future(5)), r.ms)).status).toBe(403); // the superintendent decides, never proposes
    expect((await propose(rule("GENERAL", future(5)), r.officer, {})).status).toBe(400); // no key
    const k = key();
    const made = await propose(rule("GENERAL", future(5)), r.officer, k);
    expect(made.status).toBe(201);
    expect(made.body.approvalRequest).toMatchObject({ kind: "records.retention_change", status: "PENDING" });
    const id = made.body.approvalRequest.id;
    expect((await propose(rule("GENERAL", future(5)), r.officer, k)).body.approvalRequest.id).toBe(id); // a replay
    const pending = await propose(rule("GENERAL", future(6), { years: 15 }));
    expect(pending.status).toBe(409);
    expect(pending.body.code).toBe("retention_proposal_pending");
    expect(pending.body.approvalRequestId).toBe(id);

    const detail = (await r.ms.browser.get(`/api/v1/approvals/${id}`)).body.request.detail;
    expect(detail).toMatchObject({ class: "GENERAL", years: 12, effectiveFrom: future(5), stale: null });
    expect(detail.current).toMatchObject({ years: 10 });
    expect((await decide(r.officer, id)).status).toBe(403);
    const dec = await decide(r.ms, id);
    expect(dec.status, JSON.stringify(dec.body)).toBe(200);

    const all = await rules();
    const added = all.rules.find((x) => x.class === "GENERAL" && x.effectiveFrom === future(5));
    expect(added).toMatchObject({ years: 12, hold: false });
    expect(added.approvedBy).toBeTruthy();
    expect(all.inForce.find((x) => x.class === "GENERAL").years).toBe(10); // not in force until its date
    // the history is oldest first
    const generals = all.rules.filter((x) => x.class === "GENERAL").map((x) => x.effectiveFrom);
    expect([...generals].sort()).toEqual(generals);
    // a second rule for the same class and date is refused
    const dup = await propose(rule("GENERAL", future(5), { years: 20 }));
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("retention_rule_exists");
    // a closed record keeps the date it was closed with
    expect(ok(await r.officer.browser.get(`${RECORDS}/charts/${admission.id}`)).chart.chart.retainUntil).toBe(before);
  });

  it("the maker cannot decide their own proposal", async () => {
    const both = await loginAs(ctx, { roles: ["medical_records", "medical_superintendent"] });
    const made = ok(await propose(rule("DEATH", future(7), { years: 11 }), both), 201);
    const own = await decide(both, made.approvalRequest.id);
    expect(own.status).toBe(403);
    expect((await rules()).rules.some((x) => x.class === "DEATH" && x.effectiveFrom === future(7))).toBe(false);
    // a refusal leaves no rule and lets a new proposal for the class be made
    ok(await decide(r.ms, made.approvalRequest.id, "reject", "Ten years is what the policy says"));
    expect((await propose(rule("DEATH", future(7), { years: 11 }))).status).toBe(201);
  });

  it("a hold rule has no years; a proposal for a minor keeps the age rule", async () => {
    const hold = ok(await propose(rule("MLC", future(8), { hold: true, years: null })), 201);
    ok(await decide(r.ms, hold.approvalRequest.id));
    expect((await rules()).rules.find((x) => x.class === "MLC" && x.effectiveFrom === future(8))).toMatchObject({ hold: true, years: null });
    const minor = ok(await propose(rule("MINOR", future(8), { years: 12, minorUntilAge: 25 })), 201);
    ok(await decide(r.ms, minor.approvalRequest.id));
    expect((await rules()).rules.find((x) => x.class === "MINOR" && x.effectiveFrom === future(8))).toMatchObject({ years: 12, minorUntilAge: 25 });
    expect((await propose(rule("GENERAL", future(9), { minorUntilAge: 25 }))).status).toBe(422); // an age only for a minor's class
  });
});

describe("raw SQL as the app role", () => {
  it("cannot enter a rule that is not the approved content of a proposal, change a rule, or propose without being an officer", async () => {
    const app = new pg.Client({ connectionString: testDb().appUrl });
    await app.connect();
    const as = async (who, sql, params = []) => {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.user_id', $1, true)", [who.user?.id ?? who.userId]);
      let code = null;
      try {
        await app.query(sql, params);
      } catch (e) {
        code = e.code;
      }
      await app.query("ROLLBACK");
      return code;
    };
    try {
      for (const who of [r.officer, r.ms]) {
        expect(await as(who, "INSERT INTO mrd_retention_rule (class, years, hold, effective_from) VALUES ('GENERAL', 30, false, DATE '2099-01-01')")).toBe("HIS34");
      }
      expect(await as(r.ms, "UPDATE mrd_retention_rule SET years = 1 WHERE class = 'GENERAL'")).toBe("42501"); // no update grant at all
      const staff = (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [r.ms.user?.id ?? r.ms.userId]))[0].id;
      expect(await as(r.ms, "INSERT INTO mrd_retention_proposal (class, hold, years, effective_from, reason, proposed_by_staff_id) VALUES ('GENERAL', false, 5, DATE '2099-01-01', 'a reason', $1)", [staff])).toBe("HIS34"); // not an officer
      expect(await as(r.officer, "INSERT INTO mrd_retention_proposal (class, hold, years, effective_from, reason, proposed_by_staff_id) VALUES ('GENERAL', false, 5, DATE '2099-01-01', 'a reason', $1)", [staff])).toBe("HIS34"); // another's staff id
    } finally {
      await app.end();
    }
  });
});
