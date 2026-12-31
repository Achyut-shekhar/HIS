// Discounts and refunds through the API (spec slice 10a, M1-M9): the billing executive proposes, the billing head
// approves in Approvals, the cashier collects the payable or pays the refund out of an open session.
// Each case: the money that moves, the problem codes, and what the approval left behind. Synthetic data only.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { hospitalDate } from "@his/shared/dates";
import { approvedTariffs, createService, createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { consultVisit, createPatient, opdWorld, openSession, pay, postVisit, visitBody } from "#test/opd-fixtures.js";

const BILLING = "/api/v1/billing";
const OPD = "/api/v1/opd";
const APPROVALS = "/api/v1/approvals";

let ctx;
let w;
let head;
let svc; // { urine, xray }
const key = () => ({ "Idempotency-Key": randomUUID() });
const today = () => hospitalDate(); // the hospital's day (Asia/Kolkata), not the UTC date: they differ from 00:00 to 05:30

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
  head = await loginAs(ctx, { roles: ["billing_head"] });
  svc = {
    urine: await createService(ctx.prisma, { category: "INVESTIGATION", name: "Urine routine", departmentId: w.department.id }),
    xray: await createService(ctx.prisma, { category: "INVESTIGATION", name: "X-ray chest", departmentId: w.department.id }),
  };
  await approvedTariffs(ctx, [
    { priceListCode: "CASH", serviceCode: svc.urine.code, amountPaise: 20_000 },
    { priceListCode: "CASH", serviceCode: svc.xray.code, amountPaise: 45_000 },
  ]);
  expect((await openSession(w.cashier.browser)).status).toBe(201);
});

afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

// ---- Helpers

/** A new cash visit, REGISTERED (its fee unpaid): { visit, chargeId }. */
async function dueVisit() {
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w));
  expect(res.status).toBe(201);
  return { visit: res.body.visit, chargeId: await feeChargeId(res.body.visit.id) };
}
const feeChargeId = async (visitId) =>
  (await ownerExec("SELECT id::text AS id FROM charge WHERE source_type = 'OPD_CONSULTATION' AND source_id = $1 AND entry_type = 'CHARGE'", [visitId])).rows[0].id;
const itemChargeId = async (itemId) =>
  (await ownerExec("SELECT id::text AS id FROM charge WHERE source_type = 'OPD_ORDER_ITEM' AND source_id = $1 AND entry_type = 'CHARGE'", [itemId])).rows[0].id;

/** A visit with the doctor and the ordered `services`: { visit, items: { <name>: item } }. */
async function visitWithOrders(services = [svc.urine]) {
  const { visit } = await consultVisit(ctx, w);
  const placed = await w.doctor.browser.post(`${OPD}/visits/${visit.id}/orders`, { items: services.map((s) => ({ serviceId: s.id, priority: "ROUTINE" })) }, key());
  expect(placed.status, JSON.stringify(placed.body)).toBe(201);
  return { visit, items: Object.fromEntries(services.map((s) => [s.name ?? s.code, placed.body.items.find((i) => i.service.id === s.id)])), placed: placed.body.items };
}
const payItems = (visitId, ids, amount) => w.cashier.browser.post(`${OPD}/visits/${visitId}/order-payment`, { orderItemIds: ids, mode: "CASH", expectedAmountPaise: amount }, key());

const proposeDiscount = (chargeId, amountPaise, over = {}, who = w.billing) =>
  who.browser.post(`${BILLING}/discounts`, { chargeId, amountPaise, reasonCode: "STAFF", note: null, ...over }, key());
const proposeRefund = (chargeId, over = {}, who = w.billing) => who.browser.post(`${BILLING}/refunds`, { chargeId, reasonCode: "TEST_NOT_DONE", note: null, ...over }, key());
const hashOf = async (id) => (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (id, who = head) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });
const reject = (id, note = "Not justified") => head.browser.post(`${APPROVALS}/${id}/reject`, { note });
const dueOf = async (visitId) => (await w.cashier.browser.get(`${OPD}/dues`)).body.dues.find((d) => d.visitId === visitId);
const session = async () => (await w.cashier.browser.get(`${BILLING}/cashier-sessions/current`)).body.session;
const cash = (s) => s.totals.find((t) => t.mode === "CASH");

/** A discount proposed and approved: its id and request id. */
async function approvedDiscount(chargeId, amountPaise) {
  const proposed = await proposeDiscount(chargeId, amountPaise);
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  const approved = await approve(proposed.body.approvalRequest.id);
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  return { id: proposed.body.discount.id, requestId: proposed.body.approvalRequest.id };
}

// ---- Discounts

describe("POST /billing/discounts", () => {
  it("proposes: PENDING with the reason, an approval request to the head, a Location, and a replay of the same key", async () => {
    const { chargeId } = await dueVisit();
    const k = key();
    const body = { chargeId, amountPaise: 10_000, reasonCode: "staff", note: "  Hospital   employee " };
    const res = await w.billing.browser.post(`${BILLING}/discounts`, body, k);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers.location).toBe(`${APPROVALS}/${res.body.approvalRequest.id}`);
    expect(res.body.discount).toMatchObject({
      status: "PENDING",
      version: 0,
      amountPaise: 10_000,
      reason: { code: "STAFF" },
      note: "Hospital employee",
      charge: { id: chargeId, kind: "CONSULTATION", amountPaise: w.cashPaise },
      proposedBy: { displayName: expect.any(String) },
      decidedAt: null,
    });
    expect(res.body.approvalRequest).toMatchObject({ kind: "billing.discount", status: "PENDING" });
    const replay = await w.billing.browser.post(`${BILLING}/discounts`, body, k);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.discount.id).toBe(res.body.discount.id);
  });

  it("refuses a second discount while one is pending (409 discount_pending with its id), and an amount above the charge (422 discount_too_large)", async () => {
    const { chargeId } = await dueVisit();
    const first = await proposeDiscount(chargeId, 5_000);
    const again = await proposeDiscount(chargeId, 6_000);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: PROBLEM.DISCOUNT_PENDING, discountId: first.body.discount.id });
    const { chargeId: other } = await dueVisit();
    const big = await proposeDiscount(other, w.cashPaise + 1);
    expect(big.status).toBe(422);
    expect(big.body).toMatchObject({ code: PROBLEM.DISCOUNT_TOO_LARGE, chargeAmountPaise: w.cashPaise });
  });

  it("refuses OTHER without a note, an unknown reason, a panel visit's fee, a paid fee and a guessed charge", async () => {
    const { chargeId, visit } = await dueVisit();
    expect((await proposeDiscount(chargeId, 100, { reasonCode: "OTHER" })).status).toBe(422);
    expect((await proposeDiscount(chargeId, 100, { reasonCode: "NO_SUCH" })).status).toBe(422);
    expect((await proposeDiscount(randomUUID(), 100)).status).toBe(404);
    const patient = await createPatient(ctx.prisma);
    const panel = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, { payer: { kind: "PANEL", priceListId: w.panel.id, reference: "POL-9" } }));
    expect(panel.status).toBe(201);
    const onPanel = await proposeDiscount(await feeChargeId(panel.body.visit.id), 100);
    expect(onPanel.status).toBe(422);
    expect((await pay(w.cashier.browser, visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise })).status).toBe(201);
    const paid = await proposeDiscount(chargeId, 100);
    expect(paid.status).toBe(409);
    expect(paid.body.code).toBe(PROBLEM.ALREADY_PAID);
  });

  it("only billing.discount.propose: the head, the cashier and front office get 403", async () => {
    const { chargeId } = await dueVisit();
    for (const who of [head, w.cashier, w.frontOffice]) expect((await proposeDiscount(chargeId, 100, {}, who)).status).toBe(403);
    expect((await w.billing.browser.post(`${BILLING}/discounts`, { chargeId, amountPaise: 100, reasonCode: "STAFF", note: null })).status).toBe(400); // no Idempotency-Key
  });
});

describe("a discount from proposal to collection", () => {
  it("while pending the fee cannot be collected (409 discount_pending); once approved the cashier collects the payable, and the bill adds up", async () => {
    const { visit, chargeId } = await dueVisit();
    const proposed = await proposeDiscount(chargeId, 10_000);
    const blocked = await pay(w.cashier.browser, visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise });
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: PROBLEM.DISCOUNT_PENDING, discountId: proposed.body.discount.id });
    expect((await approve(proposed.body.approvalRequest.id)).status).toBe(200);

    const due = await dueOf(visit.id);
    expect(due).toMatchObject({ amountPaise: w.cashPaise - 10_000, payablePaise: w.cashPaise - 10_000, discount: { status: "APPROVED", amountPaise: 10_000 } });
    const stale = await pay(w.cashier.browser, visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "amount_changed", amountPaise: w.cashPaise - 10_000 });

    const paid = await pay(w.cashier.browser, visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise - 10_000 });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(paid.body.receipt.amountPaise).toBe(w.cashPaise - 10_000);
    expect(paid.body.visit.status).toBe("WAITING");

    const bill = (await w.cashier.browser.get(`${OPD}/visits/${visit.id}/bill`)).body;
    expect(bill.totals).toMatchObject({ chargedPaise: w.cashPaise, discountPaise: 10_000, paidPaise: w.cashPaise - 10_000, duePaise: 0 });
    const { chargedPaise, reversedPaise, discountPaise, paidPaise, duePaise, panelPaise } = bill.totals;
    expect(chargedPaise - reversedPaise).toBe(discountPaise + paidPaise + duePaise + panelPaise);
  });

  it("a discount of the whole fee settles it with no receipt: expectedAmountPaise 0, the visit moves to WAITING with a token", async () => {
    const { visit, chargeId } = await dueVisit();
    await approvedDiscount(chargeId, w.cashPaise);
    const due = await dueOf(visit.id);
    expect(due).toMatchObject({ payablePaise: 0 });
    const settled = await pay(w.cashier.browser, visit.id, { mode: "CASH", expectedAmountPaise: 0 });
    expect(settled.status, JSON.stringify(settled.body)).toBe(201);
    expect(settled.body.receipt).toBeNull();
    expect(settled.body.visit.status).toBe("WAITING");
    expect(settled.body.visit.token).not.toBeNull();
    expect((await ownerExec("SELECT 1 FROM receipt WHERE encounter_id = $1", [visit.id])).rows).toEqual([]);
    expect(settled.body.visit.fee).toMatchObject({ status: "FREE", payablePaise: 0 });
  });

  it("the head rejects it: the discount is REJECTED and the full fee is due again; a withdrawal is WITHDRAWN", async () => {
    const { visit, chargeId } = await dueVisit();
    const proposed = await proposeDiscount(chargeId, 5_000);
    expect((await reject(proposed.body.approvalRequest.id)).status).toBe(200);
    expect((await ownerExec("SELECT status::text AS s FROM billing_discount WHERE id = $1", [proposed.body.discount.id])).rows[0].s).toBe("REJECTED");
    expect(await dueOf(visit.id)).toMatchObject({ payablePaise: w.cashPaise });

    const again = await proposeDiscount(chargeId, 5_000);
    expect(again.status).toBe(201);
    const wrongVersion = await w.billing.browser.post(`${BILLING}/discounts/${again.body.discount.id}/withdraw`, { version: 7 });
    expect(wrongVersion.body.code).toBe(PROBLEM.CONFLICT);
    const withdrawn = await w.billing.browser.post(`${BILLING}/discounts/${again.body.discount.id}/withdraw`, { version: again.body.discount.version });
    expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200);
    expect(withdrawn.body.discount.status).toBe("WITHDRAWN");
    const twice = await w.billing.browser.post(`${BILLING}/discounts/${again.body.discount.id}/withdraw`, { version: 1 });
    expect(twice.body.code).toBe(PROBLEM.APPROVAL_ALREADY_DECIDED);
    expect((await head.browser.post(`${BILLING}/discounts/${again.body.discount.id}/withdraw`, { version: 1 })).status).toBe(403);
  });

  it("approval re-checks the line: a visit cancelled after the proposal cannot be discounted (409), and the request stays PENDING", async () => {
    const { visit, chargeId } = await dueVisit();
    const proposed = await proposeDiscount(chargeId, 5_000);
    const cancelled = await w.frontOffice.browser.post(`${OPD}/visits/${visit.id}/cancel`, { reason: "Left early", version: visit.version });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    const res = await approve(proposed.body.approvalRequest.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(PROBLEM.INVALID_STATE);
    expect((await ownerExec("SELECT status::text AS s FROM billing_discount WHERE id = $1", [proposed.body.discount.id])).rows[0].s).toBe("PENDING");
    expect((await reject(proposed.body.approvalRequest.id)).status).toBe(200);
  });

  it("the proposer cannot approve their own discount; the cashier has no approval permission", async () => {
    const { chargeId } = await dueVisit();
    const proposed = await proposeDiscount(chargeId, 100);
    const own = await w.billing.browser.post(`${APPROVALS}/${proposed.body.approvalRequest.id}/approve`, { expectedPayloadHash: await hashOf(proposed.body.approvalRequest.id) });
    expect([403, 404]).toContain(own.status);
    const cashier = await w.cashier.browser.post(`${APPROVALS}/${proposed.body.approvalRequest.id}/approve`, { expectedPayloadHash: await hashOf(proposed.body.approvalRequest.id) });
    expect([403, 404]).toContain(cashier.status);
    expect((await reject(proposed.body.approvalRequest.id)).status).toBe(200);
  });

  it("a test's discount is collected through the order payment at the payable; a test fully discounted is free and not collectable", async () => {
    const { visit, placed } = await visitWithOrders([svc.urine, svc.xray]);
    const [urine, xray] = [placed.find((i) => i.service.id === svc.urine.id), placed.find((i) => i.service.id === svc.xray.id)];
    const [urineCharge, xrayCharge] = [await itemChargeId(urine.id), await itemChargeId(xray.id)];
    await approvedDiscount(urineCharge, 5_000);
    await approvedDiscount(xrayCharge, 45_000);
    const dues = (await w.cashier.browser.get(`${OPD}/order-dues`)).body.dues.find((d) => d.visitId === visit.id);
    expect(dues.items.find((i) => i.id === urine.id)).toMatchObject({ amountPaise: 20_000, payablePaise: 15_000, discount: { status: "APPROVED" } });
    expect(dues.totalDuePaise).toBe(15_000);
    const nothing = await payItems(visit.id, [xray.id], 0);
    expect(nothing.status).toBe(422);
    const paid = await payItems(visit.id, [urine.id], 15_000);
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(paid.body.receipt.amountPaise).toBe(15_000);
  });
});

describe("POST /billing/discounts/search and GET /billing/discount-reasons", () => {
  it("lists the discounts of a date range with totals of the approved ones, by reason; hostile ranges are 422", async () => {
    const { chargeId } = await dueVisit();
    const { id } = await approvedDiscount(chargeId, 7_000);
    const res = await head.browser.post(`${BILLING}/discounts/search`, { from: today(), to: today() });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.discounts.map((d) => d.id)).toContain(id);
    const row = res.body.discounts.find((d) => d.id === id);
    expect(row).toMatchObject({ status: "APPROVED", decidedBy: { displayName: expect.any(String) }, patient: { uhid: expect.any(String) }, visit: { visitNo: expect.any(String) } });
    expect(res.body.totals.byReason.find((r) => r.reasonCode === "STAFF").amountPaise).toBeGreaterThanOrEqual(7_000);
    expect(res.body.totals.amountPaise).toBe(res.body.totals.byReason.reduce((n, r) => n + r.amountPaise, 0));
    expect(res.body).toHaveProperty("nextCursor");
    for (const bad of [{ from: today() }, { from: "2026-12-31", to: "2026-01-01" }, { from: "2020-01-01", to: today() }, { from: today(), to: today(), q: "x" }]) {
      expect((await head.browser.post(`${BILLING}/discounts/search`, bad)).status).toBe(422);
    }
    expect((await w.cashier.browser.post(`${BILLING}/discounts/search`, { from: today(), to: today() })).status).toBe(403);
  });

  it("M6: an approved discount whose charge was reversed counts 0 in the totals (a cancelled visit, a cancelled test)", async () => {
    const approvedTotal = async () => (await head.browser.post(`${BILLING}/discounts/search`, { from: today(), to: today() })).body.totals.amountPaise;
    const row = async (id) => (await head.browser.post(`${BILLING}/discounts/search`, { from: today(), to: today() })).body.discounts.find((x) => x.id === id);
    // a cancelled visit's fee
    const { visit, chargeId } = await dueVisit();
    let base = await approvedTotal();
    const d = await approvedDiscount(chargeId, 12_345);
    expect(await approvedTotal()).toBe(base + 12_345);
    expect((await w.frontOffice.browser.post(`${OPD}/visits/${visit.id}/cancel`, { reason: "Left early", version: visit.version })).status).toBe(200);
    expect(await approvedTotal()).toBe(base);
    expect((await row(d.id)).status).toBe("APPROVED"); // the row stays as it was decided
    // a cancelled test
    const { items } = await visitWithOrders();
    const item = Object.values(items)[0];
    base = await approvedTotal();
    await approvedDiscount(await itemChargeId(item.id), 5_000);
    expect(await approvedTotal()).toBe(base + 5_000);
    const cancelled = await w.doctor.browser.post(`${OPD}/order-items/${item.id}/cancel`, { reason: "Not needed", version: item.version });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(await approvedTotal()).toBe(base);
  });

  it("each row says whether the caller proposed it (mine), so only the proposer is offered Withdraw", async () => {
    const { chargeId } = await dueVisit();
    const proposed = await proposeDiscount(chargeId, 3_000);
    expect(proposed.body.discount.mine).toBe(true);
    const find = async (who) => (await who.browser.post(`${BILLING}/discounts/search`, { from: today(), to: today() })).body.discounts.find((x) => x.id === proposed.body.discount.id);
    expect((await find(w.billing)).mine).toBe(true);
    expect((await find(head)).mine).toBe(false);
  });

  it("the reasons: the active ones, OTHER needing a note", async () => {
    const res = await w.billing.browser.get(`${BILLING}/discount-reasons`);
    expect(res.status).toBe(200);
    expect(res.body.reasons.find((r) => r.code === "OTHER")).toMatchObject({ noteRequired: true });
    expect(res.body.reasons.find((r) => r.code === "STAFF")).toMatchObject({ noteRequired: false });
    expect((await w.frontOffice.browser.get(`${BILLING}/discount-reasons`)).status).toBe(403);
  });
});

// ---- Cancel writes its fee REVERSAL (M7)

describe("cancelling a visit", () => {
  it("reverses its fee charge: a REVERSAL of the same amount, the fee reads CANCELLED, the dues lose the visit, and the bill adds up", async () => {
    const { visit, chargeId } = await dueVisit();
    const res = await w.frontOffice.browser.post(`${OPD}/visits/${visit.id}/cancel`, { reason: "Left early", version: visit.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const rows = (await ownerExec("SELECT entry_type::text AS e, amount_paise::text AS a FROM charge WHERE encounter_id = $1 ORDER BY entry_type", [visit.id])).rows;
    expect(rows).toEqual([
      { e: "CHARGE", a: String(w.cashPaise) },
      { e: "REVERSAL", a: String(w.cashPaise) },
    ]);
    expect(await dueOf(visit.id)).toBeUndefined();
    const bill = (await w.cashier.browser.get(`${OPD}/visits/${visit.id}/bill`)).body;
    expect(bill.totals).toMatchObject({ chargedPaise: w.cashPaise, reversedPaise: w.cashPaise, duePaise: 0 });
    expect(chargeId).toBeTruthy();
  });

  it("a discounted fee: the REVERSAL still voids the line, and nothing is owed", async () => {
    const { visit, chargeId } = await dueVisit();
    await approvedDiscount(chargeId, 10_000);
    expect((await w.frontOffice.browser.post(`${OPD}/visits/${visit.id}/cancel`, { reason: "Left early", version: visit.version })).status).toBe(200);
    const bill = (await w.cashier.browser.get(`${OPD}/visits/${visit.id}/bill`)).body;
    const { chargedPaise, reversedPaise, discountPaise, paidPaise, duePaise, panelPaise } = bill.totals;
    expect(chargedPaise - reversedPaise).toBe(discountPaise + paidPaise + duePaise + panelPaise);
    expect(duePaise).toBe(0);
  });
});

// ---- Refunds

describe("POST /billing/refunds", () => {
  it("proposes the refund of a paid test: the amount is what the receipt paid, PENDING; a second is 409 already_refunded", async () => {
    const { visit, placed } = await visitWithOrders();
    const urine = placed[0];
    expect((await payItems(visit.id, [urine.id], 20_000)).status).toBe(201);
    const chargeId = await itemChargeId(urine.id);
    const res = await proposeRefund(chargeId, { note: "  Sample   spoilt " });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers.location).toBe(`${APPROVALS}/${res.body.approvalRequest.id}`);
    expect(res.body.refund).toMatchObject({
      status: "PENDING",
      amountPaise: 20_000,
      reason: { code: "TEST_NOT_DONE" },
      note: "Sample spoilt",
      charge: { id: chargeId, kind: "ORDER" },
      receipt: { id: expect.any(String), receiptNo: expect.stringMatching(/^RC-/) },
      refundNo: null,
      paidAt: null,
    });
    const again = await proposeRefund(chargeId);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: PROBLEM.ALREADY_REFUNDED, refundId: res.body.refund.id, status: "PENDING" });
    expect((await reject(res.body.approvalRequest.id)).status).toBe(200);
  });

  it("refuses an unpaid line (409 not_refundable), a paid consultation fee of a visit still open, and OTHER without a note", async () => {
    const { placed } = await visitWithOrders();
    const unpaid = await proposeRefund(await itemChargeId(placed[0].id));
    expect(unpaid.status).toBe(409);
    expect(unpaid.body.code).toBe(PROBLEM.NOT_REFUNDABLE);
    const { visit, chargeId } = await dueVisit();
    expect((await pay(w.cashier.browser, visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise })).status).toBe(201);
    const fee = await proposeRefund(chargeId, { reasonCode: "NOT_SEEN" });
    expect(fee.status).toBe(409);
    expect(fee.body.code).toBe(PROBLEM.NOT_REFUNDABLE);
    expect((await proposeRefund(chargeId, { reasonCode: "OTHER" })).status).toBe(422);
    expect((await proposeRefund(randomUUID())).status).toBe(404);
  });

  it("only billing.refund.propose: the head and the cashier get 403", async () => {
    const { placed } = await visitWithOrders();
    const chargeId = await itemChargeId(placed[0].id);
    for (const who of [head, w.cashier]) expect((await proposeRefund(chargeId, {}, who)).status).toBe(403);
  });
});

describe("a refund from approval to the cashier's payout", () => {
  it("approval cancels the test and reverses its charge; the cashier pays cash from their open session: RF number, the session's expected cash falls", async () => {
    const { visit, placed } = await visitWithOrders();
    const urine = placed[0];
    expect((await payItems(visit.id, [urine.id], 20_000)).status).toBe(201);
    const chargeId = await itemChargeId(urine.id);
    const proposed = await proposeRefund(chargeId);
    expect((await w.cashier.browser.get(`${BILLING}/refunds/to-pay`)).body.refunds.map((r) => r.id)).not.toContain(proposed.body.refund.id);

    const approved = await approve(proposed.body.approvalRequest.id);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect((await ownerExec("SELECT status::text AS s, cancel_reason FROM clinical_order_item WHERE id = $1", [urine.id])).rows[0]).toEqual({ s: "CANCELLED", cancel_reason: expect.stringMatching(/^Refunded: /) });
    expect((await ownerExec("SELECT entry_type::text AS e FROM charge WHERE source_id = $1 ORDER BY entry_type", [urine.id])).rows.map((r) => r.e)).toEqual(["CHARGE", "REVERSAL"]);

    const toPay = await w.cashier.browser.get(`${BILLING}/refunds/to-pay`);
    expect(toPay.status).toBe(200);
    const listed = toPay.body.refunds.find((r) => r.id === proposed.body.refund.id);
    expect(listed).toMatchObject({ status: "APPROVED", amountPaise: 20_000 });
    expect(toPay.body).toHaveProperty("nextCursor");

    const before = await session();
    const paid = await w.cashier.browser.post(`${BILLING}/refunds/${listed.id}/pay`, { version: listed.version, mode: "CASH", reference: null }, key());
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body.refund).toMatchObject({ status: "PAID", mode: "CASH", reference: null, refundNo: expect.stringMatching(/^RF-\d{4}-\d{6}$/), paidBy: { displayName: expect.any(String) }, counterName: expect.any(String) });
    const after = await session();
    expect(after.expectedCashPaise).toBe(before.expectedCashPaise - 20_000);
    expect(after.refundTotals.find((t) => t.mode === "CASH").amountPaise).toBe(before.refundTotals.find((t) => t.mode === "CASH").amountPaise + 20_000);
    expect(cash(after).amountPaise).toBe(cash(before).amountPaise); // receipts are what was received; the refund is its own line

    const voucher = await w.cashier.browser.get(`${BILLING}/refunds/${listed.id}`);
    expect(voucher.status).toBe(200);
    expect(voucher.body.refund.refundNo).toBe(paid.body.refund.refundNo);
    expect((await ownerExec("SELECT 1 FROM audit_event WHERE table_name = 'billing_refund' AND row_id = $1 AND action = 'ACCESS'", [listed.id])).rows).toHaveLength(1);
    const left = (await w.cashier.browser.get(`${BILLING}/refunds/to-pay`)).body.refunds.map((r) => r.id);
    expect(left).not.toContain(listed.id);
  });

  it("paying twice is 409 invalid_state; a stale version is 409 conflict; the same key replays", async () => {
    const { visit, placed } = await visitWithOrders();
    expect((await payItems(visit.id, [placed[0].id], 20_000)).status).toBe(201);
    const proposed = await proposeRefund(await itemChargeId(placed[0].id));
    await approve(proposed.body.approvalRequest.id);
    const id = proposed.body.refund.id;
    const stale = await w.cashier.browser.post(`${BILLING}/refunds/${id}/pay`, { version: 0, mode: "CASH", reference: null }, key());
    expect(stale.status).toBe(409);
    const [{ v }] = (await ownerExec("SELECT version AS v FROM billing_refund WHERE id = $1", [id])).rows;
    const k = key();
    const first = await w.cashier.browser.post(`${BILLING}/refunds/${id}/pay`, { version: v, mode: "UPI", reference: "UPI-5521" }, k);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.refund).toMatchObject({ mode: "UPI", reference: "UPI-5521" });
    const replay = await w.cashier.browser.post(`${BILLING}/refunds/${id}/pay`, { version: v, mode: "UPI", reference: "UPI-5521" }, k);
    expect(replay.status).toBe(200);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    const twice = await w.cashier.browser.post(`${BILLING}/refunds/${id}/pay`, { version: v + 1, mode: "CASH", reference: null }, key());
    expect(twice.status).toBe(409);
    expect(twice.body).toMatchObject({ code: PROBLEM.INVALID_STATE, status: "PAID" });
    // A UPI refund does not lower the cash drawer.
    expect((await session()).refundTotals.find((t) => t.mode === "UPI").amountPaise).toBeGreaterThanOrEqual(20_000);
  });

  it("a cashier with no open session cannot pay (409 no_open_session); a refund still waiting is not payable; the head cannot pay", async () => {
    const { visit, placed } = await visitWithOrders();
    expect((await payItems(visit.id, [placed[0].id], 20_000)).status).toBe(201);
    const proposed = await proposeRefund(await itemChargeId(placed[0].id));
    const id = proposed.body.refund.id;
    const idle = await loginAs(ctx, { roles: ["cashier"] });
    const body = { version: 0, mode: "CASH", reference: null };
    const none = await idle.browser.post(`${BILLING}/refunds/${id}/pay`, body, key());
    expect(none.status).toBe(409);
    expect(none.body.code).toBe(PROBLEM.NO_OPEN_SESSION);
    const early = await w.cashier.browser.post(`${BILLING}/refunds/${id}/pay`, body, key());
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ code: PROBLEM.INVALID_STATE, status: "PENDING" });
    expect((await head.browser.post(`${BILLING}/refunds/${id}/pay`, body, key())).status).toBe(403);
    expect((await reject(proposed.body.approvalRequest.id)).status).toBe(200);
    expect((await ownerExec("SELECT status::text AS s FROM billing_refund WHERE id = $1", [id])).rows[0].s).toBe("REJECTED");
  });

  it("a withdrawn refund is WITHDRAWN and the test stays paid; the proposer alone may withdraw", async () => {
    const { visit, placed } = await visitWithOrders();
    expect((await payItems(visit.id, [placed[0].id], 20_000)).status).toBe(201);
    const proposed = await proposeRefund(await itemChargeId(placed[0].id));
    const id = proposed.body.refund.id;
    expect(proposed.body.refund.mine).toBe(true);
    const listed = async (who) => (await who.browser.post(`${BILLING}/refunds/search`, { from: today(), to: today() })).body.refunds.find((r) => r.id === id);
    expect((await listed(w.billing)).mine).toBe(true);
    expect((await listed(head)).mine).toBe(false);
    expect((await head.browser.post(`${BILLING}/refunds/${id}/withdraw`, { version: 0 })).status).toBe(403);
    const res = await w.billing.browser.post(`${BILLING}/refunds/${id}/withdraw`, { version: 0 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.refund.status).toBe("WITHDRAWN");
    expect((await ownerExec("SELECT status::text AS s FROM clinical_order_item WHERE id = $1", [placed[0].id])).rows[0].s).toBe("ORDERED");
  });

  it("a paid fee of a visit closed as not seen is refundable (the visit is moved to an earlier day by the owner, as an old visit would be)", async () => {
    const { visit, chargeId } = await dueVisit();
    expect((await pay(w.cashier.browser, visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise })).status).toBe(201);
    // Not seen needs an earlier day: the owner moves the visit and its charge back with the guards off, in one transaction.
    await ownerExec(
      `DO $$ BEGIN
         ALTER TABLE encounter DISABLE TRIGGER encounter_guard;
         ALTER TABLE charge DISABLE TRIGGER charge_guard;
         UPDATE encounter SET service_date = service_date - 1 WHERE id = '${visit.id}';
         UPDATE charge SET service_date = service_date - 1 WHERE encounter_id = '${visit.id}';
         ALTER TABLE encounter ENABLE TRIGGER encounter_guard;
         ALTER TABLE charge ENABLE TRIGGER charge_guard;
       END $$`,
    );
    const closed = await w.frontOffice.browser.post(`${OPD}/visits/${visit.id}/not-seen`, { reason: "Never came back", version: (await w.frontOffice.browser.get(`${OPD}/visits/${visit.id}`)).body.visit.version });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    const proposed = await proposeRefund(chargeId, { reasonCode: "NOT_SEEN" });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    expect(proposed.body.refund).toMatchObject({ amountPaise: w.cashPaise, charge: { kind: "CONSULTATION" } });
    expect((await approve(proposed.body.approvalRequest.id)).status).toBe(200);
  });
});

describe("POST /billing/refunds/search and GET /billing/refund-reasons", () => {
  it("lists refunds of a date range, filters by status, totals the PAID ones; the cashier may read", async () => {
    const { visit, placed } = await visitWithOrders();
    expect((await payItems(visit.id, [placed[0].id], 20_000)).status).toBe(201);
    const proposed = await proposeRefund(await itemChargeId(placed[0].id));
    const res = await head.browser.post(`${BILLING}/refunds/search`, { from: today(), to: today(), status: "PENDING" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.refunds.map((r) => r.id)).toContain(proposed.body.refund.id);
    expect(res.body.totals).toEqual({ count: expect.any(Number), amountPaise: expect.any(Number) });
    expect(res.body.refunds.every((r) => r.status === "PENDING")).toBe(true);
    expect((await w.cashier.browser.post(`${BILLING}/refunds/search`, { from: today(), to: today() })).status).toBe(200);
    expect((await w.frontOffice.browser.post(`${BILLING}/refunds/search`, { from: today(), to: today() })).status).toBe(403);
    expect((await head.browser.post(`${BILLING}/refunds/search`, { from: today(), to: today(), status: "DONE" })).status).toBe(422);
    expect((await reject(proposed.body.approvalRequest.id)).status).toBe(200);
  });

  it("the reasons, and a guessed refund id is 404", async () => {
    const res = await w.billing.browser.get(`${BILLING}/refund-reasons`);
    expect(res.status).toBe(200);
    expect(res.body.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(["NOT_SEEN", "TEST_NOT_DONE", "ORDER_CANCELLED", "BILLING_ERROR", "OTHER"]));
    expect((await w.cashier.browser.get(`${BILLING}/refunds/${randomUUID()}`)).status).toBe(404);
    expect((await w.cashier.browser.get(`${BILLING}/refunds/not-a-uuid`)).status).toBe(422);
  });
});
