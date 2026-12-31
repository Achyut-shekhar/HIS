// OPD orders, order payments and the OPD bill through the API (spec slice 5):
// each route with a permitted user, a user without the permission and a guessed
// id; the doctor never receives an amount; the money cases (partial payment
// leaves the rest due, the bill's totals add up, a cancellation is a reversal,
// a paid item is not cancelled, a stale amount is 409).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { approvedTariffs, createService, createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { createPatient, doctorIn, opdWorld, openSession, pay, postVisit, recordOutcome, signVisitNote, visitBody } from "#test/opd-fixtures.js";

const API = "/api/v1/opd";
let ctx;
let w;
let nurse;
let billingHead;
let svc; // { cbc, urine, xray, ecg, stain, proc }
const key = () => ({ "Idempotency-Key": randomUUID() });

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
  nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
  billingHead = await loginAs(ctx, { roles: ["billing_head"] });
  const make = (category, name) => createService(ctx.prisma, { category, name, departmentId: w.department.id });
  svc = {
    cbc: await make("INVESTIGATION", "Complete blood count"),
    urine: await make("INVESTIGATION", "Urine routine"),
    xray: await make("INVESTIGATION", "X-ray chest"),
    ecg: await make("PROCEDURE", "ECG"),
    stain: await make("INVESTIGATION", "Special stain unpriced"),
    proc: await make("PROCEDURE", "Dressing"),
  };
  await approvedTariffs(ctx, [
    { priceListCode: "CASH", serviceCode: svc.cbc.code, amountPaise: 30_000 },
    { priceListCode: w.panel.code, serviceCode: svc.cbc.code, amountPaise: 25_000 },
    { priceListCode: "CASH", serviceCode: svc.urine.code, amountPaise: 20_000 },
    { priceListCode: "CASH", serviceCode: svc.xray.code, amountPaise: 45_000 },
    { priceListCode: "CASH", serviceCode: svc.ecg.code, amountPaise: 0 },
    { priceListCode: w.panel.code, serviceCode: svc.ecg.code, amountPaise: 0 },
    { priceListCode: "CASH", serviceCode: svc.proc.code, amountPaise: 15_000 },
  ]);
  expect((await openSession(w.cashier.browser)).status).toBe(201);
});

afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

/** A visit with the doctor (called in), its allergy list reviewed unless `review` is false. */
async function consult({ payer = { kind: "CASH" }, review = true, call = true, doctor = w.doctor } = {}) {
  const patient = await createPatient(ctx.prisma);
  const created = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, { doctorStaffId: doctor.staffId, payer }));
  expect(created.status).toBe(201);
  let visit = created.body.visit;
  if (visit.status === "REGISTERED") {
    const paid = await pay(w.cashier.browser, visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise });
    expect(paid.status).toBe(201);
    visit = paid.body.visit;
  }
  if (call) {
    const called = await doctor.browser.post(`${API}/visits/${visit.id}/call`, { version: visit.version });
    expect(called.status).toBe(200);
    visit = called.body.visit;
  }
  if (review) await reviewAllergies(visit, doctor);
  return { visit, patient, doctor };
}

async function reviewAllergies(visit, doctor = w.doctor) {
  const g = await doctor.browser.get(`/api/v1/patients/${visit.patient.id}/allergies?visitId=${visit.id}`);
  expect(g.status).toBe(200);
  let digest = g.body.listDigest;
  if (g.body.state === "UNKNOWN") {
    const nk = await doctor.browser.post(`/api/v1/patients/${visit.patient.id}/allergies/none-known`, { version: g.body.version });
    expect(nk.status).toBe(200);
    digest = nk.body.allergies.listDigest;
  }
  const rev = await doctor.browser.post(`${API}/visits/${visit.id}/allergy-review`, { listDigest: digest }, key());
  expect(rev.status).toBe(201);
}

const place = (browser, visitId, items, headers = key()) => browser.post(`${API}/visits/${visitId}/orders`, { items }, headers);
const item = (service, over = {}) => ({ serviceId: service.id, priority: "ROUTINE", ...over });
const payOrders = (browser, visitId, body, headers = key()) => browser.post(`${API}/visits/${visitId}/order-payment`, body, headers);
const byName = (orders, service) => orders.items.find((i) => i.service.id === service.id);
const chargeRows = async (itemId) =>
  (await ownerExec("SELECT entry_type::text AS entry, amount_paise::text AS amount FROM charge WHERE source_type = 'OPD_ORDER_ITEM' AND source_id = $1 ORDER BY entry_type", [itemId])).rows;

describe("GET /opd/orderables", () => {
  it("the doctor searches tests and procedures, never consultations, and sees no price", async () => {
    const all = await w.doctor.browser.get(`${API}/orderables?q=Complete`);
    expect(all.status).toBe(200);
    expect(all.body.orderables).toEqual([
      { id: svc.cbc.id, code: svc.cbc.code, name: "Complete blood count", category: "INVESTIGATION", departmentName: w.department.name, imaging: false, usesContrast: false, ready: true, notReadyText: null },
    ]);
    const code = await w.doctor.browser.get(`${API}/orderables?q=${svc.ecg.code.toLowerCase()}`);
    expect(code.body.orderables.map((o) => o.id)).toEqual([svc.ecg.id]);
    const none = await w.doctor.browser.get(`${API}/orderables?q=Consultation`);
    expect(none.body.orderables).toEqual([]);
    const browse = await w.doctor.browser.get(`${API}/orderables`);
    expect(browse.status).toBe(200);
    expect(browse.body.orderables.length).toBeLessThanOrEqual(20);
    expect(JSON.stringify(browse.body)).not.toMatch(/amountPaise/);
  });

  it("refuses a user without opd.order.place and a hostile query", async () => {
    for (const who of [w.frontOffice, w.cashier, w.billing, nurse]) expect((await who.browser.get(`${API}/orderables?q=blood`)).status).toBe(403);
    expect((await w.doctor.browser.get(`${API}/orderables?q=a`)).status).toBe(422);
    expect((await w.doctor.browser.get(`${API}/orderables?q=blood&category=PROCEDURE`)).status).toBe(422);
  });
});

describe("POST /opd/visits/:id/orders", () => {
  it("places orders: an item each, priced by billing from the visit's list; the doctor sees status words only", async () => {
    const { visit } = await consult();
    const res = await place(w.doctor.browser, visit.id, [item(svc.cbc, { note: "  fasting   sample " }), item(svc.ecg, { priority: "URGENT" }), item(svc.stain)]);
    expect(res.status).toBe(201);
    expect(res.body.visitId).toBe(visit.id);
    expect(res.body.items).toHaveLength(3);
    const cbc = byName(res.body, svc.cbc);
    expect(cbc).toMatchObject({
      version: 0,
      priority: "ROUTINE",
      note: "fasting sample",
      status: "ORDERED",
      cancelledAt: null,
      cancelReason: null,
      orderedBy: { staffId: w.doctor.staffId },
      service: { id: svc.cbc.id, code: svc.cbc.code, name: "Complete blood count", category: "INVESTIGATION", departmentName: w.department.name },
      payment: { status: "DUE" },
    });
    expect(byName(res.body, svc.ecg)).toMatchObject({ priority: "URGENT", note: null, payment: { status: "FREE" } });
    expect(byName(res.body, svc.stain).payment).toEqual({ status: "NO_TARIFF" });
    // The doctor never receives an amount.
    expect(JSON.stringify(res.body)).not.toMatch(/amountPaise|receiptId/);
    // Billing's rows: a charge priced from the CASH list for the CBC, a charge exception for the unpriced stain.
    expect(await chargeRows(cbc.id)).toEqual([{ entry: "CHARGE", amount: "30000" }]);
    const ex = await ownerExec("SELECT reason::text AS reason FROM charge_exception WHERE source_type = 'OPD_ORDER_ITEM' AND source_id = $1", [byName(res.body, svc.stain).id]);
    expect(ex.rows).toEqual([{ reason: "NOT_IN_LIST" }]);
    const audit = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'clinical_order_item' AND row_id = $1", [cbc.id]);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it("a panel visit's items are charged to the panel and need no payment", async () => {
    const { visit } = await consult({ payer: { kind: "PANEL", priceListId: w.panel.id, reference: "POL-1" } });
    const res = await place(w.doctor.browser, visit.id, [item(svc.cbc), item(svc.xray)]);
    expect(res.status).toBe(201);
    expect(byName(res.body, svc.cbc).payment).toEqual({ status: "PANEL" });
    expect(byName(res.body, svc.xray).payment).toEqual({ status: "NO_TARIFF" }); // the panel does not fall back to cash
    expect(await chargeRows(byName(res.body, svc.cbc).id)).toEqual([{ entry: "CHARGE", amount: "25000" }]);
  });

  it("is refused until the allergy list is reviewed in this visit, and when it changed after the review", async () => {
    const { visit } = await consult({ review: false });
    const first = await place(w.doctor.browser, visit.id, [item(svc.cbc)]);
    expect(first.status).toBe(409);
    expect(first.body.code).toBe(PROBLEM.ALLERGIES_NOT_REVIEWED);
    await reviewAllergies(visit);
    const added = await w.doctor.browser.post(`/api/v1/patients/${visit.patient.id}/allergies`, { substance: "Sulfa", reaction: "Rash", severity: "MODERATE" }, key());
    expect(added.status).toBe(201);
    const changed = await place(w.doctor.browser, visit.id, [item(svc.cbc)]);
    expect(changed.status).toBe(409);
    expect(changed.body.code).toBe(PROBLEM.ALLERGIES_CHANGED);
    expect((await ownerExec("SELECT count(*)::int AS n FROM clinical_order WHERE encounter_id = $1", [visit.id])).rows[0].n).toBe(0);
  });

  it("is refused for a service already ordered in the visit, and allowed again once that item is cancelled", async () => {
    const { visit } = await consult();
    const first = await place(w.doctor.browser, visit.id, [item(svc.cbc)]);
    expect(first.status).toBe(201);
    const again = await place(w.doctor.browser, visit.id, [item(svc.urine), item(svc.cbc)]);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: PROBLEM.ORDER_EXISTS, serviceIds: [svc.cbc.id] });
    expect((await w.doctor.browser.get(`${API}/visits/${visit.id}/orders`)).body.items).toHaveLength(1); // all or nothing
    const cbc = first.body.items[0];
    expect((await w.doctor.browser.post(`${API}/order-items/${cbc.id}/cancel`, { reason: "Ordered twice", version: cbc.version })).status).toBe(200);
    expect((await place(w.doctor.browser, visit.id, [item(svc.cbc)])).status).toBe(201);
  });

  it("orders only active tests and procedures: not a consultation, not an unknown id", async () => {
    const { visit } = await consult();
    const consultation = await place(w.doctor.browser, visit.id, [item(svc.cbc), { serviceId: w.services.paid.id, priority: "ROUTINE" }]);
    expect(consultation.status).toBe(422);
    expect(consultation.body).toMatchObject({ code: PROBLEM.NOT_ORDERABLE, serviceIds: [w.services.paid.id] });
    expect((await place(w.doctor.browser, visit.id, [{ serviceId: randomUUID(), priority: "ROUTINE" }])).body.code).toBe(PROBLEM.NOT_ORDERABLE);
    expect((await w.doctor.browser.get(`${API}/visits/${visit.id}/orders`)).body.items).toEqual([]);
  });

  it("never takes a price, and refuses a body out of shape", async () => {
    const { visit } = await consult();
    for (const bad of [{ ...item(svc.cbc), amountPaise: 1 }, { ...item(svc.cbc), priceListId: randomUUID() }, { serviceId: svc.cbc.id, priority: "STAT" }]) {
      expect((await place(w.doctor.browser, visit.id, [bad])).status).toBe(422);
    }
    expect((await place(w.doctor.browser, visit.id, [])).status).toBe(422);
    expect((await w.doctor.browser.post(`${API}/visits/${visit.id}/orders`, { items: [item(svc.cbc)] })).status).toBe(400); // no Idempotency-Key
  });

  it("only while the patient is with the doctor", async () => {
    const waiting = await consult({ call: false, review: false });
    const refused = await place(w.doctor.browser, waiting.visit.id, [item(svc.cbc)]);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: PROBLEM.INVALID_STATE, status: "WAITING" });
  });

  it("only the visit's own doctor; anyone else and a guessed id get 404 or 403", async () => {
    const { visit } = await consult();
    const other = await doctorIn(ctx, w.department.id);
    expect((await place(other.browser, visit.id, [item(svc.cbc)])).status).toBe(404);
    expect((await place(w.doctor.browser, randomUUID(), [item(svc.cbc)])).status).toBe(404);
    for (const who of [w.frontOffice, w.cashier, w.billing, nurse]) expect((await place(who.browser, visit.id, [item(svc.cbc)])).status).toBe(403);
  });

  it("a repeat with the same key answers the same orders and writes nothing twice; another visit with the same key is refused", async () => {
    const a = await consult();
    const b = await consult();
    const headers = key();
    const first = await place(w.doctor.browser, a.visit.id, [item(svc.cbc)], headers);
    const replay = await place(w.doctor.browser, a.visit.id, [item(svc.cbc)], headers);
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.items.map((i) => i.id)).toEqual(first.body.items.map((i) => i.id));
    expect((await ownerExec("SELECT count(*)::int AS n FROM clinical_order WHERE encounter_id = $1", [a.visit.id])).rows[0].n).toBe(1);
    expect((await place(w.doctor.browser, b.visit.id, [item(svc.cbc)], headers)).body.code).toBe(PROBLEM.IDEMPOTENCY_KEY_REUSED);
  });
});

describe("GET /opd/visits/:id/orders", () => {
  it("the doctor and the OPD nurse read the orders without an amount; the read is logged; others are refused", async () => {
    const { visit } = await consult();
    const placed = await place(w.doctor.browser, visit.id, [item(svc.cbc), item(svc.urine)]);
    for (const who of [w.doctor, nurse]) {
      const res = await who.browser.get(`${API}/visits/${visit.id}/orders`);
      expect(res.status).toBe(200);
      expect(res.body.items.map((i) => i.id).sort()).toEqual(placed.body.items.map((i) => i.id).sort());
      expect(JSON.stringify(res.body)).not.toMatch(/amountPaise|receiptId/);
      expect(res.body.items.every((i) => i.payment.status === "DUE")).toBe(true);
    }
    const orderId = placed.body.items[0].orderId;
    const log = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'clinical_order' AND row_id = $1 AND action = 'ACCESS'", [orderId]);
    expect(log.rows[0].n).toBeGreaterThanOrEqual(2);
    for (const who of [w.frontOffice, w.cashier, w.billing]) expect((await who.browser.get(`${API}/visits/${visit.id}/orders`)).status).toBe(403);
    expect((await w.doctor.browser.get(`${API}/visits/${randomUUID()}/orders`)).status).toBe(404);
    expect((await w.doctor.browser.get(`${API}/visits/not-an-id/orders`)).status).toBe(422);
  });

  it("a visit with no orders is an empty list", async () => {
    const { visit } = await consult();
    expect((await w.doctor.browser.get(`${API}/visits/${visit.id}/orders`)).body).toEqual({ visitId: visit.id, items: [] });
  });
});

describe("POST /opd/order-items/:id/cancel", () => {
  it("cancels an unpaid item with a reason: a REVERSAL row of the same amount, nothing edited, the item leaves the dues", async () => {
    const { visit } = await consult();
    const placed = await place(w.doctor.browser, visit.id, [item(svc.cbc), item(svc.urine)]);
    const cbc = byName(placed.body, svc.cbc);
    const res = await w.doctor.browser.post(`${API}/order-items/${cbc.id}/cancel`, { reason: "  Patient declined ", version: cbc.version });
    expect(res.status).toBe(200);
    expect(byName(res.body, svc.cbc)).toMatchObject({ status: "CANCELLED", version: 1, cancelReason: "Patient declined", payment: { status: "CANCELLED" } });
    expect(byName(res.body, svc.cbc).cancelledAt).not.toBeNull();
    expect(byName(res.body, svc.urine).status).toBe("ORDERED");
    expect(await chargeRows(cbc.id)).toEqual([
      { entry: "CHARGE", amount: "30000" },
      { entry: "REVERSAL", amount: "30000" },
    ]);
    const dues = await w.cashier.browser.get(`${API}/order-dues`);
    const due = dues.body.dues.find((d) => d.visitId === visit.id);
    expect(due.items).toEqual([{ id: byName(placed.body, svc.urine).id, name: svc.urine.name, amountPaise: 20_000, chargeId: expect.any(String), payablePaise: 20_000, discount: null, refund: null }]);
    expect(due.totalDuePaise).toBe(20_000);
  });

  it("an item with no charge (not priced yet) is cancelled without a reversal", async () => {
    const { visit } = await consult();
    const placed = await place(w.doctor.browser, visit.id, [item(svc.stain)]);
    const it = placed.body.items[0];
    expect((await w.doctor.browser.post(`${API}/order-items/${it.id}/cancel`, { reason: "Not needed", version: it.version })).status).toBe(200);
    expect(await chargeRows(it.id)).toEqual([]);
  });

  it("refuses a missing reason, a stale version, a repeat, and a paid item", async () => {
    const { visit } = await consult();
    const placed = await place(w.doctor.browser, visit.id, [item(svc.cbc), item(svc.urine)]);
    const [cbc, urine] = [byName(placed.body, svc.cbc), byName(placed.body, svc.urine)];
    const cancel = (it, body) => w.doctor.browser.post(`${API}/order-items/${it.id}/cancel`, body);
    expect((await cancel(cbc, { version: 0 })).status).toBe(422);
    expect((await cancel(cbc, { reason: "no", version: 0 })).status).toBe(422);
    expect((await cancel(cbc, { reason: "Patient declined", version: 5 })).body.code).toBe(PROBLEM.CONFLICT);
    expect((await cancel(cbc, { reason: "Patient declined", version: 0, status: "CANCELLED" })).status).toBe(422);
    expect((await cancel(cbc, { reason: "Patient declined", version: 0 })).status).toBe(200);
    expect((await cancel(cbc, { reason: "Patient declined", version: 1 })).body.code).toBe(PROBLEM.ITEM_CANCELLED);
    const paid = await payOrders(w.cashier.browser, visit.id, { orderItemIds: [urine.id], mode: "CASH", expectedAmountPaise: 20_000 });
    expect(paid.status).toBe(201);
    const refused = await cancel(urine, { reason: "Patient declined", version: 0 });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: PROBLEM.ORDER_PAID, receiptId: paid.body.receipt.id });
    expect(await chargeRows(urine.id)).toEqual([{ entry: "CHARGE", amount: "20000" }]);
  });

  it("only the visit's own doctor; anyone else and a guessed id get 404 or 403", async () => {
    const { visit } = await consult();
    const it = (await place(w.doctor.browser, visit.id, [item(svc.cbc)])).body.items[0];
    const other = await doctorIn(ctx, w.department.id);
    const body = { reason: "Patient declined", version: 0 };
    expect((await other.browser.post(`${API}/order-items/${it.id}/cancel`, body)).status).toBe(404);
    expect((await w.doctor.browser.post(`${API}/order-items/${randomUUID()}/cancel`, body)).status).toBe(404);
    for (const who of [w.frontOffice, w.cashier, w.billing, nurse]) expect((await who.browser.post(`${API}/order-items/${it.id}/cancel`, body)).status).toBe(403);
  });
});

describe("GET /opd/order-dues", () => {
  it("lists cash visits with unpaid items above zero with amounts; panel, free and unpriced items are not due", async () => {
    const cash = await consult();
    await place(w.doctor.browser, cash.visit.id, [item(svc.cbc), item(svc.ecg), item(svc.stain), item(svc.urine)]);
    const panel = await consult({ payer: { kind: "PANEL", priceListId: w.panel.id, reference: "POL-2" } });
    await place(w.doctor.browser, panel.visit.id, [item(svc.cbc)]);
    for (const who of [w.cashier, w.billing, billingHead]) {
      const res = await who.browser.get(`${API}/order-dues`);
      expect(res.status).toBe(200);
      const due = res.body.dues.find((d) => d.visitId === cash.visit.id);
      expect(due).toMatchObject({
        visitNo: cash.visit.visitNo,
        serviceDate: cash.visit.serviceDate,
        patient: { id: cash.patient.id, uhid: cash.patient.uhid, fullName: cash.patient.fullName },
        doctor: { fullName: cash.visit.doctor.fullName },
        totalDuePaise: 50_000,
      });
      expect(due.items.map((i) => [i.name, i.amountPaise]).sort()).toEqual([[svc.cbc.name, 30_000], [svc.urine.name, 20_000]].sort());
      expect(res.body.dues.some((d) => d.visitId === panel.visit.id)).toBe(false);
    }
    expect((await w.cashier.browser.get(`${API}/order-dues`)).body).toHaveProperty("nextCursor");
  });

  it("pages with an opaque cursor; a cursor this server did not make is 422", async () => {
    const made = [];
    for (let i = 0; i < 3; i++) {
      const c = await consult();
      await place(w.doctor.browser, c.visit.id, [item(svc.proc)]);
      made.push(c.visit.id);
    }
    const seen = [];
    let cursor;
    for (let guard = 0; guard < 100; guard++) {
      const res = await w.cashier.browser.get(`${API}/order-dues${cursor ? `?cursor=${cursor}` : ""}`);
      expect(res.status).toBe(200);
      seen.push(...res.body.dues.map((d) => d.visitId));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of made) expect(seen).toContain(id);
    for (const bad of ["x", "not*base64", Buffer.from("2026-12-16|nope").toString("base64url")]) {
      expect((await w.cashier.browser.get(`${API}/order-dues?cursor=${encodeURIComponent(bad)}`)).status).toBe(422);
    }
  });

  it("front office, doctors and nurses are refused", async () => {
    for (const who of [w.frontOffice, w.doctor, nurse]) expect((await who.browser.get(`${API}/order-dues`)).status).toBe(403);
  });
});

describe("POST /opd/visits/:id/order-payment", () => {
  it("takes the ticked items in one receipt that lists them; the rest stays due; the totals follow", async () => {
    const { visit } = await consult();
    const placed = await place(w.doctor.browser, visit.id, [item(svc.cbc), item(svc.urine), item(svc.xray)]);
    const [cbc, urine, xray] = [svc.cbc, svc.urine, svc.xray].map((s) => byName(placed.body, s));
    const res = await payOrders(w.cashier.browser, visit.id, { orderItemIds: [cbc.id, urine.id], mode: "UPI", reference: "UPI-4417", expectedAmountPaise: 50_000 });
    expect(res.status).toBe(201);
    expect(res.headers.location).toBe(`/api/v1/billing/receipts/${res.body.receipt.id}`);
    expect(res.body.receipt).toMatchObject({ amountPaise: 50_000, mode: "UPI", reference: "UPI-4417", visit: { id: visit.id } });
    expect(res.body.receipt.lines.map((l) => [l.name, l.amountPaise]).sort()).toEqual([[svc.cbc.name, 30_000], [svc.urine.name, 20_000]].sort());
    const read = await w.cashier.browser.get(`/api/v1/billing/receipts/${res.body.receipt.id}`);
    expect(read.body.receipt.lines).toHaveLength(2);
    const dues = (await w.cashier.browser.get(`${API}/order-dues`)).body.dues.find((d) => d.visitId === visit.id);
    expect(dues).toMatchObject({ totalDuePaise: 45_000, items: [{ id: xray.id, name: svc.xray.name, amountPaise: 45_000 }] });
    const bill = (await w.cashier.browser.get(`${API}/visits/${visit.id}/bill`)).body;
    expect(bill.lines.filter((l) => l.paid !== null)).toHaveLength(3); // the fee and two items
    expect(bill.totals).toEqual({ chargedPaise: w.cashPaise + 95_000, reversedPaise: 0, paidPaise: w.cashPaise + 50_000, duePaise: 45_000, panelPaise: 0, discountPaise: 0, refundedPaise: 0 });
    // The visit's consultation fee is untouched: the fee's receipt is not the order receipt.
    const visitView = (await w.cashier.browser.get(`${API}/visits/${visit.id}`)).body.visit;
    expect(visitView.fee).toMatchObject({ status: "PAID", amountPaise: w.cashPaise });
    expect(visitView.fee.receiptId).not.toBe(res.body.receipt.id);
    expect(visitView.status).toBe("IN_CONSULTATION");
  });

  it("recomputes the amount on the server: a different expected amount is 409 amount_changed and nothing is written", async () => {
    const { visit } = await consult();
    const placed = await place(w.doctor.browser, visit.id, [item(svc.cbc), item(svc.urine)]);
    const ids = placed.body.items.map((i) => i.id);
    const wrong = await payOrders(w.cashier.browser, visit.id, { orderItemIds: ids, mode: "CASH", expectedAmountPaise: 30_000 });
    expect(wrong.status).toBe(409);
    expect(wrong.body).toMatchObject({ code: PROBLEM.AMOUNT_CHANGED, amountPaise: 50_000 });
    expect((await ownerExec("SELECT count(*)::int AS n FROM receipt WHERE encounter_id = $1", [visit.id])).rows[0].n).toBe(1); // the fee's
    expect((await payOrders(w.cashier.browser, visit.id, { orderItemIds: ids, mode: "CASH", expectedAmountPaise: 50_000, amountPaise: 1 })).status).toBe(422);
  });

  it("refuses a paid item, a cancelled one, one that needs no payment, and one of another visit", async () => {
    const a = await consult();
    const b = await consult();
    const pa = await place(w.doctor.browser, a.visit.id, [item(svc.cbc), item(svc.urine), item(svc.ecg), item(svc.stain)]);
    const pb = await place(w.doctor.browser, b.visit.id, [item(svc.cbc)]);
    const [cbc, urine, ecg, stain] = [svc.cbc, svc.urine, svc.ecg, svc.stain].map((s) => byName(pa.body, s));
    const body = (ids, amount = 30_000) => ({ orderItemIds: ids, mode: "CASH", expectedAmountPaise: amount });
    expect((await payOrders(w.cashier.browser, a.visit.id, body([ecg.id]))).status).toBe(422); // free
    expect((await payOrders(w.cashier.browser, a.visit.id, body([stain.id]))).status).toBe(422); // not priced
    expect((await payOrders(w.cashier.browser, a.visit.id, body([byName(pb.body, svc.cbc).id]))).status).toBe(422); // another visit's
    expect((await payOrders(w.cashier.browser, a.visit.id, body([randomUUID()]))).status).toBe(422);
    const paid = await payOrders(w.cashier.browser, a.visit.id, body([cbc.id]));
    expect(paid.status).toBe(201);
    const again = await payOrders(w.cashier.browser, a.visit.id, body([cbc.id]));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: PROBLEM.ALREADY_PAID, receiptId: paid.body.receipt.id });
    expect((await w.doctor.browser.post(`${API}/order-items/${urine.id}/cancel`, { reason: "Patient declined", version: 0 })).status).toBe(200);
    expect((await payOrders(w.cashier.browser, a.visit.id, body([urine.id], 20_000))).body.code).toBe(PROBLEM.ITEM_CANCELLED);
    expect((await ownerExec("SELECT count(*)::int AS n FROM receipt WHERE encounter_id = $1", [a.visit.id])).rows[0].n).toBe(2); // the fee's and the one
  });

  it("needs the cashier's own open session of today", async () => {
    const lone = await loginAs(ctx, { roles: ["cashier"] });
    const { visit } = await consult();
    const it = (await place(w.doctor.browser, visit.id, [item(svc.cbc)])).body.items[0];
    const res = await payOrders(lone.browser, visit.id, { orderItemIds: [it.id], mode: "CASH", expectedAmountPaise: 30_000 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(PROBLEM.NO_OPEN_SESSION);
  });

  it("takes payment after the visit is finished (orders are paid later)", async () => {
    const { visit } = await consult();
    const it = (await place(w.doctor.browser, visit.id, [item(svc.cbc)])).body.items[0];
    await signVisitNote(w.doctor.browser, visit);
    await recordOutcome(w.doctor.browser, visit);
    const fin = await w.doctor.browser.post(`${API}/visits/${visit.id}/finish`, { version: visit.version });
    expect(fin.body.visit.status).toBe("COMPLETED");
    const res = await payOrders(w.cashier.browser, visit.id, { orderItemIds: [it.id], mode: "CASH", expectedAmountPaise: 30_000 });
    expect(res.status).toBe(201);
    expect((await w.doctor.browser.get(`${API}/visits/${visit.id}/orders`)).body.items[0].payment).toEqual({ status: "PAID" });
  });

  it("a repeat with the same key answers the same receipt and takes nothing twice", async () => {
    const { visit } = await consult();
    const it = (await place(w.doctor.browser, visit.id, [item(svc.cbc)])).body.items[0];
    const headers = key();
    const body = { orderItemIds: [it.id], mode: "CASH", expectedAmountPaise: 30_000 };
    const first = await payOrders(w.cashier.browser, visit.id, body, headers);
    const replay = await payOrders(w.cashier.browser, visit.id, body, headers);
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.receipt.id).toBe(first.body.receipt.id);
    expect((await ownerExec("SELECT count(*)::int AS n FROM receipt WHERE encounter_id = $1", [visit.id])).rows[0].n).toBe(2);
  });

  it("only the cashier; others and a guessed id are refused", async () => {
    const { visit } = await consult();
    const it = (await place(w.doctor.browser, visit.id, [item(svc.cbc)])).body.items[0];
    const body = { orderItemIds: [it.id], mode: "CASH", expectedAmountPaise: 30_000 };
    for (const who of [w.frontOffice, w.doctor, w.billing, nurse]) expect((await payOrders(who.browser, visit.id, body)).status).toBe(403);
    expect((await payOrders(w.cashier.browser, randomUUID(), body)).status).toBe(404);
  });

  it("a visit still waiting for its fee has no orders to pay", async () => {
    const patient = await createPatient(ctx.prisma);
    const created = await postVisit(w.frontOffice.browser, patient.id, visitBody(w));
    const res = await payOrders(w.cashier.browser, created.body.visit.id, { orderItemIds: [randomUUID()], mode: "CASH", expectedAmountPaise: 100 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(PROBLEM.INVALID_STATE);
  });
});

describe("GET /opd/visits/:id/bill", () => {
  it("lists the charges, the reversal, the receipts and totals that add up", async () => {
    const { visit, patient } = await consult();
    const placed = await place(w.doctor.browser, visit.id, [item(svc.cbc), item(svc.urine), item(svc.xray), item(svc.ecg), item(svc.stain)]);
    const [cbc, xray] = [svc.cbc, svc.xray].map((s) => byName(placed.body, s));
    expect((await w.doctor.browser.post(`${API}/order-items/${xray.id}/cancel`, { reason: "Patient declined", version: 0 })).status).toBe(200);
    const paid = await payOrders(w.cashier.browser, visit.id, { orderItemIds: [cbc.id], mode: "CASH", expectedAmountPaise: 30_000 });
    for (const who of [w.cashier, w.billing, billingHead]) {
      const res = await who.browser.get(`${API}/visits/${visit.id}/bill`);
      expect(res.status).toBe(200);
      const bill = res.body;
      expect(bill.visit).toMatchObject({
        id: visit.id,
        visitNo: visit.visitNo,
        serviceDate: visit.serviceDate,
        patient: { id: patient.id, uhid: patient.uhid, fullName: patient.fullName },
        doctor: { fullName: visit.doctor.fullName },
        department: { name: w.department.name },
        payer: { kind: "CASH" },
      });
      const line = (name, entryType) => bill.lines.find((l) => l.name === name && l.entryType === entryType);
      expect(line(w.services.paid.name, "CHARGE")).toMatchObject({ kind: "CONSULTATION", amountPaise: w.cashPaise, paid: { receiptNo: expect.stringMatching(/^RC-/) } });
      expect(line(svc.cbc.name, "CHARGE")).toMatchObject({ kind: "ORDER", amountPaise: 30_000, paid: { receiptNo: paid.body.receipt.receiptNo } });
      expect(line(svc.urine.name, "CHARGE")).toMatchObject({ kind: "ORDER", amountPaise: 20_000, paid: null });
      expect(line(svc.xray.name, "CHARGE")).toMatchObject({ amountPaise: 45_000, paid: null });
      expect(line(svc.xray.name, "REVERSAL")).toMatchObject({ kind: "ORDER", amountPaise: 45_000, paid: null });
      expect(line(svc.ecg.name, "CHARGE")).toMatchObject({ amountPaise: 0 });
      expect(bill.lines.some((l) => l.name === svc.stain.name)).toBe(false); // no amount: it is a charge exception
      expect(bill.receipts.map((r) => r.amountPaise)).toEqual([w.cashPaise, 30_000]);
      expect(bill.totals).toEqual({ chargedPaise: w.cashPaise + 95_000, reversedPaise: 45_000, paidPaise: w.cashPaise + 30_000, duePaise: 20_000, panelPaise: 0, discountPaise: 0, refundedPaise: 0 });
      const { chargedPaise, reversedPaise, paidPaise, duePaise, panelPaise } = bill.totals;
      expect(chargedPaise - reversedPaise).toBe(paidPaise + duePaise + panelPaise);
    }
  });

  it("a panel visit's bill shows the panel's share, not a due amount", async () => {
    const { visit } = await consult({ payer: { kind: "PANEL", priceListId: w.panel.id, reference: "POL-3" } });
    await place(w.doctor.browser, visit.id, [item(svc.cbc)]);
    const bill = (await w.billing.browser.get(`${API}/visits/${visit.id}/bill`)).body;
    expect(bill.visit.payer).toMatchObject({ kind: "PANEL", reference: "POL-3" });
    expect(bill.totals).toMatchObject({ duePaise: 0, paidPaise: 0, panelPaise: w.panelPaise + 25_000, reversedPaise: 0 });
    expect(bill.receipts).toEqual([]);
  });

  it("is refused to front office, doctors and nurses, and 404 for a guessed id", async () => {
    const { visit } = await consult();
    for (const who of [w.frontOffice, w.doctor, nurse]) expect((await who.browser.get(`${API}/visits/${visit.id}/bill`)).status).toBe(403);
    expect((await w.cashier.browser.get(`${API}/visits/${randomUUID()}/bill`)).status).toBe(404);
    expect((await w.cashier.browser.get(`${API}/visits/x/bill`)).status).toBe(422);
  });

  it("opening a bill is logged as an access to the visit", async () => {
    const { visit } = await consult();
    await w.cashier.browser.get(`${API}/visits/${visit.id}/bill`);
    const log = await ownerExec("SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'encounter' AND row_id = $1 AND action = 'ACCESS'", [visit.id]);
    expect(log.rows[0].n).toBeGreaterThanOrEqual(1);
  });
});

describe("the visit's consultation fee is not touched by orders", () => {
  it("a visit with an unpaid order still shows its fee as PAID", async () => {
    const { visit } = await consult();
    await place(w.doctor.browser, visit.id, [item(svc.cbc)]);
    const view = (await w.cashier.browser.get(`${API}/visits/${visit.id}`)).body.visit;
    expect(view.fee).toMatchObject({ status: "PAID", amountPaise: w.cashPaise });
  });
});
