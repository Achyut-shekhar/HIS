// Dispensing to the ward and returns (slice 20, M6, M9) through the real API on the real database: only verified orders, one batch per line, the
// stock and the charge once, concurrent dispenses of the last units, the registers, labels, cancel, the nurse's return, the pharmacist's check, the
// credit once and never above the charge, the deposit balance, and scope.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LABEL_CODE_ALPHABET } from "@his/shared/medication-rules";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits } from "#test/helpers.js";
import { IP, cashWardPatient, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";
import { P, pharmacyWorld, receiptLine, stockUp } from "#test/pharmacy-fixtures.js";

const APPROVALS = "/api/v1/approvals";
let ctx;
let w;
let pw;
let ph1;
let ph2;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  pw = await pharmacyWorld(ctx);
  ph1 = pw.pharmacist;
  ph2 = await loginAs(ctx, { roles: ["pharmacist"] });
}, 240_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const tag = () => randomUUID().slice(0, 8).toUpperCase();
/** Receives a batch of `code` (units on hand = quantity; 10 to a pack at Rs 25.00 a pack: Rs 2.50 a unit) and returns its id. */
async function batchOf(code, quantity, over = {}) {
  const batchNo = `W${tag()}`;
  await stockUp(pw, [receiptLine(pw, code, batchNo, { quantity, ...over })]);
  return (await ownerExec("SELECT b.id::text AS id FROM drug_batch b JOIN drug_item i ON i.id = b.item_id WHERE i.code = $1 AND b.batch_no = $2", [code, batchNo])).rows[0].id;
}
const onHandOf = async (batchId) => Number((await ownerExec("SELECT coalesce(sum(on_hand), 0) AS n FROM stock_balance WHERE batch_id = $1", [batchId])).rows[0].n);
const orderBody = (code, over = {}) => ({ itemId: pw.item[code], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null, ...over });
const hashOf = async (id) => (await ph2.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;

/** A patient in ward A with a medicine order placed by the consultant; `verified` (default) has the pharmacist verify it (a high-alert one: both pharmacists). */
async function ordered(code, over = {}, { cash = false, verified = true } = {}) {
  const { admission } = cash ? await cashWardPatient(ctx, w) : await wardPatient(ctx, w);
  const res = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/medication-orders`, orderBody(code, over), key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  let order = res.body.order;
  if (verified) {
    const v = await ph1.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key());
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    if (v.body.approvalId) {
      const a = await ph2.browser.post(`${APPROVALS}/${v.body.approvalId}/approve`, { expectedPayloadHash: await hashOf(v.body.approvalId) });
      expect(a.status, JSON.stringify(a.body)).toBe(200);
    }
  }
  return { admission, order };
}
const dispense = (browser, admissionId, lines, headers = key()) =>
  browser.post(`${P}/ward-dispenses`, { admissionId, lines: lines.map((l) => ({ batchId: null, ...l })) }, headers);
const chargesOf = async (lineId) => (await ownerExec("SELECT entry_type::text AS t, amount_paise::text AS a, source_type::text AS s FROM charge WHERE source_id = $1 ORDER BY entry_type", [lineId])).rows;

describe("dispensing", () => {
  it("dispenses a verified order: one line from one batch, the stock out once, one charge at the batch price, and replays by key", async () => {
    const batchId = await batchOf("CET-10", 40);
    const { admission, order } = await ordered("CET-10");
    const k = key();
    const res = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 6, batchId }], k);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const d = res.body.dispense;
    expect(d.dispenseNo).toMatch(/^WD\d{7,12}$/);
    expect(d.lines).toHaveLength(1);
    const line = d.lines[0];
    expect(line).toMatchObject({ orderId: order.id, quantity: 6, batchId, linePricePaise: 1500, cancelled: null, unitsLeft: 6, prints: 0 });
    expect(line.labelCode).toMatch(new RegExp(`^[${LABEL_CODE_ALPHABET}]{10}$`));
    expect(await onHandOf(batchId)).toBe(34);
    const rows = await chargesOf(line.id);
    expect(rows).toEqual([{ t: "CHARGE", a: "1500", s: "PHARMACY_IP_DISPENSE_LINE" }]);
    const again = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 6, batchId }], k);
    expect(again.status).toBe(201);
    expect(again.headers?.["idempotent-replayed"] ?? "true").toBe("true");
    expect(again.body.dispense.id).toBe(d.id);
    expect(await onHandOf(batchId)).toBe(34);
    expect(await chargesOf(line.id)).toHaveLength(1);
    const read = await ph1.browser.get(`${P}/ward-dispenses/${d.id}`);
    expect(read.status).toBe(200);
    expect(read.body.dispense.lines[0].id).toBe(line.id);
  });

  it("refuses an order that is not verified, a stopped one and one of another admission; nothing moves", async () => {
    const batchId = await batchOf("CET-10", 20);
    const pending = await ordered("CET-10", {}, { verified: false });
    const r1 = await dispense(ph1.browser, pending.admission.id, [{ orderId: pending.order.id, quantity: 2, batchId }]);
    expect(r1.status).toBe(409);
    expect(r1.body.code).toBe("order_not_verified");
    expect(r1.body.orderId).toBe(pending.order.id);
    const stopped = await ordered("CET-10");
    const stop = await w.doctor.browser.post(`${IP}/medication-orders/${stopped.order.id}/stop`, { version: stopped.order.version + 1, reason: "Not needed" }, key());
    expect(stop.status, JSON.stringify(stop.body)).toBe(200);
    const r2 = await dispense(ph1.browser, stopped.admission.id, [{ orderId: stopped.order.id, quantity: 2, batchId }]);
    expect(r2.status).toBe(409);
    expect(r2.body.code).toBe("order_not_verified");
    const mine = await ordered("CET-10");
    const r3 = await dispense(ph1.browser, stopped.admission.id, [{ orderId: mine.order.id, quantity: 2, batchId }]);
    expect(r3.status).toBe(422);
    expect(await onHandOf(batchId)).toBe(20);
  });

  it("takes each line from one batch: earliest expiry that has enough, never split, a chosen batch must be the drug's", async () => {
    const late = await batchOf("AMLO-5", 50, { expiryDate: new Date(Date.now() + 700 * 864e5).toISOString().slice(0, 10) });
    const early = await batchOf("AMLO-5", 4, { expiryDate: new Date(Date.now() + 300 * 864e5).toISOString().slice(0, 10) });
    const { admission, order } = await ordered("AMLO-5");
    const split = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 4 }]);
    expect(split.status, JSON.stringify(split.body)).toBe(201);
    expect(split.body.dispense.lines[0].batchId).toBe(early); // the earliest expiry that has enough
    const big = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 20 }]);
    expect(big.status, JSON.stringify(big.body)).toBe(201);
    expect(big.body.dispense.lines[0].batchId).toBe(late); // the early batch is empty: not enough in it, so one batch that has enough
    const other = await batchOf("CET-10", 10);
    const wrong = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 2, batchId: other }]);
    expect(wrong.status).toBe(422);
    const none = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 500 }]);
    expect(none.status).toBe(409);
    expect(none.body.code).toBe("insufficient_stock");
  });

  it("gives the last units to exactly one of two dispenses made at once", async () => {
    const batchId = await batchOf("ONDAN-4INJ", 5);
    const a = await ordered("ONDAN-4INJ", { dose: 4, route: "IV" });
    const b = await ordered("ONDAN-4INJ", { dose: 4, route: "IV" });
    const out = await Promise.all([
      dispense(ph1.browser, a.admission.id, [{ orderId: a.order.id, quantity: 3, batchId }]),
      dispense(ph2.browser, b.admission.id, [{ orderId: b.order.id, quantity: 3, batchId }]),
    ]);
    expect(out.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(out.find((r) => r.status === 409).body.code).toBe("insufficient_stock");
    expect(await onHandOf(batchId)).toBe(2);
    expect(Number((await ownerExec("SELECT count(*) AS n FROM ip_dispense_line WHERE batch_id = $1", [batchId])).rows[0].n)).toBe(1);
  });

  it("charges the admission at once (never held for payment), nets the deposit balance, and stays out of the cashier's Medicines due", async () => {
    const batchId = await batchOf("CET-10", 30);
    const { admission, order } = await ordered("CET-10", {}, { cash: true });
    const bal = async () => (await ownerExec("SELECT admission_balance_paise($1)::text AS b", [admission.id])).rows[0].b;
    const before = BigInt(await bal());
    const res = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 8, batchId }]);
    expect(res.status).toBe(201);
    expect(BigInt(await bal())).toBe(before - 2000n);
    const due = await w.o.cashier.browser.get(`${P}/medicine-dues`);
    expect(due.status).toBe(200);
    expect(JSON.stringify(due.body)).not.toContain(admission.id);
  });

  it("enters a Schedule H1 line in the H1 register and a narcotic one in the narcotic register, and an ordinary one in neither", async () => {
    const h1Batch = await batchOf("CEFI-200", 30);
    const h1 = await ordered("CEFI-200");
    const r1 = await dispense(ph1.browser, h1.admission.id, [{ orderId: h1.order.id, quantity: 4, batchId: h1Batch }]);
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    const l1 = r1.body.dispense.lines[0].id;
    const reg = (await ownerExec("SELECT ip_dispense_line_id::text AS l, dispense_line_id AS o, quantity, patient_name FROM h1_register WHERE ip_dispense_line_id = $1", [l1])).rows;
    expect(reg).toHaveLength(1);
    expect(reg[0].o).toBeNull();
    expect(reg[0].quantity).toBe(4);
    const mBatch = await batchOf("MORPH-10", 20);
    const m = await ordered("MORPH-10", { dose: 5, route: "IV", frequency: "SOS", days: 2, indication: "Severe pain", minIntervalHours: 4 });
    const r2 = await dispense(ph1.browser, m.admission.id, [{ orderId: m.order.id, quantity: 3, batchId: mBatch }]);
    expect(r2.status, JSON.stringify(r2.body)).toBe(201);
    expect((await ownerExec("SELECT 1 FROM narcotic_register WHERE ip_dispense_line_id = $1", [r2.body.dispense.lines[0].id])).rows).toHaveLength(1);
    const cBatch = await batchOf("CET-10", 10);
    const c = await ordered("CET-10");
    const r3 = await dispense(ph1.browser, c.admission.id, [{ orderId: c.order.id, quantity: 2, batchId: cBatch }]);
    const l3 = r3.body.dispense.lines[0].id;
    expect((await ownerExec("SELECT (SELECT count(*) FROM h1_register WHERE ip_dispense_line_id = $1) + (SELECT count(*) FROM narcotic_register WHERE ip_dispense_line_id = $1) AS n", [l3])).rows[0].n).toBe("0");
  });

  it("gives every line its own random label, prints it once as a label and again as a REPRINT", async () => {
    const batchId = await batchOf("CET-10", 60);
    const codes = new Set();
    let first;
    for (let i = 0; i < 6; i++) {
      const { admission, order } = await ordered("CET-10");
      const res = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 2, batchId }]);
      codes.add(res.body.dispense.lines[0].labelCode);
      first ??= { admission, line: res.body.dispense.lines[0] };
    }
    expect(codes.size).toBe(6);
    const p1 = await ph1.browser.post(`${P}/ward-dispense-lines/${first.line.id}/label-prints`, {}, key());
    expect(p1.status, JSON.stringify(p1.body)).toBe(201);
    expect(p1.body.label).toMatchObject({ lineId: first.line.id, reprint: false, labelCode: first.line.labelCode, quantity: 2, barcode: { symbology: "CODE128", value: first.line.labelCode } });
    expect(p1.body.label.patient.uhid).toBe(first.admission.patient.uhid);
    expect(p1.body.label.ward).toBeTruthy();
    expect(first.line.labelCode).not.toContain(first.admission.patient.uhid);
    const p2 = await ph1.browser.post(`${P}/ward-dispense-lines/${first.line.id}/label-prints`, {}, key());
    expect(p2.body.label.reprint).toBe(true);
    const both = await Promise.all([1, 2].map(() => ph1.browser.post(`${P}/ward-dispense-lines/${first.line.id}/label-prints`, {}, key())));
    expect(both.every((r) => r.status === 201 && r.body.label.reprint)).toBe(true);
    expect((await ownerExec("SELECT count(*) FILTER (WHERE NOT reprint) AS firsts FROM ip_med_label_print WHERE line_id = $1", [first.line.id])).rows[0].firsts).toBe("1");
  });

  it("cancels a line: the stock comes back and the charge is reversed, once; a printed label of a cancelled line is refused", async () => {
    const batchId = await batchOf("CET-10", 20);
    const { admission, order } = await ordered("CET-10");
    const d = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 5, batchId }]);
    const line = d.body.dispense.lines[0];
    expect(await onHandOf(batchId)).toBe(15);
    expect((await ph1.browser.post(`${P}/ward-dispense-lines/${line.id}/cancel`, { reason: "" }, key())).status).toBe(422);
    const res = await ph1.browser.post(`${P}/ward-dispense-lines/${line.id}/cancel`, { reason: "Wrong patient label" }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.line.cancelled).toMatchObject({ reason: "Wrong patient label" });
    expect(await onHandOf(batchId)).toBe(20);
    expect((await chargesOf(line.id)).map((r) => r.t)).toEqual(["CHARGE", "REVERSAL"]);
    const twice = await ph1.browser.post(`${P}/ward-dispense-lines/${line.id}/cancel`, { reason: "Again" }, key());
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("line_cancelled");
    expect((await ph1.browser.post(`${P}/ward-dispense-lines/${line.id}/label-prints`, {}, key())).status).toBe(409);
    expect(await onHandOf(batchId)).toBe(20);
  });

  it("is closed to everyone but a pharmacist: a ward nurse, the doctor, a cashier", async () => {
    const batchId = await batchOf("CET-10", 10);
    const { admission, order } = await ordered("CET-10");
    const d = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 2, batchId }]);
    const line = d.body.dispense.lines[0];
    for (const who of [w.nurseA, w.doctor, w.o.cashier]) {
      expect((await who.browser.get(`${P}/ward-dispensing`)).status).toBe(403);
      expect((await who.browser.get(`${P}/ward-dispensing/${admission.id}`)).status).toBe(403);
      expect((await dispense(who.browser, admission.id, [{ orderId: order.id, quantity: 1, batchId }])).status).toBe(403);
      expect((await who.browser.get(`${P}/ward-dispenses/${d.body.dispense.id}`)).status).toBe(403);
      expect((await who.browser.post(`${P}/ward-dispense-lines/${line.id}/label-prints`, {}, key())).status).toBe(403);
      expect((await who.browser.post(`${P}/ward-dispense-lines/${line.id}/cancel`, { reason: "No" }, key())).status).toBe(403);
      expect((await who.browser.get(`${P}/medication-returns?status=PENDING_CHECK`)).status).toBe(403);
    }
  });

  it("lists the patient to dispense with the pre-fill, the batches and the lines", async () => {
    const batchId = await batchOf("CET-10", 40);
    const { admission, order } = await ordered("CET-10", { dose: 1, frequency: "TDS", days: 3 });
    const list = await ph1.browser.get(`${P}/ward-dispensing`);
    expect(list.status).toBe(200);
    const row = list.body.rows.find((r) => r.admissionId === admission.id);
    expect(row.orders[0]).toMatchObject({ orderId: order.id, supplied: 0, unitsLeft: 0 });
    const one = await ph1.browser.get(`${P}/ward-dispensing/${admission.id}`);
    expect(one.status).toBe(200);
    expect(one.body.admission).toMatchObject({ id: admission.id, status: "IN_WARD" });
    expect(one.body.orders).toHaveLength(1);
    const o = one.body.orders[0];
    expect(o.order.id).toBe(order.id);
    expect(o.prefillQuantity).toBeGreaterThanOrEqual(3);
    expect(o.batches.some((b) => b.batchId === batchId && b.onHand === 40)).toBe(true);
    await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: 3, batchId }]);
    const after = await ph1.browser.get(`${P}/ward-dispensing/${admission.id}`);
    expect(after.body.orders[0].lines).toHaveLength(1);
    expect(after.body.orders[0].order.supply.supplied).toBe(3);
    expect((await ph1.browser.get(`${P}/ward-dispensing/${randomUUID()}`)).status).toBe(404);
  });
});

describe("returns", () => {
  async function dispensed(units, { cash = false, code = "CET-10", over = {} } = {}) {
    const batchId = await batchOf(code, 50);
    const { admission, order } = await ordered(code, over, { cash });
    const d = await dispense(ph1.browser, admission.id, [{ orderId: order.id, quantity: units, batchId }]);
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    return { admission, order, batchId, line: d.body.dispense.lines[0] };
  }
  const ret = (browser, admissionId, body, headers = key()) => browser.post(`${IP}/admissions/${admissionId}/medication-returns`, { lineId: null, labelCode: null, note: null, reason: "NOT_NEEDED", ...body }, headers);
  const check = (id, body, who = ph1) => who.browser.post(`${P}/medication-returns/${id}/check`, { version: 0, discardReason: null, ...body }, key());

  it("takes the nurse's return up to the units left, by line or by scanned label, with no price in the answer", async () => {
    const x = await dispensed(10);
    const r = await ret(w.nurseA.browser, x.admission.id, { lineId: x.line.id, units: 4 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.return).toMatchObject({ status: "PENDING_CHECK", units: 4, lineId: x.line.id, labelCode: x.line.labelCode, check: null, reason: "NOT_NEEDED" });
    expect(JSON.stringify(r.body)).not.toMatch(/paise/i);
    const over = await ret(w.nurseA.browser, x.admission.id, { labelCode: x.line.labelCode.toLowerCase(), units: 7 });
    expect(over.status).toBe(409);
    expect(over.body.code).toBe("return_exceeds_units");
    expect(over.body.unitsLeft).toBe(6);
    const scanned = await ret(w.nurseA.browser, x.admission.id, { labelCode: x.line.labelCode, units: 6 });
    expect(scanned.status, JSON.stringify(scanned.body)).toBe(201);
    expect((await ret(w.nurseA.browser, x.admission.id, { lineId: x.line.id, units: 1 })).body.code).toBe("return_exceeds_units");
    const k = key();
    const y = await dispensed(3);
    const a = await ret(w.nurseA.browser, y.admission.id, { lineId: y.line.id, units: 1 }, k);
    const b = await ret(w.nurseA.browser, y.admission.id, { lineId: y.line.id, units: 1 }, k);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.return.id).toBe(a.body.return.id);
    expect(Number((await ownerExec("SELECT count(*) AS n FROM ip_med_return WHERE line_id = $1", [y.line.id])).rows[0].n)).toBe(1);
  });

  it("refuses another patient's label, an unknown label, a cancelled line, a nurse of another ward and anyone but a ward nurse", async () => {
    const x = await dispensed(5);
    const other = await dispensed(5);
    const wrongPatient = await ret(w.nurseA.browser, x.admission.id, { labelCode: other.line.labelCode, units: 1 });
    expect(wrongPatient.status).toBe(409);
    expect(wrongPatient.body.code).toBe("wrong_patient");
    const unknown = await ret(w.nurseA.browser, x.admission.id, { labelCode: "ZZZZZZZZZZ", units: 1 });
    expect(unknown.body.code).toBe("wrong_medicine");
    const cancelled = await dispensed(5);
    expect((await ph1.browser.post(`${P}/ward-dispense-lines/${cancelled.line.id}/cancel`, { reason: "Mistake" }, key())).status).toBe(200);
    expect((await ret(w.nurseA.browser, cancelled.admission.id, { lineId: cancelled.line.id, units: 1 })).body.code).toBe("line_cancelled");
    for (const who of [w.nurseB, w.doctor, w.o.cashier, ph1]) {
      const res = await ret(who.browser, x.admission.id, { lineId: x.line.id, units: 1 });
      expect([403, 404], who === ph1 ? "pharmacist" : "other").toContain(res.status);
    }
    expect(Number((await ownerExec("SELECT count(*) AS n FROM ip_med_return WHERE line_id = $1", [x.line.id])).rows[0].n)).toBe(0);
  });

  it("checks a return once: the units back on the shelf go into the line's batch, every unit is credited at the batch price, the deposit balance follows", async () => {
    const x = await dispensed(10, { cash: true });
    const bal = async () => BigInt((await ownerExec("SELECT admission_balance_paise($1)::text AS b", [x.admission.id])).rows[0].b);
    const afterDispense = await bal();
    const r = (await ret(w.nurseA.browser, x.admission.id, { lineId: x.line.id, units: 6, reason: "ORDER_STOPPED" })).body.return;
    const pending = await ph1.browser.get(`${P}/medication-returns?status=PENDING_CHECK`);
    expect(pending.status).toBe(200);
    expect(pending.body.rows.find((q) => q.id === r.id)).toMatchObject({ units: 6, check: null, patient: { uhid: x.admission.patient.uhid } });
    expect((await check(r.id, { restocked: 3, discarded: 2 })).status).toBe(422); // does not add up
    expect((await check(r.id, { restocked: 4, discarded: 2 })).status).toBe(422); // discarded needs a reason
    expect((await check(r.id, { restocked: 4, discarded: 2, discardReason: "DAMAGED" }, w.nurseA)).status).toBe(403);
    const stale = await check(r.id, { version: 3, restocked: 4, discarded: 2, discardReason: "DAMAGED" });
    expect(stale.status).toBe(409);
    const ok = await check(r.id, { restocked: 4, discarded: 2, discardReason: "DAMAGED" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.return).toMatchObject({ status: "CHECKED", check: { restocked: 4, discarded: 2, discardReason: "DAMAGED", creditPaise: 1500 } });
    expect(await onHandOf(x.batchId)).toBe(50 - 10 + 4);
    expect(await bal()).toBe(afterDispense + 1500n);
    const credits = (await ownerExec("SELECT units, amount_paise::text AS a FROM charge_credit WHERE return_id = $1", [r.id])).rows;
    expect(credits).toEqual([{ units: 6, a: "1500" }]);
    const again = await check(r.id, { version: 1, restocked: 4, discarded: 2, discardReason: "DAMAGED" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("return_already_checked");
    expect(await onHandOf(x.batchId)).toBe(44);
    const done = await ph1.browser.get(`${P}/medication-returns?status=CHECKED`);
    expect(done.body.rows.some((q) => q.id === r.id)).toBe(true);
  });

  it("never credits more than the line's charge: whole line returned in parts, then nothing more; a discard-only return needs a reason", async () => {
    const x = await dispensed(7, { cash: true });
    const parts = [];
    for (const u of [3, 2, 2]) parts.push((await ret(w.nurseA.browser, x.admission.id, { lineId: x.line.id, units: u })).body.return);
    expect((await ret(w.nurseA.browser, x.admission.id, { lineId: x.line.id, units: 1 })).status).toBe(409);
    for (const p of parts) {
      const res = await check(p.id, { restocked: 0, discarded: p.units, discardReason: "OPENED" });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const sum = (await ownerExec("SELECT sum(amount_paise)::text AS s FROM charge_credit WHERE charge_id = (SELECT id FROM charge WHERE source_id = $1 AND entry_type = 'CHARGE')", [x.line.id])).rows[0].s;
    const charge = (await ownerExec("SELECT amount_paise::text AS a FROM charge WHERE source_id = $1 AND entry_type = 'CHARGE'", [x.line.id])).rows[0].a;
    expect(BigInt(sum)).toBeLessThanOrEqual(BigInt(charge));
    expect(sum).toBe(charge);
    expect(await onHandOf(x.batchId)).toBe(50 - 7);
    // a line with a return can no longer be cancelled
    const cancel = await ph1.browser.post(`${P}/ward-dispense-lines/${x.line.id}/cancel`, { reason: "Too late" }, key());
    expect(cancel.status).toBe(409);
  });

  it("refuses to put units of an expired batch back on the shelf, and lets the pharmacist discard them", async () => {
    const x = await dispensed(6);
    const r = (await ret(w.nurseA.browser, x.admission.id, { lineId: x.line.id, units: 4 })).body.return;
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
      await c.query("ALTER TABLE drug_batch DISABLE TRIGGER drug_batch_guard");
      await c.query("UPDATE drug_batch SET expiry_date = hospital_today() - 1 WHERE id = $1", [x.batchId]);
      await c.query("ALTER TABLE drug_batch ENABLE TRIGGER drug_batch_guard");
      await c.query("COMMIT");
    } finally {
      await c.end();
    }
    const bad = await check(r.id, { restocked: 2, discarded: 2, discardReason: "EXPIRED" });
    expect(bad.status).toBe(409);
    expect(bad.body.status).toBe("BATCH_EXPIRED");
    const good = await check(r.id, { restocked: 0, discarded: 4, discardReason: "EXPIRED" });
    expect(good.status, JSON.stringify(good.body)).toBe(200);
    expect(await onHandOf(x.batchId)).toBe(44);
  });

  it("lets two pharmacists check one return at once: exactly one wins and the credit is once", async () => {
    const x = await dispensed(5);
    const r = (await ret(w.nurseA.browser, x.admission.id, { lineId: x.line.id, units: 5 })).body.return;
    const out = await Promise.all([check(r.id, { restocked: 5, discarded: 0 }, ph1), check(r.id, { restocked: 5, discarded: 0 }, ph2)]);
    expect(out.map((o) => o.status).sort()).toEqual([200, 409]);
    expect(Number((await ownerExec("SELECT count(*) AS n FROM charge_credit WHERE return_id = $1", [r.id])).rows[0].n)).toBe(1);
    expect(await onHandOf(x.batchId)).toBe(50);
  });
});
