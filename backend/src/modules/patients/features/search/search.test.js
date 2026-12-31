// POST /patients/search against the real test database: each mode, what a
// result shows, the lookup log, the lookup limit and the extra cost of a
// number miss, and access. Every patient is synthetic and carries random
// words, so tests never find each other's patients.
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ageOn, hospitalDate } from "@his/shared/dates";
import { formatUhid, makeUhid } from "@his/shared/uhid";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { asSystem, Browser, createTestContext, createUnit, loginAs, ownerClient, probeModule, resetRateLimits } from "#test/helpers.js";
import { mergeRecords } from "#test/merge-fixtures.js";
import { createPatientsModule } from "../../index.js";
import { randomToken, syntheticMobile, syntheticPatient } from "../../seed/synthetic.js";
import { createPatientRecord, toDraft } from "../registration/registration.service.js";

const URL = "/api/v1/patients/search";

let owner;
beforeAll(async () => {
  owner = await ownerClient();
});
afterAll(async () => {
  await owner.end();
});

const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const lookupRows = (userId) =>
  rows("SELECT detail, detail::text AS raw, session_id FROM security_event WHERE kind = 'record_lookup' AND user_id = $1 ORDER BY occurred_at, id", [userId]);
const limitedRows = (userId) => rows("SELECT detail FROM security_event WHERE kind = 'record_lookup_limited' AND user_id = $1", [userId]);
const accessCount = async () => (await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS'"))[0].n;

/**
 * A patient written straight through the registration service (no duplicate
 * gate, so planted look-alikes can coexist), as the system user, with a real UHID.
 */
async function plant(prisma, over = {}) {
  const p = syntheticPatient(over);
  const { id, uhid } = await asSystem(prisma, (tx) => createPatientRecord(tx, toDraft(p, hospitalDate())));
  return { ...p, id, uhid };
}

/** What a merge will do (the merge slice): the loser becomes MERGED, pointing at the survivor. */
const merge = (loserId, survivorId) => mergeRecords(owner, survivorId, loserId);

/** A valid UHID that no patient has. */
async function freeUhid() {
  for (;;) {
    const uhid = makeUhid(randomInt);
    if ((await rows("SELECT 1 FROM patient WHERE uhid = $1", [uhid])).length === 0) return uhid;
  }
}

function expectProblem(res, status, code) {
  expect(res.headers["content-type"], JSON.stringify(res.body)).toMatch(/^application\/problem\+json/);
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body).toMatchObject({ status, code });
}

const ageNow = (birthDate) => ageOn(birthDate, hospitalDate()).years;

describe("POST /patients/search", () => {
  let ctx;
  let clerk;
  beforeAll(async () => {
    ctx = await createTestContext();
    clerk = await loginAs(ctx, { roles: ["front_office"] });
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetRateLimits(ctx.prisma));

  const search = (who, body) => who.browser.post(URL, body);
  const ids = (res) => res.body.data.map((p) => p.id);

  describe("by UHID", () => {
    it("a UHID typed with spaces finds the patient; the log holds the mode and the id, never the number", async () => {
      const p = await plant(ctx.prisma);
      const reader = await loginAs(ctx, { roles: ["cashier"] });
      const res = await search(reader, { by: "uhid", uhid: formatUhid(p.uhid) });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({
        data: [
          {
            id: p.id,
            uhid: p.uhid,
            status: "ACTIVE",
            mergedInto: null,
            deceased: null,
            foundByMergedUhid: null,
            fullName: p.fullName,
            sex: p.sex,
            birthDate: p.birth.date,
            birthDateEstimated: false,
            isUnknown: false,
            relative: null,
            mobileLast4: p.mobile.slice(-4),
            cityOrVillage: null,
            pinCode: null,
          },
        ],
        truncated: false,
      });
      const logged = await lookupRows(reader.user.id);
      expect(logged.map((r) => r.detail)).toEqual([{ subject: "patient", mode: "uhid", results: 1, ids: [p.id] }]);
      expect(logged[0].session_id).toEqual(expect.any(String));
      expect(logged[0].raw).not.toContain(p.uhid);
    });

    it("a wrong check digit is 422 on uhid, and nothing is logged", async () => {
      const p = await plant(ctx.prisma);
      const reader = await loginAs(ctx, { roles: ["cashier"] });
      const wrong = p.uhid.slice(0, 10) + String((Number(p.uhid[10]) + 1) % 10);
      const res = await search(reader, { by: "uhid", uhid: wrong });
      expectProblem(res, 422, "validation_failed");
      expect(res.body.errors).toEqual([{ field: "uhid", message: "One digit of this UHID is wrong; check the card" }]);
      expect(await lookupRows(reader.user.id)).toEqual([]);
    });

    it("a MERGED record's UHID finds its survivor, marked with the number typed", async () => {
      const survivor = await plant(ctx.prisma);
      const loser = await plant(ctx.prisma);
      await merge(loser.id, survivor.id);
      const res = await search(clerk, { by: "uhid", uhid: loser.uhid });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([expect.objectContaining({ id: survivor.id, status: "ACTIVE", mergedInto: null, foundByMergedUhid: loser.uhid })]);
    });

    it("a UHID nobody has is a miss: 200 with no rows, logged with 0 results", async () => {
      const reader = await loginAs(ctx, { roles: ["cashier"] });
      const uhid = await freeUhid();
      const res = await search(reader, { by: "uhid", uhid });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: [], truncated: false });
      expect((await lookupRows(reader.user.id)).map((r) => r.detail)).toEqual([{ subject: "patient", mode: "uhid", results: 0, ids: [] }]);
    });
  });

  describe("by mobile and old number", () => {
    it("a mobile finds every ACTIVE family member, by name, showing only its last 4 digits", async () => {
      const mobile = syntheticMobile();
      const t = randomToken();
      const c = await plant(ctx.prisma, { fullName: `Chitra ${t}`, mobile });
      const a = await plant(ctx.prisma, { fullName: `Anand ${t}`, mobile });
      const b = await plant(ctx.prisma, { fullName: `Bharat ${t}`, mobile });
      const gone = await plant(ctx.prisma, { fullName: `Anand ${t}`, mobile });
      await merge(gone.id, a.id);
      const reader = await loginAs(ctx, { roles: ["cashier"] });
      const res = await search(reader, { by: "mobile", mobile: `+91 ${mobile.slice(0, 5)} ${mobile.slice(5)}` });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(ids(res)).toEqual([a.id, b.id, c.id]);
      expect(res.body.data.every((s) => s.mobileLast4 === mobile.slice(-4) && !("mobile" in s))).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain(mobile);
      const logged = await lookupRows(reader.user.id);
      expect(logged.map((r) => r.detail)).toEqual([{ subject: "patient", mode: "mobile", results: 3, ids: [a.id, b.id, c.id] }]);
      expect(logged[0].raw).not.toContain(mobile);
    });

    it("an old hospital number finds its patient, typed in any case and spacing; a revoked one finds nobody", async () => {
      const mrn = `OLD/${randomToken().toUpperCase()}-9`;
      const p = await plant(ctx.prisma, { legacyMrn: mrn });
      const typed = ` ${mrn.slice(0, 5).toLowerCase()} ${mrn.slice(5)} `;
      const res = await search(clerk, { by: "legacyMrn", legacyMrn: typed });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(ids(res)).toEqual([p.id]);
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await owner.query("UPDATE patient_identifier SET revoked_at = now(), revoked_reason = 'Entered on the wrong patient' WHERE patient_id = $1", [p.id]);
      await owner.query("COMMIT");
      expect((await search(clerk, { by: "legacyMrn", legacyMrn: mrn })).body).toEqual({ data: [], truncated: false });
    });

    it("an old hospital number held by a MERGED record finds its survivor, marked with the merged UHID", async () => {
      const mrn = `M-${randomToken().toUpperCase()}`;
      const survivor = await plant(ctx.prisma);
      const loser = await plant(ctx.prisma, { legacyMrn: mrn });
      await merge(loser.id, survivor.id);
      const res = await search(clerk, { by: "legacyMrn", legacyMrn: mrn });
      expect(res.body.data).toEqual([expect.objectContaining({ id: survivor.id, foundByMergedUhid: loser.uhid })]);
    });
  });

  describe("by name", () => {
    it("a fold variant is found with the name and an age; the age narrows the results", async () => {
      const [t1, t2] = [randomToken(), randomToken()];
      const young = await plant(ctx.prisma, { fullName: `Laxmi ${t1} ${t2}`, sex: "FEMALE", birth: { kind: "DATE", date: "1990-05-01" } });
      const old = await plant(ctx.prisma, { fullName: `Laxmi ${t1} ${t2}`, sex: "FEMALE", birth: { kind: "DATE", date: "1960-05-01" } });
      const byAge = await search(clerk, { by: "name", name: `Lakshmi ${t1} ${t2}`, birth: { kind: "AGE", years: ageNow("1990-05-01") } });
      expect(byAge.status, JSON.stringify(byAge.body)).toBe(200);
      expect(ids(byAge)).toEqual([young.id]);
      const byDate = await search(clerk, { by: "name", name: `Smt. lakshmi  ${t1.toLowerCase()} ${t2}`, birth: { kind: "DATE", date: "1960-01-15" } });
      expect(ids(byDate)).toEqual([old.id]);
    });

    it("the sex filter keeps only that sex; without it both are found", async () => {
      const name = `${randomToken()} ${randomToken()} Kumar`;
      const date = "1985-03-03";
      const f = await plant(ctx.prisma, { fullName: name, sex: "FEMALE", birth: { kind: "DATE", date } });
      const m = await plant(ctx.prisma, { fullName: name, sex: "MALE", birth: { kind: "DATE", date } });
      const birth = { kind: "DATE", date };
      expect(ids(await search(clerk, { by: "name", name, birth, sex: "FEMALE" }))).toEqual([f.id]);
      expect(ids(await search(clerk, { by: "name", name, birth, sex: "MALE" }))).toEqual([m.id]);
      expect(ids(await search(clerk, { by: "name", name, birth })).sort()).toEqual([f.id, m.id].sort());
    });

    it("the closest name comes first: a longer name holding every typed word comes after the exact one", async () => {
      // Both hold every typed word (word similarity 1); the tie goes to the closer whole name.
      const [t1, t2, t3] = [randomToken(), randomToken(), randomToken()];
      const date = "1975-07-07";
      const longer = await plant(ctx.prisma, { fullName: `${t1} ${t2} ${t3} ${randomToken()}`, birth: { kind: "DATE", date } });
      const exact = await plant(ctx.prisma, { fullName: `${t1} ${t2} ${t3}`, birth: { kind: "DATE", date } });
      const res = await search(clerk, { by: "name", name: `${t1} ${t2} ${t3}`, birth: { kind: "DATE", date } });
      expect(ids(res)).toEqual([exact.id, longer.id]);
    });

    it("21 matches give 20 rows and truncated; the log lists the 20 shown", async () => {
      const name = `${randomToken()} ${randomToken()} Devi`;
      const birth = { kind: "DATE", date: "1970-01-01" };
      for (let i = 0; i < 21; i++) await plant(ctx.prisma, { fullName: name, sex: "FEMALE", birth });
      const reader = await loginAs(ctx, { roles: ["cashier"] });
      const res = await search(reader, { by: "name", name, birth });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(20);
      expect(res.body.truncated).toBe(true);
      expect(new Set(ids(res)).size).toBe(20);
      const [logged] = await lookupRows(reader.user.id);
      expect(logged.detail).toEqual({ subject: "patient", mode: "name", results: 20, ids: ids(res) });
    });

    it("MERGED records are left out of name and mobile results", async () => {
      const name = `${randomToken()} ${randomToken()} Singh`;
      const mobile = syntheticMobile();
      const birth = { kind: "DATE", date: "1980-08-08" };
      const survivor = await plant(ctx.prisma, { fullName: name, birth, mobile });
      const loser = await plant(ctx.prisma, { fullName: name, birth, mobile });
      expect(ids(await search(clerk, { by: "name", name, birth })).sort()).toEqual([survivor.id, loser.id].sort());
      await merge(loser.id, survivor.id);
      expect(ids(await search(clerk, { by: "name", name, birth }))).toEqual([survivor.id]);
      expect(ids(await search(clerk, { by: "mobile", mobile }))).toEqual([survivor.id]);
    });

    it("a name search logs the ids found, never the name or the date of birth", async () => {
      const [t1, t2] = [randomToken(), randomToken()];
      const birth = { kind: "DATE", date: "1966-06-16" };
      const p = await plant(ctx.prisma, { fullName: `${t1} ${t2}`, birth });
      const reader = await loginAs(ctx, { roles: ["cashier"] });
      expect(ids(await search(reader, { by: "name", name: `${t1} ${t2}`, birth }))).toEqual([p.id]);
      const [logged] = await lookupRows(reader.user.id);
      expect(logged.detail).toEqual({ subject: "patient", mode: "name", results: 1, ids: [p.id] });
      for (const value of [t1, t2, t1.toLowerCase(), t2.toLowerCase(), birth.date]) expect(logged.raw).not.toContain(value);
    });

    it("a name without a birth, a future date of birth, or only titles is 422, and nothing is logged", async () => {
      const reader = await loginAs(ctx, { roles: ["cashier"] });
      const noBirth = await search(reader, { by: "name", name: `${randomToken()} Devi` });
      expectProblem(noBirth, 422, "validation_failed");
      expect(noBirth.body.errors).toEqual([{ field: "birth", message: "Enter the age or the date of birth" }]);
      const future = await search(reader, { by: "name", name: `${randomToken()} Devi`, birth: { kind: "DATE", date: "2999-01-01" } });
      expectProblem(future, 422, "validation_failed");
      expect(future.body.errors).toEqual([{ field: "birth.date", message: "Date of birth cannot be in the future" }]);
      const titles = await search(reader, { by: "name", name: "Mr. Dr", birth: { kind: "AGE", years: 40 } });
      expectProblem(titles, 422, "validation_failed");
      expect(titles.body.errors).toEqual([{ field: "name", message: "Enter a name, not only titles such as Mr or Smt" }]);
      expect(await lookupRows(reader.user.id)).toEqual([]);
    });
  });

  it("a search opens no chart: it writes no ACCESS row", async () => {
    const p = await plant(ctx.prisma);
    const before = await accessCount();
    expect(ids(await search(clerk, { by: "uhid", uhid: p.uhid }))).toEqual([p.id]);
    expect(await accessCount()).toBe(before);
  });

  it("unknown modes and extra fields are 422", async () => {
    expectProblem(await search(clerk, { by: "email", email: "x@example.com" }), 422, "validation_failed");
    expectProblem(await search(clerk, { by: "mobile", mobile: "6123456789", status: "MERGED" }), 422, "validation_failed");
  });

  describe("access", () => {
    it("401 without a session; 403 without the CSRF token; neither is logged as a lookup", async () => {
      const anonymous = new Browser(ctx.app);
      await anonymous.get("/api/v1/auth/csrf");
      expectProblem(await anonymous.post(URL, { by: "mobile", mobile: "6123456789" }), 401, "auth_required");
      const who = await loginAs(ctx, { roles: ["front_office"] });
      const noCsrf = who.browser.clone();
      for (const [k, c] of noCsrf.cookies) if (c.name === "__Host-his_csrf") noCsrf.cookies.delete(k);
      expectProblem(await noCsrf.post(URL, { by: "mobile", mobile: "6123456789" }), 403, "csrf_failed");
      expect(await lookupRows(who.user.id)).toEqual([]);
    });

    it("403 for it_admin and for a unit-only grant, before validation, the limiter or any log", async () => {
      const admin = await loginAs(ctx, { roles: ["it_admin"] });
      expectProblem(await search(admin, { by: "mobile", mobile: "6123456789" }), 403, "forbidden");
      expectProblem(await search(admin, { by: "nope" }), 403, "forbidden");
      const unit = await createUnit(ctx.prisma);
      const unitClerk = await loginAs(ctx, { roles: ["front_office"], unitId: unit.id });
      expectProblem(await search(unitClerk, { by: "mobile", mobile: "6123456789" }), 403, "forbidden");
      expect(await lookupRows(admin.user.id)).toEqual([]);
      expect(await lookupRows(unitClerk.user.id)).toEqual([]);
      expect(await rows("SELECT key FROM rate_limit WHERE key LIKE '%' || $1 || '%'", [admin.user.id])).toEqual([]);
    });
  });
});

describe("POST /patients/search and the lookup limit", () => {
  const limitsOf = (points) => ({ window: { points, durationSec: 60 }, day: { points: 1000, durationSec: 86_400 }, numberMissExtra: 2 });
  let ctx;
  beforeAll(async () => {
    ctx = await createTestContext({ modules: [createPatientsModule({ limits: limitsOf(4) }), probeModule] });
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetRateLimits(ctx.prisma));

  const search = (who, body) => who.browser.post(URL, body);

  it("past the limit: 429 with Retry-After; one record_lookup_limited row, not one per refusal", async () => {
    const p = await plant(ctx.prisma);
    const clerk = await loginAs(ctx, { roles: ["front_office"] });
    for (let i = 0; i < 4; i++) expect((await search(clerk, { by: "uhid", uhid: p.uhid })).status).toBe(200);
    const refused = await search(clerk, { by: "uhid", uhid: p.uhid });
    expectProblem(refused, 429, "rate_limited");
    expect(Number(refused.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(refused.body.retryAfterSec).toBe(Number(refused.headers["retry-after"]));
    expectProblem(await search(clerk, { by: "uhid", uhid: p.uhid }), 429, "rate_limited");
    expect(await limitedRows(clerk.user.id)).toEqual([{ detail: { limiter: "patient_lookup_15m" } }]);
    expect(await lookupRows(clerk.user.id)).toHaveLength(4); // a refused search reads nothing and logs no lookup
  });

  it("a number miss costs 3 points: a UHID, mobile or old-number miss and one more search use up 4", async () => {
    const p = await plant(ctx.prisma);
    const misses = [
      { by: "uhid", uhid: await freeUhid() },
      { by: "mobile", mobile: syntheticMobile() },
      { by: "legacyMrn", legacyMrn: `NONE-${randomToken().toUpperCase()}` },
    ];
    for (const miss of misses) {
      const clerk = await loginAs(ctx, { roles: ["front_office"] });
      const res = await search(clerk, miss);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data).toEqual([]);
      expect((await search(clerk, { by: "uhid", uhid: p.uhid })).status).toBe(200);
      expectProblem(await search(clerk, { by: "uhid", uhid: p.uhid }), 429, "rate_limited");
    }
  });

  it("a hit and a name miss cost 1 point each", async () => {
    const p = await plant(ctx.prisma);
    const clerk = await loginAs(ctx, { roles: ["front_office"] });
    const nameMiss = { by: "name", name: `${randomToken()} ${randomToken()}`, birth: { kind: "AGE", years: 40 } };
    expect((await search(clerk, nameMiss)).body.data).toEqual([]);
    expect((await search(clerk, nameMiss)).body.data).toEqual([]);
    expect((await search(clerk, { by: "uhid", uhid: p.uhid })).body.data).toHaveLength(1);
    expect((await search(clerk, { by: "uhid", uhid: p.uhid })).body.data).toHaveLength(1);
    expectProblem(await search(clerk, nameMiss), 429, "rate_limited");
  });

  it("the miss that crosses the limit is the one logged crossing", async () => {
    const clerk = await loginAs(ctx, { roles: ["front_office"] });
    const p = await plant(ctx.prisma);
    expect((await search(clerk, { by: "uhid", uhid: p.uhid })).status).toBe(200); // 1
    expect((await search(clerk, { by: "uhid", uhid: p.uhid })).status).toBe(200); // 2
    expect((await search(clerk, { by: "mobile", mobile: syntheticMobile() })).status).toBe(200); // 3 + 2 = 5: over 4
    expect(await limitedRows(clerk.user.id)).toEqual([{ detail: { limiter: "patient_lookup_15m" } }]);
    expectProblem(await search(clerk, { by: "uhid", uhid: p.uhid }), 429, "rate_limited");
    expect(await limitedRows(clerk.user.id)).toHaveLength(1);
  });

  it("another user is unaffected", async () => {
    const p = await plant(ctx.prisma);
    const a = await loginAs(ctx, { roles: ["front_office"] });
    const b = await loginAs(ctx, { roles: ["front_office"] });
    for (let i = 0; i < 5; i++) await search(a, { by: "uhid", uhid: p.uhid });
    expectProblem(await search(a, { by: "uhid", uhid: p.uhid }), 429, "rate_limited");
    expect((await search(b, { by: "uhid", uhid: p.uhid })).status).toBe(200);
  });

  it("422s cost no point and write no log: a bad check digit, a future birth date, titles only, a missing birth", async () => {
    const p = await plant(ctx.prisma);
    const clerk = await loginAs(ctx, { roles: ["front_office"] });
    const wrong = p.uhid.slice(0, 10) + String((Number(p.uhid[10]) + 1) % 10);
    for (let i = 0; i < 5; i++) {
      expect((await search(clerk, { by: "uhid", uhid: wrong })).status).toBe(422);
      expect((await search(clerk, { by: "name", name: "Ramesh Devi", birth: { kind: "DATE", date: "2999-01-01" } })).status).toBe(422);
      expect((await search(clerk, { by: "name", name: "Smt Mrs", birth: { kind: "AGE", years: 30 } })).status).toBe(422);
      expect((await search(clerk, { by: "name", name: "Ramesh Devi" })).status).toBe(422);
    }
    expect(await lookupRows(clerk.user.id)).toEqual([]);
    for (let i = 0; i < 4; i++) expect((await search(clerk, { by: "uhid", uhid: p.uhid })).status).toBe(200);
    expectProblem(await search(clerk, { by: "uhid", uhid: p.uhid }), 429, "rate_limited");
  });

  it("a name that folds to one letter is 422 on name before the limiter: no point, no log; 'Om' and 'ab' search", async () => {
    const typed = ["aa", "Aaa", "Mr aa", "bh", "ee"];
    // Each passes the contract's "one 2-letter word" rule as typed; the fold leaves one letter.
    const keys = await rows("SELECT his_name_key(n) AS key FROM unnest($1::text[]) AS n", [typed]);
    expect(keys.map((k) => k.key.length)).toEqual(typed.map(() => 1));

    const clerk = await loginAs(ctx, { roles: ["front_office"] });
    const birth = { kind: "AGE", years: 40 };
    for (const name of typed) {
      const res = await search(clerk, { by: "name", name, birth });
      expectProblem(res, 422, "validation_failed");
      expect(res.body.errors).toEqual([{ field: "name", message: "Enter more of the name: this is too short to search by" }]);
    }
    expect(await lookupRows(clerk.user.id)).toEqual([]);
    expect(await rows("SELECT key FROM rate_limit WHERE key LIKE '%' || $1 || '%'", [clerk.user.id])).toEqual([]);

    for (const name of ["Om", "ab"]) expect((await search(clerk, { by: "name", name, birth })).status).toBe(200);
    expect((await lookupRows(clerk.user.id)).map((r) => r.detail.mode)).toEqual(["name", "name"]);
  });

  it("the counters are per user, not per session: a second login of the same user is limited too", async () => {
    const p = await plant(ctx.prisma);
    const clerk = await loginAs(ctx, { roles: ["front_office"] });
    for (let i = 0; i < 4; i++) await search(clerk, { by: "uhid", uhid: p.uhid });
    const again = new Browser(ctx.app);
    expect((await again.login(clerk.user.username, clerk.user.password)).status).toBe(200);
    expectProblem(await again.post(URL, { by: "uhid", uhid: p.uhid }), 429, "rate_limited");
  });
});
