// The bed board, blocking, the housekeeping turnaround, the ward census and the operations board through the API (spec AD8, AD10, AD11).
// Scope: a ward nurse and housekeeping see and change only the units they are granted (a bed of another unit is a 404); housekeeping
// cannot block; ward answers carry no money and housekeeping sees no names.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureBeds } from "#modules/inpatient/index.js";
import { createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { IP, allot, inWard, ipWorld, key, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";

let ctx;
let w;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await ipWorld(ctx);
}, 180_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));
const start = Date.now();
afterEach(() => ctx.clock.set(start));

const sqlOf = async (sql, params) => (await ownerExec(sql, params)).rows;
const get = (who, path) => who.browser.get(`${IP}${path}`);
const post = (who, path, body) => who.browser.post(`${IP}${path}`, body, key());
const stateOf = async (id) => (await sqlOf("SELECT state::text AS s, version FROM bed WHERE id = $1", [id]))[0];
async function newBed(unit = w.wardA, bedClass = "GENERAL") {
  const code = `Z${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass, codes: [code] }]);
  return (await sqlOf("SELECT id::text AS id FROM bed WHERE code = $1", [code]))[0].id;
}
const tile = (board, ward, id) => board.body.wards.find((x) => x.unitId === ward.id).beds.find((b) => b.id === id);

describe("GET /inpatient/beds/board", () => {
  it("the desk sees every ward with its summary; a ward nurse and housekeeping only their own unit; no money anywhere", async () => {
    const ward = await inWard(ctx, w, await newBed());
    const all = await get(w.desk, "/beds/board");
    expect(all.status).toBe(200);
    expect(all.body.refreshSeconds).toBe(20);
    const unitIds = all.body.wards.map((x) => x.unitId);
    expect(unitIds).toEqual(expect.arrayContaining([w.wardA.id, w.wardB.id]));
    const a = all.body.wards.find((x) => x.unitId === w.wardA.id);
    expect(a.summary.total).toBe(a.beds.length);
    expect(a.summary.occupied).toBe(a.beds.filter((b) => b.state === "OCCUPIED").length);
    const occ = a.beds.find((b) => b.occupant?.admissionId === ward.admission.id);
    expect(occ).toMatchObject({ state: "OCCUPIED", available: false, occupant: { admissionNo: ward.admission.admissionNo, dayOfStay: 1 } });
    expect(occ.occupant.patient.fullName).toBe(ward.patient.fullName);
    const nurse = await get(w.nurseA, "/beds/board");
    expect(nurse.body.wards.map((x) => x.unitId)).toEqual([w.wardA.id]);
    expect((await get(w.nurseB, "/beds/board")).body.wards.map((x) => x.unitId)).toEqual([w.wardB.id]);
    const hk = await get(w.housekeeper, "/beds/board");
    expect(hk.body.wards.map((x) => x.unitId)).toEqual([w.wardA.id]);
    const seen = hk.body.wards[0].beds.find((b) => b.id === occ.id);
    expect(seen.occupant.patient.uhid).toBeNull(); // housekeeping sees initials only
    expect(seen.occupant.patient.fullName).not.toBe(ward.patient.fullName);
    expect(JSON.stringify([all.body, nurse.body, hk.body])).not.toMatch(/paise|deposit|estimate/i);
    expect((await get(w.doctor, "/beds/board")).status).toBe(200);
  });

  it("filters by ward, class and state, and in choose-a-bed mode flags the beds the admission can take", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { panel: true });
    const bed = await newBed();
    const only = await get(w.desk, `/beds/board?unitId=${w.wardB.id}&bedClass=GENERAL`);
    expect(only.body.wards.map((x) => x.unitId)).toEqual([w.wardB.id]);
    expect((await get(w.desk, "/beds/board?state=OCCUPIED")).body.wards.every((x) => x.beds.every((b) => b.state === "OCCUPIED"))).toBe(true);
    const choose = await get(w.desk, `/beds/board?unitId=${w.wardA.id}&chooseFor=admission:${a.id}`);
    expect(tile(choose, w.wardA, bed).allottable).toBe(true);
    const occupied = choose.body.wards[0].beds.find((b) => b.state === "OCCUPIED");
    if (occupied) expect(occupied.allottable).toBe(false);
    expect(tile(await get(w.desk, "/beds/board"), w.wardA, bed).allottable).toBeNull();
    expect((await get(w.desk, "/beds/board?chooseFor=bad")).status).toBe(422);
    expect((await get(w.desk, `/beds/board?unitId=${w.wardA.id}&x=1`)).status).toBe(422);
  });

  it("a held bed is reserved, then available again once the hold has expired", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { panel: true });
    const bed = await newBed();
    const held = await post(w.desk, `/admissions/${a.id}/reservations`, { bedId: bed });
    expect(held.status).toBe(201);
    const at = new Date(held.body.reservation.reservedAt).getTime();
    let t = tile(await get(w.desk, "/beds/board"), w.wardA, bed);
    expect(t).toMatchObject({ state: "RESERVED", available: false, reservation: { admissionId: a.id, state: "LIVE" } });
    ctx.clock.set(at + 4 * 3_600_000 - 1);
    t = tile(await get(w.desk, "/beds/board"), w.wardA, bed);
    expect(t.available).toBe(false);
    ctx.clock.set(at + 4 * 3_600_000); // exactly four hours after the reservation: expired
    t = tile(await get(w.desk, "/beds/board"), w.wardA, bed);
    expect(t).toMatchObject({ state: "RESERVED", available: true, reservation: { state: "EXPIRED" } });
  });
});

describe("block, unblock and the turnaround", () => {
  it("a ward nurse blocks and unblocks a bed of her unit with a reason; housekeeping cannot; another ward's nurse gets 404", async () => {
    const bed = await newBed();
    const v0 = (await stateOf(bed)).version;
    expect((await post(w.housekeeper, `/beds/${bed}/block`, { version: v0, reason: "Leaking tap" })).status).toBe(403);
    expect((await post(w.nurseB, `/beds/${bed}/block`, { version: v0, reason: "Leaking tap" })).status).toBe(404);
    expect((await post(w.desk, `/beds/${bed}/block`, { version: v0, reason: "Leaking tap" })).status).toBe(403);
    expect((await post(w.nurseA, `/beds/${bed}/block`, { version: v0 + 1, reason: "Leaking tap" })).status).toBe(409); // stale
    expect((await post(w.nurseA, `/beds/${bed}/block`, { version: v0, reason: "" })).status).toBe(422);
    const blocked = await post(w.nurseA, `/beds/${bed}/block`, { version: v0, reason: "Leaking tap" });
    expect(blocked.status).toBe(200);
    expect(blocked.body.bed).toMatchObject({ state: "BLOCKED", blockedReason: "Leaking tap", available: false });
    const board = await get(w.desk, "/beds/board");
    const a = board.body.wards.find((x) => x.unitId === w.wardA.id);
    expect(a.summary.blocked).toBeGreaterThanOrEqual(1);
    expect(tile(board, w.wardA, bed).available).toBe(false);
    const again = await post(w.nurseA, `/beds/${bed}/block`, { version: blocked.body.bed.version, reason: "Again" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("bed_transition_refused");
    const un = await post(w.nurseA, `/beds/${bed}/unblock`, { version: blocked.body.bed.version });
    expect(un.status).toBe(200);
    expect(un.body.bed.state).toBe("VACANT_DIRTY"); // unblocking sends it to cleaning first
    const events = await sqlOf("SELECT via FROM bed_state_event WHERE bed_id = $1 ORDER BY at, id", [bed]);
    expect(events.map((e) => e.via)).toEqual(["BLOCK", "UNBLOCK"]);
  });

  it("an occupied bed is not blocked; housekeeping starts cleaning and marks ready, in order, in her own unit", async () => {
    const ward = await inWard(ctx, w, await newBed());
    const occ = ward.admission.bed.id;
    expect((await post(w.nurseA, `/beds/${occ}/block`, { version: (await stateOf(occ)).version, reason: "Broken" })).status).toBe(409);
    const dirty = await newBed();
    const blocked = await post(w.nurseA, `/beds/${dirty}/block`, { version: (await stateOf(dirty)).version, reason: "Cleaned later" });
    const un = await post(w.nurseA, `/beds/${dirty}/unblock`, { version: blocked.body.bed.version });
    const toClean = await get(w.housekeeper, "/beds/to-clean");
    expect(toClean.status).toBe(200);
    expect(toClean.body.beds.map((b) => b.bed.id)).toContain(dirty);
    expect(toClean.body.beds.every((b) => b.bed.unitId === w.wardA.id)).toBe(true);
    const waits = toClean.body.beds.map((b) => b.waitingMinutes);
    expect(waits).toEqual([...waits].sort((x, y) => y - x)); // oldest first
    expect(JSON.stringify(toClean.body)).not.toMatch(/paise|patient/i);
    expect((await post(w.nurseA, `/beds/${dirty}/cleaning/start`, { version: un.body.bed.version })).status).toBe(403);
    expect((await post(w.housekeeper, `/beds/${dirty}/cleaning/done`, { version: un.body.bed.version })).status).toBe(409); // not cleaning yet
    const started = await post(w.housekeeper, `/beds/${dirty}/cleaning/start`, { version: un.body.bed.version });
    expect(started.body.bed.state).toBe("CLEANING");
    const done = await post(w.housekeeper, `/beds/${dirty}/cleaning/done`, { version: started.body.bed.version });
    expect(done.body.bed).toMatchObject({ state: "VACANT_CLEAN", available: true });
    const wardBDirty = await newBed(w.wardB);
    const bBlocked = await post(w.nurseB, `/beds/${wardBDirty}/block`, { version: (await stateOf(wardBDirty)).version, reason: "Check" });
    const bUn = await post(w.nurseB, `/beds/${wardBDirty}/unblock`, { version: bBlocked.body.bed.version });
    expect((await post(w.housekeeper, `/beds/${wardBDirty}/cleaning/start`, { version: bUn.body.bed.version })).status).toBe(404); // another unit
    expect((await get(w.housekeeper, `/beds/to-clean?unitId=${w.wardB.id}`)).body.beds).toEqual([]);
  });
});

describe("GET /inpatient/wards/:unitId/census", () => {
  it("lists the beds with their patients and who is arriving, with no money; another ward is a 404", async () => {
    const inW = await inWard(ctx, w, await newBed());
    const { requestId } = await waitingRequest(ctx, w);
    const coming = await allot(w, await startAdmission(w, requestId, { panel: true }), await newBed());
    const res = await get(w.nurseA, `/wards/${w.wardA.id}/census`);
    expect(res.status).toBe(200);
    expect(res.body.unit.id).toBe(w.wardA.id);
    const here = res.body.beds.find((b) => b.patient?.admissionId === inW.admission.id);
    expect(here.patient).toMatchObject({ admissionNo: inW.admission.admissionNo, dayOfStay: 1, patient: { uhid: inW.patient.uhid } });
    expect(res.body.arriving.map((p) => p.admissionId)).toContain(coming.id);
    expect(JSON.stringify(res.body)).not.toMatch(/paise|deposit|estimate/i);
    expect((await get(w.nurseA, `/wards/${w.wardB.id}/census`)).status).toBe(404);
    expect((await get(w.nurseB, `/wards/${w.wardA.id}/census`)).status).toBe(404);
    expect((await get(w.housekeeper, `/wards/${w.wardA.id}/census`)).status).toBe(403);
    expect((await get(w.desk, `/wards/${w.wardA.id}/census`)).status).toBe(403);
  });
});

describe("GET /inpatient/operations/board", () => {
  it("shows occupancy by ward, who waits for a bed and the beds to clean, to the desk and the superintendent only", async () => {
    await waitingRequest(ctx, w, { urgency: "URGENT" });
    const dirty = await newBed();
    const blocked = await post(w.nurseA, `/beds/${dirty}/block`, { version: (await stateOf(dirty)).version, reason: "Wall repair" });
    await post(w.nurseA, `/beds/${dirty}/unblock`, { version: blocked.body.bed.version });
    for (const who of [w.desk, w.ms]) {
      const res = await get(who, "/operations/board");
      expect(res.status).toBe(200);
      expect(res.body.refreshSeconds).toBe(30);
      const a = res.body.wards.find((x) => x.unitId === w.wardA.id);
      expect(a.occupancyPercent === null || (a.occupancyPercent >= 0 && a.occupancyPercent <= 100)).toBe(true);
      expect(res.body.toClean.map((b) => b.id)).toContain(dirty);
      expect(res.body.waitingForBed.length).toBeGreaterThanOrEqual(1);
      expect(res.body.waitingForBed[0]).toHaveProperty("waitingMinutes");
      expect(res.body.turnaround).toMatchObject({ count: expect.any(Number) });
    }
    for (const who of [w.nurseA, w.housekeeper, w.doctor]) expect((await get(who, "/operations/board")).status).toBe(403);
  });
});

describe("expiring reservations on the operations board (F9)", () => {
  async function held(expiresInMinutes) {
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { panel: true });
    const bed = await newBed();
    expect((await post(w.desk, `/admissions/${a.id}/reservations`, { bedId: bed })).status).toBe(201);
    const at = new Date(ctx.clock.now().getTime() + expiresInMinutes * 60_000).toISOString();
    await ownerExec("ALTER TABLE bed_reservation DISABLE TRIGGER bed_reservation_guard");
    try {
      await ownerExec("UPDATE bed_reservation SET expires_at = $2::timestamptz, reserved_at = $2::timestamptz - interval '4 hours' WHERE bed_id = $1 AND released_at IS NULL", [bed, at]);
    } finally {
      await ownerExec("ALTER TABLE bed_reservation ENABLE TRIGGER bed_reservation_guard");
    }
    return bed;
  }
  it("a hold past its time is marked expired with minutesLeft 0, never negative; a live one is not expired", async () => {
    const gone = await held(-45);
    const soon = await held(20);
    const entries = (await get(w.desk, "/operations/board")).body.expiringReservations;
    const of = (bed) => entries.find((e) => e.bed.id === bed);
    expect(of(gone)).toMatchObject({ expired: true, minutesLeft: 0 });
    expect(of(soon)).toMatchObject({ expired: false });
    expect(of(soon).minutesLeft).toBeGreaterThanOrEqual(19);
    expect(of(soon).minutesLeft).toBeLessThanOrEqual(20);
    expect(entries.every((e) => e.minutesLeft >= 0)).toBe(true);
  });
});
