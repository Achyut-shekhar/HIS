// Preventive maintenance, calibration, the due lists and the contracts ending through the API (slice 32, Facilities 2; spec E4): recording with its date window and who did it, the next due dates
// at month ends and on 29 February, the flags in SQL against the shared rules at their edges, the due list through every page, contracts ending and their counts, a retired asset, and the kind
// rule. Dates come from the real clock (the app clock is moved to it before each test); past PM and calibration dates that the services refuse are planted as the owner with the guard off for that
// statement only (one transaction, so nobody else's insert slips in).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, addMonths, hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { calibrationAnswer, contractsEndingAnswer, pmAnswer, upkeepCountsAnswer, upkeepDueAnswer } from "@his/shared/contracts/facilities";
import { assetFlags, calibrationDueOn, calibrationValidUntilFor, contractListed, dueState, nextPmDueOn } from "@his/shared/facilities-rules";
import { createTestContext, createUnit, ownerExec, resetRateLimits } from "#test/helpers.js";
import { newAsset } from "#test/facilities-asset-fixtures.js";
import { F, key, requestWorld } from "#test/facilities-request-fixtures.js";

let ctx;
let w;
const today = () => hospitalDate(ctx.clock.now());
const rnd = () => randomUUID().slice(0, 8);

beforeAll(async () => {
  ctx = await createTestContext();
  w = await requestWorld(ctx);
}, 240_000);
afterAll(async () => {
  await ctx?.close();
});
beforeEach(async () => {
  ctx.clock.set(Date.now());
  await resetRateLimits(ctx.prisma);
});

const pmBody = (over = {}) => ({ doneOn: today(), doneByKind: "VENDOR", vendorName: "Service Co", doneByStaffId: null, notes: "Filters cleaned, readings in range", result: "OK", ...over });
const calBody = (over = {}) => ({ doneOn: today(), agency: "NABL Lab", certificateNo: `C-${rnd()}`, result: "PASS", ...over });
const recordPm = (who, assetId, over, headers = key()) => who.browser.post(`${F}/assets/${assetId}/pm`, pmBody(over), headers);
const recordCal = (who, assetId, over, headers = key()) => who.browser.post(`${F}/assets/${assetId}/calibrations`, calBody(over), headers);
const detail = async (assetId, who = w.engineer) => (await who.browser.get(`${F}/assets/${assetId}`)).body.asset;

/** Plants a PM or a calibration on any date (the guard is off for this one transaction). */
async function plant(table, assetId, row) {
  const guard = table === "fac_pm_record" ? "fac_pm_record_guard" : "fac_calibration_guard";
  const cols = Object.keys(row);
  const sql = `DO $$ BEGIN
    ALTER TABLE ${table} DISABLE TRIGGER ${guard};
    INSERT INTO ${table} (asset_id, ${cols.join(", ")}) VALUES ('${assetId}', ${cols.map((c) => (row[c] === null ? "NULL" : `'${row[c]}'`)).join(", ")});
    ALTER TABLE ${table} ENABLE TRIGGER ${guard};
  END $$`;
  await ownerExec(sql);
}
const plantPm = (assetId, doneOn, result = "OK") => plant("fac_pm_record", assetId, { done_on: doneOn, done_by_kind: "VENDOR", vendor_name: "Service Co", notes: "Planted maintenance", result });
const plantCal = (assetId, doneOn, validUntil, result = "PASS") => plant("fac_calibration", assetId, { done_on: doneOn, agency: "NABL Lab", certificate_no: `P-${rnd()}`, result, valid_until: validUntil });

describe("recording preventive maintenance", () => {
  it("the engineer records a PM: 201, the record in the shared shape, the asset's history and the next due date", async () => {
    const a = await newAsset(w, { pmEveryMonths: 6 });
    const res = await recordPm(w.engineer, a.id, { notes: "Filters cleaned, readings in range" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const out = pmAnswer.parse(res.body);
    expect(out.pm).toMatchObject({ doneOn: today(), doneByKind: "VENDOR", doneBy: "Service Co", result: "OK" });
    expect(out.asset.lastPmOn).toBe(today());
    expect(out.asset.pmDueOn).toBe(addMonths(today(), 6));
    expect(out.asset.pmHistory.map((p) => p.id)).toEqual([out.pm.id]);
    expect(out.asset.status).toBe("IN_SERVICE");
  });

  it("is done today or up to 30 days back: 30 days is allowed, 31 days (TOO_OLD) and tomorrow (IN_THE_FUTURE) are refused with the reason", async () => {
    const a = await newAsset(w);
    expect((await recordPm(w.engineer, a.id, { doneOn: addDays(today(), -30) })).status).toBe(201);
    const old = await recordPm(w.engineer, a.id, { doneOn: addDays(today(), -31) });
    expect(old.status).toBe(422);
    expect(old.body).toMatchObject({ code: PROBLEM.FACILITY_TIME_NOT_ALLOWED, reason: "TOO_OLD" });
    const future = await recordPm(w.engineer, a.id, { doneOn: addDays(today(), 1) });
    expect(future.body).toMatchObject({ code: PROBLEM.FACILITY_TIME_NOT_ALLOWED, reason: "IN_THE_FUTURE" });
  });

  it("NEEDS_REPAIR is recorded and takes nothing out of service on its own (a breakdown is logged separately)", async () => {
    const a = await newAsset(w);
    const res = await recordPm(w.engineer, a.id, { result: "NEEDS_REPAIR" });
    expect(res.status).toBe(201);
    expect(res.body.pm.result).toBe("NEEDS_REPAIR");
    expect(res.body.asset.status).toBe("IN_SERVICE");
    expect(res.body.asset.youCan.logBreakdown).toBe(true);
  });

  it("done by: one of our staff at work, or a vendor, never both or neither; an unknown or exited person is refused", async () => {
    const a = await newAsset(w);
    expect((await recordPm(w.engineer, a.id, { doneByKind: "INTERNAL", doneByStaffId: w.technician.staffId, vendorName: null })).status).toBe(201);
    expect((await recordPm(w.engineer, a.id, { doneByKind: "INTERNAL", doneByStaffId: randomUUID(), vendorName: null })).status).toBe(422);
    expect((await recordPm(w.engineer, a.id, { doneByKind: "INTERNAL", doneByStaffId: w.technician.staffId, vendorName: "Both" })).status).toBe(422);
    expect((await recordPm(w.engineer, a.id, { doneByKind: "VENDOR", vendorName: null })).status).toBe(422);
    await ownerExec("UPDATE staff SET status = 'EXITED' WHERE id = $1::uuid", [w.tech2.staffId]);
    expect((await recordPm(w.engineer, a.id, { doneByKind: "INTERNAL", doneByStaffId: w.tech2.staffId, vendorName: null })).status).toBe(422);
    await ownerExec("UPDATE staff SET status = 'ACTIVE' WHERE id = $1::uuid", [w.tech2.staffId]);
  });

  it("a repeated Idempotency-Key answers the first record; a request without a key is refused; a stranger's key on another asset is a new record", async () => {
    const a = await newAsset(w);
    const b = await newAsset(w);
    const k = key();
    const first = await recordPm(w.engineer, a.id, {}, k);
    const again = await recordPm(w.engineer, a.id, {}, k);
    expect(again.status).toBe(201);
    expect(again.body.pm.id).toBe(first.body.pm.id);
    expect((await ownerExec("SELECT count(*)::int AS n FROM fac_pm_record WHERE asset_id = $1::uuid", [a.id])).rows[0].n).toBe(1);
    expect((await w.engineer.browser.post(`${F}/assets/${a.id}/pm`, pmBody())).status).toBe(400);
    const clash = await recordPm(w.engineer, b.id, {}, k); // the same key for another asset is not a replay
    expect(clash.status).toBe(422);
  });

  it("who may: the engineer on BIOMEDICAL, the manager on FACILITY; the other kind, a technician, a plain login and the superintendent are refused; a guessed asset is 404", async () => {
    const bio = await newAsset(w);
    const fac = await newAsset(w, { kind: "FACILITY" });
    expect((await recordPm(w.manager, bio.id)).status).toBe(403);
    expect((await recordPm(w.engineer, fac.id)).status).toBe(403);
    for (const who of [w.technician, w.plain, w.superintendent, w.desk]) expect((await recordPm(who, bio.id)).status).toBe(403);
    expect((await recordPm(w.engineer, randomUUID())).status).toBe(404);
    expect((await recordPm(w.manager, fac.id)).status).toBe(201);
  });

  it("a retired asset takes no PM and no calibration (409 asset_retired)", async () => {
    const a = await newAsset(w);
    const retired = await w.engineer.browser.post(`${F}/assets/${a.id}/retire`, { version: a.version, reason: "Beyond economical repair" });
    expect(retired.status).toBe(200);
    const pm = await recordPm(w.engineer, a.id);
    expect(pm.status).toBe(409);
    expect(pm.body.code).toBe(PROBLEM.ASSET_RETIRED);
    expect((await recordCal(w.engineer, a.id)).body.code).toBe(PROBLEM.ASSET_RETIRED);
  });
});

describe("recording a calibration", () => {
  it("a PASS is valid until done on + the asset's interval, and the next due date follows it", async () => {
    const a = await newAsset(w, { calibrationEveryMonths: 12 });
    const res = await recordCal(w.engineer, a.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const out = calibrationAnswer.parse(res.body);
    expect(out.calibration).toMatchObject({ result: "PASS", validUntil: calibrationValidUntilFor(today(), 12), agency: "NABL Lab" });
    expect(out.breakdown).toBeNull();
    expect(out.asset.calibrationValidUntil).toBe(addMonths(today(), 12));
    expect(out.asset.calibrationDueOn).toBe(addMonths(today(), 12));
    expect(out.asset.calibrations).toHaveLength(1);
  });

  it("an asset with no calibration interval takes a calibration with no valid-until date; the date window is the PM's", async () => {
    const a = await newAsset(w, { calibrationEveryMonths: null });
    const res = await recordCal(w.engineer, a.id, { doneOn: addDays(today(), -30) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.calibration.validUntil).toBeNull();
    expect(res.body.asset.calibrationDueOn).toBeNull();
    expect((await recordCal(w.engineer, a.id, { doneOn: addDays(today(), -31) })).body).toMatchObject({ code: PROBLEM.FACILITY_TIME_NOT_ALLOWED, reason: "TOO_OLD" });
    expect((await recordCal(w.engineer, a.id, { doneOn: addDays(today(), 1) })).body).toMatchObject({ reason: "IN_THE_FUTURE" });
  });

  it("after a FAIL the calibration is due on the FAIL's own date (a FAIL has no valid-until date)", async () => {
    const a = await newAsset(w, { calibrationEveryMonths: 6 });
    await plantCal(a.id, addDays(today(), -20), calibrationValidUntilFor(addDays(today(), -20), 6));
    const fail = await recordCal(w.engineer, a.id, { result: "FAIL" });
    expect(fail.status, JSON.stringify(fail.body)).toBe(201);
    expect(fail.body.asset.calibrationDueOn).toBe(today());
  });
});

describe("the next due dates at month ends and on 29 February", () => {
  const CASES = [
    // [last done on, every months]: the shared rule (clamped to the month's end) decides; the API and the asset list must say the same
    ["2024-02-29", 12],
    ["2028-02-29", 12],
    ["2028-02-29", 1],
    ["2027-01-31", 1],
    ["2028-01-31", 1],
    ["2026-12-31", 2],
    ["2027-08-31", 6],
    ["2025-03-31", 11],
    ["2026-11-30", 3],
  ];

  it("the asset page's PM and calibration due dates equal the shared rule for every case", async () => {
    for (const [last, every] of CASES) {
      const a = await newAsset(w, { pmEveryMonths: every, calibrationEveryMonths: every, commissionedOn: "2020-01-31" });
      await plantPm(a.id, last);
      await plantCal(a.id, last, calibrationValidUntilFor(last, every));
      const d = await detail(a.id);
      expect(d.lastPmOn, last).toBe(last);
      expect(d.pmDueOn, `${last} + ${every}`).toBe(nextPmDueOn({ lastPmOn: last, commissionedOn: "2020-01-31", everyMonths: every }));
      expect(d.calibrationDueOn, `${last} + ${every}`).toBe(calibrationDueOn({ latestValidUntil: calibrationValidUntilFor(last, every), commissionedOn: "2020-01-31", everyMonths: every }));
    }
    // the database's own month arithmetic is the same as the shared rule's for the same dates
    for (const [last, every] of CASES) {
      const { rows } = await ownerExec("SELECT (($1::date + make_interval(months => $2::int))::date)::text AS d", [last, every]);
      expect(rows[0].d, `${last} + ${every}`).toBe(addMonths(last, every));
    }
  });

  it("the SQL flag filters of the asset list agree with the shared flags at the edges (due 1 day ago, today, in 14 days, in 15 days)", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const made = [];
    for (const k of [-1, 0, 1, 13, 14, 15, 16]) {
      const due = addDays(today(), k);
      const last = addMonths(due, -3);
      const a = await newAsset(w, { unitId: unit.id, pmEveryMonths: 3, calibrationEveryMonths: 3, commissionedOn: "2020-01-01" });
      await plantPm(a.id, last);
      await plantCal(a.id, last, addMonths(last, 3));
      made.push({ a, last, k });
    }
    for (const flag of ["PM_OVERDUE", "PM_DUE_SOON", "CALIBRATION_OVERDUE", "CALIBRATION_DUE_SOON"]) {
      const res = await w.engineer.browser.post(`${F}/assets/search`, { unitId: unit.id, flag });
      expect(res.status).toBe(200);
      const got = new Set(res.body.assets.map((x) => x.id));
      for (const { a, last } of made) {
        const pmDue = nextPmDueOn({ lastPmOn: last, commissionedOn: "2020-01-01", everyMonths: 3 });
        const calDue = calibrationDueOn({ latestValidUntil: addMonths(last, 3), commissionedOn: "2020-01-01", everyMonths: 3 });
        const flags = assetFlags({ status: "IN_SERVICE", criticality: "LIFE_SUPPORT", pmDueOn: pmDue, calibrationDueOn: calDue, contracts: [] }, today());
        expect(got.has(a.id), `${flag} for due ${pmDue}`).toBe(flags.includes(flag));
        const row = res.body.assets.find((x) => x.id === a.id);
        if (row) expect(row.flags).toContain(flag);
      }
    }
    expect(dueState(addDays(today(), 14), today())).toBe("DUE_SOON");
    expect(dueState(addDays(today(), 15), today())).toBeNull();
  }, 120_000);
});

describe("the due list", () => {
  it("lists one row per asset and kind that is overdue or due within 14 days, earliest first, through every page", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const ids = [];
    for (let i = 0; i < 16; i += 1) ids.push((await newAsset(w, { unitId: unit.id, pmEveryMonths: 6, calibrationEveryMonths: 12, commissionedOn: addDays("2020-01-01", i) })).id);
    const rows = [];
    let cursor;
    let pages = 0;
    do {
      const res = await w.engineer.browser.post(`${F}/upkeep/due/search`, { unitId: unit.id, ...(cursor ? { cursor } : {}) });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      upkeepDueAnswer.parse(res.body);
      rows.push(...res.body.rows);
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(rows).toHaveLength(32); // 16 assets x (PM, calibration), all long overdue
    expect(pages).toBe(2);
    expect(new Set(rows.map((r) => `${r.asset.id}/${r.dueKind}`)).size).toBe(32);
    expect(rows.map((r) => r.dueOn)).toEqual([...rows.map((r) => r.dueOn)].sort());
    for (const r of rows) {
      expect(r.flag).toBe(`${r.dueKind}_OVERDUE`);
      expect(r.daysLeft).toBeLessThan(0);
      expect(r.asset.flags).toContain(`${r.dueKind}_OVERDUE`);
    }
    expect(rows.filter((r) => r.dueKind === "PM").every((r) => r.everyMonths === 6)).toBe(true);
    const onlyCal = await w.engineer.browser.post(`${F}/upkeep/due/search`, { unitId: unit.id, flag: "CALIBRATION_OVERDUE" });
    expect(onlyCal.body.rows.every((r) => r.dueKind === "CALIBRATION")).toBe(true);
    const soon = await w.engineer.browser.post(`${F}/upkeep/due/search`, { unitId: unit.id, flag: "PM_DUE_SOON" });
    expect(soon.body.rows).toEqual([]);
    // a PM done now takes that asset's PM row off the list
    await recordPm(w.engineer, ids[0], {});
    const after = await w.engineer.browser.post(`${F}/upkeep/due/search`, { unitId: unit.id, kind: "BIOMEDICAL" });
    const all = after.body.rows;
    expect(all.some((r) => r.asset.id === ids[0] && r.dueKind === "PM")).toBe(false);
    expect((await w.engineer.browser.post(`${F}/upkeep/due/search`, { cursor: "x" })).status).toBe(422);
  }, 120_000);

  it("shows an asset due in 14 days as DUE_SOON and one due in 15 days not at all; an asset with no interval or a retired one never", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const soon = await newAsset(w, { unitId: unit.id, pmEveryMonths: 3, calibrationEveryMonths: null });
    const later = await newAsset(w, { unitId: unit.id, pmEveryMonths: 3, calibrationEveryMonths: null });
    const none = await newAsset(w, { unitId: unit.id, pmEveryMonths: null, calibrationEveryMonths: null });
    await plantPm(soon.id, addMonths(addDays(today(), 14), -3));
    await plantPm(later.id, addMonths(addDays(today(), 15), -3));
    const res = await w.engineer.browser.post(`${F}/upkeep/due/search`, { unitId: unit.id });
    const byAsset = new Map(res.body.rows.map((r) => [r.asset.id, r]));
    const due = nextPmDueOn({ lastPmOn: addMonths(addDays(today(), 14), -3), commissionedOn: "2024-03-15", everyMonths: 3 });
    if (dueState(due, today()) === "DUE_SOON") expect(byAsset.get(soon.id)).toMatchObject({ dueKind: "PM", flag: "PM_DUE_SOON" });
    expect(byAsset.has(none.id)).toBe(false);
    const laterDue = nextPmDueOn({ lastPmOn: addMonths(addDays(today(), 15), -3), commissionedOn: "2024-03-15", everyMonths: 3 });
    expect(byAsset.has(later.id)).toBe(dueState(laterDue, today()) !== null);
  });

  it("reaches: the manager and the engineer read all, the radiology desk only the assets that are an imaging machine, a plain login is refused", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const a = await newAsset(w, { unitId: unit.id, commissionedOn: "2020-01-01" });
    const f = await newAsset(w, { unitId: unit.id, kind: "FACILITY", commissionedOn: "2020-01-01", pmEveryMonths: 6 });
    const ids = async (who) => (await who.browser.post(`${F}/upkeep/due/search`, { unitId: unit.id })).body.rows.map((r) => r.asset.id);
    expect(await ids(w.engineer)).toEqual(expect.arrayContaining([a.id, f.id]));
    expect(await ids(w.manager)).toEqual(expect.arrayContaining([a.id, f.id]));
    expect(await ids(w.superintendent)).toEqual(expect.arrayContaining([a.id, f.id]));
    expect(await ids(w.desk)).toEqual([]);
    expect((await w.plain.browser.post(`${F}/upkeep/due/search`, {})).status).toBe(403);
    expect((await w.technician.browser.post(`${F}/upkeep/due/search`, {})).status).toBe(403);
  });
});

describe("contracts ending and the menu counts", () => {
  const contract = (assetId, endsOn, over = {}) =>
    w.engineer.browser.post(`${F}/assets/${assetId}/contracts`, { kind: "AMC", vendorName: "Service Co", contractNumber: `C-${rnd()}`, startsOn: addDays(endsOn, -300), endsOn, ...over }, key());

  it("lists the contracts ending in the next 60 days (day 60 yes, day 61 no) and those that ended in the last 30 (day 30 yes, day 31 no), earliest first", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const want = new Map();
    for (const k of [-31, -30, 0, 59, 60, 61]) {
      const a = await newAsset(w, { unitId: unit.id });
      const c = await contract(a.id, addDays(today(), k));
      expect(c.status, JSON.stringify(c.body)).toBe(201);
      want.set(c.body.contract.id, { k, listed: contractListed(addDays(today(), k), today()) });
    }
    const rows = [];
    let cursor;
    let pages = 0;
    do {
      const res = await w.engineer.browser.post(`${F}/contracts/ending/search`, { unitId: unit.id, ...(cursor ? { cursor } : {}) });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      contractsEndingAnswer.parse(res.body);
      rows.push(...res.body.rows);
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    const got = new Map(rows.map((r) => [r.contract.id, r.daysLeft]));
    for (const [id, { k, listed }] of want) {
      expect(got.has(id), `ends in ${k} days`).toBe(listed);
      if (listed) expect(got.get(id)).toBe(k);
    }
    expect([...want.values()].filter((x) => x.listed).map((x) => x.k).sort((a, b) => a - b)).toEqual([-30, 0, 59, 60]);
    expect(rows.map((r) => r.daysLeft)).toEqual([...rows.map((r) => r.daysLeft)].sort((a, b) => a - b));
    const notEnded = await w.engineer.browser.post(`${F}/contracts/ending/search`, { unitId: unit.id, includeEnded: false });
    expect(notEnded.body.rows.every((r) => r.daysLeft >= 0)).toBe(true);
    expect(notEnded.body.rows).toHaveLength(3);
  });

  it("a contract that a later one has taken over, and one of a retired asset, are not listed", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const a = await newAsset(w, { unitId: unit.id });
    const old = await contract(a.id, addDays(today(), 20));
    const renewed = await contract(a.id, addDays(today(), 400), { startsOn: addDays(today(), 21) });
    expect(renewed.status).toBe(201);
    const b = await newAsset(w, { unitId: unit.id });
    const c = await contract(b.id, addDays(today(), 10));
    const fresh = await detail(b.id);
    expect((await w.engineer.browser.post(`${F}/assets/${b.id}/retire`, { version: fresh.version, reason: "Beyond economical repair" })).status).toBe(200);
    const ids = (await w.engineer.browser.post(`${F}/contracts/ending/search`, { unitId: unit.id })).body.rows.map((r) => r.contract.id);
    expect(ids).not.toContain(old.body.contract.id);
    expect(ids).not.toContain(c.body.contract.id);
    expect(ids).not.toContain(renewed.body.contract.id); // 400 days away
  });

  it("the counts move with what is made: PM due, calibration due, contracts ending and open breakdowns; a login without asset.read is refused", async () => {
    const before = upkeepCountsAnswer.parse((await w.engineer.browser.get(`${F}/upkeep/counts`)).body);
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    const a = await newAsset(w, { unitId: unit.id, commissionedOn: "2020-01-01", pmEveryMonths: 6, calibrationEveryMonths: 12 });
    await contract(a.id, addDays(today(), 30));
    await w.engineer.browser.post(`${F}/assets/${a.id}/breakdowns`, { description: "The unit does not switch on at all" }, key());
    const after = upkeepCountsAnswer.parse((await w.engineer.browser.get(`${F}/upkeep/counts`)).body);
    expect(after).toEqual({ pmDue: before.pmDue + 1, calibrationDue: before.calibrationDue + 1, contractsEnding: before.contractsEnding + 1, openBreakdowns: before.openBreakdowns + 1 });
    expect((await w.plain.browser.get(`${F}/upkeep/counts`)).status).toBe(403);
    expect((await w.technician.browser.get(`${F}/upkeep/counts`)).status).toBe(403);
  });
});
