// Day close through the API and the database's own rules (spec slice 10b, M10 and M12): the billing head closes an
// earlier business date once every session of it is closed; its totals by mode (receipts and paid refunds), expected and
// counted cash, card and UPI settlement, a reason for any difference; the frozen row; nothing dated a closed day; the
// accounts CSV.
//
// The database stamps every receipt with its own clock and writes one only in a session of today, so a day with takings
// is made the way an old one would be: the takings are made today through the API, and the owner (guards off, in one
// transaction) moves the cashier's session to the earlier date. Synthetic data only.
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { approvedTariffs, createService, createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { consultVisit, createPatient, opdWorld, openSession, pay, postVisit, visitBody } from "#test/opd-fixtures.js";

const BILLING = "/api/v1/billing";
const OPD = "/api/v1/opd";
const APPROVALS = "/api/v1/approvals";

let ctx;
let w;
let head;
let app;
let urine;
let today;
let nextDay = 40; // a distinct earlier date per scenario: a closed day stays closed
const key = () => ({ "Idempotency-Key": randomUUID() });
const earlierDate = () => addDays(today, -nextDay++);

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
  head = await loginAs(ctx, { roles: ["billing_head"] });
  today = hospitalDate(ctx.clock.now());
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  urine = await createService(ctx.prisma, { category: "INVESTIGATION", name: "Urine routine", departmentId: w.department.id });
  await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: urine.code, amountPaise: 20_000 }]);
  expect((await openSession(w.cashier.browser)).status).toBe(201);
});

afterAll(async () => {
  await app.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

// ---- Helpers

/** Runs fn(client) as the owner in one transaction as the system user. */
async function ownerTx(fn) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}
/** The statement with one trigger off, inside the caller's transaction (the DDL rolls back with it on a failure). */
async function withGuardOff(c, table, triggers, sql, params = []) {
  const names = [triggers].flat();
  for (const t of names) await c.query(`ALTER TABLE ${table} DISABLE TRIGGER ${t}`);
  await c.query(sql, params);
  for (const t of names) await c.query(`ALTER TABLE ${table} ENABLE TRIGGER ${t}`);
}
const moveSession = (sessionId, date) => ownerTx((c) => withGuardOff(c, "cashier_session", "cashier_session_guard", "UPDATE cashier_session SET business_date = $1 WHERE id = $2", [date, sessionId]));

/** fn(client) as his_app in a transaction as `userId`: { code, message } of the error, or null. */
async function appError(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    await app.query("COMMIT");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return { code: e.code, message: e.message };
  }
}

const dueVisit = async () => {
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w));
  expect(res.status).toBe(201);
  return { visit: res.body.visit, patient };
};
const itemCharge = async (itemId) => (await ownerExec("SELECT id::text AS id FROM charge WHERE source_type = 'OPD_ORDER_ITEM' AND source_id = $1 AND entry_type = 'CHARGE'", [itemId])).rows[0].id;
const hashOf = async (id) => (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (id) => head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });

/**
 * A cashier whose session took money today: a cash fee (50,000), a card fee (50,000, slip SLIP-1) and, with `refund`, a
 * paid test (20,000 cash) whose refund was approved and paid back in cash. Float 100,000, so the expected cash is 150,000
 * (170,000 with no refund). Not yet moved or closed. { cashier, sessionId, patients: [names] }
 */
async function takings({ refund = false } = {}) {
  const cashier = await loginAs(ctx, { roles: ["cashier"] });
  expect((await openSession(cashier.browser)).status).toBe(201);
  const a = await dueVisit();
  expect((await pay(cashier.browser, a.visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise })).status).toBe(201);
  const b = await dueVisit();
  const card = await pay(cashier.browser, b.visit.id, { mode: "CARD", reference: "SLIP-1", expectedAmountPaise: w.cashPaise });
  expect(card.status, JSON.stringify(card.body)).toBe(201);
  const names = [a.patient.fullName, b.patient.fullName];
  if (refund) {
    const { visit, patient } = await consultVisit(ctx, w);
    names.push(patient.fullName);
    const placed = await w.doctor.browser.post(`${OPD}/visits/${visit.id}/orders`, { items: [{ serviceId: urine.id, priority: "ROUTINE" }] }, key());
    expect(placed.status).toBe(201);
    const item = placed.body.items[0];
    expect((await cashier.browser.post(`${OPD}/visits/${visit.id}/order-payment`, { orderItemIds: [item.id], mode: "CASH", expectedAmountPaise: 20_000 }, key())).status).toBe(201);
    const proposed = await w.billing.browser.post(`${BILLING}/refunds`, { chargeId: await itemCharge(item.id), reasonCode: "TEST_NOT_DONE", note: null }, key());
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    expect((await approve(proposed.body.approvalRequest.id)).status).toBe(200);
    const paid = await cashier.browser.post(`${BILLING}/refunds/${proposed.body.refund.id}/pay`, { version: 1, mode: "CASH", reference: null }, key());
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
  }
  const session = (await cashier.browser.get(`${BILLING}/cashier-sessions/current`)).body.session;
  return { cashier, sessionId: session.id, expectedCashPaise: session.expectedCashPaise, names };
}

/** takings, moved to `date`, and the session closed counting `counted` (default: what it expected). */
async function endedDay(date, { refund = false, counted, reason = null } = {}) {
  const t = await takings({ refund });
  await moveSession(t.sessionId, date);
  const session = (await t.cashier.browser.get(`${BILLING}/cashier-sessions/current`)).body.session;
  const closed = await t.cashier.browser.post(`${BILLING}/cashier-sessions/${t.sessionId}/close`, {
    countedCashPaise: counted ?? t.expectedCashPaise,
    differenceReason: reason,
    version: session.version,
  });
  expect(closed.status, JSON.stringify(closed.body)).toBe(200);
  return t;
}

const closeBody = (businessDate, over = {}) => ({ businessDate, cardSettledPaise: 50_000, upiSettledPaise: 0, reason: null, ...over });
const closeDay = (body, who = head, k = key()) => who.browser.post(`${BILLING}/day-closes`, body, k);
const preview = (date, who = head) => who.browser.get(`${BILLING}/day-closes/preview/${date}`);

// ---- Preview

describe("GET /billing/day-closes/preview/:date", () => {
  it("shows an earlier day: its sessions, receipts and paid refunds by mode, expected and counted cash, and that it can be closed", async () => {
    const date = earlierDate();
    await endedDay(date, { refund: true });
    const res = await preview(date);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ businessDate: date, closed: false, closable: true, blockedBy: null, openSessions: 0, dayClose: null });
    expect(res.body.sessions).toHaveLength(1);
    expect(res.body.sessions[0]).toMatchObject({ status: "CLOSED", openingFloatPaise: 100_000, expectedCashPaise: 150_000, countedCashPaise: 150_000, differenceReason: null });
    expect(res.body.sessions[0].cashierName).toEqual(expect.any(String));
    expect(res.body.totals).toMatchObject({
      receipts: [
        { mode: "CASH", count: 2, amountPaise: 70_000 },
        { mode: "CARD", count: 1, amountPaise: 50_000 },
        { mode: "UPI", count: 0, amountPaise: 0 },
      ],
      refunds: [
        { mode: "CASH", count: 1, amountPaise: 20_000 },
        { mode: "CARD", count: 0, amountPaise: 0 },
        { mode: "UPI", count: 0, amountPaise: 0 },
      ],
      receiptCount: 3,
      refundCount: 1,
      receiptsPaise: 120_000,
      refundsPaise: 20_000,
      netPaise: 100_000,
      expectedCashPaise: 150_000,
      countedCashPaise: 150_000,
      cash: { receivedPaise: 70_000, refundedPaise: 20_000, netPaise: 50_000 },
      card: { receivedPaise: 50_000, refundedPaise: 0, netPaise: 50_000 },
    });
  });

  it("a day with nothing in it is closable with zero totals; today and a later day are not (TODAY_OR_FUTURE)", async () => {
    const empty = await preview(earlierDate());
    expect(empty.body).toMatchObject({ closable: true, openSessions: 0, sessions: [], totals: { receiptCount: 0, receiptsPaise: 0, netPaise: 0, expectedCashPaise: 0 } });
    for (const date of [today, addDays(today, 1)]) {
      const res = await preview(date);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ closable: false, blockedBy: "TODAY_OR_FUTURE", closed: false });
    }
  });

  it("a session of the day still open blocks it (OPEN_SESSIONS), and its counted and expected cash are not summed yet", async () => {
    const date = earlierDate();
    const t = await takings();
    await moveSession(t.sessionId, date);
    const res = await preview(date);
    expect(res.body).toMatchObject({ closable: false, blockedBy: "OPEN_SESSIONS", openSessions: 1 });
    expect(res.body.sessions[0]).toMatchObject({ status: "OPEN", expectedCashPaise: null, countedCashPaise: null });
    expect(res.body.totals).toMatchObject({ receiptCount: 2, expectedCashPaise: 0, countedCashPaise: 0 });
    // The cashier closes it (an earlier day's session may always be closed), and the day opens up.
    const session = (await t.cashier.browser.get(`${BILLING}/cashier-sessions/current`)).body.session;
    expect((await t.cashier.browser.post(`${BILLING}/cashier-sessions/${t.sessionId}/close`, { countedCashPaise: 150_000, differenceReason: null, version: session.version })).status).toBe(200);
    expect((await preview(date)).body).toMatchObject({ closable: true, blockedBy: null });
  });

  it("is for the billing head only, and a date must be YYYY-MM-DD", async () => {
    expect((await preview(earlierDate(), w.billing)).status).toBe(403);
    expect((await preview(earlierDate(), w.cashier)).status).toBe(403);
    expect((await head.browser.get(`${BILLING}/day-closes/preview/2026-02-30`)).status).toBe(422);
    expect((await head.browser.get(`${BILLING}/day-closes/preview/tomorrow`)).status).toBe(422);
  });
});

// ---- Close

describe("POST /billing/day-closes", () => {
  it("closes a day: the totals it showed, no difference, a replay of the same key, and the day then reads as closed", async () => {
    const date = earlierDate();
    await endedDay(date, { refund: true });
    const k = key();
    const res = await closeDay(closeBody(date), head, k);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.dayClose).toMatchObject({
      businessDate: date,
      closedBy: { displayName: expect.any(String) },
      sessionCount: 1,
      settled: { cardPaise: 50_000, upiPaise: 0 },
      differences: { cashPaise: 0, cardPaise: 0, upiPaise: 0 },
      reason: null,
      totals: { receiptCount: 3, refundCount: 1, receiptsPaise: 120_000, refundsPaise: 20_000, expectedCashPaise: 150_000, countedCashPaise: 150_000 },
    });
    expect(res.body.dayClose.totals.cash).toEqual({ receivedPaise: 70_000, refundedPaise: 20_000, netPaise: 50_000 });
    const replay = await closeDay(closeBody(date), head, k);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.dayClose.id).toBe(res.body.dayClose.id);
    const again = await closeDay(closeBody(date));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: PROBLEM.DAY_CLOSED, businessDate: date });
    const shown = await preview(date);
    expect(shown.body).toMatchObject({ closed: true, closable: false, blockedBy: null });
    expect(shown.body.dayClose.id).toBe(res.body.dayClose.id);
    expect(shown.body.totals.receipts[0]).toEqual({ mode: "CASH", count: 2, amountPaise: 70_000 });
  });

  it("a difference needs a reason (3 to 500 characters); with it, the differences are signed and stored; a reason with no difference is dropped", async () => {
    const date = earlierDate();
    await endedDay(date, { refund: true, counted: 149_000, reason: "A note was torn" });
    const noReason = await closeDay(closeBody(date, { cardSettledPaise: 51_000 }));
    expect(noReason.status).toBe(422);
    expect(noReason.body.errors?.map((e) => e.field) ?? noReason.body.fields).toEqual(expect.arrayContaining(["reason"]));
    expect((await closeDay(closeBody(date, { cardSettledPaise: 51_000, reason: "ab" }))).status).toBe(422);
    expect((await closeDay(closeBody(date, { cardSettledPaise: 51_000, reason: "x".repeat(501) }))).status).toBe(422);
    const res = await closeDay(closeBody(date, { cardSettledPaise: 51_000, upiSettledPaise: 700, reason: "  Terminal   batch two settled late " }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.dayClose).toMatchObject({ differences: { cashPaise: -1_000, cardPaise: 1_000, upiPaise: 700 }, reason: "Terminal batch two settled late" });

    const date2 = earlierDate();
    await endedDay(date2);
    const dropped = await closeDay(closeBody(date2, { reason: "Nothing differs" }));
    expect(dropped.status, JSON.stringify(dropped.body)).toBe(201);
    expect(dropped.body.dayClose).toMatchObject({ reason: null, differences: { cashPaise: 0, cardPaise: 0, upiPaise: 0 } });
  });

  it("refuses today, a later day (409 day_not_closable) and a day with an open session (with its count), and nothing is written", async () => {
    for (const date of [today, addDays(today, 1)]) {
      const res = await closeDay(closeBody(date));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: PROBLEM.DAY_NOT_CLOSABLE, businessDate: date, blockedBy: "TODAY_OR_FUTURE" });
    }
    const date = earlierDate();
    const t = await takings();
    await moveSession(t.sessionId, date);
    const open = await closeDay(closeBody(date));
    expect(open.status).toBe(409);
    expect(open.body).toMatchObject({ code: PROBLEM.DAY_NOT_CLOSABLE, openSessions: 1, blockedBy: "OPEN_SESSIONS" });
    expect((await ownerExec("SELECT count(*)::int AS n FROM billing_day_close WHERE business_date = $1", [date])).rows[0].n).toBe(0);
    const session = (await t.cashier.browser.get(`${BILLING}/cashier-sessions/current`)).body.session;
    await t.cashier.browser.post(`${BILLING}/cashier-sessions/${t.sessionId}/close`, { countedCashPaise: 150_000, differenceReason: null, version: session.version });
  });

  it("validates the body: strict, whole paise, real dates; needs an Idempotency-Key; the billing head only", async () => {
    const date = earlierDate();
    expect((await closeDay({ ...closeBody(date), extra: 1 })).status).toBe(422);
    expect((await closeDay(closeBody(date, { cardSettledPaise: 10.5 }))).status).toBe(422);
    expect((await closeDay(closeBody(date, { cardSettledPaise: -1 }))).status).toBe(422);
    expect((await closeDay(closeBody("2026-13-01"))).status).toBe(422);
    expect((await head.browser.post(`${BILLING}/day-closes`, closeBody(date))).status).toBe(400);
    expect((await closeDay(closeBody(date), w.billing)).status).toBe(403);
    expect((await closeDay(closeBody(date), w.cashier)).status).toBe(403);
  });
});

describe("GET /billing/day-closes", () => {
  it("lists closed days newest date first, with their totals", async () => {
    const [older, newer] = [earlierDate(), earlierDate()].sort();
    await endedDay(older);
    await endedDay(newer);
    expect((await closeDay(closeBody(older))).status).toBe(201);
    expect((await closeDay(closeBody(newer))).status).toBe(201);
    const res = await head.browser.get(`${BILLING}/day-closes`);
    expect(res.status).toBe(200);
    const dates = res.body.dayCloses.map((d) => d.businessDate);
    expect(dates.indexOf(newer)).toBeLessThan(dates.indexOf(older));
    expect(dates).toEqual([...dates].sort().reverse());
    expect(res.body.dayCloses.find((d) => d.businessDate === newer).totals.receiptCount).toBe(2);
    expect((await head.browser.get(`${BILLING}/day-closes?cursor=not-ours`)).status).toBe(422);
    expect((await w.billing.browser.get(`${BILLING}/day-closes`)).status).toBe(403);
  });

  it("pages: the cursor of the last day gives only older ones", async () => {
    const first = await head.browser.get(`${BILLING}/day-closes`);
    expect(first.body.nextCursor === null || typeof first.body.nextCursor === "string").toBe(true);
    // Fewer than a page in this database: build the cursor the way the server does, from a known date.
    const before = addDays(today, -41);
    const next = await head.browser.get(`${BILLING}/day-closes?cursor=${Buffer.from(`d|${before}`).toString("base64url")}`);
    expect(next.status).toBe(200);
    expect(next.body.dayCloses.every((d) => d.businessDate < before)).toBe(true);
  });
});

// ---- Export

describe("GET /billing/day-closes/:date/export", () => {
  // A reference or a counter name that looks like a formula cannot get this far (the CHECKs refuse one that does not start
  // with a letter or digit); the CSV escapes such a cell anyway, and the unit test of day-close.policy.js tries it.
  it("is a CSV attachment of the closed day's receipts then refunds, with no patient name; the head's access is logged", async () => {
    const date = earlierDate();
    const t = await endedDay(date, { refund: true });
    expect((await head.browser.get(`${BILLING}/day-closes/${date}/export`)).status).toBe(404); // not closed yet
    const closed = await closeDay(closeBody(date));
    expect(closed.status).toBe(201);
    const res = await head.browser.get(`${BILLING}/day-closes/${date}/export`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/csv/);
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="day-close-${date}.csv"`);
    expect(res.headers["cache-control"]).toBe("no-store");
    const text = res.text ?? res.body;
    const lines = String(text).split("\r\n");
    expect(lines[0]).toBe("type,number,business_date,time_ist,counter,mode,reference,amount_rs,receipt_no,reason,kind");
    const data = lines.slice(1, -1).map((l) => l.split(","));
    expect(data.filter((r) => r[0] === "RECEIPT")).toHaveLength(3);
    expect(data.filter((r) => r[0] === "REFUND")).toHaveLength(1);
    expect(lines.slice(1, -1).findIndex((l) => l.startsWith("REFUND"))).toBeGreaterThan(lines.slice(1, -1).map((l) => l.startsWith("RECEIPT")).lastIndexOf(true));
    expect(data.find((r) => r[5] === "CARD")).toEqual(expect.arrayContaining(["SLIP-1", "500.00"]));
    const refund = data.find((r) => r[0] === "REFUND");
    expect(refund[0]).toBe("REFUND");
    expect(refund[1]).toMatch(/^RF-\d{4}-\d{6}$/);
    expect(refund[7]).toBe("200.00");
    expect(refund[8]).toMatch(/^RC-\d{4}-\d{6}$/);
    expect(refund[9]).toBe("Test will not be done");
    for (const name of t.names) expect(String(text)).not.toContain(name);
    const dayId = closed.body.dayClose.id;
    expect((await ownerExec("SELECT 1 FROM audit_event WHERE table_name = 'billing_day_close' AND row_id = $1 AND action = 'ACCESS'", [dayId])).rows).toHaveLength(1);
    expect((await w.billing.browser.get(`${BILLING}/day-closes/${date}/export`)).status).toBe(403);
    expect((await head.browser.get(`${BILLING}/day-closes/nope/export`)).status).toBe(422);
  });
});

// ---- The IST midnight boundary

describe("the IST day boundary", () => {
  it("hospital_date reads 18:29:59 UTC as the day before 18:30:00 UTC", async () => {
    const { rows } = await (await ownerClient()).query(
      "SELECT hospital_date('2026-12-15T18:29:59Z')::text AS before, hospital_date('2026-12-15T18:30:00Z')::text AS after, hospital_date('2026-12-15T18:29:59.999999Z')::text AS last",
    );
    expect(rows[0]).toEqual({ before: "2026-12-15", after: "2026-12-16", last: "2026-12-15" });
  });

  it("a day's takings are those of its sessions, whatever the UTC date of the receipt; the file shows the hospital clock time at the boundary", async () => {
    const date = earlierDate();
    const t = await endedDay(date);
    // The session's cash receipt at 23:59:59 IST of the date and its card receipt at 00:00:00 IST of the next day.
    const [cashAt, cardAt] = [`${addDays(date, 0)}T18:29:59Z`, `${date}T18:30:00Z`];
    await ownerTx(async (c) => {
      await withGuardOff(c, "receipt", ["receipt_guard", "his_stamp"], "UPDATE receipt SET created_at = $1 WHERE cashier_session_id = $2 AND mode = 'CASH'", [cashAt, t.sessionId]);
      await withGuardOff(c, "receipt", ["receipt_guard", "his_stamp"], "UPDATE receipt SET created_at = $1 WHERE cashier_session_id = $2 AND mode = 'CARD'", [cardAt, t.sessionId]);
    });
    expect((await preview(date)).body.totals).toMatchObject({ receiptCount: 2, receiptsPaise: 100_000 });
    expect((await preview(addDays(date, 1))).body.sessions.map((x) => x.id)).not.toContain(t.sessionId);
    expect((await closeDay(closeBody(date))).status).toBe(201);
    const lines = String((await head.browser.get(`${BILLING}/day-closes/${date}/export`)).text).split("\r\n");
    expect(lines.find((l) => l.includes(",CASH,"))).toContain(`,${date},23:59:59,`);
    expect(lines.find((l) => l.includes(",CARD,"))).toContain(`,${date},00:00:00,`);
  });
});

// ---- The rules in SQL

describe("billing_day_close: what the database allows (HIS12)", () => {
  const cols = (date, over = {}) => ({
    business_date: date,
    session_count: 0,
    receipt_count: 0,
    refund_count: 0,
    receipt_cash_paise: 0,
    receipt_card_paise: 0,
    receipt_upi_paise: 0,
    refund_cash_paise: 0,
    refund_card_paise: 0,
    refund_upi_paise: 0,
    expected_cash_paise: 0,
    counted_cash_paise: 0,
    card_settled_paise: 0,
    upi_settled_paise: 0,
    cash_diff_paise: 0,
    card_diff_paise: 0,
    upi_diff_paise: 0,
    reason: null,
    ...over,
  });
  const insert = (c) => [`INSERT INTO billing_day_close (${Object.keys(c).join(", ")}) VALUES (${Object.keys(c).map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(c)];
  const insertAs = (userId, c) => appError(userId, (db) => db.query(...insert(c)));
  const headId = () => head.user.id;

  it("accepts an empty earlier day, stamped with the closer and the database's clock", async () => {
    const date = earlierDate();
    expect(await insertAs(headId(), cols(date))).toBeNull();
    const row = (await ownerExec("SELECT created_by_id::text AS by, closed_at > now() - interval '1 minute' AS fresh FROM billing_day_close WHERE business_date = $1", [date])).rows[0];
    expect(row).toEqual({ by: headId(), fresh: true });
  });

  it("refuses today and a later day, a day with an open session, totals that are not the database's, wrong differences and a missing or surplus reason", async () => {
    expect((await insertAs(headId(), cols(today)))?.code).toBe("HIS12");
    expect((await insertAs(headId(), cols(addDays(today, 1))))?.code).toBe("HIS12");
    const date = earlierDate();
    const t = await takings();
    await moveSession(t.sessionId, date);
    expect((await insertAs(headId(), cols(date)))?.message).toMatch(/open cashier session/);
    const session = (await t.cashier.browser.get(`${BILLING}/cashier-sessions/current`)).body.session;
    await t.cashier.browser.post(`${BILLING}/cashier-sessions/${t.sessionId}/close`, { countedCashPaise: 150_000, differenceReason: null, version: session.version });
    expect((await insertAs(headId(), cols(date)))?.code).toBe("HIS12"); // totals zero, but the day took money
    const right = cols(date, {
      session_count: 1,
      receipt_count: 2,
      receipt_cash_paise: 50_000,
      receipt_card_paise: 50_000,
      expected_cash_paise: 150_000,
      counted_cash_paise: 150_000,
      card_settled_paise: 50_000,
    });
    expect((await insertAs(headId(), { ...right, cash_diff_paise: 5 }))?.code).toBe("HIS12");
    expect((await insertAs(headId(), { ...right, card_settled_paise: 40_000, card_diff_paise: -10_000 }))?.code).toBe("23514"); // a difference with no reason (CHECK)
    expect((await insertAs(headId(), { ...right, reason: "Because" }))?.code).toBe("23514"); // a reason with no difference
    expect((await insertAs(headId(), { ...right, card_settled_paise: 40_000, card_diff_paise: -10_000, reason: "ab" }))?.code).toBe("23514");
    expect(await insertAs(headId(), { ...right, card_settled_paise: 40_000, card_diff_paise: -10_000, reason: "Slip lost" })).toBeNull();
  });

  it("one row per date, and a row never changes: no UPDATE and no DELETE for the app, and the guard refuses an update anyway", async () => {
    const date = earlierDate();
    expect(await insertAs(headId(), cols(date))).toBeNull();
    expect((await insertAs(headId(), cols(date)))?.code).toBe("23505");
    expect((await appError(headId(), (db) => db.query("UPDATE billing_day_close SET reason = 'x' WHERE business_date = $1", [date])))?.code).toBe("42501");
    expect((await appError(headId(), (db) => db.query("DELETE FROM billing_day_close WHERE business_date = $1", [date])))?.code).toBe("42501");
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await expect(owner.query("UPDATE billing_day_close SET session_count = 9 WHERE business_date = $1", [date])).rejects.toMatchObject({ code: "HIS12" });
    } finally {
      await owner.query("ROLLBACK");
      await owner.end();
    }
  });

  it("once a day is closed, no session opens on it, no receipt is written in a session of it and no refund is paid in one", async () => {
    const date = earlierDate();
    const t = await endedDay(date, { refund: false });
    // A refund waiting to be paid, and a cashier with a session of today to try it in.
    const paidTest = await consultVisit(ctx, w);
    const placed = await w.doctor.browser.post(`${OPD}/visits/${paidTest.visit.id}/orders`, { items: [{ serviceId: urine.id, priority: "ROUTINE" }] }, key());
    const item = placed.body.items[0];
    expect((await w.cashier.browser.post(`${OPD}/visits/${paidTest.visit.id}/order-payment`, { orderItemIds: [item.id], mode: "CASH", expectedAmountPaise: 20_000 }, key())).status).toBe(201);
    const proposed = await w.billing.browser.post(`${BILLING}/refunds`, { chargeId: await itemCharge(item.id), reasonCode: "TEST_NOT_DONE", note: null }, key());
    expect((await approve(proposed.body.approvalRequest.id)).status).toBe(200);
    expect((await closeDay(closeBody(date))).status).toBe(201);

    const cashierId = t.cashier.user.id;
    const session = await appError(cashierId, (db) =>
      db.query("INSERT INTO cashier_session (cashier_user_id, counter_name, business_date, opening_float_paise) VALUES ($1, 'Counter 9', $2, 0)", [cashierId, date]),
    );
    expect(session).toMatchObject({ code: "HIS12", message: expect.stringMatching(/business day is closed/) });
    const receipt = await appError(cashierId, (db) =>
      db.query(
        `INSERT INTO receipt (receipt_no, cashier_session_id, patient_id, encounter_id, amount_paise, mode)
         SELECT 'RC-9999-000001', $1, e.patient_id, e.id, 1, 'CASH' FROM encounter e LIMIT 1`,
        [t.sessionId],
      ),
    );
    expect(receipt).toMatchObject({ code: "HIS12", message: expect.stringMatching(/business day is closed/) });
    const refundId = proposed.body.refund.id;
    const payerId = w.cashier.user.id;
    const refund = await appError(payerId, (db) =>
      db.query(
        "UPDATE billing_refund SET status = 'PAID', version = version + 1, refund_no = 'RF-9999-000001', cashier_session_id = $1, mode = 'CASH', paid_at = now() WHERE id = $2",
        [t.sessionId, refundId],
      ),
    );
    expect(refund).toMatchObject({ code: "HIS12", message: expect.stringMatching(/business day is closed/) });
  });
});
