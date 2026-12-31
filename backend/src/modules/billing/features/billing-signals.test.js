// The red flags billing.day_close_pending and billing.not_billed and the measure billing.collections (slice 36). Cash days, day closes, receipts and refunds are made
// through the API where the application can, and placed on exact dates and instants as the owner where it cannot (the database stamps its own clock). Every test works
// on its own old dates, so files that share this worker's database do not meet. Synthetic data only.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { itemsProblem } from "@his/shared/red-flag-rules";
import { approvedTariffs, createService, createTestContext, loginAs } from "#test/helpers.js";
import { consultVisit, createPatient, opdWorld, openSession, pay, postVisit, visitBody } from "#test/opd-fixtures.js";
import { ownerSql, stamp } from "#test/rf3-fixtures.js";
import { dayClosePendingSignal, DIFFERENCE_WINDOW_DAYS } from "./day-close/day-close.signals.js";
import { notBilledSignal } from "./not-billed/not-billed.signals.js";
import { collectionsMeasure } from "./receipts/receipts.measures.js";

const BILLING = "/api/v1/billing";
const OPD = "/api/v1/opd";
const APPROVALS = "/api/v1/approvals";
const key = () => ({ "Idempotency-Key": randomUUID() });

let ctx;
let w;
let head;
let urine;
let today;
const patients = [];
const closedDates = []; // the day closes this file placed

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
  head = await loginAs(ctx, { roles: ["billing_head"] });
  expect((await openSession(w.cashier.browser)).status).toBe(201); // the world's cashier takes the fees of consultVisit
  today = hospitalDate(new Date());
  urine = await createService(ctx.prisma, { category: "INVESTIGATION", name: "Urine routine", departmentId: w.department.id });
  await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: urine.code, amountPaise: 20_000 }]);
}, 240_000);
afterAll(async () => {
  // the cash days and day closes placed here are not left behind for the other files of this worker (the day close list, the not-billed counts)
  await ownerSql(["billing_day_close"], "DELETE FROM billing_day_close WHERE business_date = ANY($1::date[])", [closedDates]);
  await ownerSql(["cashier_session"], "DELETE FROM cashier_session WHERE counter_name = 'Test counter'");
  await ctx.close();
});

const withoutPatients = (out) => {
  const text = JSON.stringify(out);
  for (const p of patients) {
    expect(text).not.toContain(p.fullName);
    expect(text).not.toContain(p.uhid);
  }
};

// ---- billing.day_close_pending

describe("billing.day_close_pending", () => {
  const signal = dayClosePendingSignal();
  const evaluate = (threshold) => signal.evaluate(ctx.prisma, { today, now: new Date(), threshold });
  /** A cashier session on `date` (a user of its own), OPEN or CLOSED. */
  async function sessionOn(date, status = "CLOSED") {
    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    await ownerSql(["cashier_session"], status === "OPEN"
      ? "INSERT INTO cashier_session (cashier_user_id, counter_name, business_date, opening_float_paise, status) VALUES ($1::uuid, 'Test counter', $2::date, 0, 'OPEN')"
      : "INSERT INTO cashier_session (cashier_user_id, counter_name, business_date, opening_float_paise, status, closed_at, counted_cash_paise, expected_cash_paise) VALUES ($1::uuid, 'Test counter', $2::date, 0, 'CLOSED', now(), 0, 0)",
    [cashier.user.id, date]);
  }
  /** A day close on `date` with the given differences (cash, card, UPI) and a reason when any is not zero. */
  const closeOn = (date, [cash, card, upi] = [0, 0, 0]) => {
    closedDates.push(date);
    return ownerSql(["billing_day_close"],
      `INSERT INTO billing_day_close (business_date, session_count, receipt_count, refund_count, receipt_cash_paise, receipt_card_paise, receipt_upi_paise, refund_cash_paise, refund_card_paise, refund_upi_paise,
         expected_cash_paise, counted_cash_paise, card_settled_paise, upi_settled_paise, cash_diff_paise, card_diff_paise, upi_diff_paise, reason)
       VALUES ($1::date, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, $2, $3, $4, $5)`, [date, cash, card, upi, cash || card || upi ? "Test difference" : null]);
  };
  const mine = (out, dates) => out.items.filter((i) => dates.some((d) => i.ref.endsWith(d)));

  it("lists a cashier day with no day close once it is more than the threshold days old, not before, and says how many sessions are still open", async () => {
    const d = addDays(today, -1300);
    await sessionOn(d);
    await sessionOn(d, "OPEN");
    const out = await evaluate(1);
    expect(mine(out, [d])).toEqual([{ ref: `Cash day ${d}`, label: "Not closed: 2 cashier sessions, 1 still open", ownerStaffId: null, since: d, linkKey: "day_close", linkId: null }]);
    // the day edge: threshold T lists a day that is T + 1 days old, not one that is T days old
    const aged = addDays(today, -1301);
    await sessionOn(aged);
    for (const t of [1, 2]) {
      const day = addDays(today, -t); // exactly t days old: not listed at threshold t
      await sessionOn(day);
      expect(mine(await evaluate(t), [day]), `threshold ${t}`).toHaveLength(0);
      expect(mine(await evaluate(t - 1), [day]), `threshold ${t - 1}`).toHaveLength(1);
    }
    expect(mine(await evaluate(0), [today])).toHaveLength(0); // today is never listed
  });

  it("a day that was closed is no longer pending; a close with a difference is listed for a week, a matched one never", async () => {
    const closed = addDays(today, -1310);
    await sessionOn(closed);
    expect(mine(await evaluate(1), [closed])).toHaveLength(1);
    await closeOn(closed);
    expect(mine(await evaluate(1), [closed])).toHaveLength(0); // matched close: nothing to flag
    const recent = addDays(today, -(DIFFERENCE_WINDOW_DAYS - 1));
    const old = addDays(today, -(DIFFERENCE_WINDOW_DAYS + 3));
    await sessionOn(recent);
    await closeOn(recent, [-500, 0, 1200]);
    await sessionOn(old);
    await closeOn(old, [-500, 0, 0]);
    const out = await evaluate(1);
    expect(mine(out, [recent])).toEqual([{ ref: `Day close ${recent}`, label: "Closed with a difference in cash, UPI", ownerStaffId: null, since: recent, linkKey: "day_close", linkId: null }]);
    expect(mine(out, [old])).toHaveLength(0);
  });

  it("keeps items valid and in a stable order (oldest unclosed day first), with the full count and no patient data", async () => {
    const out = await evaluate(1);
    expect(itemsProblem(out.items)).toBeNull();
    expect(out.count).toBeGreaterThanOrEqual(out.items.length);
    const unclosed = out.items.filter((i) => i.ref.startsWith("Cash day")).map((i) => i.since);
    expect([...unclosed].sort()).toEqual(unclosed);
    expect(JSON.stringify(await evaluate(1))).toEqual(JSON.stringify(out));
    withoutPatients(out);
  });
});

// ---- billing.not_billed

describe("billing.not_billed", () => {
  const signal = notBilledSignal();
  const evaluate = (threshold) => signal.evaluate(ctx.prisma, { today, now: new Date(), threshold });
  const mine = (out) => out.items.filter((i) => i.ref === w.department.name);

  /** A visit whose consultation charge is taken away and whose date is `date`: the work was done, the bill was not made. */
  async function unbilledVisit(date) {
    const patient = await createPatient(ctx.prisma);
    patients.push(patient);
    const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.visit.id;
    await ownerSql(["charge", "encounter"], "DELETE FROM charge WHERE encounter_id = $1::uuid", [id]);
    await ownerSql(["encounter"], "UPDATE encounter SET service_date = $2::date WHERE id = $1::uuid", [id, date]);
    return id;
  }

  it("lists work older than the threshold days, one item per department with its count, and not what is billed or too recent", async () => {
    const d = addDays(today, -5);
    await unbilledVisit(d);
    await unbilledVisit(addDays(today, -4));
    await unbilledVisit(addDays(today, -2)); // exactly the default threshold old: not yet
    const billed = await createPatient(ctx.prisma);
    patients.push(billed);
    expect((await postVisit(w.frontOffice.browser, billed.id, visitBody(w))).status).toBe(201); // billed today
    const at2 = await evaluate(2);
    expect(mine(at2)).toEqual([{ ref: w.department.name, label: `2 items done and not billed, the oldest from ${d}`, ownerStaffId: null, since: d, linkKey: "not_billed", linkId: null }]);
    expect(mine(await evaluate(1))[0].label).toBe(`3 items done and not billed, the oldest from ${d}`); // the visit two days old is older than 1
    expect(mine(await evaluate(5))).toHaveLength(0); // nothing is more than 5 days old
    expect(mine(await evaluate(4))[0].label).toBe(`1 item done and not billed, the oldest from ${d}`);
    expect(at2.count).toBeGreaterThanOrEqual(2);
  });

  it("keeps items valid, oldest first, with no patient data", async () => {
    const out = await evaluate(0);
    expect(itemsProblem(out.items)).toBeNull();
    const dates = out.items.map((i) => i.since);
    expect([...dates].sort()).toEqual(dates);
    withoutPatients(out);
  });
});

// ---- billing.collections

describe("billing.collections", () => {
  const measure = collectionsMeasure();
  const count = (date) => measure.count(ctx.prisma, { date });
  const approve = async (id) => head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash });
  const dueVisit = async () => {
    const patient = await createPatient(ctx.prisma);
    patients.push(patient);
    const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w));
    expect(res.status).toBe(201);
    return res.body.visit;
  };

  /** A cashier who took a cash fee (50,000) and a card fee (50,000); with `refund` a paid test (20,000 cash) refunded in cash. { receiptIds, refundId|null }. */
  async function takings({ refund = false } = {}) {
    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    expect((await openSession(cashier.browser)).status).toBe(201);
    expect((await pay(cashier.browser, (await dueVisit()).id, { mode: "CASH", expectedAmountPaise: w.cashPaise })).status).toBe(201);
    expect((await pay(cashier.browser, (await dueVisit()).id, { mode: "CARD", reference: "SLIP-1", expectedAmountPaise: w.cashPaise })).status).toBe(201);
    let refundId = null;
    if (refund) {
      const { visit, patient } = await consultVisit(ctx, w);
      patients.push(patient);
      const placed = await w.doctor.browser.post(`${OPD}/visits/${visit.id}/orders`, { items: [{ serviceId: urine.id, priority: "ROUTINE" }] }, key());
      const item = placed.body.items[0];
      expect((await cashier.browser.post(`${OPD}/visits/${visit.id}/order-payment`, { orderItemIds: [item.id], mode: "CASH", expectedAmountPaise: 20_000 }, key())).status).toBe(201);
      const [{ id: chargeId }] = (await ownerSql([], "SELECT id::text AS id FROM charge WHERE source_type = 'OPD_ORDER_ITEM' AND source_id = $1::uuid AND entry_type = 'CHARGE'", [item.id])).rows;
      const proposed = await w.billing.browser.post(`${BILLING}/refunds`, { chargeId, reasonCode: "TEST_NOT_DONE", note: null }, key());
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      expect((await approve(proposed.body.approvalRequest.id)).status).toBe(200);
      const paid = await cashier.browser.post(`${BILLING}/refunds/${proposed.body.refund.id}/pay`, { version: 1, mode: "CASH", reference: null }, key());
      expect(paid.status, JSON.stringify(paid.body)).toBe(200);
      refundId = proposed.body.refund.id;
    }
    const session = (await cashier.browser.get(`${BILLING}/cashier-sessions/current`)).body.session;
    const receiptIds = (await ownerSql([], "SELECT id::text AS id FROM receipt WHERE cashier_session_id = $1::uuid ORDER BY created_at, id", [session.id])).rows.map((r) => r.id);
    return { receiptIds, refundId };
  }
  const receiptAt = (id, iso) => ownerSql(["receipt"], "UPDATE receipt SET created_at = $2::timestamptz WHERE id = $1::uuid", [id, iso]);
  const refundPaidAt = (id, iso) => ownerSql(["billing_refund"], "UPDATE billing_refund SET paid_at = $2::timestamptz WHERE id = $1::uuid", [id, iso]);

  it("is the receipts of the date, 23:59:59 IST in and 00:00:00 IST out, in integer paise", async () => {
    const d = addDays(today, -1400);
    expect(await count(d)).toBe(0);
    const t = await takings();
    expect(t.receiptIds).toHaveLength(2);
    await receiptAt(t.receiptIds[0], stamp(d, "23:59:59"));
    await receiptAt(t.receiptIds[1], stamp(addDays(d, 1), "00:00:00"));
    const v = await count(d);
    expect(v).toBe(50_000);
    expect(Number.isSafeInteger(v)).toBe(true);
    expect(await count(addDays(d, 1))).toBe(50_000);
    expect(await count(d)).toBe(50_000); // counting again gives the same number
  });

  it("subtracts the refunds paid on the date (by their paid time), and a day with only refunds is negative", async () => {
    const d = addDays(today, -1410);
    const t = await takings({ refund: true });
    expect(t.receiptIds).toHaveLength(3);
    for (const id of t.receiptIds) await receiptAt(id, stamp(d, "10:00:00"));
    await refundPaidAt(t.refundId, stamp(d, "23:59:59"));
    expect(await count(d)).toBe(120_000 - 20_000);
    await refundPaidAt(t.refundId, stamp(addDays(d, 1), "00:00:00")); // paid after midnight: the first date is restated
    expect(await count(d)).toBe(120_000);
    expect(await count(addDays(d, 1))).toBe(-20_000);
  });
});
