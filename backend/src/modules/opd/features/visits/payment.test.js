// The OPD fee at the cashier (spec slice 3, decisions S6-S9): the cashier's
// own session, today's fees due, the payment (the server's amount, checked
// against the screen's; receipt, allocations and token in one transaction),
// the receipt, and closing the session. Every route with a permitted user, a
// user without the permission and a guessed id.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, financialYearLabel, hospitalDate } from "@his/shared/dates";
import { toDbDate } from "#platform/db/dates.js";
import { withTx } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, resetRateLimits } from "#test/helpers.js";
import { createPatient, openSession, opdWorld, pay, postVisit, visitBody } from "#test/opd-fixtures.js";

let ctx;
let w;
let owner;

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  w = await opdWorld(ctx);
});

afterAll(async () => {
  await owner.end();
  await ctx.close();
});

beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await owner.query(sql, params)).rows;
const today = () => hospitalDate(ctx.clock.now());
const cash = (expectedAmountPaise = w.cashPaise) => ({ mode: "CASH", expectedAmountPaise });

/** A REGISTERED cash visit of a new patient. */
async function dueVisit(over = {}) {
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, over));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.visit;
}

/** A new cashier, logged in, with an open session: { user, browser, session }. */
async function cashierWithSession(body) {
  const c = await loginAs(ctx, { roles: ["cashier"] });
  const res = await openSession(c.browser, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { ...c, session: res.body.session };
}

describe("cashier sessions", () => {
  it("open: OPEN, today's business date, the float; current shows it with zero totals; a second open is 409 session_open", async () => {
    const c = await loginAs(ctx, { roles: ["cashier"] });
    expect((await c.browser.get("/api/v1/billing/cashier-sessions/current")).body).toEqual({ session: null });
    const res = await openSession(c.browser, { counterName: "  OPD   counter 2 ", openingFloatPaise: 250_000 });
    expect(res.status).toBe(201);
    expect(res.body.session).toEqual({
      id: expect.any(String),
      counterName: "OPD counter 2",
      businessDate: today(),
      status: "OPEN",
      version: 0,
      openingFloatPaise: 250_000,
      openedAt: expect.any(String),
      closedAt: null,
      totals: [
        { mode: "CASH", count: 0, amountPaise: 0 },
        { mode: "CARD", count: 0, amountPaise: 0 },
        { mode: "UPI", count: 0, amountPaise: 0 },
      ],
      expectedCashPaise: 250_000,
      countedCashPaise: null,
      differenceReason: null,
      refundTotals: [
        { mode: "CASH", count: 0, amountPaise: 0 },
        { mode: "CARD", count: 0, amountPaise: 0 },
        { mode: "UPI", count: 0, amountPaise: 0 },
      ],
    });
    expect((await c.browser.get("/api/v1/billing/cashier-sessions/current")).body).toEqual({ session: res.body.session });
    const again = await openSession(c.browser);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "session_open", sessionId: res.body.session.id });
  });

  it("the Idempotency-Key replays the same session; front office and billing get 403", async () => {
    const c = await loginAs(ctx, { roles: ["cashier"] });
    const key = randomUUID();
    const first = await openSession(c.browser, undefined, key);
    const again = await openSession(c.browser, undefined, key);
    expect(again.status).toBe(201);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.session.id).toBe(first.body.session.id);
    for (const browser of [w.frontOffice.browser, w.billing.browser]) {
      expect((await openSession(browser)).status).toBe(403);
      expect((await browser.get("/api/v1/billing/cashier-sessions/current")).status).toBe(403);
    }
  });

  it("close: the expected cash is the float plus the cash taken; a difference needs a reason; a closed session takes nothing more", async () => {
    const c = await cashierWithSession({ counterName: "Counter 3", openingFloatPaise: 100_000 });
    const v1 = await dueVisit();
    const v2 = await dueVisit();
    expect((await pay(c.browser, v1.id, cash())).status).toBe(201);
    expect((await pay(c.browser, v2.id, { mode: "UPI", reference: "UPI 4471", expectedAmountPaise: w.cashPaise })).status).toBe(201);
    const current = (await c.browser.get("/api/v1/billing/cashier-sessions/current")).body.session;
    expect(current.totals).toEqual([
      { mode: "CASH", count: 1, amountPaise: w.cashPaise },
      { mode: "CARD", count: 0, amountPaise: 0 },
      { mode: "UPI", count: 1, amountPaise: w.cashPaise },
    ]);
    expect(current.expectedCashPaise).toBe(100_000 + w.cashPaise);
    const close = (body) => c.browser.post(`/api/v1/billing/cashier-sessions/${c.session.id}/close`, { version: 0, ...body });

    const short = await close({ countedCashPaise: 100_000 + w.cashPaise - 500 });
    expect(short.status).toBe(422);
    expect(short.body.errors).toEqual([{ field: "differenceReason", message: expect.any(String) }]);
    expect((await close({ countedCashPaise: 1, version: 5 })).body.code).toBe("conflict");

    const closed = await close({ countedCashPaise: 100_000 + w.cashPaise - 500, differenceReason: "Change given twice" });
    expect(closed.status).toBe(200);
    expect(closed.body.session).toMatchObject({
      status: "CLOSED",
      version: 1,
      expectedCashPaise: 100_000 + w.cashPaise,
      countedCashPaise: 100_000 + w.cashPaise - 500,
      differenceReason: "Change given twice",
      closedAt: expect.any(String),
    });
    expect((await close({ countedCashPaise: 1, version: 1 })).body).toMatchObject({ code: "invalid_state", status: "CLOSED" });
    expect((await c.browser.get("/api/v1/billing/cashier-sessions/current")).body).toEqual({ session: null });
    const v3 = await dueVisit();
    expect((await pay(c.browser, v3.id, cash())).body.code).toBe("no_open_session");
  });

  it("only my own session closes: another cashier's, or a guessed id, is 404", async () => {
    const a = await cashierWithSession();
    const b = await loginAs(ctx, { roles: ["cashier"] });
    expect((await b.browser.post(`/api/v1/billing/cashier-sessions/${a.session.id}/close`, { countedCashPaise: 100_000, version: 0 })).status).toBe(404);
    expect((await b.browser.post(`/api/v1/billing/cashier-sessions/${randomUUID()}/close`, { countedCashPaise: 0, version: 0 })).status).toBe(404);
    expect((await w.frontOffice.browser.post(`/api/v1/billing/cashier-sessions/${a.session.id}/close`, { countedCashPaise: 0, version: 0 })).status).toBe(403);
    expect((await rows("SELECT status::text FROM cashier_session WHERE id = $1", [a.session.id]))[0].status).toBe("OPEN");
  });
});

describe("GET /opd/dues", () => {
  it("today's REGISTERED cash visits with the amount due, oldest first; not panel, free or paid visits", async () => {
    const c = await cashierWithSession();
    const first = await dueVisit();
    const second = await dueVisit();
    const panel = await dueVisit({ payer: { kind: "PANEL", priceListId: w.panel.id, reference: "P1" } });
    const paid = await dueVisit();
    expect((await pay(c.browser, paid.id, cash())).status).toBe(201);
    const res = await c.browser.get("/api/v1/opd/dues");
    expect(res.status).toBe(200);
    expect(res.body.serviceDate).toBe(today());
    const ids = res.body.dues.map((d) => d.visitId);
    expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));
    expect(ids).not.toContain(panel.id);
    expect(ids).not.toContain(paid.id);
    expect(res.body.dues.find((d) => d.visitId === first.id)).toEqual({
      visitId: first.id,
      visitNo: first.visitNo,
      version: 0,
      createdAt: first.times.createdAt,
      patient: first.patient,
      department: first.department,
      doctor: first.doctor,
      service: first.service,
      amountPaise: w.cashPaise,
      chargeId: expect.any(String),
      payablePaise: w.cashPaise,
      discount: null,
      refund: null,
    });
  });

  it("front office and the doctor get 403", async () => {
    expect((await w.frontOffice.browser.get("/api/v1/opd/dues")).status).toBe(403);
    expect((await w.doctor.browser.get("/api/v1/opd/dues")).status).toBe(403);
  });
});

describe("POST /opd/visits/:id/payment", () => {
  it("writes the receipt for the server's amount, allocates it to the charge, issues the token and moves the visit to WAITING", async () => {
    const c = await cashierWithSession({ counterName: "Main counter", openingFloatPaise: 0 });
    const visit = await dueVisit();
    const res = await pay(c.browser, visit.id, { mode: "CARD", reference: "AUTH 0099", expectedAmountPaise: w.cashPaise });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { receipt, visit: after } = res.body;
    expect(res.headers.location).toBe(`/api/v1/billing/receipts/${receipt.id}`);
    expect(receipt).toEqual({
      id: expect.any(String),
      receiptNo: expect.stringMatching(new RegExp(`^RC-${financialYearLabel(today())}-\\d{6}$`)),
      createdAt: expect.any(String),
      amountPaise: w.cashPaise,
      mode: "CARD",
      reference: "AUTH 0099",
      patient: { id: visit.patient.id, uhid: visit.patient.uhid, fullName: visit.patient.fullName },
      visit: { id: visit.id, visitNo: visit.visitNo, serviceDate: today() },
      lines: [{ chargeId: expect.any(String), name: w.services.paid.name, serviceName: w.services.paid.name, amountPaise: w.cashPaise }],
      cashier: { displayName: expect.any(String) },
      counterName: "Main counter",
      kind: "CHARGES",
      admission: null,
    });
    expect(after).toMatchObject({ id: visit.id, status: "WAITING", version: 1, fee: { status: "PAID", amountPaise: w.cashPaise, receiptId: receipt.id } });
    expect(after.token).toEqual({ no: expect.any(Number), issuedAt: expect.any(String) });
    expect(await rows("SELECT a.amount_paise::int AS amount FROM receipt_allocation a WHERE a.receipt_id = $1", [receipt.id])).toEqual([{ amount: w.cashPaise }]);
    // Front office now sees the visit PAID, still without an amount.
    expect((await w.frontOffice.browser.get(`/api/v1/opd/visits/${visit.id}`)).body.visit.fee).toEqual({ status: "PAID", receiptId: receipt.id });
  });

  it("the amount is the server's: a different expectedAmountPaise is 409 amount_changed with the amount due, and nothing is written", async () => {
    const c = await cashierWithSession();
    const visit = await dueVisit();
    for (const expected of [w.cashPaise - 1, w.cashPaise + 1, 1, 0]) {
      const res = await pay(c.browser, visit.id, cash(expected));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: "amount_changed", amountPaise: w.cashPaise });
    }
    expect(await rows("SELECT 1 FROM receipt WHERE encounter_id = $1", [visit.id])).toEqual([]);
    expect((await rows("SELECT status::text FROM encounter WHERE id = $1", [visit.id]))[0].status).toBe("REGISTERED");
    for (const body of [{ mode: "CASH" }, { mode: "CASH", expectedAmountPaise: -1 }, { mode: "CASH", expectedAmountPaise: 1.5 }, { mode: "CASH", amountPaise: 1, expectedAmountPaise: 1 }]) {
      expect((await pay(c.browser, visit.id, body)).status).toBe(422);
    }
  });

  it("card and UPI need a reference, cash takes none (422)", async () => {
    const c = await cashierWithSession();
    const visit = await dueVisit();
    for (const body of [{ mode: "CARD", expectedAmountPaise: w.cashPaise }, { mode: "UPI", reference: "  ", expectedAmountPaise: w.cashPaise }, { mode: "CASH", reference: "X1", expectedAmountPaise: w.cashPaise }]) {
      expect((await pay(c.browser, visit.id, body)).status, body.mode).toBe(422);
    }
  });

  it("a paid visit is 409 already_paid with its receipt; a repeat of the same key replays the payment", async () => {
    const c = await cashierWithSession();
    const visit = await dueVisit();
    const key = randomUUID();
    const first = await pay(c.browser, visit.id, cash(), key);
    const replay = await pay(c.browser, visit.id, cash(), key);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.receipt).toEqual(first.body.receipt);
    const again = await pay(c.browser, visit.id, cash());
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "already_paid", receiptId: first.body.receipt.id });
    const other = await dueVisit();
    const reused = await pay(c.browser, other.id, cash(), key);
    expect(reused.status).toBe(422);
    expect(reused.body.code).toBe("idempotency_key_reused");
    expect(await rows("SELECT count(*)::int AS n FROM receipt WHERE encounter_id = ANY($1::uuid[])", [[visit.id, other.id]])).toEqual([{ n: 1 }]);
  });

  it("a visit with no fee due is 409 invalid_state: a panel visit, a cancelled one; one of an earlier day is 409 visit_day_ended", async () => {
    const c = await cashierWithSession();
    const panel = await dueVisit({ payer: { kind: "PANEL", priceListId: w.panel.id, reference: "P2" } });
    expect((await pay(c.browser, panel.id, cash())).body).toMatchObject({ code: "invalid_state", status: "WAITING" });
    const cancelled = await dueVisit();
    await w.frontOffice.browser.post(`/api/v1/opd/visits/${cancelled.id}/cancel`, { reason: "Left", version: 0 });
    expect((await pay(c.browser, cancelled.id, cash())).body).toMatchObject({ code: "invalid_state", status: "CANCELLED" });
    const old = await dueVisit();
    ctx.clock.advance(24 * 3600 * 1000);
    try {
      const tomorrow = await cashierWithSession(); // logged in on the next day (yesterday's login has expired)
      const res = await pay(tomorrow.browser, old.id, cash());
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: "visit_day_ended", status: "REGISTERED" });
    } finally {
      ctx.clock.advance(-24 * 3600 * 1000);
    }
  });

  it("a session of an earlier day takes no payment (409 session_stale with its id and date); it is still current, and it closes", async () => {
    const c = await loginAs(ctx, { roles: ["cashier"] });
    const yesterday = addDays(today(), -1);
    // Left open overnight: written as the cashier, dated yesterday (the API opens sessions only on the day).
    const { id: sessionId } = await withTx(ctx.prisma, { userId: c.user.id }, (tx) =>
      tx.cashierSession.create({
        data: { cashierUserId: c.user.id, counterName: "Counter 5", businessDate: toDbDate(yesterday), openingFloatPaise: 0n },
        select: { id: true },
      }),
    );
    const current = await c.browser.get("/api/v1/billing/cashier-sessions/current");
    expect(current.body.session).toMatchObject({ id: sessionId, status: "OPEN", businessDate: yesterday });
    const visit = await dueVisit();
    const res = await pay(c.browser, visit.id, cash());
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "session_stale", sessionId, businessDate: yesterday });
    expect(await rows("SELECT 1 FROM receipt WHERE encounter_id = $1", [visit.id])).toEqual([]);
    expect(await rows("SELECT status::text FROM encounter WHERE id = $1", [visit.id])).toEqual([{ status: "REGISTERED" }]);
    // Today's session waits for it to close; closing works on a later day; then the payment goes through.
    expect((await openSession(c.browser)).body).toMatchObject({ code: "session_open", sessionId });
    const closed = await c.browser.post(`/api/v1/billing/cashier-sessions/${sessionId}/close`, { countedCashPaise: 0, version: 0 });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect((await openSession(c.browser)).body.session.businessDate).toBe(today());
    expect((await pay(c.browser, visit.id, cash())).status).toBe(201);
  });

  it("without an open session: 409 no_open_session; a guessed visit is 404; front office, the doctor and billing get 403", async () => {
    const c = await loginAs(ctx, { roles: ["cashier"] });
    const visit = await dueVisit();
    expect((await pay(c.browser, visit.id, cash())).body.code).toBe("no_open_session");
    const s = await cashierWithSession();
    expect((await pay(s.browser, randomUUID(), cash())).status).toBe(404);
    for (const browser of [w.frontOffice.browser, w.doctor.browser, w.billing.browser]) {
      expect((await pay(browser, visit.id, cash())).status).toBe(403);
    }
    expect(await rows("SELECT 1 FROM receipt WHERE encounter_id = $1", [visit.id])).toEqual([]);
  });
});

describe("GET /billing/receipts/:id", () => {
  it("any cashier can reprint a receipt (logged as opened); front office gets 403; a guessed id 404", async () => {
    const c = await cashierWithSession();
    const visit = await dueVisit();
    const paid = (await pay(c.browser, visit.id, cash())).body.receipt;
    const other = await loginAs(ctx, { roles: ["cashier"] });
    const res = await other.browser.get(`/api/v1/billing/receipts/${paid.id}`);
    expect(res.status).toBe(200);
    expect(res.body.receipt).toEqual(paid);
    expect(await rows("SELECT user_id::text FROM audit_event WHERE table_name = 'receipt' AND row_id = $1 AND action = 'ACCESS'", [paid.id])).toEqual([
      { user_id: other.user.id },
    ]);
    expect((await w.frontOffice.browser.get(`/api/v1/billing/receipts/${paid.id}`)).status).toBe(403);
    expect((await other.browser.get(`/api/v1/billing/receipts/${randomUUID()}`)).status).toBe(404);
  });
});
