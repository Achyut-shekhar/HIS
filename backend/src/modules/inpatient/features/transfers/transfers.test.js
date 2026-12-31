// Transfers through the API (spec AD9): a doctor of the admission's department asks, the admission desk holds a bed, the receiving ward
// receives (the old bed goes to cleaning), release and cancel give the bed back. Scope: the receiving ward's nurse, the doctor's own
// department; another ward's nurse and another department's doctor get a 404.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureBeds } from "#modules/inpatient/index.js";
import { createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { createOpdDepartment, doctorIn } from "#test/opd-fixtures.js";
import { IP, inWard, ipWorld, key, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";

let ctx;
let w;
let otherDoctor;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
  otherDoctor = await doctorIn(ctx, (await createOpdDepartment(ctx.prisma)).id);
}, 180_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const sqlOf = async (sql, params) => (await ownerExec(sql, params)).rows;
const post = (who, path, body) => who.browser.post(`${IP}${path}`, body, key());
async function newBed(unit, bedClass = "GENERAL") {
  const code = `T${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass, codes: [code] }]);
  return (await sqlOf("SELECT id::text AS id FROM bed WHERE code = $1", [code]))[0].id;
}
const bedState = async (id) => (await sqlOf("SELECT state::text AS s FROM bed WHERE id = $1", [id]))[0].s;
const request = (admission, over = {}) => post(w.doctor, `/admissions/${admission.id}/transfers`, { wardType: "GENERAL", unitId: w.wardB.id, reason: "Step down to the general ward", urgency: "ROUTINE", ...over });

describe("requesting a transfer", () => {
  it("a doctor of the department asks once for a patient in the ward", async () => {
    const ward = await inWard(ctx, w, await newBed(w.wardA));
    const res = await request(ward.admission, { urgency: "URGENT" });
    expect(res.status).toBe(201);
    expect(res.body.transfer).toMatchObject({ status: "REQUESTED", version: 0, urgency: "URGENT", admissionNo: ward.admission.admissionNo, requestedUnit: { id: w.wardB.id }, heldBed: null });
    expect(res.body.transfer.fromBed.id).toBe(ward.admission.bed.id);
    expect(res.body.transfer.patient.uhid).toBe(ward.patient.uhid);
    const dup = await request(ward.admission);
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("transfer_live_exists");
    const detail = (await w.desk.browser.get(`${IP}/admissions/${ward.admission.id}`)).body.admission;
    expect(detail.transfer).toMatchObject({ id: res.body.transfer.id, status: "REQUESTED" });
    expect(detail.transfer).not.toHaveProperty("patient");
  });

  it("refuses a patient who is not in the ward, a doctor of another department, the desk and a nurse", async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const started = await startAdmission(w, requestId, { panel: true });
    const notInWard = await request(started);
    expect(notInWard.status).toBe(409);
    expect(notInWard.body.code).toBe("admission_state_changed");
    const ward = await inWard(ctx, w, await newBed(w.wardA));
    expect((await post(otherDoctor, `/admissions/${ward.admission.id}/transfers`, { wardType: "GENERAL", unitId: null, reason: "Needs a step down", urgency: "ROUTINE" })).status).toBe(404);
    expect((await post(w.desk, `/admissions/${ward.admission.id}/transfers`, { wardType: "GENERAL", unitId: null, reason: "Needs a step down", urgency: "ROUTINE" })).status).toBe(403);
    expect((await post(w.nurseA, `/admissions/${ward.admission.id}/transfers`, { wardType: "GENERAL", unitId: null, reason: "Needs a step down", urgency: "ROUTINE" })).status).toBe(403);
    expect((await request(ward.admission, { reason: "" })).status).toBe(422);
  });
});

describe("holding, releasing, cancelling and receiving", () => {
  it("the desk holds a bed, the ward receives: the stay moves, the old bed is to clean, and housekeeping turns it around", async () => {
    const oldBed = await newBed(w.wardA);
    const ward = await inWard(ctx, w, oldBed);
    const t = (await request(ward.admission)).body.transfer;
    const newBedId = await newBed(w.wardB);
    // a bed of another class needs a reason; the held bed is not available to others
    const privateB = await newBed(w.wardB, "PRIVATE");
    const noReason = await post(w.desk, `/transfers/${t.id}/hold`, { bedId: privateB, version: t.version, classDifferenceReason: null });
    expect(noReason.status).toBe(422);
    expect(noReason.body.code).toBe("bed_class_reason_required");
    expect((await post(w.desk, `/transfers/${t.id}/hold`, { bedId: await newBed(w.wardA), version: t.version, classDifferenceReason: null })).status).toBe(422); // asked for ward B
    const held = await post(w.desk, `/transfers/${t.id}/hold`, { bedId: newBedId, version: t.version, classDifferenceReason: null });
    expect(held.status).toBe(200);
    expect(held.body.transfer).toMatchObject({ status: "BED_HELD", version: 1, heldBed: { id: newBedId, unitId: w.wardB.id } });
    expect(await bedState(newBedId)).toBe("RESERVED");
    expect((await post(w.desk, `/transfers/${t.id}/hold`, { bedId: newBedId, version: t.version, classDifferenceReason: null })).status).toBe(409); // stale
    // the receiving ward only; the sending ward cannot receive for it
    expect((await post(w.nurseA, `/transfers/${t.id}/receive`, { version: 1, wristbandChecked: true })).status).toBe(404);
    const unchecked = await post(w.nurseB, `/transfers/${t.id}/receive`, { version: 1, wristbandChecked: false });
    expect(unchecked.status).toBe(422);
    expect(unchecked.body.code).toBe("wristband_check_required");
    const done = await post(w.nurseB, `/transfers/${t.id}/receive`, { version: 1, wristbandChecked: true });
    expect(done.status).toBe(200);
    expect(done.body.transfer).toMatchObject({ status: "DONE", heldBed: { id: newBedId }, fromBed: { id: oldBed } });
    expect(await bedState(newBedId)).toBe("OCCUPIED");
    expect(await bedState(oldBed)).toBe("VACANT_DIRTY");
    const detail = (await w.desk.browser.get(`${IP}/admissions/${ward.admission.id}`)).body.admission;
    expect(detail).toMatchObject({ status: "IN_WARD", bed: { id: newBedId, unitId: w.wardB.id }, transfer: null });
    const stays = await sqlOf("SELECT bed_id::text AS bed, ended_at IS NOT NULL AS ended FROM bed_stay WHERE admission_id = $1 ORDER BY started_at, ended_at NULLS LAST", [ward.admission.id]);
    expect(stays).toEqual([{ bed: oldBed, ended: true }, { bed: newBedId, ended: false }]);
    expect((await sqlOf("SELECT via FROM bed_state_event WHERE bed_id = $1 ORDER BY at DESC, id DESC LIMIT 1", [oldBed]))[0].via).toBe("STAY_ENDED");
    // housekeeping of the old bed's ward turns it around; the operations board counts it today
    const v = (await sqlOf("SELECT version FROM bed WHERE id = $1", [oldBed]))[0].version;
    const started = await post(w.housekeeper, `/beds/${oldBed}/cleaning/start`, { version: v });
    expect((await post(w.housekeeper, `/beds/${oldBed}/cleaning/done`, { version: started.body.bed.version })).status).toBe(200);
    const board = await w.desk.browser.get(`${IP}/operations/board`);
    expect(board.body.turnaround.count).toBeGreaterThanOrEqual(1);
    expect(board.body.turnaround.averageMinutes).not.toBeNull();
    expect(board.body.turnaround.longestMinutes).toBeGreaterThanOrEqual(board.body.turnaround.averageMinutes);
    expect((await post(w.nurseB, `/transfers/${t.id}/receive`, { version: 2, wristbandChecked: true })).status).toBe(409); // already done
  });

  it("release gives the bed back and the transfer waits again; cancel (by the doctor) frees a held bed", async () => {
    const ward = await inWard(ctx, w, await newBed(w.wardA));
    const t = (await request(ward.admission)).body.transfer;
    const b1 = await newBed(w.wardB);
    const held = (await post(w.desk, `/transfers/${t.id}/hold`, { bedId: b1, version: 0, classDifferenceReason: null })).body.transfer;
    expect((await post(w.doctor, `/transfers/${t.id}/release`, { version: held.version })).status).toBe(403); // the desk releases
    const released = await post(w.desk, `/transfers/${t.id}/release`, { version: held.version });
    expect(released.body.transfer).toMatchObject({ status: "REQUESTED", heldBed: null, version: 2 });
    expect(await bedState(b1)).toBe("VACANT_CLEAN");
    const b2 = await newBed(w.wardB);
    const again = (await post(w.desk, `/transfers/${t.id}/hold`, { bedId: b2, version: 2, classDifferenceReason: null })).body.transfer;
    expect((await post(otherDoctor, `/transfers/${t.id}/cancel`, { version: again.version, reason: "Not mine to cancel" })).status).toBe(404);
    const cancelled = await post(w.doctor, `/transfers/${t.id}/cancel`, { version: again.version, reason: "Patient improved" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.transfer).toMatchObject({ status: "CANCELLED", cancelReason: "Patient improved", heldBed: null });
    expect(await bedState(b2)).toBe("VACANT_CLEAN");
    // a waiting request can be cancelled too, and a new one asked
    const next = (await request(ward.admission)).body.transfer;
    expect((await post(w.desk, `/transfers/${next.id}/cancel`, { version: 0, reason: "Desk withdrew it" })).status).toBe(200);
  });
});

describe("POST /inpatient/transfers/search", () => {
  it("the desk sees all waiting transfers (urgent first); the receiving ward and the requesting department their own; others none", async () => {
    const ward = await inWard(ctx, w, await newBed(w.wardA));
    const t = (await request(ward.admission, { urgency: "URGENT" })).body.transfer;
    const bed = await newBed(w.wardB);
    await post(w.desk, `/transfers/${t.id}/hold`, { bedId: bed, version: 0, classDifferenceReason: null });
    const desk = await post(w.desk, "/transfers/search", {});
    expect(desk.status).toBe(200);
    expect(desk.body.entries.map((e) => e.id)).toContain(t.id);
    const urgencies = desk.body.entries.map((e) => e.urgency);
    expect(urgencies).toEqual([...urgencies].sort((a, b) => (a === "URGENT" ? -1 : 0) - (b === "URGENT" ? -1 : 0)));
    expect((await post(w.nurseB, "/transfers/search", {})).body.entries.map((e) => e.id)).toContain(t.id); // receiving ward
    expect((await post(w.nurseA, "/transfers/search", {})).body.entries.map((e) => e.id)).toContain(t.id); // sending ward
    expect((await post(w.doctor, "/transfers/search", {})).body.entries.map((e) => e.id)).toContain(t.id);
    expect((await post(otherDoctor, "/transfers/search", {})).body.entries).toEqual([]);
    expect((await post(w.housekeeper, "/transfers/search", {})).status).toBe(403);
    const none = await post(w.desk, "/transfers/search", { statuses: ["DONE"] });
    expect(none.body.entries.map((e) => e.id)).not.toContain(t.id);
    expect((await post(w.desk, "/transfers/search", { cursor: "bad!" })).status).toBe(422);
    const census = await w.nurseB.browser.get(`${IP}/wards/${w.wardB.id}/census`);
    expect(census.body.transfersIn.map((x) => x.id)).toContain(t.id);
    expect((await w.nurseA.browser.get(`${IP}/wards/${w.wardA.id}/census`)).body.transfersOut.map((x) => x.id)).toContain(t.id);
  });
});

describe("youCan.cancelTransfer on the admission answer (F1)", () => {
  it("is true for the doctor and the desk while a transfer is live, false for a ward nurse and when none is live", async () => {
    const ward = await inWard(ctx, w, await newBed(w.wardA));
    const read = async (who) => (await who.browser.get(`${IP}/admissions/${ward.admission.id}`)).body.admission;
    for (const who of [w.doctor, w.desk, w.nurseA]) expect((await read(who)).youCan.cancelTransfer).toBe(false); // none live
    expect((await read(w.doctor)).youCan.requestTransfer).toBe(true);
    const t = (await request(ward.admission)).body.transfer;
    // requestTransfer is false while one is live, which is why the button must follow cancelTransfer
    expect((await read(w.doctor)).youCan).toMatchObject({ cancelTransfer: true, requestTransfer: false });
    expect((await read(w.desk)).youCan.cancelTransfer).toBe(true);
    expect((await read(w.nurseA)).youCan.cancelTransfer).toBe(false);
    expect((await post(w.doctor, `/transfers/${t.id}/cancel`, { version: t.version, reason: "Patient is not fit to move" })).status).toBe(200);
    expect((await read(w.doctor)).youCan.cancelTransfer).toBe(false);
  });
});
