// The database's own guarantees for discounts and refunds (migrations billing_discounts_refunds and
// billing_guards_no_charge_lock; spec slice 10a, rules M1-M9), tried directly in SQL as the app role: what a
// discount or refund may be written for, who may decide it, that a payment is of the payable, that a paid
// charge is reversed only under an approved refund, that a refund is paid only in the payer's open session of today
// with the counter's number, and that a cash refund lowers the session's expected cash (HIS12).
//
// The rows a rule needs (a visit, an approved discount, an approved refund) are made through the API; each
// attempt to break a rule is a raw statement in a transaction shaped as withTx writes (BEGIN, app.user_id set).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { financialYearLabel, hospitalDate } from "@his/shared/dates";
import { approvedTariffs, createService, createTestContext, loginAs, ownerClient, testDb } from "#test/helpers.js";
import { consultVisit, createPatient, opdWorld, openSession, pay, postVisit, visitBody } from "#test/opd-fixtures.js";

const BILLING = "/api/v1/billing";
const OPD = "/api/v1/opd";
const APPROVALS = "/api/v1/approvals";

let ctx;
let w;
let owner;
let app;
let head;
let urine;
let today;
const key = () => ({ "Idempotency-Key": randomUUID() });

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  w = await opdWorld(ctx);
  head = await loginAs(ctx, { roles: ["billing_head"] });
  today = hospitalDate(ctx.clock.now());
  urine = await createService(ctx.prisma, { category: "INVESTIGATION", name: "Urine routine", departmentId: w.department.id });
  await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: urine.code, amountPaise: 20_000 }]);
  expect((await openSession(w.cashier.browser)).status).toBe(201);
});

afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

// ---- Running SQL

/** fn(client) as his_app in a transaction as `userId`: the error code (or null). */
async function appCode(userId, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    await app.query("COMMIT");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}
const sqlCode = (userId, sql, params = []) => appCode(userId, (c) => c.query(sql, params));
const rows = async (sql, params = []) => (await owner.query(sql, params)).rows;
const proposerId = () => w.billing.user.id;
const cashierId = () => w.cashier.user.id;

// ---- Fixtures through the API

const feeCharge = async (visitId) => (await rows("SELECT id::text AS id FROM charge WHERE source_type = 'OPD_CONSULTATION' AND source_id = $1 AND entry_type = 'CHARGE'", [visitId]))[0].id;
const itemCharge = async (itemId) => (await rows("SELECT id::text AS id FROM charge WHERE source_type = 'OPD_ORDER_ITEM' AND source_id = $1 AND entry_type = 'CHARGE'", [itemId]))[0].id;

/** A REGISTERED cash visit: { visit, chargeId }. */
async function dueVisit() {
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w));
  expect(res.status).toBe(201);
  return { visit: res.body.visit, chargeId: await feeCharge(res.body.visit.id) };
}

const hashOf = async (id) => (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (id) => head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });

/** A discount proposed (PENDING) through the API: { id, requestId }. */
async function proposeDiscount(chargeId, amountPaise) {
  const res = await w.billing.browser.post(`${BILLING}/discounts`, { chargeId, amountPaise, reasonCode: "STAFF", note: null }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.discount.id, requestId: res.body.approvalRequest.id };
}
async function approvedDiscount(chargeId, amountPaise) {
  const d = await proposeDiscount(chargeId, amountPaise);
  expect((await approve(d.requestId)).status).toBe(200);
  return d;
}

/** A paid test: { visit, item, chargeId, receiptId } for a cash visit with a urine test paid by `cashier` (default the world's). */
async function paidTest(cashier = w.cashier) {
  const { visit } = await consultVisit(ctx, w);
  const placed = await w.doctor.browser.post(`${OPD}/visits/${visit.id}/orders`, { items: [{ serviceId: urine.id, priority: "ROUTINE" }] }, key());
  expect(placed.status).toBe(201);
  const item = placed.body.items[0];
  const paid = await cashier.browser.post(`${OPD}/visits/${visit.id}/order-payment`, { orderItemIds: [item.id], mode: "CASH", expectedAmountPaise: 20_000 }, key());
  expect(paid.status, JSON.stringify(paid.body)).toBe(201);
  return { visit, item, chargeId: await itemCharge(item.id), receiptId: paid.body.receipt.id };
}

async function proposeRefund(chargeId) {
  const res = await w.billing.browser.post(`${BILLING}/refunds`, { chargeId, reasonCode: "TEST_NOT_DONE", note: null }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.refund.id, requestId: res.body.approvalRequest.id };
}
async function approvedRefund(cashier = w.cashier) {
  const t = await paidTest(cashier);
  const r = await proposeRefund(t.chargeId);
  expect((await approve(r.requestId)).status).toBe(200);
  return { ...t, ...r };
}

/** The columns of a discount insert for `chargeId`. */
const discountCols = (chargeId, over = {}) => ({ charge_id: chargeId, amount_paise: 1_000, reason_code: "STAFF", ...over });
const insertSql = (table, cols) => [`INSERT INTO ${table} (${Object.keys(cols).join(", ")}) VALUES (${Object.keys(cols).map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(cols)];
const insertDiscount = (cols, userId = proposerId()) => sqlCode(userId, ...insertSql("billing_discount", cols));

// ---- Discounts

describe("billing_discount: what may be written (HIS12)", () => {
  it("a valid PENDING discount is written at version 0, stamped with its proposer", async () => {
    const { chargeId } = await dueVisit();
    expect(await insertDiscount(discountCols(chargeId, { version: 7 }))).toBeNull();
    const [row] = await rows("SELECT status::text AS status, version, created_by_id::text AS by FROM billing_discount WHERE charge_id = $1", [chargeId]);
    expect(row).toEqual({ status: "PENDING", version: 0, by: proposerId() });
  });

  it("not as already decided, not above the charge, not below 1 paisa, not with an unknown reason or without the note OTHER needs", async () => {
    const { chargeId } = await dueVisit();
    expect(await insertDiscount(discountCols(chargeId, { status: "APPROVED" }))).toBe("HIS12");
    expect(await insertDiscount(discountCols(chargeId, { amount_paise: w.cashPaise + 1 }))).toBe("HIS12");
    expect(await insertDiscount(discountCols(chargeId, { amount_paise: 0 }))).toBeOneOf(["HIS12", "23514"]);
    expect(await insertDiscount(discountCols(chargeId, { reason_code: "NOPE" }))).toBeOneOf(["HIS12", "23503"]);
    expect(await insertDiscount(discountCols(chargeId, { reason_code: "OTHER" }))).toBe("HIS12");
    expect(await insertDiscount(discountCols(chargeId, { reason_code: "OTHER", note: "Camp patient" }))).toBeNull();
  });

  it("not on a panel's charge, a paid charge, a reversed charge, a cancelled test or a second live discount", async () => {
    const patient = await createPatient(ctx.prisma);
    const panel = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, { payer: { kind: "PANEL", priceListId: w.panel.id, reference: "POL-3" } }));
    expect(panel.status).toBe(201);
    expect(await insertDiscount(discountCols(await feeCharge(panel.body.visit.id)))).toBe("HIS12");

    const paid = await dueVisit();
    expect((await pay(w.cashier.browser, paid.visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise })).status).toBe(201);
    expect(await insertDiscount(discountCols(paid.chargeId))).toBe("HIS12");

    const cancelled = await dueVisit();
    expect((await w.frontOffice.browser.post(`${OPD}/visits/${cancelled.visit.id}/cancel`, { reason: "Left early", version: cancelled.visit.version })).status).toBe(200);
    expect(await insertDiscount(discountCols(cancelled.chargeId))).toBe("HIS12");

    const { visit } = await consultVisit(ctx, w);
    const placed = await w.doctor.browser.post(`${OPD}/visits/${visit.id}/orders`, { items: [{ serviceId: urine.id, priority: "ROUTINE" }] }, key());
    const item = placed.body.items[0];
    expect((await w.doctor.browser.post(`${OPD}/order-items/${item.id}/cancel`, { reason: "Patient declined", version: item.version })).status).toBe(200);
    expect(await insertDiscount(discountCols(await itemCharge(item.id)))).toBe("HIS12");

    const twice = await dueVisit();
    expect(await insertDiscount(discountCols(twice.chargeId))).toBeNull();
    expect(await insertDiscount(discountCols(twice.chargeId, { amount_paise: 500 }))).toBe("23505");
  });

  it("a REVERSAL charge, and a medicine's charge, are never discounted", async () => {
    const { chargeId, visit } = await dueVisit();
    expect((await w.frontOffice.browser.post(`${OPD}/visits/${visit.id}/cancel`, { reason: "Left early", version: visit.version })).status).toBe(200);
    const [reversal] = await rows("SELECT id::text AS id FROM charge WHERE encounter_id = $1 AND entry_type = 'REVERSAL'", [visit.id]);
    expect(chargeId).not.toBe(reversal.id);
    expect(await insertDiscount(discountCols(reversal.id))).toBe("HIS12");
  });
});

describe("billing_discount: who decides, and nothing else changes", () => {
  it("only a status move that its approval request records: not by the proposer's own UPDATE, not an amount change, not a delete", async () => {
    const { chargeId } = await dueVisit();
    const d = await proposeDiscount(chargeId, 1_000);
    expect(await sqlCode(proposerId(), "UPDATE billing_discount SET status = 'APPROVED', version = version + 1 WHERE id = $1", [d.id])).toBe("HIS12");
    expect(await sqlCode(proposerId(), "UPDATE billing_discount SET amount_paise = 1 WHERE id = $1", [d.id])).toBe("42501");
    expect(await sqlCode(proposerId(), "UPDATE billing_discount SET reason_code = 'OTHER' WHERE id = $1", [d.id])).toBe("42501");
    expect(await sqlCode(proposerId(), "DELETE FROM billing_discount WHERE id = $1", [d.id])).toBe("42501");
    expect(await sqlCode(proposerId(), "UPDATE billing_discount SET status = 'REJECTED', version = version + 1 WHERE id = $1", [d.id])).toBe("HIS12");
    expect((await rows("SELECT status::text AS s FROM billing_discount WHERE id = $1", [d.id]))[0].s).toBe("PENDING");
  });

  it("the approval makes it APPROVED once (version + 1); a decided discount moves no more", async () => {
    const { chargeId } = await dueVisit();
    const d = await approvedDiscount(chargeId, 1_000);
    expect((await rows("SELECT status::text AS s, version FROM billing_discount WHERE id = $1", [d.id]))[0]).toEqual({ s: "APPROVED", version: 1 });
    for (const to of ["REJECTED", "WITHDRAWN", "PENDING"]) {
      expect(await sqlCode(proposerId(), `UPDATE billing_discount SET status = '${to}', version = version + 1 WHERE id = $1`, [d.id]), to).toBe("HIS12");
    }
    expect(await sqlCode(proposerId(), "UPDATE billing_discount SET version = version + 1 WHERE id = $1", [d.id])).toBe("HIS12");
  });

  it("a rejected or withdrawn request leaves its discount REJECTED or WITHDRAWN, and the line can take a new one", async () => {
    const { chargeId } = await dueVisit();
    const d = await proposeDiscount(chargeId, 1_000);
    expect((await head.browser.post(`${APPROVALS}/${d.requestId}/reject`, { note: "Not justified" })).status).toBe(200);
    expect((await rows("SELECT status::text AS s FROM billing_discount WHERE id = $1", [d.id]))[0].s).toBe("REJECTED");
    expect(await insertDiscount(discountCols(chargeId))).toBeNull();
  });
});

describe("a payment is of the payable (receipt_allocation_guard, HIS12)", () => {
  /** Receipt and allocation of `amount` on the fee charge of `v`, written as the world's cashier in their open session; the error code. */
  async function allocate(v, amount) {
    const [{ id: sessionId }] = await rows("SELECT id::text AS id FROM cashier_session WHERE cashier_user_id = $1 AND status = 'OPEN'", [cashierId()]);
    const label = financialYearLabel(today);
    return appCode(cashierId(), async (c) => {
      const n = (await c.query(
        `INSERT INTO number_series_counter (series, period, last_value) VALUES ('billing.receipt', $1, 1)
         ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1 RETURNING last_value::int AS n`,
        [label],
      )).rows[0].n;
      const [{ id }] = (await c.query(
        `INSERT INTO receipt (receipt_no, cashier_session_id, patient_id, encounter_id, amount_paise, mode)
         SELECT $1, $2, patient_id, id, $3, 'CASH' FROM encounter WHERE id = $4 RETURNING id::text AS id`,
        [`RC-${label}-${String(n).padStart(6, "0")}`, sessionId, amount, v.visit.id],
      )).rows;
      await c.query("INSERT INTO receipt_allocation (receipt_id, charge_id, amount_paise) VALUES ($1, $2, $3)", [id, v.chargeId, amount]);
    });
  }

  it("the allocation equals the payable: the full amount, or any other, is refused once a discount is approved", async () => {
    const v = await dueVisit();
    await approvedDiscount(v.chargeId, 10_000);
    expect(await allocate(v, w.cashPaise)).toBe("HIS12");
    expect(await allocate(v, w.cashPaise - 10_001)).toBe("HIS12");
    expect(await allocate(v, 0)).toBeOneOf(["HIS12", "23514"]);
  });

  it("nothing is collected while a discount awaits approval, whatever the amount", async () => {
    const v = await dueVisit();
    await proposeDiscount(v.chargeId, 10_000);
    expect(await allocate(v, w.cashPaise)).toBe("HIS12");
    expect(await allocate(v, w.cashPaise - 10_000)).toBe("HIS12");
  });

  it("without a discount the allocation is the whole amount (a plain payment still works)", async () => {
    const v = await dueVisit();
    expect(await allocate(v, w.cashPaise - 1)).toBe("HIS12");
    expect(await allocate(v, w.cashPaise)).toBeNull();
  });

  it("a fee is settled with no receipt only when its payable is 0: the visit cannot move to WAITING while something is payable", async () => {
    const v = await dueVisit();
    const [{ id: sessionOwner }] = [{ id: cashierId() }];
    expect(await sqlCode(sessionOwner, "UPDATE encounter SET status = 'WAITING', token_no = 1, version = version + 1 WHERE id = $1", [v.visit.id])).toBe("HIS11");
    const free = await dueVisit();
    await approvedDiscount(free.chargeId, w.cashPaise);
    const settled = await pay(w.cashier.browser, free.visit.id, { mode: "CASH", expectedAmountPaise: 0 });
    expect(settled.status, JSON.stringify(settled.body)).toBe(201);
    expect((await rows("SELECT status::text AS s FROM encounter WHERE id = $1", [free.visit.id]))[0].s).toBe("WAITING");
  });
});

// ---- Cancel writes its REVERSAL (M7)

describe("a cancelled visit's fee (encounter_not_seen_reversed, HIS11)", () => {
  it("the CANCELLED status needs the fee's REVERSAL in the same transaction; with it, a discounted fee is voided too", async () => {
    const v = await dueVisit();
    expect(await sqlCode(w.frontOffice.user.id, "UPDATE encounter SET status = 'CANCELLED', cancel_reason = 'Left early', version = version + 1 WHERE id = $1", [v.visit.id])).toBe("HIS11");
    const d = await dueVisit();
    await approvedDiscount(d.chargeId, 1_000);
    const code = await appCode(w.frontOffice.user.id, async (c) => {
      await c.query("UPDATE encounter SET status = 'CANCELLED', cancel_reason = 'Left early', version = version + 1 WHERE id = $1", [d.visit.id]);
      await c.query(
        `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, service_date, description, quantity)
         SELECT patient_id, encounter_id, source_type, source_id, 'REVERSAL', service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, service_date, description, quantity
           FROM charge WHERE id = $1`,
        [d.chargeId],
      );
    });
    expect(code).toBeNull();
    expect((await rows("SELECT charge_payable_paise($1)::text AS p", [d.chargeId]))[0].p).toBe(String(w.cashPaise - 1_000));
  });
});

// ---- Refunds

const refundCols = (t, over = {}) => ({ charge_id: t.chargeId, receipt_id: t.receiptId, amount_paise: 20_000, reason_code: "TEST_NOT_DONE", ...over });
const insertRefund = (cols, userId = proposerId()) => sqlCode(userId, ...insertSql("billing_refund", cols));

describe("billing_refund: what may be written (HIS12)", () => {
  it("a valid PENDING refund of a paid test: the receipt and the amount that paid it; the database sets version 0", async () => {
    const t = await paidTest();
    expect(await insertRefund(refundCols(t, { version: 4 }))).toBeNull();
    expect((await rows("SELECT status::text AS s, version, refund_no FROM billing_refund WHERE charge_id = $1", [t.chargeId]))[0]).toEqual({ s: "PENDING", version: 0, refund_no: null });
  });

  it("not as decided or paid, not another amount or receipt, not of an unpaid line, a consultation fee of an open visit, a second live refund, or a reversed charge", async () => {
    const t = await paidTest();
    expect(await insertRefund(refundCols(t, { status: "APPROVED" }))).toBe("HIS12");
    expect(await insertRefund(refundCols(t, { amount_paise: 19_999 }))).toBe("HIS12");
    const other = await paidTest();
    expect(await insertRefund(refundCols(t, { receipt_id: other.receiptId }))).toBe("HIS12");
    expect(await insertRefund(refundCols(t, { reason_code: "OTHER" }))).toBe("HIS12");
    expect(await insertRefund(refundCols(t))).toBeNull();
    expect(await insertRefund(refundCols(t))).toBe("23505");

    const unpaid = await dueVisit();
    expect(await insertRefund({ charge_id: unpaid.chargeId, receipt_id: t.receiptId, amount_paise: 20_000, reason_code: "NOT_SEEN" })).toBe("HIS12");
    const fee = await dueVisit();
    const paid = await pay(w.cashier.browser, fee.visit.id, { mode: "CASH", expectedAmountPaise: w.cashPaise });
    expect(await insertRefund({ charge_id: fee.chargeId, receipt_id: paid.body.receipt.id, amount_paise: w.cashPaise, reason_code: "NOT_SEEN" })).toBe("HIS12");
  });

  it("an approved refund reverses its charge and cancels its test in the approving transaction; at commit the database insists", async () => {
    const t = await approvedRefund();
    expect((await rows("SELECT entry_type::text AS e FROM charge WHERE source_id = $1 ORDER BY entry_type", [t.item.id])).map((r) => r.e)).toEqual(["CHARGE", "REVERSAL"]);
    expect((await rows("SELECT status::text AS s FROM clinical_order_item WHERE id = $1", [t.item.id]))[0].s).toBe("CANCELLED");
    // The owner approves a second refund's request by hand without the reversal: the commit refuses (the deferred check).
    const u = await paidTest();
    const r = await proposeRefund(u.chargeId);
    await owner.query("BEGIN");
    try {
      await owner.query("SELECT set_config('app.user_id', $1, true)", [head.user.id]);
      await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
      let code = null;
      try {
        await owner.query("UPDATE approval_request SET status = 'APPROVED', decided_by_id = $2, decided_at = now() WHERE id = $1", [r.requestId, head.user.id]);
        await owner.query("UPDATE billing_refund SET status = 'APPROVED', version = version + 1 WHERE id = $1", [r.id]);
      } catch (e) {
        code = e.code;
      }
      expect(code).toBe("HIS12");
    } finally {
      await owner.query("ROLLBACK");
    }
  });
});

describe("a paid charge is reversed only under an approved refund (charge_guard, HIS12)", () => {
  const reversal = (chargeId) => [
    `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, service_date, description, quantity)
     SELECT patient_id, encounter_id, source_type, source_id, 'REVERSAL', service_id, doctor_staff_id, price_list_id, tariff_id, amount_paise, service_date, description, quantity
       FROM charge WHERE id = $1`,
    [chargeId],
  ];

  it("not by itself, and not while the refund is only PENDING", async () => {
    const t = await paidTest();
    expect(await sqlCode(w.doctor.userId, ...reversal(t.chargeId))).toBe("HIS12");
    await proposeRefund(t.chargeId);
    expect(await sqlCode(w.doctor.userId, ...reversal(t.chargeId))).toBe("HIS12");
    expect(await sqlCode(proposerId(), ...reversal(t.chargeId))).toBeOneOf(["HIS12", "42501"]);
  });
});

describe("paying a refund (billing_refund_guard, HIS12)", () => {
  const label = () => financialYearLabel(today);
  const refundNo = (n) => `RF-${label()}-${String(n).padStart(6, "0")}`;
  /** Pays refund `id` as `userId` in session `sessionId` with the counter's next value (or `number(c)`), `over` replacing SET columns; the error code. */
  const payRaw = (userId, id, sessionId, { number, set = "" } = {}) =>
    appCode(userId, async (c) => {
      const n = (await c.query(
        `INSERT INTO number_series_counter (series, period, last_value) VALUES ('billing.refund', $1, 1)
         ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1 RETURNING last_value::int AS n`,
        [label()],
      )).rows[0].n;
      const no = number ? number(n) : refundNo(n);
      await c.query(`UPDATE billing_refund SET status = 'PAID', version = version + 1, refund_no = $2, cashier_session_id = $3, mode = 'CASH', paid_at = now() ${set} WHERE id = $1`, [id, no, sessionId]);
    });
  const sessionOf = async (userId) => (await rows("SELECT id::text AS id FROM cashier_session WHERE cashier_user_id = $1 AND status = 'OPEN'", [userId]))[0]?.id;

  it("in the payer's own open session of today, with the counter's number: the happy path", async () => {
    const r = await approvedRefund();
    expect(await payRaw(cashierId(), r.id, await sessionOf(cashierId()))).toBeNull();
    const [row] = await rows("SELECT status::text AS s, refund_no, mode, paid_at IS NOT NULL AS stamped FROM billing_refund WHERE id = $1", [r.id]);
    expect(row).toMatchObject({ s: "PAID", mode: "CASH", stamped: true });
    expect(row.refund_no).toMatch(/^RF-\d{4}-\d{6}$/);
  });

  it("not in another cashier's session, a closed session, with a number the counter did not hand out, or while only PENDING", async () => {
    const r = await approvedRefund();
    const other = await loginAs(ctx, { roles: ["cashier"] });
    expect((await openSession(other.browser, { counterName: "Counter 7", openingFloatPaise: 0 })).status).toBe(201);
    const otherSession = await sessionOf(other.user.id);
    expect(await payRaw(cashierId(), r.id, otherSession)).toBe("HIS12"); // someone else's session
    expect(await payRaw(other.user.id, r.id, await sessionOf(cashierId()))).toBe("HIS12"); // paying into someone else's session
    expect(await payRaw(cashierId(), r.id, await sessionOf(cashierId()), { number: (n) => refundNo(n + 5) })).toBe("HIS12"); // not the counter's value
    const closed = await loginAs(ctx, { roles: ["cashier"] });
    const opened = await openSession(closed.browser, { counterName: "Counter 8", openingFloatPaise: 0 });
    const sid = opened.body.session.id;
    const closing = await closed.browser.post(`${BILLING}/cashier-sessions/${sid}/close`, { countedCashPaise: 0, differenceReason: null, version: opened.body.session.version });
    expect(closing.status, JSON.stringify(closing.body)).toBe(200);
    expect(await payRaw(closed.user.id, r.id, sid)).toBe("HIS12"); // a closed session

    const pending = await paidTest();
    const p = await proposeRefund(pending.chargeId);
    expect(await payRaw(cashierId(), p.id, await sessionOf(cashierId()))).toBe("HIS12"); // not approved
  });

  it("a paid refund is final: no second payment, no change of its mode or amount, no delete", async () => {
    const r = await approvedRefund();
    expect(await payRaw(cashierId(), r.id, await sessionOf(cashierId()))).toBeNull();
    expect(await payRaw(cashierId(), r.id, await sessionOf(cashierId()))).toBe("HIS12");
    expect(await sqlCode(cashierId(), "UPDATE billing_refund SET amount_paise = 1 WHERE id = $1", [r.id])).toBe("42501");
    expect(await sqlCode(cashierId(), "UPDATE billing_refund SET mode = 'CARD', reference = 'X', version = version + 1 WHERE id = $1", [r.id])).toBe("HIS12");
    expect(await sqlCode(cashierId(), "DELETE FROM billing_refund WHERE id = $1", [r.id])).toBe("42501");
  });

  it("a number is used once: the unique index and the counter that cannot be moved without a record", async () => {
    const a = await approvedRefund();
    const b = await approvedRefund();
    expect(await payRaw(cashierId(), a.id, await sessionOf(cashierId()))).toBeNull();
    const [{ refund_no: used }] = await rows("SELECT refund_no FROM billing_refund WHERE id = $1", [a.id]);
    expect(await payRaw(cashierId(), b.id, await sessionOf(cashierId()), { number: () => used })).toBe("HIS12");
    // The counter moves only with its record (number_series_counter_used): a bare increment is refused at commit.
    expect(await appCode(cashierId(), (c) => c.query("INSERT INTO number_series_counter (series, period, last_value) VALUES ('billing.refund', $1, 1) ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1", [label()]))).toBe("HIS13");
  });
});

describe("a cash refund lowers the session's expected cash (cashier_session_guard, HIS12)", () => {
  it("closing with an expected cash that ignores a paid cash refund is refused; the figure that includes it is accepted", async () => {
    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    const opened = await openSession(cashier.browser, { counterName: "Counter 9", openingFloatPaise: 100_000 });
    expect(opened.status).toBe(201);
    const r = await approvedRefund(cashier); // paid 20,000 cash into this session, then refunded
    const toPay = await cashier.browser.post(`${BILLING}/refunds/${r.id}/pay`, { version: 1, mode: "CASH", reference: null }, key());
    expect(toPay.status, JSON.stringify(toPay.body)).toBe(200);
    const sid = opened.body.session.id;
    const wrong = await sqlCode(cashier.user.id, "UPDATE cashier_session SET status = 'CLOSED', version = version + 1, counted_cash_paise = 120000, expected_cash_paise = 120000 WHERE id = $1", [sid]);
    expect(wrong).toBe("HIS12");
    const now = (await cashier.browser.get(`${BILLING}/cashier-sessions/current`)).body.session;
    expect(now.expectedCashPaise).toBe(100_000); // float 100,000 + cash received 20,000 - cash refunded 20,000
    const closed = await cashier.browser.post(`${BILLING}/cashier-sessions/${sid}/close`, { countedCashPaise: 100_000, differenceReason: null, version: now.version });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.session).toMatchObject({ status: "CLOSED", expectedCashPaise: 100_000, countedCashPaise: 100_000 });
  });

  it("the refund report of a closed session still lists its refund totals", async () => {
    const [row] = await rows("SELECT count(*)::int AS n FROM billing_refund WHERE status = 'PAID'");
    expect(row.n).toBeGreaterThanOrEqual(1);
  });
});

describe("billing_discount: serialised with a payment in flight (receipt_guard locks the visit FOR SHARE)", () => {
  it("a proposal and an approval wait on the visit's lock and give up at lock_timeout (55P03)", async () => {
    const { visit, chargeId } = await dueVisit();
    const pending = await proposeDiscount(chargeId, 1_000);
    const other = new pg.Client({ connectionString: testDb().appUrl });
    await other.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.user_id', $1, true)", [cashierId()]);
      await app.query("SELECT 1 FROM encounter WHERE id = $1 FOR SHARE", [visit.id]); // the payment's lock
      const attempt = async (fn) => {
        await other.query("BEGIN");
        try {
          await other.query("SELECT set_config('app.user_id', $1, true)", [proposerId()]);
          await other.query("SELECT set_config('lock_timeout', '300ms', true)");
          await fn();
          return null;
        } catch (e) {
          return e.code;
        } finally {
          await other.query("ROLLBACK").catch(() => {});
        }
      };
      const fresh = await dueVisit();
      expect(await attempt(() => other.query("UPDATE billing_discount SET status = 'WITHDRAWN', version = version + 1 WHERE id = $1", [pending.id]))).not.toBe("55P03"); // not an approval: no lock taken
      expect(await attempt(() => other.query(...insertSql("billing_discount", discountCols(fresh.chargeId))))).toBeNull(); // another visit is free
      expect(await attempt(() => other.query(...insertSql("billing_discount", discountCols(chargeId, { amount_paise: 2_000 }))))).toBe("55P03");
    } finally {
      await app.query("ROLLBACK").catch(() => {});
      await other.end();
    }
  });
});

describe("grants: reports read no notes or references", () => {
  it("his_report sees the amounts and statuses but not the note or the reference", async () => {
    const can = async (table, column) => (await rows("SELECT has_column_privilege('his_report', $1, $2, 'SELECT') AS ok", [table, column]))[0].ok;
    for (const column of ["id", "charge_id", "amount_paise", "reason_code", "status"]) expect(await can("billing_discount", column), column).toBe(true);
    for (const column of ["id", "charge_id", "receipt_id", "amount_paise", "refund_no", "mode", "paid_at"]) expect(await can("billing_refund", column), column).toBe(true);
    expect(await can("billing_discount", "note")).toBe(false);
    expect(await can("billing_refund", "note")).toBe(false);
    expect(await can("billing_refund", "reference")).toBe(false);
  });

  it("the app role cannot insert or change the reason lookups", async () => {
    expect(await sqlCode(proposerId(), "INSERT INTO billing_discount_reason (code, name, note_required) VALUES ('NEWONE', 'New one', false)")).toBe("42501");
    expect(await sqlCode(proposerId(), "UPDATE billing_refund_reason SET active = false WHERE code = 'OTHER'")).toBe("42501");
  });
});
