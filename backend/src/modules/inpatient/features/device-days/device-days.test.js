// Device days and ICU occupancy (slice 23, I5): monthly totals and ratios from the frozen census rows of the latest successful version of each
// date, "No census for this day", a rerun's version taking over, scope (an ICU doctor sees their own units only), no patient data, the CSV.
// Its own month (2026-07), its own ICU units and patients: files that share this worker's database do not meet.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { withJobTx } from "#platform/jobs/index.js";
import { setSetting, SETTING_KEYS } from "#platform/settings/index.js";
import { createTestContext, loginAs } from "#test/helpers.js";
import { icuWorld, IP, key } from "#test/icu-chart-fixtures.js";
import { deviceOp, icuPatientSince, newIcuUnit, plant, sql, T, wardPatientSince } from "#test/icu-census-fixtures.js";
import { takeCensus } from "../census/census.engine.js";

let ctx;
let x;
let u; // the ICU unit of this file with its two patients
let p1;
let p2;
let ward;
const D1 = "2026-07-10";
const D2 = "2026-07-11";
const system = (fn, opts) => withJobTx(ctx.prisma, fn, opts);
const take = (date) => takeCensus({ date, triggeredBy: "SCHEDULER", runTx: system, log: pino({ level: "silent" }) });
const get = (who, query) => who.browser.get(`${IP}/device-days?${new URLSearchParams(query)}`);
const mine = (body, id = u.unit.id) => body.units.find((r) => r.unit.id === id);
const day = (unitRow, date) => unitRow.days.find((d) => d.date === date);

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  x = await icuWorld(ctx);
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-01-01"));
  u = await newIcuUnit(ctx, x.w, { beds: 4 });
  const since = T("2026-07-08");
  p1 = await icuPatientSince(ctx, x, u, since);
  p2 = await icuPatientSince(ctx, x, u, since);
  ward = await wardPatientSince(ctx, x, since);
  await plant([
    deviceOp(p1.admission, u.nurse, "VENTILATOR", { insertedAt: T("2026-07-09") }), // in place on both censuses
    deviceOp(p1.admission, u.nurse, "URINARY_CATHETER", { insertedAt: T("2026-07-09") }),
    deviceOp(p2.admission, u.nurse, "CENTRAL_LINE", { insertedAt: T("2026-07-09"), removed: { at: T(D1, 3600), reason: "NO_LONGER_NEEDED", userId: u.nurse.user.id } }), // out after the first census, before the second
    deviceOp(ward.admission, u.nurse, "URINARY_CATHETER", { insertedAt: T("2026-07-09") }), // on the ward
  ]);
  await take(D1);
  await take(D2);
}, 600_000);
afterAll(() => ctx.close());

describe("the month's report from the frozen census rows", () => {
  it("lists the days of the month, the counts per day and the totals and ratios, and says 'No census' for the other days", async () => {
    const su = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const res = await get(su, { month: "2026-07" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ month: "2026-07", scope: "ICU", infectionEventsRecorded: false });
    expect(res.body.dates).toHaveLength(31);
    const row = mine(res.body);
    expect(row.unit).toMatchObject({ id: u.unit.id, kind: "ICU" });
    expect(row.days).toHaveLength(31);
    expect(day(row, D1)).toMatchObject({ hasCensus: true, occupied: 2, bedsInService: 4, occupancyPercent: 50, ventilatorPatients: 1, centralLinePatients: 1, urinaryCatheterPatients: 1 });
    expect(day(row, D2)).toMatchObject({ hasCensus: true, occupied: 2, bedsInService: 4, occupancyPercent: 50, ventilatorPatients: 1, centralLinePatients: 0, urinaryCatheterPatients: 1 });
    expect(day(row, "2026-07-12")).toMatchObject({ hasCensus: false, occupied: null, bedsInService: null, occupancyPercent: null, ventilatorPatients: null });
    expect(row.totals).toEqual({ daysWithCensus: 2, patientDays: 4, ventilatorDays: 2, centralLineDays: 1, urinaryCatheterDays: 2, ventilatorRatio: 0.5, centralLineRatio: 0.25, urinaryCatheterRatio: 0.5 });
  });

  it("shows ICU units only by default; All units adds a ward with its own catheter days; unitId narrows to one unit", async () => {
    const su = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const icuOnly = (await get(su, { month: "2026-07" })).body;
    expect(icuOnly.units.every((r) => r.unit.kind === "ICU")).toBe(true);
    expect(icuOnly.units.some((r) => r.unit.id === ward.admission.id)).toBe(false);
    const all = (await get(su, { month: "2026-07", scope: "ALL" })).body;
    const wardUnit = (await sql("SELECT b.unit_id::text AS id FROM bed_stay s JOIN bed b ON b.id = s.bed_id WHERE s.admission_id = $1::uuid AND s.ended_at IS NULL", [ward.admission.id]))[0].id;
    expect(icuOnly.units.some((r) => r.unit.id === wardUnit)).toBe(false);
    const w = mine(all, wardUnit);
    expect(w.unit.kind).toBe("WARD");
    expect(day(w, D1).urinaryCatheterPatients).toBeGreaterThanOrEqual(1);
    const one = (await get(su, { month: "2026-07", unitId: u.unit.id })).body;
    expect(one.units.map((r) => r.unit.id)).toEqual([u.unit.id]);
    expect((await get(su, { month: "2026-07", unitId: wardUnit })).status).toBe(404); // a ward is not in the ICU list
    expect((await get(su, { month: "2026-07", scope: "ALL", unitId: wardUnit })).status).toBe(200);
  });

  it("a month with no census has no days counted and no ratios", async () => {
    const su = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const body = (await get(su, { month: "2026-05", unitId: u.unit.id })).body;
    expect(body.units[0].days.every((d) => d.hasCensus === false)).toBe(true);
    expect(body.units[0].totals).toEqual({ daysWithCensus: 0, patientDays: 0, ventilatorDays: 0, centralLineDays: 0, urinaryCatheterDays: 0, ventilatorRatio: null, centralLineRatio: null, urinaryCatheterRatio: null });
  });

  it("no patient data in the answer, and a refused month or an extra query word is a 422", async () => {
    const su = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const res = await get(su, { month: "2026-07", scope: "ALL" });
    const text = JSON.stringify(res.body);
    for (const p of [p1, p2, ward]) {
      expect(text).not.toContain(p.patient.uhid);
      expect(text).not.toContain(p.patient.fullName);
      expect(text).not.toContain(p.admission.id);
    }
    expect((await get(su, { month: "2026-13" })).status).toBe(422);
    expect((await get(su, { month: "July" })).status).toBe(422);
    expect((await get(su, { scope: "ICU" })).status).toBe(422);
    expect((await get(su, { month: "2026-07", patient: "x" })).status).toBe(422);
  });

  it("a Run again takes over: the report reads the latest successful version of the date", async () => {
    // p2's central line is corrected as entered in error after the first run; the billing head runs the census of D1 again
    await sql("ALTER TABLE ip_device_episode DISABLE TRIGGER ip_device_episode_guard");
    try {
      await sql(
        "UPDATE ip_device_episode SET status = 'ENTERED_IN_ERROR', error_reason = 'Put on the wrong patient', error_at = now(), error_by_staff_id = $2::uuid, version = version + 1 WHERE admission_id = $1::uuid AND kind = 'CENTRAL_LINE'",
        [p2.admission.id, u.nurse.staffId],
      );
    } finally {
      await sql("ALTER TABLE ip_device_episode ENABLE TRIGGER ip_device_episode_guard");
    }
    const su = await loginAs(ctx, { roles: ["medical_superintendent"] });
    expect(day(mine((await get(su, { month: "2026-07" })).body), D1).centralLinePatients).toBe(1); // frozen until the census is run again
    const head = await loginAs(ctx, { roles: ["billing_head"] });
    expect((await head.browser.post(`${IP}/census/${D1}/rerun`, { reason: "A device was entered in error after the first run" }, key())).status).toBe(201);
    const row = mine((await get(su, { month: "2026-07" })).body);
    expect(day(row, D1)).toMatchObject({ centralLinePatients: 0, ventilatorPatients: 1, occupied: 2 });
    expect(row.totals).toMatchObject({ centralLineDays: 0, ventilatorDays: 2, patientDays: 4, daysWithCensus: 2 });
  });
});

describe("who may read it", () => {
  it("an ICU doctor sees the units of their own grant only (a unit of another doctor is a 404); superintendents see every ICU unit", async () => {
    const own = (await get(u.doctor, { month: "2026-07" })).body;
    expect(own.units.map((r) => r.unit.id)).toEqual([u.unit.id]);
    expect((await get(u.doctor, { month: "2026-07", scope: "ALL" })).body.units.map((r) => r.unit.id)).toEqual([u.unit.id]);
    expect((await get(u.doctor, { month: "2026-07", unitId: x.icuA.unit.id })).status).toBe(404);
    expect((await get(x.icuA.doctor, { month: "2026-07", unitId: u.unit.id })).status).toBe(404);
    const ns = await loginAs(ctx, { roles: ["nursing_superintendent"] });
    const all = (await get(ns, { month: "2026-07" })).body.units.map((r) => r.unit.id);
    expect(all).toEqual(expect.arrayContaining([u.unit.id, x.icuA.unit.id, x.icuB.unit.id]));
  });

  it("ward nurses, front desk and others are refused (403), also the CSV", async () => {
    for (const who of [u.nurse, await loginAs(ctx, { roles: ["billing_head"] }), x.w.doctor]) {
      expect((await get(who, { month: "2026-07" })).status).toBe(403);
      expect((await who.browser.get(`${IP}/device-days/csv?month=2026-07`)).status).toBe(403);
    }
  });
});

describe("the CSV", () => {
  it("is the same numbers as text/csv with the header, one line per day and a TOTAL line per unit, and carries no patient data", async () => {
    const su = await loginAs(ctx, { roles: ["medical_superintendent"] });
    const res = await su.browser.get(`${IP}/device-days/csv?month=2026-07&unitId=${u.unit.id}`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/csv/);
    expect(res.headers["content-disposition"]).toBe('attachment; filename="device-days-2026-07-icu.csv"');
    const lines = String(res.text).trim().split("\r\n");
    expect(lines[0]).toBe("unit,date,occupied,beds_in_service,occupancy_percent,ventilator_patients,central_line_patients,urinary_catheter_patients");
    expect(lines).toHaveLength(1 + 31 + 1);
    expect(lines.find((l) => l.includes(`,${D2},`))).toBe(`${u.unit.name},${D2},2,4,50,1,0,1`);
    expect(lines[lines.length - 1]).toBe(`${u.unit.name},TOTAL,4,8,50,2,0,2`);
    expect(lines.find((l) => l.includes(",2026-07-12,"))).toBe(`${u.unit.name},2026-07-12,,,,,,`);
    for (const p of [p1, p2, ward]) expect(lines.join("\n")).not.toContain(p.patient.uhid);
  });
});
