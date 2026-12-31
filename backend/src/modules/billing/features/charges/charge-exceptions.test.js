// Charge exceptions through the API and the database's own rules (spec slice 10b, M11): a fee or test that could not be
// priced when it happened is priced later, from the tariff of its service date or else today's, by the billing
// executive; never from a typed price. A late-priced fee of a visit with the doctor is collected with the orders.
// Synthetic data only.
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { approvedTariffs, createService, createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { createPatient, opdWorld, openSession, pay, postVisit, reviewAllergiesOf, visitBody } from "#test/opd-fixtures.js";

const BILLING = "/api/v1/billing";
const OPD = "/api/v1/opd";

let ctx;
let w;
let head;
let app;
let today;
const key = () => ({ "Idempotency-Key": randomUUID() });

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
  head = await loginAs(ctx, { roles: ["billing_head"] });
  today = hospitalDate(ctx.clock.now());
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  expect((await openSession(w.cashier.browser)).status).toBe(201);
});
afterAll(async () => {
  await app.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

// ---- Helpers

/** A consultation (or test) service nobody has priced yet. */
const newService = (category = "CONSULTATION") => createService(ctx.prisma, { category, departmentId: w.department.id, name: `Late ${randomUUID().slice(0, 6)}` });
const setPrice = (service, amountPaise) => approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: service.code, amountPaise }]);

/** A cash visit for an unpriced consultation: WAITING at once, its fee an exception. { visit, service, exceptionId } */
async function exceptionVisit() {
  const service = await newService();
  const patient = await createPatient(ctx.prisma);
  const res = await postVisit(w.frontOffice.browser, patient.id, visitBody(w, { serviceId: service.id }));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  expect(res.body.visit.status).toBe("WAITING");
  return { visit: res.body.visit, patient, service, exceptionId: await exceptionOf(res.body.visit.id) };
}
const exceptionOf = async (sourceId) => (await ownerExec("SELECT id::text AS id FROM charge_exception WHERE source_id = $1", [sourceId])).rows[0].id;
const listed = async (id, status = "all", who = w.billing) => (await who.browser.get(`${BILLING}/charge-exceptions?status=${status}`)).body.exceptions.find((x) => x.id === id);
const price = (id, who = w.billing, k = key()) => who.browser.post(`${BILLING}/charge-exceptions/${id}/price`, undefined, k);
const callIn = async (visit) => {
  const res = await w.doctor.browser.post(`${OPD}/visits/${visit.id}/call`, { version: visit.version });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.visit;
};

/** fn(client) as his_app in a transaction as `userId`: { code, message } of the error (at the statement or at commit), or null. */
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

// ---- The list

describe("GET /billing/charge-exceptions", () => {
  it("lists unresolved ones by default, saying what pricing would post (or that there is no price) and whether it can be priced now", async () => {
    const { visit, service, exceptionId } = await exceptionVisit();
    const before = await listed(exceptionId, "unresolved");
    expect(before).toMatchObject({
      id: exceptionId,
      kind: "CONSULTATION",
      serviceDate: today,
      visit: { id: visit.id, status: "WAITING" },
      service: { id: service.id },
      resolvedAt: null,
      resolvedBy: null,
      charge: null,
      price: null,
      canPrice: false,
    });
    await setPrice(service, 30_000);
    expect(await listed(exceptionId, "unresolved")).toMatchObject({ price: { amountPaise: 30_000, on: "SERVICE_DATE" }, canPrice: true });
    const plain = (await w.billing.browser.get(`${BILLING}/charge-exceptions`)).body.exceptions;
    expect(plain.every((x) => x.resolvedAt === null)).toBe(true);
    expect((await w.billing.browser.get(`${BILLING}/charge-exceptions?status=nope`)).status).toBe(422);
    expect((await w.billing.browser.get(`${BILLING}/charge-exceptions?x=1`)).status).toBe(422);
    expect((await w.frontOffice.browser.get(`${BILLING}/charge-exceptions`)).status).toBe(403);
  });
});

// ---- Pricing

describe("POST /billing/charge-exceptions/:id/price", () => {
  it("with no price anywhere: 409 no_tariff, and nothing is posted", async () => {
    const { exceptionId, visit } = await exceptionVisit();
    const res = await price(exceptionId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(PROBLEM.NO_TARIFF);
    expect((await ownerExec("SELECT count(*)::int AS n FROM charge WHERE source_id = $1", [visit.id])).rows[0].n).toBe(0);
  });

  it("posts the charge from the tariff, resolves the exception once (who, when, which charge), and the visit's fee is due", async () => {
    const { exceptionId, visit, service } = await exceptionVisit();
    await setPrice(service, 30_000);
    const k = key();
    const res = await price(exceptionId, w.billing, k);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.charge).toEqual({ id: expect.any(String), amountPaise: 30_000, payablePaise: 30_000, serviceDate: today });
    const replay = await price(exceptionId, w.billing, k);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.charge.id).toBe(res.body.charge.id);
    const again = await price(exceptionId);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: PROBLEM.ALREADY_PRICED, chargeId: res.body.charge.id });

    const row = (await ownerExec("SELECT resolved_at IS NOT NULL AS done, resolved_by_id::text AS by, charge_id::text AS charge FROM charge_exception WHERE id = $1", [exceptionId])).rows[0];
    expect(row).toEqual({ done: true, by: w.billing.user.id, charge: res.body.charge.id });
    expect(await listed(exceptionId, "unresolved")).toBeUndefined();
    expect(await listed(exceptionId, "resolved")).toMatchObject({
      resolvedAt: expect.any(String),
      resolvedBy: { displayName: expect.any(String) },
      charge: { id: res.body.charge.id, amountPaise: 30_000, serviceDate: today },
      price: null,
      canPrice: false,
    });
    const seen = await w.cashier.browser.get(`${OPD}/visits/${visit.id}`);
    expect(seen.body.visit.fee).toMatchObject({ status: "DUE", amountPaise: 30_000, chargeId: res.body.charge.id });
  });

  it("takes today's tariff for a service date that had none (the visit is moved to yesterday by the owner, as an old one would be)", async () => {
    const { exceptionId, visit, service } = await exceptionVisit();
    await ownerExec(
      `DO $$ BEGIN
         ALTER TABLE encounter DISABLE TRIGGER encounter_guard;
         ALTER TABLE charge_exception DISABLE TRIGGER charge_exception_guard;
         UPDATE encounter SET service_date = service_date - 1 WHERE id = '${visit.id}';
         UPDATE charge_exception SET service_date = service_date - 1 WHERE id = '${exceptionId}';
         ALTER TABLE encounter ENABLE TRIGGER encounter_guard;
         ALTER TABLE charge_exception ENABLE TRIGGER charge_exception_guard;
       END $$`,
    );
    await setPrice(service, 45_000); // from today: nothing was in force yesterday
    expect(await listed(exceptionId, "unresolved")).toMatchObject({ serviceDate: addDays(today, -1), price: { amountPaise: 45_000, on: "TODAY" }, canPrice: true });
    const res = await price(exceptionId);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.charge).toMatchObject({ amountPaise: 45_000, serviceDate: today });
  });

  it("is the billing executive's: the head, the cashier and front office are refused, a guessed id is 404, and it needs an Idempotency-Key", async () => {
    const { exceptionId, service } = await exceptionVisit();
    await setPrice(service, 30_000);
    for (const who of [head, w.cashier, w.frontOffice]) expect((await price(exceptionId, who)).status).toBe(403);
    expect((await price(randomUUID())).status).toBe(404);
    expect((await price("not-a-uuid")).status).toBe(422);
    expect((await w.billing.browser.post(`${BILLING}/charge-exceptions/${exceptionId}/price`)).status).toBe(400);
  });

  it("a visit cancelled since cannot be charged (409 invalid_state), and the list says canPrice false", async () => {
    const { exceptionId, visit, service } = await exceptionVisit();
    await setPrice(service, 30_000);
    expect((await w.frontOffice.browser.post(`${OPD}/visits/${visit.id}/cancel`, { reason: "Patient left", version: visit.version })).status).toBe(200);
    expect(await listed(exceptionId, "unresolved")).toMatchObject({ canPrice: false });
    const res = await price(exceptionId);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: PROBLEM.INVALID_STATE, status: "CANCELLED" });
  });

  it("a test cancelled since cannot be charged (409 item_cancelled); one still ordered is, and is then collected like any item", async () => {
    const test = await newService("INVESTIGATION");
    const patient = await createPatient(ctx.prisma);
    const created = await postVisit(w.frontOffice.browser, patient.id, visitBody(w));
    const visit0 = created.body.visit;
    expect((await pay(w.cashier.browser, visit0.id, { mode: "CASH", expectedAmountPaise: w.cashPaise })).status).toBe(201);
    const visit = await callIn((await w.cashier.browser.get(`${OPD}/visits/${visit0.id}`)).body.visit);
    await reviewAllergiesOf(w.doctor.browser, { ...visit, patient });
    const placed = await w.doctor.browser.post(`${OPD}/visits/${visit.id}/orders`, { items: [{ serviceId: test.id, priority: "ROUTINE" }] }, key());
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const item = placed.body.items[0];
    const exceptionId = await exceptionOf(item.id);
    expect(await listed(exceptionId, "unresolved")).toMatchObject({ kind: "ORDER", itemStatus: "ORDERED", canPrice: false });
    await setPrice(test, 12_000);
    expect(await listed(exceptionId, "unresolved")).toMatchObject({ kind: "ORDER", canPrice: true });
    const res = await price(exceptionId);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.charge).toMatchObject({ amountPaise: 12_000 });
    const dues = (await w.cashier.browser.get(`${OPD}/order-dues`)).body.dues.find((d) => d.visitId === visit.id);
    expect(dues.items).toEqual([expect.objectContaining({ id: item.id, amountPaise: 12_000, payablePaise: 12_000 })]);
    expect(dues.fee).toBeNull();
    const paid = await w.cashier.browser.post(`${OPD}/visits/${visit.id}/order-payment`, { orderItemIds: [item.id], mode: "CASH", expectedAmountPaise: 12_000 }, key());
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);

    // A second test, cancelled before its price came.
    const test2 = await newService("INVESTIGATION");
    const placed2 = await w.doctor.browser.post(`${OPD}/visits/${visit.id}/orders`, { items: [{ serviceId: test2.id, priority: "ROUTINE" }] }, key());
    const item2 = placed2.body.items.find((i) => i.service.id === test2.id);
    const ex2 = await exceptionOf(item2.id);
    expect((await w.doctor.browser.post(`${OPD}/order-items/${item2.id}/cancel`, { reason: "Not needed", version: item2.version })).status).toBe(200);
    await setPrice(test2, 9_000);
    expect(await listed(ex2, "unresolved")).toMatchObject({ itemStatus: "CANCELLED", canPrice: false });
    const gone = await price(ex2);
    expect(gone.status).toBe(409);
    expect(gone.body.code).toBe(PROBLEM.ITEM_CANCELLED);
  });
});

// ---- A fee priced late is collected with the orders

describe("a consultation fee priced after the patient is with the doctor", () => {
  it("is on Orders due, with the items, and is paid by order payment with includeFee (one receipt, the fee's allocation)", async () => {
    const { exceptionId, visit, service } = await exceptionVisit();
    const inRoom = await callIn(visit);
    await setPrice(service, 30_000);
    expect((await price(exceptionId)).status).toBe(201);
    const due = (await w.cashier.browser.get(`${OPD}/order-dues`)).body.dues.find((d) => d.visitId === visit.id);
    expect(due).toMatchObject({ items: [], totalDuePaise: 30_000, fee: { amountPaise: 30_000, payablePaise: 30_000, discount: null, name: service.name } });
    expect(due.fee.chargeId).toEqual(expect.any(String));
    // Neither the fee-only list nor an empty selection is a payment without the fee.
    expect((await w.cashier.browser.post(`${OPD}/visits/${visit.id}/order-payment`, { orderItemIds: [], mode: "CASH", expectedAmountPaise: 30_000 }, key())).status).toBe(422);
    const stale = await w.cashier.browser.post(`${OPD}/visits/${visit.id}/order-payment`, { orderItemIds: [], includeFee: true, mode: "CASH", expectedAmountPaise: 29_999 }, key());
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: PROBLEM.AMOUNT_CHANGED, amountPaise: 30_000 });
    const paid = await w.cashier.browser.post(`${OPD}/visits/${visit.id}/order-payment`, { orderItemIds: [], includeFee: true, mode: "CASH", expectedAmountPaise: 30_000 }, key());
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(paid.body.receipt).toMatchObject({ amountPaise: 30_000 });
    expect((await w.cashier.browser.get(`${OPD}/order-dues`)).body.dues.find((d) => d.visitId === visit.id)).toBeUndefined();
    expect((await w.cashier.browser.get(`${OPD}/visits/${visit.id}`)).body.visit.fee).toMatchObject({ status: "PAID" });
    // Paid, so there is no fee left to include.
    const twice = await w.cashier.browser.post(`${OPD}/visits/${visit.id}/order-payment`, { orderItemIds: [], includeFee: true, mode: "CASH", expectedAmountPaise: 30_000 }, key());
    expect(twice.status).toBe(422);
    expect(inRoom.status).toBe("IN_CONSULTATION");
  });

  it("while the patient still waits it is not collectable: the database refuses the allocation, and Orders due does not list the visit", async () => {
    const { exceptionId, visit, service } = await exceptionVisit();
    await setPrice(service, 30_000);
    expect((await price(exceptionId)).status).toBe(201);
    expect((await w.cashier.browser.get(`${OPD}/order-dues`)).body.dues.find((d) => d.visitId === visit.id)).toBeUndefined();
    expect((await w.cashier.browser.get(`${OPD}/dues`)).body.dues.find((d) => d.visitId === visit.id)).toBeUndefined();
    const pending = await w.cashier.browser.post(`${OPD}/visits/${visit.id}/order-payment`, { orderItemIds: [], includeFee: true, mode: "CASH", expectedAmountPaise: 30_000 }, key());
    expect(pending.status).toBe(409); // not with the doctor yet (invalid_state)
    expect(pending.body.code).toBe(PROBLEM.INVALID_STATE);
  });
});

// ---- The rules in SQL

describe("charge_exception: what the database allows (HIS12)", () => {
  const chargeSql = `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, service_id, price_list_id, tariff_id, amount_paise, service_date)
                     SELECT x.patient_id, x.encounter_id, x.source_type, x.source_id, x.service_id, x.price_list_id, $2::uuid, $3, x.service_date
                       FROM charge_exception x WHERE x.id = $1`;
  const tariffOf = async (service) => (await ownerExec("SELECT id::text AS id FROM tariff WHERE service_id = $1 LIMIT 1", [service.id])).rows[0]?.id;
  const otherTariff = async () => (await ownerExec("SELECT id::text AS id FROM tariff WHERE service_id = $1 LIMIT 1", [w.services.paid.id])).rows[0].id;
  const execId = () => w.billing.user.id;

  it("a charge cannot carry a typed price: with no tariff in force, or a tariff row of another service, or another amount", async () => {
    const { exceptionId, service } = await exceptionVisit();
    expect((await appError(execId(), (db) => db.query(chargeSql, [exceptionId, null, 1])))?.code).toBe("HIS12");
    const other = await otherTariff();
    expect((await appError(execId(), (db) => db.query(chargeSql, [exceptionId, other, w.cashPaise])))?.code).toBe("HIS12");
    await setPrice(service, 30_000);
    const tariff = await tariffOf(service);
    expect((await appError(execId(), (db) => db.query(chargeSql, [exceptionId, tariff, 29_999])))?.code).toBe("HIS12"); // not the row's amount
  });

  it("a charge for the exception's source resolves it in the same transaction, or the commit fails", async () => {
    const { exceptionId, service } = await exceptionVisit();
    await setPrice(service, 30_000);
    const tariff = await tariffOf(service);
    const lone = await appError(execId(), (db) => db.query(chargeSql, [exceptionId, tariff, 30_000]));
    expect(lone).toMatchObject({ code: "HIS12", message: expect.stringMatching(/resolves that exception/) });
    expect(
      await appError(execId(), async (db) => {
        await db.query(chargeSql, [exceptionId, tariff, 30_000]);
        await db.query("UPDATE charge_exception SET resolved_at = now(), resolved_by_id = $2, charge_id = (SELECT id FROM charge WHERE source_id = (SELECT source_id FROM charge_exception WHERE id = $1) AND entry_type = 'CHARGE') WHERE id = $1", [exceptionId, execId()]);
      }),
    ).toBeNull();
  });

  it("pricing records the user and the charge together or not at all; only the pricing user; only its own charge; only once", async () => {
    const a = await exceptionVisit();
    const b = await exceptionVisit();
    await setPrice(a.service, 30_000);
    const priced = await price(a.exceptionId);
    expect(priced.status).toBe(201);
    const set = (id, cols) => appError(execId(), (db) => db.query(`UPDATE charge_exception SET ${cols} WHERE id = $1`, [id]));
    // Half a resolution, by hand.
    expect((await set(b.exceptionId, "resolved_at = now()"))?.code).toBeOneOf(["HIS12", "23514"]); // the guard, or the CHECK
    expect((await set(b.exceptionId, `resolved_at = now(), resolved_by_id = '${execId()}'`))?.code).toBeOneOf(["HIS12", "23514"]);
    // The charge of another source, and another user as the resolver.
    expect((await set(b.exceptionId, `resolved_at = now(), resolved_by_id = '${execId()}', charge_id = '${priced.body.charge.id}'`))?.code).toBe("HIS12");
    // A priced one never changes, and no other column of an exception does.
    expect((await set(a.exceptionId, "resolved_at = now() + interval '1 day'"))?.code).toBe("HIS12");
    expect((await set(b.exceptionId, "service_date = service_date - 1"))?.code).toBe("42501");
    expect((await appError(execId(), (db) => db.query("DELETE FROM charge_exception WHERE id = $1", [a.exceptionId])))?.code).toBe("42501");
    // A second charge for a priced source.
    const tariff = await tariffOf(a.service);
    expect((await appError(execId(), (db) => db.query(chargeSql, [a.exceptionId, tariff, 30_000])))?.code).toBeOneOf(["HIS12", "23505"]);
    // Not for a user other than the one writing.
    await setPrice(b.service, 30_000);
    const owner = await ownerClient();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
      await owner.query(chargeSql, [b.exceptionId, await tariffOf(b.service), 30_000]);
      await expect(
        owner.query("UPDATE charge_exception SET resolved_at = now(), resolved_by_id = $2, charge_id = (SELECT id FROM charge WHERE source_id = $3 AND entry_type = 'CHARGE') WHERE id = $1", [b.exceptionId, execId(), b.visit.id]),
      ).rejects.toMatchObject({ code: "HIS12" });
    } finally {
      await owner.query("ROLLBACK");
      await owner.end();
    }
  });
});
