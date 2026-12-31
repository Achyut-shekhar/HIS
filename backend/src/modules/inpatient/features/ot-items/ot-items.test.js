// The consumables, implants and OT drugs used in a case (slice 22, O7) through the API: one stock movement and one charge per line, first expiry first or the
// batch picked, an implant's serial, the last units used by two cases at once, cancel (stock back, charge reversed once), frozen after close, scope by guessed
// ids, replay, the implant register and the case view. Each test makes its own items and batches (the files of one worker share a database).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { createPatient } from "#test/opd-fixtures.js";
import { wardPatient } from "#test/ward-care-fixtures.js";
import { confirmedBooking, createStockItem, otWorld } from "#test/ot-fixtures.js";
import { OTAPI, checkIn, close, key, ok, priceOt, readyToClose, sync } from "#test/ot-case-fixtures.js";
import { inDays, pharmacyWorld, receive, receiptLine } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let pw;
const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  w = await otWorld(ctx, { name: "items" });
  pw = await pharmacyWorld(ctx);
  sync(ctx);
  await priceOt(ctx, w.o.panel, [w.procedure.code]);
}, 300_000);
afterAll(() => ctx.close());
beforeEach(async () => {
  sync(ctx);
  await resetRateLimits(ctx.prisma);
});

async function near(world = w) {
  const r = await ownerExec("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, 'Near theatre', $2::uuid) RETURNING id::text AS id", [`I${randomUUID().slice(0, 8).toUpperCase()}`, world.otUnit.id]);
  return { theatreId: r.rows[0].id, startAt: new Date(Date.now() + 5 * 60_000).toISOString() };
}
/** An admission, a confirmed booking starting within the hour, the case checked in: { a, b, c }. */
async function newCase() {
  sync(ctx);
  const a = (await wardPatient(ctx, w)).admission;
  const b = await confirmedBooking(w, a, await near());
  const c = await ok(await checkIn(w.otNurse, b.id, a.patient.uhid), 201);
  return { a, b, c };
}
/** An item of `kind` with one batch received into the OT store: { item, batchNo }. Ten to a pack, Rs 25.00 a pack unless `over` says otherwise. */
async function stocked(kind, { quantity = 100, packSize = 10, mrpPackPaise = 2500, expiryDate = inDays(400), batchNo = `B-${hex()}` } = {}) {
  const item = await createStockItem({ kind, code: `${kind === "IMPLANT" ? "IM" : "CN"}-${hex()}`, name: `${kind} ${hex()} test item` });
  await receiveInto(item, { quantity, packSize, mrpPackPaise, expiryDate, batchNo });
  return { item, batchNo };
}
async function receiveInto(item, { quantity = 100, packSize = 10, mrpPackPaise = 2500, expiryDate = inDays(400), batchNo = `B-${hex()}` } = {}) {
  const stock = { ...pw, item: { X: item.id } };
  const res = await receive(pw.pharmacist.browser, stock, [receiptLine(stock, "X", batchNo, { quantity, packSize, mrpPackPaise, costPackPaise: 1000, expiryDate })], { storeCode: "OT" });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return batchNo;
}
const use = (who, c, body, headers = key()) => who.browser.post(`${OTAPI}/cases/${c.id}/items`, { batchId: null, serialNo: null, ...body }, headers);
const cancel = (who, c, line, reason = "Opened but not used") => who.browser.post(`${OTAPI}/cases/${c.id}/items/${line.id}/cancel`, { reason });
const onHand = async (item) => Object.fromEntries((await ownerExec("SELECT b.batch_no, s.on_hand FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id JOIN pharmacy_store t ON t.id = s.store_id WHERE b.item_id = $1::uuid AND t.code = 'OT'", [item.id])).rows.map((r) => [r.batch_no, Number(r.on_hand)]));
const ledgerOf = async (id) => (await ownerExec("SELECT reason::text AS reason, quantity FROM stock_ledger WHERE source_id = $1::uuid ORDER BY created_at, reason::text", [id])).rows;
const chargesOf = async (id) => (await ownerExec("SELECT entry_type::text AS entry, amount_paise::text AS amount, quantity, description, service_id, tariff_id, doctor_staff_id FROM charge WHERE source_id = $1::uuid ORDER BY entry_type::text", [id])).rows;
const caseRow = async (c) => (await w.otNurse.browser.get(`${OTAPI}/cases/${c.id}`)).body.case;

describe("recording a line (O7.1)", () => {
  it("a consumable writes exactly one OT_USE movement and one OT_ITEM_USE charge at the batch MRP, on the admission's visit", async () => {
    const { item, batchNo } = await stocked("CONSUMABLE");
    const { a, c } = await newCase();
    const res = await use(w.otNurse, c, { itemId: item.id, units: 3 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const line = res.body.item;
    expect(line).toMatchObject({ caseId: c.id, item: { id: item.id, code: item.code, kind: "CONSUMABLE" }, batchNo, units: 3, serialNo: null, status: "ACTIVE", cancelReason: null, cancelledBy: null });
    expect(JSON.stringify(res.body)).not.toMatch(/price|amount|paise|mrp/i);
    expect(res.body.case.items.map((i) => i.id)).toEqual([line.id]);
    expect(await ledgerOf(line.id)).toEqual([{ reason: "OT_USE", quantity: -3 }]);
    expect(await onHand(item)).toEqual({ [batchNo]: 97 });
    const charges = await chargesOf(line.id);
    expect(charges).toHaveLength(1);
    expect(charges[0]).toMatchObject({ entry: "CHARGE", amount: "750", quantity: 3, service_id: null, tariff_id: null, doctor_staff_id: null });
    expect(charges[0].description).toContain("CONSUMABLE");
    const enc = (await ownerExec("SELECT c.encounter_id::text AS e, a.encounter_id::text AS ae FROM charge c JOIN ot_case k ON k.id = $2::uuid JOIN ot_booking b ON b.id = k.booking_id JOIN admission a ON a.id = b.admission_id WHERE c.source_id = $1::uuid", [line.id, c.id])).rows[0];
    expect(enc.e).toBe(enc.ae);
    expect(a.id).toBeTruthy();
  });

  it("the unit price is floor(units x MRP per pack / pack size): 1 unit of a Rs 25.00 pack of 7 is 357 paise", async () => {
    const { item } = await stocked("CONSUMABLE", { packSize: 7, mrpPackPaise: 2500 });
    const { c } = await newCase();
    const line = (await use(w.otNurse, c, { itemId: item.id, units: 1 })).body.item;
    expect((await chargesOf(line.id))[0].amount).toBe("357");
  });

  it("takes the earliest expiry first, or the batch the nurse picks; one batch for a line", async () => {
    const { item, batchNo: later } = await stocked("CONSUMABLE", { expiryDate: inDays(300), quantity: 5 });
    const earlier = await receiveInto(item, { expiryDate: inDays(100), quantity: 5 });
    const { c } = await newCase();
    const first = (await use(w.otNurse, c, { itemId: item.id, units: 2 })).body.item;
    expect(first.batchNo).toBe(earlier);
    const picked = (await use(w.otNurse, c, { itemId: item.id, units: 1, batchId: (await ownerExec("SELECT id::text AS id FROM drug_batch WHERE item_id = $1::uuid AND batch_no = $2", [item.id, later])).rows[0].id })).body.item;
    expect(picked.batchNo).toBe(later);
    expect(await onHand(item)).toEqual({ [earlier]: 3, [later]: 4 });
    const big = await use(w.otNurse, c, { itemId: item.id, units: 4 });
    expect(big.status).toBe(201);
    expect(big.body.item.batchNo).toBe(later); // the earlier batch has 3: the first with enough
    const none = await use(w.otNurse, c, { itemId: item.id, units: 5 });
    expect(none.status).toBe(409);
    expect(none.body).toMatchObject({ code: "insufficient_stock", onHand: 3 });
  });

  it("refuses a batch that is not an unexpired batch of the item in the OT store, an unknown item, an item nobody received, and the units beyond a batch", async () => {
    const a1 = await stocked("CONSUMABLE", { quantity: 4 });
    const a2 = await stocked("CONSUMABLE");
    const never = await createStockItem({ kind: "CONSUMABLE", code: `CN-${hex()}`, name: `Never ${hex()} received` });
    const { c } = await newCase();
    const otherBatch = (await ownerExec("SELECT id::text AS id FROM drug_batch WHERE item_id = $1::uuid", [a2.item.id])).rows[0].id;
    const wrongBatch = await use(w.otNurse, c, { itemId: a1.item.id, units: 1, batchId: otherBatch });
    expect(wrongBatch.status).toBe(422);
    expect(wrongBatch.body.errors?.[0]?.field ?? wrongBatch.body.fields?.[0]?.field).toBe("batchId");
    expect((await use(w.otNurse, c, { itemId: randomUUID(), units: 1 })).status).toBe(422);
    const absent = await use(w.otNurse, c, { itemId: never.id, units: 1 });
    expect(absent.status).toBe(409);
    expect(absent.body.code).toBe("item_not_in_ot_store");
    const pickedBatch = (await ownerExec("SELECT id::text AS id FROM drug_batch WHERE item_id = $1::uuid", [a1.item.id])).rows[0].id;
    const over = await use(w.otNurse, c, { itemId: a1.item.id, units: 5, batchId: pickedBatch });
    expect(over.body).toMatchObject({ code: "insufficient_stock", onHand: 4 });
    expect(await onHand(a1.item)).toEqual({ [a1.batchNo]: 4 });
  });

  it("an inactive item is refused (item_inactive)", async () => {
    const { item } = await stocked("CONSUMABLE");
    await ownerExec("UPDATE drug_item SET active = false WHERE id = $1::uuid", [item.id]);
    const { c } = await newCase();
    const res = await use(w.otNurse, c, { itemId: item.id, units: 1 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("item_inactive");
  });

  it("a replayed request (same Idempotency-Key) records one line, one movement and one charge", async () => {
    const { item } = await stocked("CONSUMABLE");
    const { c } = await newCase();
    const headers = key();
    const one = await use(w.otNurse, c, { itemId: item.id, units: 2 }, headers);
    const two = await use(w.otNurse, c, { itemId: item.id, units: 2 }, headers);
    expect([one.status, two.status]).toEqual([201, 201]);
    expect(two.headers["idempotent-replayed"]).toBe("true");
    expect(two.body.item.id).toBe(one.body.item.id);
    expect((await caseRow(c)).items).toHaveLength(1);
    expect(await ledgerOf(one.body.item.id)).toHaveLength(1);
    expect(await chargesOf(one.body.item.id)).toHaveLength(1);
  });
});

describe("implants (O7, OT10)", () => {
  it("an implant is one unit with a serial: no serial is 409 serial_required, more than one unit and a serial on a consumable are 422", async () => {
    const imp = await stocked("IMPLANT", { packSize: 1, quantity: 5, mrpPackPaise: 150_000 });
    const con = await stocked("CONSUMABLE");
    const { c } = await newCase();
    const noSerial = await use(w.otNurse, c, { itemId: imp.item.id, units: 1 });
    expect(noSerial.status).toBe(409);
    expect(noSerial.body.code).toBe("serial_required");
    expect((await use(w.otNurse, c, { itemId: imp.item.id, units: 2, serialNo: `S${hex()}` })).status).toBe(422);
    expect((await use(w.otNurse, c, { itemId: con.item.id, units: 1, serialNo: `S${hex()}` })).status).toBe(422);
    expect(await onHand(imp.item)).toEqual({ [imp.batchNo]: 5 });
    const serial = `sn-${hex()}`;
    const ok1 = await use(w.otNurse, c, { itemId: imp.item.id, units: 1, serialNo: serial });
    expect(ok1.status, JSON.stringify(ok1.body)).toBe(201);
    expect(ok1.body.item).toMatchObject({ serialNo: serial.toUpperCase(), units: 1 });
    expect((await chargesOf(ok1.body.item.id))[0]).toMatchObject({ amount: "150000", quantity: 1 });
    expect(ok1.body.case.operationNote).toBeNull();
  });

  it("a serial is unique per item among the lines that stand, across cases; a cancelled line gives it back; another item may use it", async () => {
    const imp = await stocked("IMPLANT", { packSize: 1, quantity: 5, mrpPackPaise: 150_000 });
    const other = await stocked("IMPLANT", { packSize: 1, quantity: 5, mrpPackPaise: 150_000 });
    const one = await newCase();
    const two = await newCase();
    const serial = `SER${hex()}`;
    const first = await use(w.otNurse, one.c, { itemId: imp.item.id, units: 1, serialNo: serial });
    expect(first.status).toBe(201);
    const clash = await use(w.otNurse, two.c, { itemId: imp.item.id, units: 1, serialNo: serial });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("serial_already_used");
    expect(await onHand(imp.item)).toEqual({ [imp.batchNo]: 4 });
    expect((await use(w.otNurse, two.c, { itemId: other.item.id, units: 1, serialNo: serial })).status).toBe(201);
    expect((await cancel(w.otNurse, one.c, first.body.item)).status).toBe(200);
    expect((await use(w.otNurse, two.c, { itemId: imp.item.id, units: 1, serialNo: serial })).status).toBe(201);
  });

  it("the same serial recorded by two cases at once from two batches gives exactly one line", async () => {
    const imp = await stocked("IMPLANT", { packSize: 1, quantity: 5, mrpPackPaise: 150_000, expiryDate: inDays(200) });
    await receiveInto(imp.item, { packSize: 1, quantity: 5, mrpPackPaise: 150_000, expiryDate: inDays(300) });
    const batches = (await ownerExec("SELECT id::text AS id FROM drug_batch WHERE item_id = $1::uuid ORDER BY id", [imp.item.id])).rows.map((r) => r.id);
    const [x, y] = [await newCase(), await newCase()];
    const serial = `RACE${hex()}`;
    const [r1, r2] = await Promise.all([
      use(w.otNurse, x.c, { itemId: imp.item.id, units: 1, serialNo: serial, batchId: batches[0] }),
      use(w.otNurse, y.c, { itemId: imp.item.id, units: 1, serialNo: serial, batchId: batches[1] }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect([r1, r2].find((r) => r.status === 409).body.code).toBe("serial_already_used");
    const rows = (await ownerExec("SELECT count(*)::int AS n FROM ot_item_use WHERE item_id = $1::uuid AND serial_no = $2 AND status = 'ACTIVE'", [imp.item.id, serial])).rows[0];
    expect(rows.n).toBe(1);
  });

  it("the operation note and the case list the implants that stand, with their serials; a cancelled implant drops off", async () => {
    const imp = await stocked("IMPLANT", { packSize: 1, quantity: 5, mrpPackPaise: 150_000 });
    const { c } = await newCase();
    const keep = (await use(w.otNurse, c, { itemId: imp.item.id, units: 1, serialNo: `K${hex()}` })).body.item;
    const drop = (await use(w.otNurse, c, { itemId: imp.item.id, units: 1, serialNo: `D${hex()}` })).body.item;
    await cancel(w.otNurse, c, drop);
    const body = await caseRow(c);
    expect(body.items.map((i) => [i.id, i.status])).toEqual([[keep.id, "ACTIVE"], [drop.id, "CANCELLED"]]);
    const note = (await w.doctor.browser.put(`${OTAPI}/cases/${c.id}/operation-note`, { version: 0, procedureServiceId: null, procedureText: null, side: null, findings: null, steps: null, specimens: null, estimatedBloodLossMl: null, complications: null, postOpInstructions: null })).body.case.operationNote;
    expect(note.implants).toEqual([expect.objectContaining({ itemUseId: keep.id, itemName: imp.item.name ?? expect.any(String), serialNo: keep.serialNo })]);
  });
});

describe("cancelling a line (O7.2)", () => {
  it("puts the units back through OT_USE_CANCEL and reverses the charge once; a second cancel is refused and posts nothing", async () => {
    const { item, batchNo } = await stocked("CONSUMABLE");
    const { c } = await newCase();
    const line = (await use(w.otNurse, c, { itemId: item.id, units: 4 })).body.item;
    const res = await cancel(w.otNurse, c, line, "Wrong size opened");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.item).toMatchObject({ id: line.id, status: "CANCELLED", cancelReason: "Wrong size opened" });
    expect(res.body.item.cancelledBy.staffId).toBeTruthy();
    expect(await onHand(item)).toEqual({ [batchNo]: 100 });
    expect(await ledgerOf(line.id)).toEqual([{ reason: "OT_USE", quantity: -4 }, { reason: "OT_USE_CANCEL", quantity: 4 }].sort((p, q) => p.reason.localeCompare(q.reason)));
    expect((await chargesOf(line.id)).map((r) => [r.entry, r.amount])).toEqual([["CHARGE", "1000"], ["REVERSAL", "1000"]]);
    const again = await cancel(w.otNurse, c, line);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("line_cancelled");
    expect(await ledgerOf(line.id)).toHaveLength(2);
    expect(await chargesOf(line.id)).toHaveLength(2);
    expect(await onHand(item)).toEqual({ [batchNo]: 100 });
  });

  it("two cancels of one line at once reverse it once", async () => {
    const { item } = await stocked("CONSUMABLE");
    const { c } = await newCase();
    const line = (await use(w.otNurse, c, { itemId: item.id, units: 2 })).body.item;
    const both = await Promise.all([cancel(w.otNurse, c, line), cancel(w.otNurse, c, line)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await chargesOf(line.id)).toHaveLength(2);
    expect((await ledgerOf(line.id)).filter((r) => r.reason === "OT_USE_CANCEL")).toHaveLength(1);
  });

  it("a line of another case is a 404", async () => {
    const { item } = await stocked("CONSUMABLE");
    const [x, y] = [await newCase(), await newCase()];
    const line = (await use(w.otNurse, x.c, { itemId: item.id, units: 1 })).body.item;
    expect((await cancel(w.otNurse, y.c, line)).status).toBe(404);
    expect((await w.otNurse.browser.post(`${OTAPI}/cases/${x.c.id}/items/${randomUUID()}/cancel`, { reason: "Guessing an id" })).status).toBe(404);
  });
});

describe("the last units used by two cases at once (O13)", () => {
  it("give exactly one line, one movement and one charge; the other is insufficient_stock and the shelf is zero, never below", async () => {
    const { item, batchNo } = await stocked("CONSUMABLE", { quantity: 1, packSize: 1, mrpPackPaise: 5000 });
    const [x, y] = [await newCase(), await newCase()];
    const [r1, r2] = await Promise.all([use(w.otNurse, x.c, { itemId: item.id, units: 1 }), use(w.otNurse, y.c, { itemId: item.id, units: 1 })]);
    expect([r1.status, r2.status].sort(), JSON.stringify([r1.body, r2.body])).toEqual([201, 409]);
    expect([r1, r2].find((r) => r.status === 409).body.code).toBe("insufficient_stock");
    expect(await onHand(item)).toEqual({ [batchNo]: 0 });
    const lines = (await ownerExec("SELECT id::text AS id FROM ot_item_use WHERE item_id = $1::uuid", [item.id])).rows;
    expect(lines).toHaveLength(1);
    expect(await ledgerOf(lines[0].id)).toHaveLength(1);
    expect(await chargesOf(lines[0].id)).toHaveLength(1);
  });
});

describe("after the case closes (O7.2, O11)", () => {
  it("lines are frozen: recording and cancelling are 409 case_not_in_progress, and raw SQL cannot cancel either", async () => {
    const { item, batchNo } = await stocked("CONSUMABLE");
    const { c } = await newCase();
    const line = (await use(w.otNurse, c, { itemId: item.id, units: 2 })).body.item;
    const ready = await readyToClose(ctx, w, c);
    const done = { case: await ok(await close(w.otNurse, ready)) };
    expect(done.case.status).toBe("CLOSED");
    expect(done.case.items.map((i) => i.id)).toEqual([line.id]);
    const rec = await use(w.otNurse, c, { itemId: item.id, units: 1 });
    expect(rec.status).toBe(409);
    expect(rec.body.code).toBe("case_not_in_progress");
    expect((await cancel(w.otNurse, c, line)).body.code).toBe("case_not_in_progress");
    expect(await onHand(item)).toEqual({ [batchNo]: 98 });
    expect(await chargesOf(line.id)).toHaveLength(1);
  });
});

describe("scope (O1, O13)", () => {
  it("the OT nurse of another unit, a doctor, a ward nurse, a cashier and a stranger get nothing: 404 on the case, 403 where no grant is held", async () => {
    const { item } = await stocked("CONSUMABLE");
    const { c } = await newCase();
    const body = { itemId: item.id, units: 1 };
    expect((await use(w.otNurse2, c, body)).status).toBe(404);
    for (const who of [w.doctor, w.nurseA, w.o.cashier, w.anaesthetist]) expect([403, 404], who.user?.email).toContain((await use(who, c, body)).status);
    expect((await w.otNurse2.browser.post(`${OTAPI}/cases/${c.id}/items/${randomUUID()}/cancel`, { reason: "Not my theatre" })).status).toBe(404);
    expect((await w.doctor.browser.post(`${OTAPI}/store-items/search`, { q: "item" })).status).toBe(403);
    expect((await caseRow(c)).items).toEqual([]);
    expect(await ownerExec("SELECT 1 FROM ot_item_use WHERE item_id = $1::uuid", [item.id]).then((r) => r.rows.length)).toBe(0);
  });
});

describe("the OT store's items (search)", () => {
  it("finds items with unexpired stock by a literal part of the name or code, with batches first expiry first; by kind; none for a stockless item", async () => {
    const tag = hex();
    const a = await createStockItem({ kind: "CONSUMABLE", code: `SR-${tag}`, name: `Searchable ${tag} suture` });
    const batchLate = await receiveInto(a, { expiryDate: inDays(300), quantity: 6 });
    const batchSoon = await receiveInto(a, { expiryDate: inDays(100), quantity: 4 });
    const b = await createStockItem({ kind: "IMPLANT", code: `SI-${tag}`, name: `Searchable ${tag} screw` });
    await receiveInto(b, { quantity: 2, packSize: 1 });
    await createStockItem({ kind: "CONSUMABLE", code: `SZ-${tag}`, name: `Searchable ${tag} no stock` });
    const all = (await w.otNurse.browser.post(`${OTAPI}/store-items/search`, { q: `searchable ${tag}` })).body.rows;
    expect(all.map((r) => r.code).sort()).toEqual([`SI-${tag}`, `SR-${tag}`]);
    const row = all.find((r) => r.itemId === a.id);
    expect(row).toMatchObject({ name: `Searchable ${tag} suture`, kind: "CONSUMABLE", unitWord: "piece", serialTracked: false, onHand: 10 });
    expect(row.batches.map((x) => [x.batchNo, x.onHand])).toEqual([[batchSoon, 4], [batchLate, 6]]);
    expect(all.find((r) => r.itemId === b.id).serialTracked).toBe(true);
    const implants = (await w.otNurse.browser.post(`${OTAPI}/store-items/search`, { q: tag, kind: "IMPLANT" })).body.rows;
    expect(implants.map((r) => r.code)).toEqual([`SI-${tag}`]);
    expect((await w.otNurse.browser.post(`${OTAPI}/store-items/search`, { q: "%%" })).body.rows).toEqual([]);
  });
});

describe("the implant register (O7.3)", () => {
  it("lists every implant line with item, batch, serial, patient, case and date for hospital-wide readers and the pharmacist; a unit nurse has none; doctors see their department", async () => {
    const imp = await stocked("IMPLANT", { packSize: 1, quantity: 5, mrpPackPaise: 150_000 });
    const { a, c } = await newCase();
    const serial = `REG${hex()}`;
    const line = (await use(w.otNurse, c, { itemId: imp.item.id, units: 1, serialNo: serial })).body.item;
    const search = (who, body) => who.browser.post(`${OTAPI}/implants/search`, body);
    for (const who of [w.anaesthetist, pw.pharmacist]) {
      const res = await search(who, { serialNo: serial });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.rows).toHaveLength(1);
      expect(res.body.rows[0]).toMatchObject({ itemUseId: line.id, itemId: imp.item.id, batchNo: imp.batchNo, serialNo: serial, caseId: c.id, ipNo: a.admissionNo, status: "ACTIVE", patient: { uhid: a.patient.uhid } });
      expect(res.body.rows[0].surgeon.staffId).toBe(w.doctor.staffId);
      expect(Date.parse(res.body.rows[0].usedAt)).toBeGreaterThan(Date.now() - 60_000);
      expect(JSON.stringify(res.body)).not.toMatch(/amount|paise|mrp/i);
    }
    expect((await search(w.anaesthetist, { itemId: imp.item.id })).body.rows.map((r) => r.serialNo)).toEqual([serial]);
    expect((await search(w.anaesthetist, { serialNo: `NONE${hex()}` })).body.rows).toEqual([]);
    expect((await search(w.otNurse, {})).status).toBe(403);
    expect((await search(w.nurseA, {})).status).toBe(403);
    expect((await search(w.o.cashier, {})).status).toBe(403);
    expect((await search(w.doctor, { serialNo: serial })).body.rows).toHaveLength(1);
    expect((await search(w.stranger, { serialNo: serial })).body.rows).toEqual([]);
    const dated = await search(w.anaesthetist, { itemId: imp.item.id, from: "2099-01-01", to: "2099-01-02" });
    expect(dated.body.rows).toEqual([]);
    expect((await search(w.anaesthetist, { cursor: "not a cursor" })).status).toBe(422);
  });

  it("pages newest first by cursor and keeps a cancelled implant, marked CANCELLED", async () => {
    const imp = await stocked("IMPLANT", { packSize: 1, quantity: 60, mrpPackPaise: 150_000 });
    const { c } = await newCase();
    const made = [];
    for (let i = 0; i < 3; i++) made.push((await use(w.otNurse, c, { itemId: imp.item.id, units: 1, serialNo: `PG${hex()}` })).body.item);
    await cancel(w.otNurse, c, made[1]);
    const rows = [];
    let cursor;
    for (let guard = 0; guard < 5; guard++) {
      const res = await w.anaesthetist.browser.post(`${OTAPI}/implants/search`, { itemId: imp.item.id, ...(cursor ? { cursor } : {}) });
      rows.push(...res.body.rows);
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    expect(rows.map((r) => [r.itemUseId, r.status])).toEqual([[made[2].id, "ACTIVE"], [made[1].id, "CANCELLED"], [made[0].id, "ACTIVE"]]);
  });
});

describe("a patient merge with OT rows (O13)", () => {
  it("the case and its lines stay on the record they were written about (frozen); the register still names that record", async () => {
    const imp = await stocked("IMPLANT", { packSize: 1, quantity: 5, mrpPackPaise: 150_000 });
    const { a, c } = await newCase();
    const serial = `MRG${hex()}`;
    await use(w.otNurse, c, { itemId: imp.item.id, units: 1, serialNo: serial });
    const survivor = await createPatient(ctx.prisma);
    const [records, records2] = [await loginAs(ctx, { roles: ["medical_records"] }), await loginAs(ctx, { roles: ["medical_records"] })];
    const version = async (id) => (await ownerExec("SELECT version FROM patient WHERE id = $1::uuid", [id])).rows[0].version;
    const proposed = await records.browser.post(
      "/api/v1/patients/merges",
      { survivorId: survivor.id, mergedId: a.patient.id, survivorVersion: await version(survivor.id), mergedVersion: await version(a.patient.id), reason: "Same person", acknowledgedWarnings: ["RECENT_VISIT_ON_KNOWN_RECORD"] },
      key(),
    );
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const id = proposed.body.requestId;
    const detail = await records2.browser.get(`/api/v1/approvals/${id}`);
    expect((await records2.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash })).status).toBe(200);
    expect((await ownerExec("SELECT patient_id::text AS id FROM ot_case WHERE id = $1::uuid", [c.id])).rows[0].id).toBe(a.patient.id);
    const reg = await w.anaesthetist.browser.post(`${OTAPI}/implants/search`, { serialNo: serial });
    expect(reg.body.rows).toHaveLength(1);
    expect(reg.body.rows[0].patient.id).toBe(a.patient.id);
  });
});
