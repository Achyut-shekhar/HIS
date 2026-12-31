// Slice 33 (housekeeping area schedules, biomedical waste, licences and duties) probe regressions, one describe per finding:
//   FH-M1  a licence valid until 9999-12-31 or a duty due on it (the API took both) stopped facilities.compliance_alerts for every licence and duty; a FIXED duty far from today answered 500
//   FH-M2  the cleaning rounds job marked a round of yesterday MISSED while its window, which runs past midnight, was still open (and the cleaner was then refused)
//   FH-M3  correcting a waiting waste entry restarted its 48-hour storage clock (the Over 48 hours flag disappeared)
//   FH-M4  a FIXED duty kept stepping from its old first due date after its frequency or its mode changed
//   FH-M5  the database let a third person void another person's waste entry (E1: the recorder or the in-charge only, in the service AND the database)
//   FH-M6  recording an older period of validity closed the open renewal as RENEWED
//   FH-M7  the database let a signed-in person mark a round MISSED (E2: the job only, never a person)
//   FH-P1  a hospital-wide waste read let a former recorder of a unit correct (re-record) bags into it
//   FH-P2  the database let a correction be recorded by someone other than the person who voided the original
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { roundDueAt, roundIsLate, roundShouldBeMissed } from "@his/shared/facilities-compliance-rules";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { asSystem, Browser, createTestContext, createUnit, loginAs, ownerExec, resetRateLimits, setGrantExpiry, testDb } from "#test/helpers.js";
import { C, cleaningWorld, newArea, plantRound } from "#test/facilities-cleaning-fixtures.js";
import { flushWaiting, newEntry, plantEntry, W, wasteWorld } from "#test/facilities-waste-fixtures.js";
import { complianceWorld, F, key, newDuty, newLicence, rnd, termBody } from "#test/facilities-compliance-fixtures.js";
import { makeCleaningRounds } from "#modules/facilities/features/cleaning/cleaning.job.js";
import { raiseComplianceAlerts } from "#modules/facilities/features/compliance/compliance.job.js";

const MINUTE = 60_000;
const HOUR = 3_600_000;
let frozen = Date.now();
const clock = {
  now: () => new Date(frozen),
  set: (v) => {
    frozen = new Date(v).getTime();
  },
  advance: (ms) => {
    frozen += ms;
  },
};
let ctx;
let kw; // the cleaning world
let ww; // the waste world
let cw; // the licence and duty world
let app; // a raw his_app connection
const T = () => hospitalDate(new Date());

beforeAll(async () => {
  ctx = await createTestContext({ clock });
  [kw, ww, cw] = [await cleaningWorld(ctx), await wasteWorld(ctx), await complianceWorld(ctx)];
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 240_000);
afterAll(async () => {
  if (ww) await flushWaiting(ww, "2099-12-31"); // leave no waste waiting for the other files of this worker
  await app?.end();
  await ctx?.close();
});
beforeEach(async () => {
  clock.set(Date.now());
  await resetRateLimits(ctx.prisma);
});

/** Runs fn in a transaction as `userId` on the his_app connection; the SQLSTATE of the failure, or null when it worked. Always rolled back. */
async function as(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
const q = (sql, params = []) => (c) => c.query(sql, params);
const stateOf = async (roundId) => (await ownerExec("SELECT state::text AS state FROM fac_clean_round WHERE id = $1::uuid", [roundId])).rows[0].state;
const alertsOf = async (column, id) => (await ownerExec(`SELECT threshold::text AS t FROM fac_compliance_alert WHERE ${column} = $1::uuid`, [id])).rows.map((r) => r.t);

// ---- FH-M1: dates far from today
describe("FH-M1: a licence or duty dated 9999-12-31 is refused (422), so the alerts job and Record done never break", () => {
  it("the API refuses a licence valid until 9999-12-31 and a duty due on it; another licence still gets its Expired alert", async () => {
    const today = T();
    const lapsed = await newLicence(cw, { firstTerm: termBody({ validFrom: addDays(today, -365), validUntil: addDays(today, -1) }) });
    const far = await cw.admin.browser.post(
      `${F}/licences`,
      { kind: "TRADE", name: `Trade licence ${rnd()}`, authority: "Municipal office", ownerId: cw.owner.staffId, firstTerm: termBody({ validFrom: "2020-01-01", validUntil: "9999-12-31" }) },
      key(),
    );
    expect(far.status).toBe(422);
    const farDuty = await cw.admin.browser.post(
      `${F}/duties`,
      { name: `Lift inspection ${rnd()}`, kind: "INSPECTION", ownerId: cw.owner.staffId, frequencyMonths: null, firstDueOn: "9999-12-31" },
      key(),
    );
    expect(farDuty.status).toBe(422);
    await expect(asSystem(ctx.prisma, (tx) => raiseComplianceAlerts(tx, today))).resolves.toBeDefined();
    expect(await alertsOf("licence_id", lapsed.id)).toContain("EXPIRED");
  });

  it("a FIXED duty anchored far from today is refused at creation, never a 500 on Record done; an edit to such a due date is refused", async () => {
    for (const [firstDueOn, frequencyMonths] of [["9999-06-30", 12], ["0202-03-31", 1]]) {
      const made = await cw.admin.browser.post(
        `${F}/duties`,
        { name: `Annual return ${rnd()}`, kind: "RETURN", ownerId: cw.owner.staffId, frequencyMonths, mode: "FIXED", firstDueOn },
        key(),
      );
      expect(made.status, firstDueOn).toBe(422);
    }
    const d = await newDuty(cw, { frequencyMonths: 12, mode: "FIXED", firstDueOn: addDays(T(), 30) });
    const patched = await cw.admin.browser.patch(`${F}/duties/${d.id}`, { version: d.version, dueOn: "9999-12-31" });
    expect(patched.status).toBe(422);
  });

  it("the database refuses the same dates directly (its own CHECKs)", async () => {
    const d = await newDuty(cw, { frequencyMonths: 12, mode: "FIXED", firstDueOn: addDays(T(), 30) });
    const code = await as(cw.admin.user.id, q("UPDATE fac_statutory_duty SET first_due_on = DATE '9999-12-31', due_on = DATE '9999-12-31', version = version + 1 WHERE id = $1::uuid", [d.id]));
    expect(code).toBe("23514"); // the CHECK itself (without the version bump the version guard answers HIS41 first)
    const lic = await newLicence(cw, {});
    const term = await as(cw.admin.user.id, q("INSERT INTO fac_licence_term (licence_id, licence_number, valid_from, valid_until, filed_at, recorded_by_id) VALUES ($1::uuid, 'L-FAR', '2020-01-01', DATE '9999-12-31', 'Admin office', $2::uuid)", [lic.id, cw.admin.staffId]));
    expect(term).toBe("23514");
  });

  it("FH-V2: a FIXED duty whose due date passed 2199 through Record done can still change its frequency and mode", async () => {
    const d = await newDuty(cw, { name: `Five-yearly return ${rnd()}`, kind: "RETURN", frequencyMonths: 60, mode: "FIXED", firstDueOn: "2199-12-31" });
    const recorded = await cw.admin.browser.post(`${F}/duties/${d.id}/done`, { doneOn: T(), reference: `ACK-${rnd()}` }, key());
    expect(recorded.status, JSON.stringify(recorded.body)).toBe(201);
    expect(recorded.body.duty.dueOn).toBe("2204-12-31");
    const freq = await cw.admin.browser.patch(`${F}/duties/${d.id}`, { version: recorded.body.duty.version, frequencyMonths: 12 });
    expect(freq.status, JSON.stringify(freq.body)).toBe(200);
    const mode = await cw.admin.browser.patch(`${F}/duties/${d.id}`, { version: freq.body.duty.version, mode: "FROM_DONE" });
    expect(mode.status, JSON.stringify(mode.body)).toBe(200);
  });

  it("FH-V1: a round done 3 days ago and not inspected is in the menu count of rounds to inspect", async () => {
    const area = await newArea(kw);
    const before = (await kw.supervisor2.browser.get(`${C}/counts`)).body.toInspect;
    const done = { state: "'DONE'", done_at: "now()", done_by_id: `'${kw.hk.staffId}'` };
    await plantRound(kw, { area, roundOn: `'${addDays(T(), -3)}'`, dueAt: new Date(Date.now() - 5 * MINUTE), columns: done });
    expect((await kw.supervisor2.browser.get(`${C}/counts`)).body.toInspect - before).toBe(1);
  });
});

// ---- FH-M2: a round whose window runs past midnight
describe("FH-M2: the cleaning rounds job leaves a round of yesterday DUE while its window is still open", () => {
  it("the shared rule: a 23:30 round with a 90-minute window is not missed at 00:05, and is once its window has passed", () => {
    const round = { state: "DUE", roundOn: "2026-12-22", dueAt: roundDueAt("2026-12-22", "23:30"), windowMinutes: 90, doneAt: null };
    const jobRun = roundDueAt("2026-12-23", "00:05");
    expect(roundIsLate(round, jobRun)).toBe(false); // on time until 01:00
    expect(roundShouldBeMissed(round, "2026-12-23", jobRun)).toBe(false);
    expect(roundShouldBeMissed(round, "2026-12-23", roundDueAt("2026-12-23", "01:01"))).toBe(true);
  });

  it("the job keeps such a round DUE and the housekeeper marks it done; a round of yesterday whose window has ended is missed", async () => {
    const today = T();
    const area = await newArea(kw);
    // Due 10 minutes ago with a 90-minute window, on yesterday's date: the state a 23:30 round is in when the job runs at 00:05.
    const open = await plantRound(kw, { area, roundOn: `'${addDays(today, -1)}'`, dueAt: new Date(Date.now() - 10 * MINUTE), windowMinutes: 90 });
    const ended = await plantRound(kw, { area, roundOn: `'${addDays(today, -1)}'`, dueAt: new Date(Date.now() - 3 * HOUR), windowMinutes: 60 });
    await asSystem(ctx.prisma, (tx) => makeCleaningRounds(tx, today));
    expect(await stateOf(ended)).toBe("MISSED");
    expect(await stateOf(open)).toBe("DUE");
    const done = await kw.hk.browser.post(`${C}/rounds/${open}/done`, {});
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.round).toMatchObject({ state: "DONE", late: false });
  });

  it("the database refuses MISSED while the window is open, even by the job", async () => {
    const yesterday = addDays(T(), -1);
    const area = await newArea(kw);
    const id = await plantRound(kw, { area, roundOn: `'${yesterday}'`, dueAt: new Date(Date.now() - 10 * MINUTE), windowMinutes: 90 });
    const miss = q("UPDATE fac_clean_round SET state = 'MISSED', missed_at = now() WHERE id = $1::uuid", [id]);
    expect(await as(SYSTEM_USER_ID, miss)).toBe("HIS41");
  });
});

// ---- FH-M3: a correction keeps the storage age
describe("FH-M3: correcting a waiting waste entry keeps its 48-hour storage clock", () => {
  it("a corrected entry keeps the storage age of the bags it corrects (Over 48 hours stays)", async () => {
    const today = T();
    const id = await plantEntry({ unitId: ww.unit.id, staffId: ww.nurse.staffId, date: `'${addDays(today, -2)}'`, category: "RED", bags: 1, grams: 1500, recordedAt: new Date(Date.now() - 50 * HOUR) });
    const before = (await ww.nurse.browser.post(`${W}/entries/search`, { unitId: ww.unit.id, over48Only: true })).body.entries.map((e) => e.id);
    expect(before).toContain(id);
    const res = await ww.nurse.browser.post(`${W}/entries/${id}/correct`, { reason: "The weight was misread", category: "RED", bags: 1, weightKg: "1.2" }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.voided.status).toBe("VOIDED");
    expect(res.body.entry.flags).toEqual(["OVER_48_HOURS"]);
    expect(res.body.entry.ageHours).toBeGreaterThanOrEqual(49);
    const row = (await ww.nurse.browser.get(`${W}/waiting`)).body.rows.find((r) => r.unit.id === ww.unit.id && r.category === "RED");
    expect(row.flags).toEqual(["OVER_48_HOURS"]);
    const flagged = (await ww.nurse.browser.post(`${W}/entries/search`, { unitId: ww.unit.id, over48Only: true })).body.entries.map((e) => e.id);
    expect(flagged).toContain(res.body.entry.id);
  });
});

// ---- FH-M4: FIXED dates after a frequency or mode change
describe("FH-M4: a FIXED duty steps from its current due date after its frequency or mode changes", () => {
  const done = (id, doneOn) => cw.admin.browser.post(`${F}/duties/${id}/done`, { doneOn, reference: `ACK-${rnd()}` }, key());

  it("quarterly made annual: the next due date is the due date plus 12 months", async () => {
    const d = await newDuty(cw, { frequencyMonths: 3, mode: "FIXED", firstDueOn: "2020-01-31" });
    const first = await done(d.id, "2020-01-31");
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.duty.dueOn).toBe("2020-04-30");
    const patched = await cw.admin.browser.patch(`${F}/duties/${d.id}`, { version: first.body.duty.version, frequencyMonths: 12 });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    const second = await done(d.id, "2020-04-30");
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.duty.dueOn).toBe("2021-04-30");
  });

  it("From the date done made Fixed dates: the next due date is the due date plus the frequency", async () => {
    const d = await newDuty(cw, { frequencyMonths: 1, mode: "FROM_DONE", firstDueOn: "2020-01-31" });
    const first = await done(d.id, "2020-02-10");
    expect(first.body.duty.dueOn).toBe("2020-03-10");
    const patched = await cw.admin.browser.patch(`${F}/duties/${d.id}`, { version: first.body.duty.version, mode: "FIXED" });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    const second = await done(d.id, "2020-03-10");
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.duty.dueOn).toBe("2020-04-10");
  });
});

// ---- FH-M5: who may void a waste entry, in the database
describe("FH-M5: as his_app, only the recorder or the in-charge voids a waste entry", () => {
  it("a nurse of the unit who neither recorded the entry nor is the in-charge cannot void it (HIS41); the recorder and the in-charge can", async () => {
    const e = await newEntry(ww); // recorded by ww.nurse
    const voidAs = (who) =>
      q("UPDATE fac_waste_entry SET voided_at = now(), voided_by_id = $1::uuid, void_reason = 'Weighed on the wrong scale' WHERE id = $2::uuid", [who.staffId, e.id]);
    expect(await as(ww.nurse2.user.id, voidAs(ww.nurse2))).toBe("HIS41");
    expect(await as(ww.nurse.user.id, voidAs(ww.nurse))).toBeNull();
    expect(await as(ww.incharge.user.id, voidAs(ww.incharge))).toBeNull();
    // the service already says the same
    const api = await ww.nurse2.browser.post(`${W}/entries/${e.id}/correct`, { reason: "Weighed on the wrong scale", category: "YELLOW", bags: 2, weightKg: "2.4" }, key());
    expect(api.status).toBe(403);
  });
});

// ---- FH-P2: the correction is recorded by whoever voided the original, in the same transaction
describe("FH-P2: a correction is recorded only by the person who voided the original, in the same transaction", () => {
  const replaceAs = (staffId, e) => (c) =>
    c.query(
      `INSERT INTO fac_waste_entry (unit_id, entry_date, category, bags, grams, recorded_by_id, recorded_at, replaces_id)
       SELECT unit_id, entry_date, 'RED', 1, 1000, $1::uuid, recorded_at, id FROM fac_waste_entry WHERE id = $2::uuid`,
      [staffId, e.id],
    );
  const voidAs = (staffId, e) => (c) =>
    c.query("UPDATE fac_waste_entry SET voided_at = now(), voided_by_id = $1::uuid, void_reason = 'Wrong weight typed' WHERE id = $2::uuid", [staffId, e.id]);

  it("the recorder and the in-charge void and record the correction; a nurse, housekeeping or a login with no role cannot void; another person cannot record the replacement", async () => {
    const e = await newEntry(ww);
    const both = (who) => async (c) => {
      await voidAs(who.staffId, e)(c);
      await replaceAs(who.staffId, e)(c);
    };
    expect(await as(ww.nurse.user.id, both(ww.nurse))).toBeNull();
    expect(await as(ww.incharge.user.id, both(ww.incharge))).toBeNull();
    expect(await as(ww.nurse2.user.id, voidAs(ww.nurse2.staffId, e))).toBe("HIS41");
    expect(await as(ww.hk.user.id, voidAs(ww.hk.staffId, e))).toBe("HIS41");
    expect(await as(ww.plain.user.id, voidAs(ww.plain.staffId, e))).toBe("HIS41");
    const swapped = await as(ww.nurse.user.id, async (c) => {
      await voidAs(ww.nurse.staffId, e)(c); // the recorder voids it ...
      await c.query("SELECT set_config('app.user_id', $1, true)", [ww.nurse2.user.id]);
      await replaceAs(ww.nurse2.staffId, e)(c); // ... and another nurse records the "correction"
    });
    expect(swapped).toBe("HIS41");
  });
});

// ---- FH-M6: a renewal is closed only by a term that renews the licence
describe("FH-M6: recording an older period of validity leaves the open renewal open", () => {
  it("a 2018 period recorded while the renewal of the current term is open does not mark that renewal RENEWED", async () => {
    const today = T();
    const lic = await newLicence(cw, { firstTerm: termBody({ validFrom: addDays(today, -300), validUntil: addDays(today, 60) }) });
    const started = await cw.admin.browser.post(`${F}/licences/${lic.id}/renewals`, { appliedOn: addDays(today, -2), applicationRef: `APP-${rnd()}` }, key());
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    expect(started.body.licence.flags).toContain("RENEWAL_STARTED");
    const old = await cw.admin.browser.post(`${F}/licences/${lic.id}/terms`, termBody({ validFrom: "2018-01-01", validUntil: "2018-12-31" }), key());
    expect(old.status, JSON.stringify(old.body)).toBe(201);
    expect(old.body.licence.hasOpenRenewal).toBe(true);
    expect(old.body.licence.flags).toEqual(["RENEWAL_DUE", "RENEWAL_STARTED"]);
    expect(old.body.licence.renewals.map((r) => r.status)).toEqual(["OPEN"]);
  });
});

// ---- FH-M7: MISSED is the job's alone
describe("FH-M7: as his_app, only the job marks a round MISSED", () => {
  it("the supervisor and the housekeeper (signed-in people) are refused; the system user (the job) may", async () => {
    const yesterday = addDays(T(), -1);
    const area = await newArea(kw);
    const id = await plantRound(kw, { area, roundOn: `'${yesterday}'`, dueAt: new Date(roundDueAt(yesterday, "06:00")), windowMinutes: 60 });
    const miss = q("UPDATE fac_clean_round SET state = 'MISSED', missed_at = now() WHERE id = $1::uuid", [id]);
    expect(await as(kw.supervisor.user.id, miss)).toBe("HIS41");
    expect(await as(kw.hk.user.id, miss)).toBe("HIS41");
    expect(await as(SYSTEM_USER_ID, miss)).toBeNull();
  });
});

// ---- FH-P1: a hospital-wide waste read does not let a former recorder of a unit write that unit's waste
describe("FH-P1: a correction needs the right to record for the entry's unit (reading is not enough)", () => {
  it("refuses the correction once the record grant for the entry's unit has ended", async () => {
    const unitA = await createUnit(ctx.prisma, { kind: "WARD" });
    const unitB = await createUnit(ctx.prisma, { kind: "WARD" });
    const { user } = await loginAs(ctx, { roles: ["housekeeping"], unitId: unitA.id });
    const grant = async (code, unitId = null) =>
      asSystem(ctx.prisma, async (tx) => {
        const role = await tx.role.findUniqueOrThrow({ where: { code }, select: { id: true } });
        await tx.userRole.create({ data: { userId: user.id, roleId: role.id, unitId }, select: { id: true } });
      });
    await grant("housekeeping", unitB.id);
    await grant("quality_team");
    const freshLogin = async () => {
      await resetRateLimits(ctx.prisma);
      const b = new Browser(ctx.app);
      const res = await b.login(user.username, user.password);
      if (res.status !== 200) throw new Error(`login ${res.status}`);
      return b;
    };
    let browser = await freshLogin();
    const body = { unitId: unitA.id, date: hospitalDate(clock.now()), category: "YELLOW", bags: 2, weightKg: "2.5" };
    const made = await browser.post(`${W}/entries`, body, key());
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const [{ id: grantA }] = (
      await ownerExec(
        "SELECT ur.id::text AS id FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = $1::uuid AND ur.unit_id = $2::uuid AND r.code = 'housekeeping' AND ur.revoked_at IS NULL",
        [user.id, unitA.id],
      )
    ).rows;
    await setGrantExpiry(grantA, new Date(clock.now().getTime() - 60_000));
    browser = await freshLogin();
    expect((await browser.post(`${W}/entries`, body, key())).status).toBe(404);
    const seen = await browser.post(`${W}/entries/search`, { unitId: unitA.id, status: "WAITING" });
    expect(seen.status).toBe(200);
    const row = seen.body.entries.find((e) => e.id === made.body.entry.id);
    expect(row).toBeDefined();
    expect(row.youCan.correct).toBe(false);
    const corrected = await browser.post(`${W}/entries/${made.body.entry.id}/correct`, { reason: "Wrong weight typed", category: "RED", bags: 3, weightKg: "4" }, key());
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(403);
    const after = (await ownerExec("SELECT voided_at IS NULL AS waiting FROM fac_waste_entry WHERE id = $1::uuid", [made.body.entry.id])).rows[0];
    expect(after.waiting).toBe(true);
  });
});
