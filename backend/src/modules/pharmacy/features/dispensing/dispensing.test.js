// Dispensing through the API (spec slice 8): the dispense plan, first-expiry-first-out across batches,
// insufficient stock and bounces, one active dispense per prescription, payment of medicines at the
// cashier, hand-over (and its H1 register row, exactly once), cancel (stock back, charges reversed, only
// while unpaid), the doctor's cancel refused while a dispense is active, the registers and bounce lists,
// and who may call what. Uses PARA-500, CET-10, AMOX-500, CEFI-200 and MET-500 (never stocked) only.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { dispense, inDays, key, onHand, P, payMedicines, pharmacyWorld, receiptLine, signedRx, stockUp, today } from "#test/pharmacy-fixtures.js";

let ctx;
let w;
let o; // the OPD world: doctor, front office, cashier
let idleCashier; // no open session
const get = (browser, id) => browser.get(`${P}/dispenses/${id}`);
const handOver = (browser, d, over = {}) => browser.post(`${P}/dispenses/${d.id}/hand-over`, { version: d.version, ...over });
const cancel = (browser, d, over = {}) => browser.post(`${P}/dispenses/${d.id}/cancel`, { version: d.version, reason: "Patient left without the medicines", ...over });
const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await pharmacyWorld(ctx);
  o = await opdWorld(ctx);
  idleCashier = await loginAs(ctx, { roles: ["cashier"] });
  expect((await openSession(o.cashier.browser)).status).toBe(201);
  await stockUp(w, [
    receiptLine(w, "PARA-500", "PD-OLD", { expiryDate: inDays(100), quantity: 20 }),
    receiptLine(w, "PARA-500", "PD-NEW", { expiryDate: inDays(200), quantity: 400 }),
    receiptLine(w, "CET-10", "CD-1", { quantity: 200, mrpPackPaise: 3000, costPackPaise: 2000 }),
    receiptLine(w, "AMOX-500", "AD-1", { quantity: 200, mrpPackPaise: 9900, costPackPaise: 6000 }),
    receiptLine(w, "CEFI-200", "FD-1", { quantity: 200, mrpPackPaise: 15000, costPackPaise: 9000 }),
  ]);
});
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

describe("GET /pharmacy/prescriptions/:id/dispense-plan", () => {
  it("lists the lines with a suggested quantity and what is on hand, and shows the patient and doctor", async () => {
    const rx = await signedRx(ctx, w, o, [["PARA-500"], ["MET-500"]]);
    const res = await w.pharmacist.browser.get(`${P}/prescriptions/${rx.rxId}/dispense-plan`);
    expect(res.status).toBe(200);
    expect(res.body.prescription).toMatchObject({ id: rx.rxId, visitId: rx.visit.id, payer: { kind: "CASH" } });
    expect(res.body.prescription.patient).toMatchObject({ id: rx.patient.id, uhid: rx.patient.uhid, fullName: rx.patient.fullName, sex: "FEMALE" });
    expect(res.body.prescription.doctor.fullName).toBeTruthy();
    expect(res.body.dispense).toBeNull();
    const para = res.body.lines.find((l) => l.item.code === "PARA-500");
    expect(para).toMatchObject({ prescriptionLineId: rx.lines["PARA-500"], dose: 1, doseUnit: "TABLET", frequency: "BD", durationDays: 5, suggestedQuantity: 10 });
    expect(para.onHand).toBeGreaterThanOrEqual(420 - 400);
    expect(res.body.lines.find((l) => l.item.code === "MET-500").onHand).toBe(0);
    expect(JSON.stringify(res.body)).not.toMatch(/amountPaise|mrp/i);
  });

  it("is 404 for a guessed id, 403 for other roles, and 409 for a cancelled prescription", async () => {
    const rx = await signedRx(ctx, w, o, [["CET-10"]]);
    expect((await w.pharmacist.browser.get(`${P}/prescriptions/${randomUUID()}/dispense-plan`)).status).toBe(404);
    for (const who of [o.doctor, o.cashier, o.frontOffice]) expect((await who.browser.get(`${P}/prescriptions/${rx.rxId}/dispense-plan`)).status).toBe(403);
    expect((await o.doctor.browser.post(`/api/v1/opd/prescriptions/${rx.rxId}/cancel`, { reason: "Wrong drug", version: 0 })).status).toBe(200);
    const res = await w.pharmacist.browser.get(`${P}/prescriptions/${rx.rxId}/dispense-plan`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("invalid_state");
  });
});

describe("POST /pharmacy/prescriptions/:id/dispenses", () => {
  it("picks the earliest-expiry batch first and spills into the next, prices from MRP, takes stock down by ledger rows", async () => {
    const before = await onHand("PARA-500");
    const rx = await signedRx(ctx, w, o, [["PARA-500"]]);
    const res = await dispense(w.pharmacist.browser, rx, [["PARA-500", { quantity: 25 }]]);
    expect(res.status).toBe(201);
    const d = res.body.dispense;
    expect(d).toMatchObject({ status: "PREPARED", version: 0, prescriptionId: rx.rxId, visitId: rx.visit.id, payment: { status: "DUE", amountPaise: 25 * 250, receiptId: null } });
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0]).toMatchObject({ quantity: 25, amountPaise: 6250, dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "BD", durationDays: 5 });
    expect(d.lines[0].batches).toEqual([
      expect.objectContaining({ batchNo: "PD-OLD", quantity: 20, packSize: 10, mrpPackPaise: 2500 }),
      expect.objectContaining({ batchNo: "PD-NEW", quantity: 5, packSize: 10, mrpPackPaise: 2500 }),
    ]);
    expect(d.patient).toMatchObject({ uhid: rx.patient.uhid });
    expect(d.preparedBy.fullName).toBeTruthy();
    const after = await onHand("PARA-500");
    expect(before["PD-OLD"] - after["PD-OLD"]).toBe(20);
    expect(before["PD-NEW"] - after["PD-NEW"]).toBe(5);
    const ledger = await rows("SELECT reason::text AS reason, quantity FROM stock_ledger l JOIN drug_batch b ON b.id = l.batch_id WHERE b.batch_no IN ('PD-OLD','PD-NEW') AND l.reason = 'DISPENSE' ORDER BY l.quantity");
    expect(ledger.length).toBeGreaterThanOrEqual(2);
    const charges = await rows("SELECT amount_paise::int AS amount, description, quantity, service_id, tariff_id, entry_type::text AS entry FROM charge WHERE source_type = 'PHARMACY_DISPENSE_LINE' AND encounter_id = $1", [rx.visit.id]);
    expect(charges).toEqual([{ amount: 6250, description: "Paracetamol 500 mg", quantity: 25, service_id: null, tariff_id: null, entry: "CHARGE" }]);
  });

  it("prices a pack's fraction by floor and never above the MRP", async () => {
    const rx = await signedRx(ctx, w, o, [["CET-10"]]);
    const res = await dispense(w.pharmacist.browser, rx, [["CET-10", { quantity: 7 }]]);
    expect(res.status).toBe(201);
    expect(res.body.dispense.lines[0].amountPaise).toBe(Math.floor((7 * 3000) / 10));
    expect(res.body.dispense.lines[0].amountPaise).toBeLessThanOrEqual(3000);
  });

  it("refuses more than the unexpired stock with insufficient_stock naming the line and what is on hand, and changes nothing", async () => {
    const rx = await signedRx(ctx, w, o, [["MET-500"]]);
    const res = await dispense(w.pharmacist.browser, rx, [["MET-500", { quantity: 5 }]]);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "insufficient_stock", prescriptionLineId: rx.lines["MET-500"], onHand: 0 });
    expect(await rows("SELECT 1 FROM dispense WHERE prescription_id = $1", [rx.rxId])).toEqual([]);
  });

  it("records a bounce with its reason and note, owes nothing for a bounced line, and lists it", async () => {
    const rx = await signedRx(ctx, w, o, [["MET-500"], ["CET-10"]]);
    const res = await dispense(w.pharmacist.browser, rx, [["MET-500", { bounce: { reason: "OUT_OF_STOCK", note: "Next delivery Monday" } }], ["CET-10", { quantity: 10 }]]);
    expect(res.status).toBe(201);
    expect(res.body.dispense.bounces).toEqual([{ item: expect.objectContaining({ code: "MET-500" }), reason: "OUT_OF_STOCK", note: "Next delivery Monday" }]);
    expect(res.body.dispense.lines).toHaveLength(1);
    expect(res.body.dispense.payment).toMatchObject({ status: "DUE", amountPaise: 3000 });
    const list = await w.pharmacist.browser.get(`${P}/bounces`);
    expect(list.status).toBe(200);
    expect(list.body.date).toBe(today());
    const mine = list.body.bounces.find((b) => b.patient.uhid === rx.patient.uhid);
    expect(mine).toMatchObject({ item: { code: "MET-500" }, reason: "OUT_OF_STOCK", note: "Next delivery Monday", prescriber: { fullName: expect.any(String) } });
    expect((await o.cashier.browser.get(`${P}/bounces`)).status).toBe(403);
  });

  it("allows every line to be bounced: nothing is owed and it can be handed over", async () => {
    const rx = await signedRx(ctx, w, o, [["MET-500"]]);
    const res = await dispense(w.pharmacist.browser, rx, [["MET-500", { bounce: { reason: "NOT_IN_FORMULARY", note: null } }]]);
    expect(res.status).toBe(201);
    expect(res.body.dispense.payment).toMatchObject({ status: "FREE", amountPaise: 0 });
    expect((await handOver(w.pharmacist.browser, res.body.dispense)).status).toBe(200);
  });

  it("allows one active dispense per prescription (already_dispensed), and a new one after it is cancelled", async () => {
    const rx = await signedRx(ctx, w, o, [["CET-10"]]);
    const first = await dispense(w.pharmacist.browser, rx, [["CET-10", { quantity: 5 }]]);
    const again = await dispense(w.pharmacist.browser, rx, [["CET-10", { quantity: 5 }]]);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "already_dispensed", dispenseId: first.body.dispense.id });
    expect((await cancel(w.pharmacist.browser, first.body.dispense)).status).toBe(200);
    expect((await dispense(w.pharmacist.browser, rx, [["CET-10", { quantity: 5 }]])).status).toBe(201);
  });

  it("replays the same key without a second dispense", async () => {
    const rx = await signedRx(ctx, w, o, [["CET-10"]]);
    const headers = key();
    const a = await dispense(w.pharmacist.browser, rx, [["CET-10", { quantity: 4 }]], headers);
    const b = await dispense(w.pharmacist.browser, rx, [["CET-10", { quantity: 4 }]], headers);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.dispense.id).toBe(a.body.dispense.id);
    expect(await rows("SELECT 1 FROM dispense WHERE prescription_id = $1", [rx.rxId])).toHaveLength(1);
  });

  it("refuses lines that do not cover the prescription, a foreign line, a quantity of 0 and hostile bodies", async () => {
    const rx = await signedRx(ctx, w, o, [["CET-10"], ["AMOX-500"]]);
    const other = await signedRx(ctx, w, o, [["CET-10"]]);
    const b = w.pharmacist.browser;
    expect((await dispense(b, rx, [["CET-10", { quantity: 3 }]])).status).toBe(422);
    expect((await b.post(`${P}/prescriptions/${rx.rxId}/dispenses`, { lines: [{ prescriptionLineId: other.lines["CET-10"], quantity: 3 }, { prescriptionLineId: rx.lines["AMOX-500"], quantity: 3 }] }, key())).status).toBe(422);
    expect((await dispense(b, rx, [["CET-10", { quantity: 0 }], ["AMOX-500", { quantity: 3 }]])).status).toBe(422);
    expect((await b.post(`${P}/prescriptions/${rx.rxId}/dispenses`, { lines: [{ prescriptionLineId: rx.lines["CET-10"], quantity: 1, price: 1 }] }, key())).status).toBe(422);
    expect((await b.post(`${P}/prescriptions/${rx.rxId}/dispenses`, { lines: [{ prescriptionLineId: rx.lines["CET-10"], quantity: 1 }] })).status).toBe(400);
    expect((await dispense(o.cashier.browser, rx, [["CET-10", { quantity: 3 }], ["AMOX-500", { quantity: 3 }]])).status).toBe(403);
    expect((await o.doctor.browser.post(`${P}/prescriptions/${randomUUID()}/dispenses`, { lines: [] }, key())).status).toBe(403);
    expect((await b.post(`${P}/prescriptions/${randomUUID()}/dispenses`, { lines: [{ prescriptionLineId: randomUUID(), quantity: 1 }] }, key())).status).toBe(404);
  });
});

describe("payment, hand-over and the registers", () => {
  it("pays the medicines at the cashier, then hands them over", async () => {
    const rx = await signedRx(ctx, w, o, [["AMOX-500"], ["CET-10"]]);
    const made = (await dispense(w.pharmacist.browser, rx, [["AMOX-500", { quantity: 10 }], ["CET-10", { quantity: 10 }]])).body.dispense;
    expect(made.payment).toMatchObject({ status: "DUE", amountPaise: 9900 + 3000 });

    const early = await handOver(w.pharmacist.browser, made);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("payment_due");

    const dues = await o.cashier.browser.get(`${P}/medicine-dues`);
    expect(dues.status).toBe(200);
    const due = dues.body.dues.find((x) => x.dispenseId === made.id);
    expect(due).toMatchObject({ totalDuePaise: 12900, patient: { uhid: rx.patient.uhid } });
    expect(due.items.map((i) => i.name).sort()).toEqual(["Amoxicillin 500 mg", "Cetirizine 10 mg"]);

    const wrong = await payMedicines(o.cashier.browser, made.id, { mode: "CASH", expectedAmountPaise: 12800 });
    expect(wrong.status).toBe(409);
    expect(wrong.body.code).toBe("amount_changed");
    const noSession = await payMedicines(idleCashier.browser, made.id, { mode: "CASH", expectedAmountPaise: 12900 });
    expect(noSession.status).toBe(409);
    expect(noSession.body.code).toBe("no_open_session");
    expect((await payMedicines(w.pharmacist.browser, made.id, { mode: "CASH", expectedAmountPaise: 12900 })).status).toBe(403);
    expect((await payMedicines(o.cashier.browser, made.id, { mode: "UPI", expectedAmountPaise: 12900 })).status).toBe(422); // a reference is needed

    const paid = await payMedicines(o.cashier.browser, made.id, { mode: "CASH", expectedAmountPaise: 12900 });
    expect(paid.status).toBe(201);
    expect(paid.body.receipt.lines.map((l) => l.description ?? l.name ?? l.serviceName)).toEqual(expect.arrayContaining([expect.stringContaining("Amoxicillin")]));
    const dup = await payMedicines(o.cashier.browser, made.id, { mode: "CASH", expectedAmountPaise: 12900 });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("already_paid");
    expect((await o.cashier.browser.get(`${P}/medicine-dues`)).body.dues.find((x) => x.dispenseId === made.id)).toBeUndefined();

    const view = (await get(o.cashier.browser, made.id)).body.dispense;
    expect(view.payment).toMatchObject({ status: "PAID", amountPaise: 12900, receiptId: paid.body.receipt.id });
    const stale = await handOver(w.pharmacist.browser, { ...made, version: 5 });
    expect(stale.status).toBe(409);
    const done = await handOver(w.pharmacist.browser, made);
    expect(done.status).toBe(200);
    expect(done.body.dispense).toMatchObject({ status: "HANDED_OVER", handedOverBy: { fullName: expect.any(String) } });
    const second = await handOver(w.pharmacist.browser, done.body.dispense);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("invalid_state");
  });

  it("writes the H1 register row for a Schedule H1 line exactly once, with the prescriber's registration number", async () => {
    const rx = await signedRx(ctx, w, o, [["CEFI-200"]]);
    const made = (await dispense(w.pharmacist.browser, rx, [["CEFI-200", { quantity: 10 }]])).body.dispense;
    expect((await payMedicines(o.cashier.browser, made.id, { mode: "CASH", expectedAmountPaise: 15000 })).status).toBe(201);
    expect(await rows("SELECT 1 FROM h1_register WHERE patient_id = $1", [rx.patient.id])).toHaveLength(0);
    expect((await handOver(w.pharmacist.browser, made)).status).toBe(200);
    await handOver(w.pharmacist.browser, { ...made, version: 1 }); // a repeat does nothing
    const reg = await rows("SELECT quantity, batch_no FROM h1_register WHERE patient_id = $1", [rx.patient.id]);
    expect(reg).toEqual([{ quantity: 10, batch_no: "FD-1" }]);

    const list = await w.pharmacist.browser.get(`${P}/registers/h1`);
    expect(list.status).toBe(200);
    const row = list.body.rows.find((r) => r.patient.uhid === rx.patient.uhid);
    expect(row).toMatchObject({ item: { name: expect.stringContaining("Cefixime") }, batchNo: "FD-1", quantity: 10, prescriber: { fullName: expect.any(String), registrationNo: expect.any(String) } });
    expect((await o.cashier.browser.get(`${P}/registers/h1`)).status).toBe(403);
    expect((await w.pharmacist.browser.get(`${P}/registers/h1?from=2026-12-16&to=2026-01-01`)).status).toBe(422);
    expect((await w.pharmacist.browser.get(`${P}/registers/narcotic`)).body.rows).toEqual(expect.any(Array));
  });

  it("writes a narcotic register row for a Schedule X line", async () => {
    await ownerExec("UPDATE drug_item SET schedule = 'X' WHERE code = 'AMOX-500'");
    try {
      const rx = await signedRx(ctx, w, o, [["AMOX-500"]]);
      const made = (await dispense(w.pharmacist.browser, rx, [["AMOX-500", { quantity: 4 }]])).body.dispense;
      expect((await payMedicines(o.cashier.browser, made.id, { mode: "CASH", expectedAmountPaise: 3960 })).status).toBe(201);
      expect((await handOver(w.pharmacist.browser, made)).status).toBe(200);
      expect(await rows("SELECT quantity FROM narcotic_register WHERE patient_id = $1", [rx.patient.id])).toEqual([{ quantity: 4 }]);
      expect(await rows("SELECT 1 FROM h1_register WHERE patient_id = $1", [rx.patient.id])).toHaveLength(0);
    } finally {
      await ownerExec("UPDATE drug_item SET schedule = 'H' WHERE code = 'AMOX-500'");
    }
  });
});

describe("cancel and the doctor's cancel (D10)", () => {
  it("cancels an unpaid dispense: stock back by ledger rows, charges reversed, nothing due; refuses a paid one", async () => {
    const before = await onHand("CET-10");
    const rx = await signedRx(ctx, w, o, [["CET-10"]]);
    const made = (await dispense(w.pharmacist.browser, rx, [["CET-10", { quantity: 20 }]])).body.dispense;
    expect((await onHand("CET-10"))["CD-1"]).toBe(before["CD-1"] - 20);
    expect((await cancel(w.pharmacist.browser, made, { version: 9 })).status).toBe(409);
    const done = await cancel(w.pharmacist.browser, made);
    expect(done.status).toBe(200);
    expect(done.body.dispense).toMatchObject({ status: "CANCELLED", cancelReason: "Patient left without the medicines", payment: { status: "FREE", amountPaise: 0 } });
    expect((await onHand("CET-10"))["CD-1"]).toBe(before["CD-1"]);
    const charges = await rows("SELECT entry_type::text AS entry, amount_paise::int AS amount FROM charge WHERE source_type = 'PHARMACY_DISPENSE_LINE' AND encounter_id = $1 ORDER BY entry_type", [rx.visit.id]);
    expect(charges.map((c) => c.entry).sort()).toEqual(["CHARGE", "REVERSAL"]);
    expect(charges[0].amount).toBe(6000);
    expect(Math.abs(charges[1].amount)).toBe(6000);
    expect((await o.cashier.browser.get(`${P}/medicine-dues`)).body.dues.find((x) => x.dispenseId === made.id)).toBeUndefined();
    expect((await payMedicines(o.cashier.browser, made.id, { mode: "CASH", expectedAmountPaise: 6000 })).status).toBe(409);
    expect((await cancel(w.pharmacist.browser, done.body.dispense)).status).toBe(409);

    const rx2 = await signedRx(ctx, w, o, [["CET-10"]]);
    const paidOne = (await dispense(w.pharmacist.browser, rx2, [["CET-10", { quantity: 10 }]])).body.dispense;
    expect((await payMedicines(o.cashier.browser, paidOne.id, { mode: "CASH", expectedAmountPaise: 3000 })).status).toBe(201);
    const refused = await cancel(w.pharmacist.browser, paidOne);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("already_paid");
    expect((await cancel(o.cashier.browser, paidOne)).status).toBe(403);
  });

  it("does not let the doctor cancel a prescription with an active dispense, but lets them once it is cancelled", async () => {
    const rx = await signedRx(ctx, w, o, [["CET-10"]]);
    const made = (await dispense(w.pharmacist.browser, rx, [["CET-10", { quantity: 3 }]])).body.dispense;
    const refused = await o.doctor.browser.post(`/api/v1/opd/prescriptions/${rx.rxId}/cancel`, { reason: "Wrong drug", version: 0 });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("already_dispensed");
    expect((await rows("SELECT status::text AS s FROM prescription WHERE id = $1", [rx.rxId]))[0].s).toBe("SIGNED");
    expect((await cancel(w.pharmacist.browser, made)).status).toBe(200);
    expect((await o.doctor.browser.post(`/api/v1/opd/prescriptions/${rx.rxId}/cancel`, { reason: "Wrong drug", version: 0 })).status).toBe(200);
  });
});

describe("the dispense list and read", () => {
  it("lists prepared dispenses for the pharmacist, reads one for the pharmacist and the cashier only, and refuses a guessed id", async () => {
    const rx = await signedRx(ctx, w, o, [["CET-10"]]);
    const made = (await dispense(w.pharmacist.browser, rx, [["CET-10", { quantity: 2 }]])).body.dispense;
    const list = await w.pharmacist.browser.get(`${P}/dispenses?status=PREPARED`);
    expect(list.status).toBe(200);
    expect(list.body.dispenses.find((x) => x.id === made.id)).toMatchObject({ version: 0, status: "PREPARED", patient: { uhid: rx.patient.uhid }, payment: { status: "DUE", amountPaise: 600 } });
    expect(list.body.dispenses.every((x) => x.status === "PREPARED")).toBe(true);
    expect((await w.pharmacist.browser.get(`${P}/dispenses?status=NOPE`)).status).toBe(422);
    expect((await o.cashier.browser.get(`${P}/dispenses`)).status).toBe(403);
    expect((await get(o.cashier.browser, made.id)).status).toBe(200);
    expect((await get(o.doctor.browser, made.id)).status).toBe(403);
    expect((await get(o.frontOffice.browser, made.id)).status).toBe(403);
    expect((await get(w.pharmacist.browser, randomUUID())).status).toBe(404);
  });
});
