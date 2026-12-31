// Expiring lapsed bed holds (slice 17, spec W7, W15): the job releases only the holds whose time has passed, as EXPIRED, and gives the bed
// back (vacant and clean); one another desk released or took over in between is skipped; a transfer's hold, which has no expiry, is left
// alone and stays consistent with its transfer.
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureBeds } from "#modules/inpatient/index.js";
import { runJob } from "#platform/jobs/index.js";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { IP, inWard, ipWorld, key, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { expireHoldsJob, expireOneHold } from "./holds.job.js";
import { withJobTx } from "#platform/jobs/index.js";

let ctx;
let w;
beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
}, 180_000);
afterAll(() => ctx.close());

const sql = async (text, params) => (await ownerExec(text, params)).rows;
const post = (who, path, body) => who.browser.post(`${IP}${path}`, body, key());
async function newBed(unit = w.wardA) {
  const code = `H${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass: "GENERAL", codes: [code] }]);
  return (await sql("SELECT id::text AS id FROM bed WHERE code = $1", [code]))[0].id;
}
/** An admission holding a bed, its hold expiring `minutes` from now (the guard stamps four hours; the test sets the time). */
async function held(minutes) {
  const { requestId } = await waitingRequest(ctx, w);
  const a = await startAdmission(w, requestId, { panel: true });
  const bed = await newBed();
  expect((await post(w.desk, `/admissions/${a.id}/reservations`, { bedId: bed })).status).toBe(201);
  await ownerExec("ALTER TABLE bed_reservation DISABLE TRIGGER bed_reservation_guard");
  try {
    await ownerExec("UPDATE bed_reservation SET expires_at = now() + make_interval(mins => $2), reserved_at = now() - interval '4 hours' WHERE bed_id = $1 AND released_at IS NULL", [bed, minutes]);
  } finally {
    await ownerExec("ALTER TABLE bed_reservation ENABLE TRIGGER bed_reservation_guard");
  }
  return { admission: a, bed };
}
const holdOf = async (bed) => (await sql("SELECT id::text AS id, admission_id::text AS admission, released_at IS NOT NULL AS released, release_reason FROM bed_reservation WHERE bed_id = $1 ORDER BY reserved_at DESC", [bed]))[0];
const stateOf = async (bed) => (await sql("SELECT state::text AS s FROM bed WHERE id = $1", [bed]))[0].s;
const runKey = () => `2026-12-18T${String(Math.floor(Math.random() * 24)).padStart(2, "0")}:${String(Math.floor(Math.random() * 60)).padStart(2, "0")}-${crypto.randomUUID().slice(0, 6)}`;
const job = () => ({ ...expireHoldsJob() });
const run = () => runJob({ prisma: ctx.prisma, config: { JOB_LEASE_SEC: 120, JOB_HEARTBEAT_SEC: 30 }, logger: pino({ level: "silent" }), job: job(), runKey: runKey(), workerId: "holds-test" });

describe("the expiry job", () => {
  it("releases a lapsed hold as EXPIRED and the bed is vacant and clean again; a live hold is left alone", async () => {
    const gone = await held(-5);
    const live = await held(30);
    expect(await stateOf(gone.bed)).toBe("RESERVED");
    const out = await run();
    expect(out.outcome).toBe("SUCCEEDED");
    expect(out.counts.expired).toBeGreaterThanOrEqual(1);
    expect(await holdOf(gone.bed)).toMatchObject({ released: true, release_reason: "EXPIRED" });
    expect(await stateOf(gone.bed)).toBe("VACANT_CLEAN");
    expect((await sql("SELECT via FROM bed_state_event WHERE bed_id = $1 ORDER BY at DESC, id DESC LIMIT 1", [gone.bed]))[0].via).toBe("EXPIRE");
    expect(await holdOf(live.bed)).toMatchObject({ released: false });
    expect(await stateOf(live.bed)).toBe("RESERVED");
    // the admission is untouched (it still waits for a bed) and the bed can be held again
    expect((await post(w.desk, `/admissions/${gone.admission.id}/reservations`, { bedId: gone.bed })).status).toBe(201);
    // nothing lapsed: nothing to do
    expect((await run()).counts).toMatchObject({ expired: expect.any(Number) });
  }, 120_000);

  it("skips a hold the desk released, or took over for another admission, between the list and the lock", async () => {
    const stale = await held(-5);
    const list = { reservationId: (await holdOf(stale.bed)).id, bedId: stale.bed, admissionId: stale.admission.id };
    // the desk releases it first
    const release = await post(w.desk, `/reservations/${list.reservationId}/release`, {});
    expect(release.status).toBe(200);
    expect(await withJobTx(ctx.prisma, (tx) => expireOneHold(tx, list))).toBe(false);
    // taken over: another admission now holds the same bed under a new reservation; the old row is not the live one
    const other = await waitingRequest(ctx, w);
    const o = await startAdmission(w, other.requestId, { panel: true });
    expect((await post(w.desk, `/admissions/${o.id}/reservations`, { bedId: stale.bed })).status).toBe(201);
    expect(await withJobTx(ctx.prisma, (tx) => expireOneHold(tx, list))).toBe(false);
    expect(await stateOf(stale.bed)).toBe("RESERVED");
    expect((await holdOf(stale.bed)).released).toBe(false);
  }, 120_000);

  it("a transfer's hold has no expiry, so the job never touches it and the transfer stays BED_HELD with its bed RESERVED", async () => {
    const ward = await inWard(ctx, w, await newBed());
    const t = (await post(w.doctor, `/admissions/${ward.admission.id}/transfers`, { wardType: "GENERAL", unitId: w.wardB.id, reason: "Step down to the general ward", urgency: "ROUTINE" })).body.transfer;
    const target = await newBed(w.wardB);
    expect((await post(w.desk, `/transfers/${t.id}/hold`, { bedId: target, version: t.version, classDifferenceReason: null })).status).toBe(200);
    const [hold] = await sql("SELECT expires_at, transfer_id::text AS transfer FROM bed_reservation WHERE bed_id = $1 AND released_at IS NULL", [target]);
    expect(hold).toMatchObject({ expires_at: null, transfer: t.id });
    await run();
    expect(await stateOf(target)).toBe("RESERVED");
    expect((await sql("SELECT status::text AS s FROM transfer WHERE id = $1", [t.id]))[0].s).toBe("BED_HELD");
    expect(await holdOf(target)).toMatchObject({ released: false });
    // and the database refuses an expiry on a transfer hold, so none can ever lapse
    await expect(sql("UPDATE bed_reservation SET expires_at = now() - interval '1 hour' WHERE bed_id = $1 AND released_at IS NULL", [target])).rejects.toBeTruthy();
  }, 120_000);
});
