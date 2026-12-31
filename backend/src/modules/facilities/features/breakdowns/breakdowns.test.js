// Breakdowns and downtime through the API (slice 32, Facilities 2; spec E5, E6): logging (one open per asset, also when two arrive at once), the back-date window, back in service, the asset
// following the open breakdown, a breakdown from a request and from a failed calibration, the downtime report against the shared rule, who may read and write which kind, and the radiology
// machine that is out of service while its asset has a breakdown (booking and reschedule refused, the bookings to move listed, a booking racing a breakdown). The app clock is moved to the real
// time before each test (the database guards compare with the database clock); every asset and machine is new per test.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { breakdownAnswer, breakdownDetailAnswer, breakdownsAnswer, downtimeReportAnswer } from "@his/shared/contracts/facilities";
import { downtimeInMonth, downtimeMinutes, hospitalMonth, uptimePercent } from "@his/shared/facilities-rules";
import { pgCode, withTx } from "#platform/db/tx.js";
import { createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { newAsset } from "#test/facilities-asset-fixtures.js";
import { F, key, newRequest, requestWorld } from "#test/facilities-request-fixtures.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { bookItem, booked, newMachine, orderImaging, R, radWorld, stamp, today } from "#test/radiology-fixtures.js";

let ctx;
let w;
let o;
let rw;
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 90 * 86400, SESSION_IDLE_SEC: 90 * 86400 } });
  w = await requestWorld(ctx);
  o = await opdWorld(ctx);
  rw = await radWorld(ctx, o);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
}, 240_000);
afterAll(async () => {
  await ctx?.close();
});
beforeEach(async () => {
  ctx.clock.set(Date.now());
  await resetRateLimits(ctx.prisma);
});

const T0 = () => ctx.clock.now().getTime();
const logBody = (over = {}) => ({ description: "The compressor stopped and the alarm sounds", ...over });
const log = (who, assetId, over = {}, headers = key()) => who.browser.post(`${F}/assets/${assetId}/breakdowns`, logBody(over), headers);
const openOn = async (assetId) => (await ownerExec("SELECT count(*)::int AS n FROM fac_breakdown WHERE asset_id = $1::uuid AND repaired_at IS NULL", [assetId])).rows[0].n;
const statusOf = async (assetId) => (await ownerExec("SELECT status::text AS s FROM fac_asset WHERE id = $1::uuid", [assetId])).rows[0].s;
const repairBody = (over = {}) => ({ actionTaken: "Replaced the compressor and tested it", doneByKind: "VENDOR", vendorName: "Service Co", ...over });
const repair = (who, id, over) => who.browser.post(`${F}/breakdowns/${id}/back-in-service`, repairBody(over));

describe("logging a breakdown", () => {
  it("opens it (the start is now), puts the asset OUT_OF_SERVICE and answers in the shared shape", async () => {
    const a = await newAsset(w);
    const res = await log(w.engineer, a.id, { expectedBackAt: iso(T0() + 6 * HOUR) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const parsed = breakdownAnswer.parse(res.body);
    expect(parsed.breakdown).toMatchObject({ status: "OPEN", startedAt: iso(T0()), repairedAt: null, request: null, version: 0, youCan: { edit: true, backInService: true } });
    expect(parsed.asset.status).toBe("OUT_OF_SERVICE");
    expect(parsed.asset.openBreakdown.id).toBe(parsed.breakdown.id);
    expect(parsed.asset.youCan).toMatchObject({ logBreakdown: false, backInService: true, retire: false });
    expect(await statusOf(a.id)).toBe("OUT_OF_SERVICE");
  });

  it("one open breakdown per asset: a second answers 409 breakdown_open with the first one's id", async () => {
    const a = await newAsset(w);
    const first = await log(w.engineer, a.id);
    const second = await log(w.engineer, a.id);
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ code: PROBLEM.BREAKDOWN_OPEN, breakdownId: first.body.breakdown.id });
  });

  it("two breakdowns arriving at once on one asset: one is opened, the others refused, and exactly one is open", async () => {
    const a = await newAsset(w);
    const results = await Promise.all([log(w.engineer, a.id), log(w.engineer, a.id), log(w.engineer, a.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.code).toBe(PROBLEM.BREAKDOWN_OPEN);
    expect(await openOn(a.id)).toBe(1);
    expect(await statusOf(a.id)).toBe("OUT_OF_SERVICE");
  });

  it("a repeated Idempotency-Key answers the first breakdown and opens no second", async () => {
    const a = await newAsset(w);
    const k = key();
    const first = await log(w.engineer, a.id, {}, k);
    const again = await log(w.engineer, a.id, {}, k);
    expect(again.status).toBe(201);
    expect(again.body.breakdown.id).toBe(first.body.breakdown.id);
    expect((await ownerExec("SELECT count(*)::int AS n FROM fac_breakdown WHERE asset_id = $1::uuid", [a.id])).rows[0].n).toBe(1);
    expect((await w.engineer.browser.post(`${F}/assets/${a.id}/breakdowns`, logBody())).status).toBe(400);
  });

  it("may be back-dated up to exactly 24 hours; 24 hours and a millisecond, or the future, are refused with a reason", async () => {
    const a = await newAsset(w);
    const old = await log(w.engineer, a.id, { startedAt: iso(T0() - 24 * HOUR - 1) });
    expect(old.status).toBe(422);
    expect(old.body).toMatchObject({ code: PROBLEM.FACILITY_TIME_NOT_ALLOWED, reason: "TOO_OLD" });
    const future = await log(w.engineer, a.id, { startedAt: iso(T0() + 1000) });
    expect(future.body).toMatchObject({ code: PROBLEM.FACILITY_TIME_NOT_ALLOWED, reason: "IN_THE_FUTURE" });
    expect(await openOn(a.id)).toBe(0);
    const edge = await log(w.engineer, a.id, { startedAt: iso(T0() - 24 * HOUR) });
    expect(edge.status, JSON.stringify(edge.body)).toBe(201);
    expect(edge.body.breakdown.startedAt).toBe(iso(T0() - 24 * HOUR));
    expect(edge.body.breakdown.downtimeMinutes).toBe(24 * 60);
  });

  it("refuses an expected back before the start, and a description that is too short", async () => {
    const a = await newAsset(w);
    expect((await log(w.engineer, a.id, { expectedBackAt: iso(T0() - HOUR) })).status).toBe(422);
    expect((await log(w.engineer, a.id, { description: "broken" })).status).toBe(422);
    expect((await log(w.engineer, a.id, { startedAt: iso(T0() - 2 * HOUR), expectedBackAt: iso(T0() - 3 * HOUR) })).status).toBe(422);
    expect(await openOn(a.id)).toBe(0);
  });

  it("a retired asset takes no breakdown (409 asset_retired), and an asset with an open breakdown cannot be retired (409 breakdown_open)", async () => {
    const a = await newAsset(w);
    const b = await log(w.engineer, a.id);
    const retire = await w.engineer.browser.post(`${F}/assets/${a.id}/retire`, { version: b.body.asset.version, reason: "Beyond economical repair" });
    expect(retire.status).toBe(409);
    expect(retire.body).toMatchObject({ code: PROBLEM.BREAKDOWN_OPEN, breakdownId: b.body.breakdown.id });
    expect((await repair(w.engineer, b.body.breakdown.id)).status).toBe(200);
    const fresh = (await w.engineer.browser.get(`${F}/assets/${a.id}`)).body.asset;
    expect((await w.engineer.browser.post(`${F}/assets/${a.id}/retire`, { version: fresh.version, reason: "Beyond economical repair" })).status).toBe(200);
    const late = await log(w.engineer, a.id);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe(PROBLEM.ASSET_RETIRED);
  });

  it("who may: the engineer BIOMEDICAL, the manager FACILITY; the other kind, a technician, a plain login and the superintendent are refused; a guessed asset is 404", async () => {
    const bio = await newAsset(w);
    const fac = await newAsset(w, { kind: "FACILITY" });
    expect((await log(w.manager, bio.id)).status).toBe(403);
    expect((await log(w.engineer, fac.id)).status).toBe(403);
    for (const who of [w.technician, w.plain, w.superintendent, w.desk]) expect((await log(who, bio.id)).status).toBe(403);
    expect((await log(w.engineer, randomUUID())).status).toBe(404);
    expect((await log(w.manager, fac.id)).status).toBe(201);
    expect(await statusOf(fac.id)).toBe("OUT_OF_SERVICE");
  });
});

describe("back in service", () => {
  it("closes the breakdown, puts the asset IN_SERVICE and counts the downtime; a second try is no_open_breakdown", async () => {
    const a = await newAsset(w);
    const b = await log(w.engineer, a.id, { startedAt: iso(T0() - 3 * HOUR) });
    const res = await repair(w.engineer, b.body.breakdown.id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const out = breakdownAnswer.parse(res.body);
    expect(out.breakdown).toMatchObject({ status: "REPAIRED", doneByKind: "VENDOR", doneBy: "Service Co", youCan: { edit: false, backInService: false } });
    expect(out.breakdown.downtimeMinutes).toBe(downtimeMinutes(out.breakdown.startedAt, out.breakdown.repairedAt, new Date()));
    expect(out.breakdown.downtimeMinutes).toBeGreaterThanOrEqual(180);
    expect(out.asset).toMatchObject({ status: "IN_SERVICE", openBreakdown: null });
    expect(await statusOf(a.id)).toBe("IN_SERVICE");
    const again = await repair(w.engineer, b.body.breakdown.id);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe(PROBLEM.NO_OPEN_BREAKDOWN);
    expect((await log(w.engineer, a.id)).status).toBe(201); // a new one may open
  });

  it("refuses a repair before the breakdown started or in the future (422 with the reason), and the repair at exactly the start is allowed", async () => {
    const a = await newAsset(w);
    const start = T0() - 2 * HOUR;
    const b = await log(w.engineer, a.id, { startedAt: iso(start) });
    const before = await repair(w.engineer, b.body.breakdown.id, { repairedAt: iso(start - 1) });
    expect(before.status).toBe(422);
    expect(before.body).toMatchObject({ code: PROBLEM.FACILITY_TIME_NOT_ALLOWED, reason: "BEFORE_START" });
    const future = await repair(w.engineer, b.body.breakdown.id, { repairedAt: iso(T0() + 1000) });
    expect(future.body).toMatchObject({ reason: "IN_THE_FUTURE" });
    expect(await openOn(a.id)).toBe(1);
    const exact = await repair(w.engineer, b.body.breakdown.id, { repairedAt: iso(start) });
    expect(exact.status, JSON.stringify(exact.body)).toBe(200);
    expect(exact.body.breakdown.downtimeMinutes).toBe(0);
  });

  it("records who did the work: one of our staff (at work) or a vendor, not both", async () => {
    const a = await newAsset(w);
    const b = await log(w.engineer, a.id);
    expect((await repair(w.engineer, b.body.breakdown.id, { doneByKind: "INTERNAL", doneByStaffId: randomUUID(), vendorName: null })).status).toBe(422);
    expect((await repair(w.engineer, b.body.breakdown.id, { doneByKind: "INTERNAL", doneByStaffId: w.engineer.staffId, vendorName: "Both" })).status).toBe(422);
    expect((await repair(w.engineer, b.body.breakdown.id, { actionTaken: "short" })).status).toBe(422);
    const ok = await repair(w.engineer, b.body.breakdown.id, { doneByKind: "INTERNAL", doneByStaffId: w.engineer.staffId, vendorName: null });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.breakdown.doneByKind).toBe("INTERNAL");
  });

  it("two repairs at once: one wins and the other hears no_open_breakdown", async () => {
    const a = await newAsset(w);
    const b = await log(w.engineer, a.id);
    const [x, y] = await Promise.all([repair(w.engineer, b.body.breakdown.id), repair(w.engineer, b.body.breakdown.id)]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    expect([x, y].find((r) => r.status === 409).body.code).toBe(PROBLEM.NO_OPEN_BREAKDOWN);
    expect(await statusOf(a.id)).toBe("IN_SERVICE");
  });

  it("only the right kind repairs (403), and a guessed breakdown is 404", async () => {
    const a = await newAsset(w);
    const b = await log(w.engineer, a.id);
    expect((await repair(w.manager, b.body.breakdown.id)).status).toBe(403);
    expect((await repair(w.technician, b.body.breakdown.id)).status).toBe(403);
    expect((await repair(w.engineer, randomUUID())).status).toBe(404);
  });

  it("edits an open breakdown's expected back and description with a version check; a repaired one cannot be edited", async () => {
    const a = await newAsset(w);
    const b = await log(w.engineer, a.id);
    const id = b.body.breakdown.id;
    const patch = (body) => w.engineer.browser.patch(`${F}/breakdowns/${id}`, body);
    const ok = await patch({ version: 0, expectedBackAt: iso(T0() + 5 * HOUR), description: "The compressor stopped; spares ordered" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.breakdown).toMatchObject({ version: 1, description: "The compressor stopped; spares ordered", expectedBackAt: iso(T0() + 5 * HOUR) });
    expect((await patch({ version: 0, description: "Another description of it" })).status).toBe(409);
    expect((await patch({ version: 1, expectedBackAt: iso(T0() - HOUR) })).status).toBe(422);
    expect((await patch({ version: 1, expectedBackAt: null })).body.breakdown.expectedBackAt).toBeNull();
    await repair(w.engineer, id);
    const late = await patch({ version: 2, description: "Written after the repair" });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe(PROBLEM.NO_OPEN_BREAKDOWN);
  });
});

describe("a breakdown from a request and from a failed calibration", () => {
  it("logged from a BIOMEDICAL request: the request gets a BREAKDOWN_LOGGED event and shows the open breakdown; a request about another asset is refused", async () => {
    const a = await newAsset(w);
    const other = await newAsset(w);
    const r = await newRequest(w, { assetId: a.id, category: "BIOMEDICAL" });
    const wrong = await newRequest(w, { assetId: other.id, category: "BIOMEDICAL" });
    expect((await log(w.engineer, a.id, { requestId: wrong.id })).status).toBe(422);
    expect(await openOn(a.id)).toBe(0);
    const res = await log(w.engineer, a.id, { requestId: r.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.breakdown.request).toMatchObject({ id: r.id, number: r.number });
    const seen = (await w.engineer.browser.get(`${F}/requests/${r.id}`)).body.request;
    expect(seen.openBreakdownId).toBe(res.body.breakdown.id);
    expect(seen.youCan.logBreakdown).toBe(false);
    const kinds = (await ownerExec("SELECT kind::text AS k FROM fac_request_event WHERE request_id = $1::uuid", [r.id])).rows.map((x) => x.k);
    expect(kinds).toContain("BREAKDOWN_LOGGED");
  });

  it("a FAIL calibration opens a breakdown 'Failed calibration' in the same transaction and takes the asset out of service; a PASS does neither", async () => {
    const a = await newAsset(w, { calibrationEveryMonths: 12 });
    const day = new Date(T0()).toISOString().slice(0, 10);
    const cal = (result, certificateNo) => w.engineer.browser.post(`${F}/assets/${a.id}/calibrations`, { doneOn: day, agency: "NABL Lab", certificateNo, result }, key());
    const pass = await cal("PASS", "C-1");
    expect(pass.status, JSON.stringify(pass.body)).toBe(201);
    expect(pass.body.breakdown).toBeNull();
    expect(await statusOf(a.id)).toBe("IN_SERVICE");
    const fail = await cal("FAIL", "C-2");
    expect(fail.status, JSON.stringify(fail.body)).toBe(201);
    expect(fail.body.calibration).toMatchObject({ result: "FAIL", validUntil: null });
    expect(fail.body.breakdown).toMatchObject({ status: "OPEN", description: "Failed calibration" });
    expect(fail.body.asset.status).toBe("OUT_OF_SERVICE");
    expect(await statusOf(a.id)).toBe("OUT_OF_SERVICE");
    // a second FAIL while out of service opens no second breakdown and answers the open one
    const again = await cal("FAIL", "C-3");
    expect(again.status).toBe(201);
    expect(again.body.breakdown.id).toBe(fail.body.breakdown.id);
    expect(await openOn(a.id)).toBe(1);
  });
});

describe("reading breakdowns", () => {
  it("lists open ones first then newest, through every page, filtered by the unit, with the shared shape", async () => {
    const made = [];
    for (let i = 0; i < 31; i += 1) {
      const a = await newAsset(w, { unitId: w.unit2.id });
      const b = await log(w.engineer, a.id, { startedAt: iso(T0() - (i + 1) * 60_000) });
      expect(b.status).toBe(201);
      made.push(b.body.breakdown);
    }
    expect((await repair(w.engineer, made[0].id)).status).toBe(200); // the repaired one moves behind the open ones
    const rows = [];
    let cursor;
    let pages = 0;
    do {
      const res = await w.engineer.browser.post(`${F}/breakdowns/search`, { unitId: w.unit2.id, ...(cursor ? { cursor } : {}) });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      breakdownsAnswer.parse(res.body);
      rows.push(...res.body.breakdowns);
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    const mine = rows.filter((r) => made.some((m) => m.id === r.id));
    expect(mine).toHaveLength(31);
    expect(pages).toBeGreaterThanOrEqual(2);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    expect(mine.at(-1).id).toBe(made[0].id);
    expect(mine.slice(0, -1).every((r) => r.status === "OPEN")).toBe(true);
    const open = (await w.engineer.browser.post(`${F}/breakdowns/search`, { unitId: w.unit2.id, status: "OPEN" })).body.breakdowns;
    expect(open.every((r) => r.status === "OPEN")).toBe(true);
    expect((await w.engineer.browser.post(`${F}/breakdowns/search`, { cursor: "not-a-cursor" })).status).toBe(422);
  }, 120_000);

  it("answers one breakdown with no bookings for an asset that is no machine, and nothing to a login without asset.read", async () => {
    const a = await newAsset(w);
    const b = await log(w.engineer, a.id);
    const res = await w.manager.browser.get(`${F}/breakdowns/${b.body.breakdown.id}`);
    expect(res.status).toBe(200);
    expect(breakdownDetailAnswer.parse(res.body).bookings).toEqual([]);
    expect(res.body.breakdown.youCan).toMatchObject({ edit: false }); // the manager reads a BIOMEDICAL breakdown but does not write it
    expect((await w.plain.browser.get(`${F}/breakdowns/${b.body.breakdown.id}`)).status).toBe(403);
    expect((await w.desk.browser.get(`${F}/breakdowns/${b.body.breakdown.id}`)).status).toBe(404); // not a radiology machine
  });

  it("the downtime report counts the month's minutes by the shared rule: per asset, per kind and category", async () => {
    const a = await newAsset(w, { category: "PATIENT_MONITOR" });
    const start = T0() - 5 * HOUR;
    const b = await log(w.engineer, a.id, { startedAt: iso(start) });
    const month = hospitalMonth(new Date(T0()));
    ctx.clock.set(Date.now()); // the report counts the assets registered before its end (now)
    const open = (await w.engineer.browser.get(`${F}/downtime/report?month=${month}&kind=BIOMEDICAL`)).body;
    const openRow = downtimeReportAnswer.parse(open).assets.find((x) => x.asset.id === a.id);
    expect(openRow.downtimeMinutes).toBe(downtimeInMonth({ startedAt: new Date(start), repairedAt: null }, month, new Date(T0())));
    expect(openRow.breakdowns).toBe(1);
    const repaired = await repair(w.engineer, b.body.breakdown.id);
    const done = repaired.body.breakdown;
    const res = await w.engineer.browser.get(`${F}/downtime/report?month=${month}&kind=BIOMEDICAL`);
    const row = res.body.assets.find((x) => x.asset.id === a.id);
    const expected = downtimeInMonth({ startedAt: new Date(done.startedAt), repairedAt: new Date(done.repairedAt) }, month, new Date(T0()));
    expect(row).toMatchObject({ breakdowns: 1, downtimeMinutes: expected, uptimePercent: uptimePercent(expected, month, new Date(T0())) });
    const group = res.body.groups.find((g) => g.kind === "BIOMEDICAL" && g.category === "PATIENT_MONITOR");
    expect(group.breakdowns).toBeGreaterThanOrEqual(1);
    expect(group.assetCount).toBeGreaterThanOrEqual(1);
    expect(res.body.groups.every((g) => g.kind === "BIOMEDICAL")).toBe(true);
    const past = await w.engineer.browser.get(`${F}/downtime/report?month=2020-01`);
    expect(past.status).toBe(200);
    expect(past.body.assets).toEqual([]);
    expect((await w.engineer.browser.get(`${F}/downtime/report?month=2020-13`)).status).toBe(422);
    expect((await w.plain.browser.get(`${F}/downtime/report?month=${month}`)).status).toBe(403);
  });
});

describe("the radiology machine out of service", () => {
  const link = async (asset, machine) => {
    const res = await w.engineer.browser.put(`${F}/assets/${asset.id}/radiology-machine`, { machineId: machine.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };
  const machineRow = async (machine) => (await rw.desk.browser.get(`${R}/machines`)).body.machines.find((m) => m.id === machine.id);
  const slot = (n) => stamp(addDays(today(), 3), `${String(8 + n).padStart(2, "0")}:00`);

  it("a breakdown stops new bookings and reschedules onto the machine (machine_out_of_service), lists the bookings to move, and back in service frees it", async () => {
    const machine = await newMachine(rw, "XRAY");
    const spare = await newMachine(rw, "XRAY");
    const asset = await newAsset(w, { category: "X_RAY" });
    await link(asset, machine);
    expect((await machineRow(machine)).outOfServiceSince).toBeNull();
    const t1 = await orderImaging(ctx, o, rw, "xray");
    const t2 = await orderImaging(ctx, o, rw, "xray");
    const t3 = await orderImaging(ctx, o, rw, "xray");
    const b1 = await booked(rw, t1, machine, slot(0));
    const b2 = await booked(rw, t2, machine, slot(1));

    const bd = await log(w.engineer, asset.id);
    expect(bd.status, JSON.stringify(bd.body)).toBe(201);
    expect((await machineRow(machine)).outOfServiceSince).toBe(bd.body.breakdown.startedAt);
    const refused = await bookItem(rw, t3.item.id, machine.id, slot(2));
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe(PROBLEM.MACHINE_OUT_OF_SERVICE);
    // the calendar says so too
    const cal = (await rw.desk.browser.post(`${R}/calendar`, { date: addDays(today(), 3), machineIds: [machine.id] })).body.machines[0];
    expect(cal.machine.outOfServiceSince).toBe(bd.body.breakdown.startedAt);
    expect(cal.bookings.map((b) => b.id).sort()).toEqual([b1.id, b2.id].sort());
    // the breakdown page lists them (times and the study name, no patient)
    const page = (await w.engineer.browser.get(`${F}/breakdowns/${bd.body.breakdown.id}`)).body;
    expect(breakdownDetailAnswer.parse(page).bookings.map((b) => b.bookingId).sort()).toEqual([b1.id, b2.id].sort());
    expect(JSON.stringify(page)).not.toMatch(/uhid|patient/i);
    // a reschedule onto the machine (another time on it) is refused; moving off it is the way out
    const same = await rw.desk.browser.post(`${R}/bookings/${b1.id}/reschedule`, { version: b1.version, machineId: machine.id, startsAt: slot(3) });
    expect(same.status).toBe(409);
    expect(same.body.code).toBe(PROBLEM.MACHINE_OUT_OF_SERVICE);
    const away = await rw.desk.browser.post(`${R}/bookings/${b1.id}/reschedule`, { version: b1.version, machineId: spare.id, startsAt: slot(0) });
    expect(away.status, JSON.stringify(away.body)).toBe(200);
    expect((await rw.desk.browser.post(`${R}/bookings/${b2.id}/cancel`, { version: b2.version, reason: "Machine is out of service" })).status).toBe(200);
    const left = (await w.engineer.browser.get(`${F}/breakdowns/${bd.body.breakdown.id}`)).body.bookings;
    expect(left).toEqual([]);
    // back in service
    expect((await repair(w.engineer, bd.body.breakdown.id)).status).toBe(200);
    expect((await machineRow(machine)).outOfServiceSince).toBeNull();
    expect((await bookItem(rw, t3.item.id, machine.id, slot(2))).status).toBe(201);
  }, 120_000);

  it("the database refuses a booking of a machine out of service, and a same-machine move, even when the service is skipped (HIS19)", async () => {
    const machine = await newMachine(rw, "XRAY");
    const asset = await newAsset(w, { category: "X_RAY" });
    await link(asset, machine);
    const t1 = await orderImaging(ctx, o, rw, "xray");
    const t2 = await orderImaging(ctx, o, rw, "xray");
    const b1 = await booked(rw, t1, machine, slot(0));
    expect((await log(w.engineer, asset.id)).status).toBe(201);
    const move = await withTx(ctx.prisma, { userId: w.engineer.user.id }, (tx) =>
      tx.$executeRaw`UPDATE rad_booking SET starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour', version = version + 1 WHERE id = ${b1.id}::uuid`,
    ).catch((e) => e);
    expect(pgCode(move)).toBe("HIS19");
    const def = (await ownerExec("SELECT definition_version_id::text AS d, slot_minutes AS s FROM rad_booking WHERE id = $1::uuid", [b1.id])).rows[0];
    const insert = await withTx(ctx.prisma, { userId: w.engineer.user.id }, (tx) =>
      tx.$executeRaw`INSERT INTO rad_booking (accession, order_item_id, encounter_id, patient_id, machine_id, definition_version_id, slot_minutes, starts_at, ends_at)
        SELECT 'RAD2699999999', i.id, i.encounter_id, i.patient_id, ${machine.id}::uuid, ${def.d}::uuid, ${def.s}::int, now() + interval '3 days', now() + interval '3 days 10 minutes'
          FROM clinical_order_item i WHERE i.id = ${t2.item.id}::uuid`,
    ).catch((e) => e);
    expect(pgCode(insert)).toBe("HIS19");
  }, 120_000);

  it("a booking racing a breakdown on the linked machine either lands first (and is listed to move) or is refused machine_out_of_service", async () => {
    for (let round = 0; round < 3; round += 1) {
      const machine = await newMachine(rw, "XRAY");
      const asset = await newAsset(w, { category: "X_RAY" });
      await link(asset, machine);
      const t = await orderImaging(ctx, o, rw, "xray");
      const [book, bd] = await Promise.all([bookItem(rw, t.item.id, machine.id, slot(0)), log(w.engineer, asset.id)]);
      expect(bd.status, JSON.stringify(bd.body)).toBe(201);
      expect([201, 409]).toContain(book.status);
      const listed = (await w.engineer.browser.get(`${F}/breakdowns/${bd.body.breakdown.id}`)).body.bookings.map((b) => b.bookingId);
      const live = (await ownerExec("SELECT id::text AS id FROM rad_booking WHERE machine_id = $1::uuid AND status IN ('BOOKED', 'CHECKED_IN')", [machine.id])).rows.map((r) => r.id);
      if (book.status === 201) expect(listed).toEqual([book.body.booking.id]);
      else {
        expect(book.body.code).toBe(PROBLEM.MACHINE_OUT_OF_SERVICE);
        expect(live).toEqual([]);
        expect(listed).toEqual([]);
      }
      expect((await machineRow(machine)).outOfServiceSince).not.toBeNull();
    }
  }, 180_000);

  it("linking an asset that is out of service takes the machine out of service, unlinking frees it, and back in service frees it again", async () => {
    const machine = await newMachine(rw, "ULTRASOUND");
    const asset = await newAsset(w, { category: "ULTRASOUND" });
    const bd = await log(w.engineer, asset.id);
    await link(asset, machine);
    expect((await machineRow(machine)).outOfServiceSince).toBe(bd.body.breakdown.startedAt);
    const unlink = await w.engineer.browser.put(`${F}/assets/${asset.id}/radiology-machine`, { machineId: null });
    expect(unlink.status).toBe(200);
    expect((await machineRow(machine)).outOfServiceSince).toBeNull();
    await link(asset, machine);
    expect((await machineRow(machine)).outOfServiceSince).not.toBeNull();
    expect((await repair(w.engineer, bd.body.breakdown.id)).status).toBe(200);
    expect((await machineRow(machine)).outOfServiceSince).toBeNull();
  }, 60_000);

  it("the radiology desk reads the breakdown of an asset that is its machine (and nothing else)", async () => {
    const machine = await newMachine(rw, "CT");
    const asset = await newAsset(w, { category: "CT" });
    await link(asset, machine);
    const bd = await log(w.engineer, asset.id);
    expect((await w.desk.browser.get(`${F}/breakdowns/${bd.body.breakdown.id}`)).status).toBe(200);
    const list = await w.desk.browser.post(`${F}/breakdowns/search`, { assetId: asset.id });
    expect(list.body.breakdowns.map((b) => b.id)).toEqual([bd.body.breakdown.id]);
    expect((await w.desk.browser.post(`${F}/assets/${asset.id}/breakdowns`, logBody(), key())).status).toBe(403);
  });
});
