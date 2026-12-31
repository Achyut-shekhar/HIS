// The measures ipd.beds_occupied and ipd.beds_in_service (slice 36): from the midnight census of the date, null until it has run, the blocked beds not in service, and
// a census run again (a stay corrected afterwards) restating the date. The admissions are placed in the past as the owner (the way census.test.js does it); the
// dates are earlier than any other test file's. Synthetic data only.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { censusInstantIso } from "@his/shared/census-rules";
import { ensureBeds } from "#modules/inpatient/index.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { withJobTx } from "#platform/jobs/index.js";
import { setSetting, SETTING_KEYS } from "#platform/settings/index.js";
import { createTestContext, createUnit, loginAs } from "#test/helpers.js";
import { allot, ipWorld, receive, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { ownerSql } from "#test/rf3-fixtures.js";
import { takeCensus } from "./census.engine.js";
import { bedsInServiceMeasure, bedsOccupiedMeasure } from "./census.measures.js";

let ctx;
let w;
const occupied = bedsOccupiedMeasure();
const inService = bedsInServiceMeasure();
const sql = async (text, params) => (await ownerSql([], text, params)).rows;
const system = (fn, opts) => withJobTx(ctx.prisma, fn, opts);
const take = (date, over = {}) => takeCensus({ date, triggeredBy: "SCHEDULER", runTx: system, log: pino({ level: "silent" }), ...over });
const at = (date, sec = 0) => new Date(new Date(censusInstantIso(date)).getTime() + sec * 1000).toISOString();

/** A ward of its own with `n` beds: { unit, nurse, beds: [ids] }. */
async function newWard(n) {
  const unit = await createUnit(ctx.prisma, { kind: "WARD" });
  const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
  const codes = Array.from({ length: n }, () => `C${randomUUID().slice(0, 8).toUpperCase()}`);
  await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass: "GENERAL", codes }]);
  const beds = (await sql("SELECT id::text AS id FROM bed WHERE code = ANY($1::text[]) ORDER BY code", [codes])).map((r) => r.id);
  return { unit, nurse, beds };
}

/** An admission in the ward's bed, its stay moved to [startedAt, endedAt]; the beds' own history follows (census.test.js backdate). */
async function placed(ward, bedId, startedAt, endedAt = null) {
  const { requestId } = await waitingRequest(ctx, w);
  const a = await startAdmission(w, requestId, { panel: true });
  const admission = (await receive(ward.nurse, await allot(w, a, bedId))).admission;
  await setStay(admission.id, startedAt, endedAt);
  return admission;
}
async function setStay(admissionId, startedAt, endedAt) {
  const [stay] = await sql("SELECT id::text AS id, bed_id::text AS bed FROM bed_stay WHERE admission_id = $1 AND voided_at IS NULL", [admissionId]);
  await ownerSql(["bed_stay", "admission", "bed_state_event", "bed"], "UPDATE bed_stay SET started_at = $2::timestamptz, ended_at = $3::timestamptz WHERE id = $1", [stay.id, startedAt, endedAt]);
  const events = await sql("SELECT id::text AS id FROM bed_state_event WHERE bed_id = $1 ORDER BY at, created_at, id", [stay.bed]);
  await ownerSql(["bed_state_event", "bed"], "UPDATE bed SET created_at = LEAST(created_at, $2::timestamptz) WHERE id = $1", [stay.bed, new Date(new Date(startedAt).getTime() - 2 * 86400e3).toISOString()]);
  for (const [k, e] of events.entries()) {
    const left = k === events.length - 1 && endedAt !== null; // the stay ended: the bed went to be cleaned at that moment
    await ownerSql(["bed_state_event"], "UPDATE bed_state_event SET at = $2::timestamptz, to_state = CASE WHEN $3 THEN 'VACANT_DIRTY'::bed_state ELSE to_state END WHERE id = $1", [e.id, left ? endedAt : startedAt, left]);
  }
  await ownerSql(["admission"], "UPDATE admission SET started_at = $2::timestamptz - interval '1 hour', allotted_at = $2::timestamptz, ward_arrived_at = $2::timestamptz WHERE id = $1", [admissionId, startedAt]);
}
const frozen = async (date) =>
  (
    await sql(
      `SELECT coalesce(sum(c.occupied), 0)::int AS occupied, coalesce(sum(c.occupied + c.vacant_clean + c.reserved + c.to_clean + c.cleaning), 0)::int AS in_service
         FROM census_run r JOIN census_unit_count c ON c.run_id = r.id WHERE r.census_date = $1::date AND r.status = 'SUCCEEDED' AND r.version = (SELECT max(version) FROM census_run WHERE census_date = $1::date AND status = 'SUCCEEDED')`,
      [date],
    )
  )[0];

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
  await withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, "2026-01-01"));
}, 240_000);
afterAll(() => ctx.close());

describe("ipd.beds_occupied and ipd.beds_in_service", () => {
  it("are null before the census of the date has run, and the numbers of its frozen ward counts after (blocked beds not in service)", async () => {
    const date = "2026-06-15";
    expect(await occupied.count(ctx.prisma, { date })).toBeNull();
    expect(await inService.count(ctx.prisma, { date })).toBeNull();
    const ward = await newWard(3);
    await placed(ward, ward.beds[0], at(date, -1)); // open at the census instant: counted
    await placed(ward, ward.beds[1], at(date, 1)); // started a second after it: not counted that day
    expect(await occupied.count(ctx.prisma, { date })).toBeNull(); // still not run
    await take(date);
    const f = await frozen(date);
    expect(await occupied.count(ctx.prisma, { date })).toBe(f.occupied);
    expect(await inService.count(ctx.prisma, { date })).toBe(f.in_service);
    expect(f.occupied).toBeGreaterThanOrEqual(1);
    expect(f.in_service).toBeGreaterThanOrEqual(f.occupied);
    const [mine] = await sql("SELECT count(*)::int AS n FROM census_line l JOIN census_run r ON r.id = l.run_id JOIN admission a ON a.id = l.admission_id JOIN bed b ON b.id = l.bed_id WHERE r.census_date = $1::date AND b.unit_id = $2::uuid", [date, ward.unit.id]);
    expect(mine.n).toBe(1);
    // a blocked bed is not in service: the frozen count says blocked, the measure leaves it out
    await ownerSql(["census_unit_count"], "UPDATE census_unit_count SET blocked = blocked + 5 WHERE run_id IN (SELECT id FROM census_run WHERE census_date = $1::date)", [date]);
    expect(await inService.count(ctx.prisma, { date })).toBe(f.in_service);
    expect(await occupied.count(ctx.prisma, { date })).toBe(f.occupied);
  });

  it("follow the newest finished run of the date: a stay corrected afterwards and the census run again restates it", async () => {
    const date = "2026-06-20";
    const ward = await newWard(2);
    const a = await placed(ward, ward.beds[0], at(date, -3600));
    await take(date);
    const before = await occupied.count(ctx.prisma, { date });
    expect(before).toBeGreaterThanOrEqual(1);
    await setStay(a.id, at(date, -3600), at(date, -60)); // corrected: the patient had left before midnight
    expect(await occupied.count(ctx.prisma, { date })).toBe(before); // nothing changes until the census is run again
    await take(date, { triggeredBy: "PERSON", reason: "A stay was corrected after the first run" });
    expect(await occupied.count(ctx.prisma, { date })).toBe(before - 1);
    expect(await sql("SELECT count(*)::int AS n FROM census_run WHERE census_date = $1::date AND status = 'SUCCEEDED'", [date])).toEqual([{ n: 2 }]);
  });
});
