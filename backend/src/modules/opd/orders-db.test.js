// The database's own guarantees for slice 5 (migrations opd_orders and
// opd_orders_rules), tried directly in SQL as the app role (and as the owner
// where a grant or another trigger refuses first, with that trigger off inside
// a transaction that is always rolled back): orders and items written only by
// the visit's own doctor, in consultation, after an allergy review (HIS11);
// each item charged in its own transaction and a cancelled item reversed;
// order charges and reversals that agree with their item and tariff, receipts
// for orders in the right visit states, no payment of a reversed charge, no
// reversal of a paid one (HIS12); append-only grants; what reports may read.
import { randomInt } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, financialYearLabel, hospitalDate } from "@his/shared/dates";
import { verhoeffCheckDigit } from "@his/shared/verhoeff";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { approvedTariffs, createService, createTestContext, loginAs, ownerClient, testDb } from "#test/helpers.js";
import { createPatient, doctorIn, opdWorld } from "#test/opd-fixtures.js";

let ctx;
let w;
let owner;
let app;
let report;
let today;
let svc; // { cbc, urine, consult }
let tariff; // { cbcCash, cbcPanel, urineCash, free }
let frontOfficeId;
let cashierUser;

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  w = await opdWorld(ctx);
  today = hospitalDate(ctx.clock.now());
  frontOfficeId = w.frontOffice.user.id;
  svc = {
    cbc: await createService(ctx.prisma, { category: "INVESTIGATION", departmentId: w.department.id, name: "Complete blood count" }),
    urine: await createService(ctx.prisma, { category: "INVESTIGATION", departmentId: w.department.id, name: "Urine routine" }),
    procedure: await createService(ctx.prisma, { category: "PROCEDURE", departmentId: w.department.id, name: "Dressing" }),
  };
  await approvedTariffs(ctx, [
    { priceListCode: "CASH", serviceCode: svc.cbc.code, amountPaise: 30_000 },
    { priceListCode: w.panel.code, serviceCode: svc.cbc.code, amountPaise: 25_000 },
    { priceListCode: "CASH", serviceCode: svc.urine.code, amountPaise: 20_000 },
    { priceListCode: "CASH", serviceCode: svc.procedure.code, amountPaise: 0 },
  ]);
  const id = async (serviceId, listId) => (await owner.query("SELECT id::text AS id FROM tariff WHERE service_id = $1 AND price_list_id = $2", [serviceId, listId])).rows[0].id;
  tariff = {
    cbcCash: await id(svc.cbc.id, w.cashId),
    cbcPanel: await id(svc.cbc.id, w.panel.id),
    urineCash: await id(svc.urine.id, w.cashId),
    free: await id(w.services.free.id, w.cashId),
    consultCash: await id(w.services.paid.id, w.cashId),
  };
  cashierUser = await cashier();
});

afterAll(async () => {
  await report?.end();
  await app.end();
  await owner.end();
  await ctx.close();
});

// ---- Running SQL

async function inTx(client, userId, fn, { commit = true } = {}) {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const value = await fn(client);
    await client.query(commit ? "COMMIT" : "ROLLBACK");
    return { value, error: null };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    return { value: undefined, error: { code: e.code, constraint: e.constraint, message: e.message } };
  }
}
const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;
const appCode = async (fn, userId) => (await inTx(app, userId, fn)).error?.code ?? null;
const sqlCode = (sql, params, userId) => appCode((c) => c.query(sql, params), userId);
const ownerCode = async (fn, { disable = [], userId } = {}) =>
  (
    await inTx(
      owner,
      userId,
      async (c) => {
        for (const [table, trigger] of disable) await c.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
        return fn(c);
      },
      { commit: false },
    )
  ).error?.code ?? null;

async function insert(c, table, cols) {
  const names = Object.keys(cols);
  const rows = await q(c, `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text AS id`, Object.values(cols));
  return rows[0].id;
}
async function nextValue(c, series, period) {
  const [row] = await q(
    c,
    `INSERT INTO number_series_counter (series, period, last_value) VALUES ($1, $2, 1)
     ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1 RETURNING last_value::int AS value`,
    [series, period],
  );
  return row.value;
}
const visitNo = () => {
  const p = String(randomInt(100_000_000, 1_000_000_000));
  return p + verhoeffCheckDigit(p);
};
const nextReceiptNo = async (c) => {
  const label = financialYearLabel(today);
  return `RC-${label}-${String(await nextValue(c, "billing.receipt", label)).padStart(6, "0")}`;
};

// ---- Fixtures: visits written the way the app writes them

async function cashier() {
  const { user } = await loginAs(ctx, { roles: ["cashier"] });
  const sessionId = await (async () => {
    const { value, error } = await inTx(app, user.id, (c) => insert(c, "cashier_session", { cashier_user_id: user.id, counter_name: "Counter 9", business_date: today, opening_float_paise: 0 }));
    if (error) throw new Error(`cashier: ${error.code} ${error.message}`);
    return value;
  })();
  return { userId: user.id, sessionId };
}

/**
 * A committed visit of the world's doctor, WAITING on its free consultation (cash or the panel), as the app writes
 * it: the visit, its token and its charge at zero. { id, patient_id, price_list_id, doctor_staff_id, ... }.
 */
async function waitingVisit({ panel = false, doctorStaffId = w.doctor.staffId } = {}) {
  const patient = await createPatient(ctx.prisma);
  const cols = {
    visit_no: visitNo(),
    status: "WAITING",
    patient_id: patient.id,
    department_id: w.department.id,
    doctor_staff_id: doctorStaffId,
    consultation_service_id: w.services.free.id,
    visit_type: "NEW",
    payer_kind: panel ? "PANEL" : "CASH",
    price_list_id: panel ? w.panel.id : w.cashId,
    panel_reference: panel ? "TPA 1" : null,
    service_date: today,
  };
  const { value, error } = await inTx(app, frontOfficeId, async (c) => {
    const withToken = { ...cols, token_no: await nextValue(c, `opd.token.${doctorStaffId}`, today) };
    const id = await insert(c, "encounter", withToken);
    const free = await q(c, "SELECT id::text AS id FROM tariff WHERE service_id = $1 AND price_list_id = $2", [w.services.free.id, panel ? w.panel.id : w.cashId]);
    await insert(c, "charge", {
      patient_id: patient.id,
      encounter_id: id,
      source_type: "OPD_CONSULTATION",
      source_id: id,
      service_id: w.services.free.id,
      price_list_id: cols.price_list_id,
      tariff_id: free[0].id,
      amount_paise: 0,
      service_date: today,
    });
    return { ...withToken, id };
  });
  if (error) throw new Error(`waitingVisit: ${error.code} ${error.message}`);
  return value;
}

/** A waiting visit the doctor called in; with `review`, the doctor's allergy review of the visit. */
async function consulting({ panel = false, review = true, doctor = w.doctor } = {}) {
  const v = await waitingVisit({ panel, doctorStaffId: doctor.staffId });
  const called = await inTx(app, doctor.userId, async (c) => {
    await c.query("UPDATE encounter SET status = 'IN_CONSULTATION', version = version + 1 WHERE id = $1", [v.id]);
    if (review) await insert(c, "allergy_review", { encounter_id: v.id, list_digest: "a".repeat(64) });
  });
  if (called.error) throw new Error(`consulting: ${called.error.code} ${called.error.message}`);
  return { ...v, status: "IN_CONSULTATION", doctorUserId: doctor.userId };
}

/** Finishes a visit as the owner, with the visit guard off inside one transaction (finishing needs a signed note and the doctor's day). */
async function complete(id) {
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await owner.query("ALTER TABLE encounter DISABLE TRIGGER encounter_guard");
    await owner.query("UPDATE encounter SET status = 'COMPLETED', completed_at = now(), version = version + 1 WHERE id = $1", [id]);
    await owner.query("ALTER TABLE encounter ENABLE TRIGGER encounter_guard");
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK");
    throw e;
  }
}

/**
 * Writes an order, one item and its charge in transaction `c`, as the app does. `over` changes a table's
 * columns: { order, item, charge }; `noCharge` skips the charge.
 */
async function placeInSql(c, v, { service = svc.cbc, tariffId = tariff.cbcCash, amount = 30_000, over = {}, noCharge = false } = {}) {
  const orderId = await insert(c, "clinical_order", { encounter_id: v.id, patient_id: v.patient_id, ordered_by_staff_id: v.doctor_staff_id, ...over.order });
  const itemId = await insert(c, "clinical_order_item", { order_id: orderId, encounter_id: v.id, patient_id: v.patient_id, service_id: service.id, priority: "ROUTINE", ...over.item });
  let chargeId = null;
  if (!noCharge) {
    chargeId = await insert(c, "charge", {
      patient_id: v.patient_id,
      encounter_id: v.id,
      source_type: "OPD_ORDER_ITEM",
      source_id: itemId,
      service_id: service.id,
      price_list_id: v.price_list_id,
      tariff_id: tariffId,
      amount_paise: amount,
      service_date: today,
      ...over.charge,
    });
  }
  return { orderId, itemId, chargeId };
}

/** A committed order of one CBC on a cash consulting visit: { v, orderId, itemId, chargeId }. */
async function ordered(opts = {}) {
  const v = opts.v ?? (await consulting());
  const out = await inTx(app, v.doctorUserId, (c) => placeInSql(c, v, opts));
  if (out.error) throw new Error(`ordered: ${out.error.code} ${out.error.message}`);
  return { v, ...out.value };
}

const reverseSql = (c, v, itemId, over = {}) =>
  insert(c, "charge", {
    patient_id: v.patient_id,
    encounter_id: v.id,
    source_type: "OPD_ORDER_ITEM",
    source_id: itemId,
    entry_type: "REVERSAL",
    service_id: svc.cbc.id,
    price_list_id: v.price_list_id,
    tariff_id: tariff.cbcCash,
    amount_paise: 30_000,
    service_date: today,
    ...over,
  });
const cancelSql = (c, itemId, over = "") => c.query(`UPDATE clinical_order_item SET status = 'CANCELLED', cancel_reason = 'Patient declined', version = version + 1 ${over} WHERE id = $1`, [itemId]);

/** Pays the given charges of visit `v` with one receipt in the cashier's session; the error code or null. */
async function payOrderCharges(v, charges, { receipt = {}, allocation = {} } = {}) {
  const total = charges.reduce((s, c) => s + c.amount, 0);
  const out = await inTx(app, cashierUser.userId, async (c) => {
    const id = await insert(c, "receipt", {
      receipt_no: await nextReceiptNo(c),
      cashier_session_id: cashierUser.sessionId,
      patient_id: v.patient_id,
      encounter_id: v.id,
      amount_paise: total,
      mode: "CASH",
      ...receipt,
    });
    for (const ch of charges) await insert(c, "receipt_allocation", { receipt_id: id, charge_id: ch.chargeId, amount_paise: ch.amount, ...allocation });
    return id;
  });
  return { code: out.error?.code ?? null, id: out.value, message: out.error?.message };
}

// ---- Orders and items (HIS11)

describe("clinical_order and clinical_order_item (HIS11)", () => {
  it("a valid order, item and charge commit; the database sets the time and the version", async () => {
    const v = await consulting();
    const out = await inTx(app, v.doctorUserId, (c) => placeInSql(c, v, { over: { order: { ordered_at: "2020-01-01T00:00:00Z" }, item: { version: 9, note: "fasting sample" } } }));
    expect(out.error).toBeNull();
    const [item] = await q(owner, "SELECT version, status::text AS status, note, cancelled_at FROM clinical_order_item WHERE id = $1", [out.value.itemId]);
    expect(item).toEqual({ version: 0, status: "ORDERED", note: "fasting sample", cancelled_at: null });
    const [order] = await q(owner, "SELECT ordered_at > now() - interval '1 minute' AS fresh FROM clinical_order WHERE id = $1", [out.value.orderId]);
    expect(order.fresh).toBe(true);
  });

  it("an order is written only by the visit's own doctor", async () => {
    const v = await consulting();
    expect(await appCode((c) => placeInSql(c, v), cashierUser.userId)).toBe("HIS11");
    expect(await appCode((c) => placeInSql(c, v), frontOfficeId)).toBe("HIS11");
    const other = await doctorIn(ctx, w.department.id);
    expect(await appCode((c) => placeInSql(c, v), other.userId)).toBe("HIS11");
    expect(await appCode((c) => placeInSql(c, v, { over: { order: { ordered_by_staff_id: other.staffId } } }), v.doctorUserId)).toBe("HIS11");
  });

  it("only while the patient is with the doctor", async () => {
    const waiting = await waitingVisit();
    expect(await appCode((c) => placeInSql(c, waiting), w.doctor.userId)).toBe("HIS11");
    // A finished visit takes no new order either (finishing needs a signed note; the guard is on the status alone).
    const done = await consulting();
    await complete(done.id);
    expect(await appCode((c) => placeInSql(c, done), w.doctor.userId)).toBe("HIS11");
  });

  it("needs an allergy review of this visit", async () => {
    const v = await consulting({ review: false });
    expect(await appCode((c) => placeInSql(c, v), v.doctorUserId)).toBe("HIS11");
    // Another visit's review does not count.
    const other = await consulting();
    expect(other.id).not.toBe(v.id);
    expect(await appCode((c) => placeInSql(c, v), v.doctorUserId)).toBe("HIS11");
  });

  it("an item is for its order's visit and patient, an active test or procedure, and starts ORDERED", async () => {
    const v = await consulting();
    const other = await consulting();
    const otherPatient = await createPatient(ctx.prisma);
    expect(await appCode((c) => placeInSql(c, v, { service: w.services.paid, tariffId: tariff.consultCash }), v.doctorUserId)).toBe("HIS11"); // a consultation
    expect(await appCode((c) => placeInSql(c, v, { over: { order: {}, item: { patient_id: otherPatient.id } } }), v.doctorUserId)).toBe("HIS11");
    expect(
      await appCode(async (c) => {
        const orderId = await insert(c, "clinical_order", { encounter_id: v.id, patient_id: v.patient_id, ordered_by_staff_id: v.doctor_staff_id });
        await insert(c, "clinical_order_item", { order_id: orderId, encounter_id: other.id, patient_id: other.patient_id, service_id: svc.cbc.id, priority: "ROUTINE" });
      }, v.doctorUserId),
    ).toBe("HIS11"); // an item of another visit in this order
    expect(await appCode((c) => placeInSql(c, v, { noCharge: true, over: { item: { status: "CANCELLED", cancel_reason: "Patient declined", cancelled_at: new Date().toISOString() } } }), v.doctorUserId)).toBe("HIS11");
    // An inactive service.
    const inactive = await createService(ctx.prisma, { category: "INVESTIGATION", departmentId: w.department.id });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: inactive.code, amountPaise: 100 }]);
    const off = await owner.query("UPDATE billable_service SET active = false WHERE id = $1", [inactive.id]).then(() => null, (e) => e.code);
    if (off === null) {
      const t = (await q(owner, "SELECT id::text AS id FROM tariff WHERE service_id = $1", [inactive.id]))[0].id;
      expect(await appCode((c) => placeInSql(c, v, { service: inactive, tariffId: t, amount: 100 }), v.doctorUserId)).toBe("HIS11");
    }
  });

  it("the same service twice while the first is not cancelled is refused; after a cancellation it is allowed", async () => {
    const { v, itemId } = await ordered();
    const second = await inTx(app, v.doctorUserId, (c) => placeInSql(c, v));
    expect(second.error?.code).toBe("23505");
    expect(second.error?.constraint).toBe("clinical_order_item_one_active");
    expect((await inTx(app, v.doctorUserId, async (c) => { await cancelSql(c, itemId); await reverseSql(c, v, itemId); })).error).toBeNull();
    expect((await inTx(app, v.doctorUserId, (c) => placeInSql(c, v))).error).toBeNull();
  });

  it("an item is charged (or its exception written), and an order has an item, in the transaction that writes them", async () => {
    const v = await consulting();
    expect(await appCode((c) => placeInSql(c, v, { noCharge: true }), v.doctorUserId)).toBe("HIS11");
    expect(await appCode((c) => insert(c, "clinical_order", { encounter_id: v.id, patient_id: v.patient_id, ordered_by_staff_id: v.doctor_staff_id }), v.doctorUserId)).toBe("HIS11");
  });

  it("an item moves only ORDERED to CANCELLED, by the visit's doctor, and its charge is reversed in that transaction", async () => {
    const { v, itemId } = await ordered();
    expect(await appCode((c) => cancelSql(c, itemId), cashierUser.userId)).toBe("HIS11"); // not the doctor
    expect(await appCode((c) => cancelSql(c, itemId), v.doctorUserId)).toBe("HIS11"); // no reversal at commit
    expect(await appCode((c) => c.query("UPDATE clinical_order_item SET status = 'CANCELLED', cancel_reason = 'Patient declined' WHERE id = $1", [itemId]), v.doctorUserId)).toBe("HIS11"); // version not moved
    expect(await appCode((c) => c.query("UPDATE clinical_order_item SET status = 'CANCELLED', cancel_reason = 'no', version = version + 1 WHERE id = $1", [itemId]), v.doctorUserId)).toBe("23514"); // reason too short
    expect(await appCode((c) => c.query("UPDATE clinical_order_item SET status = 'CANCELLED', version = version + 1 WHERE id = $1", [itemId]), v.doctorUserId)).toBe("23514"); // no reason
    const ok = await inTx(app, v.doctorUserId, async (c) => {
      await cancelSql(c, itemId);
      await reverseSql(c, v, itemId);
    });
    expect(ok.error).toBeNull();
    const [row] = await q(owner, "SELECT status::text AS status, version, cancel_reason, cancelled_at IS NOT NULL AS stamped FROM clinical_order_item WHERE id = $1", [itemId]);
    expect(row).toEqual({ status: "CANCELLED", version: 1, cancel_reason: "Patient declined", stamped: true });
    // A cancelled item never moves again, back or on.
    expect(await ownerCode((c) => c.query("UPDATE clinical_order_item SET status = 'ORDERED', cancel_reason = NULL, cancelled_at = NULL, version = version + 1 WHERE id = $1", [itemId]), { userId: v.doctorUserId })).toBe("HIS11");
    expect(await ownerCode((c) => c.query("UPDATE clinical_order_item SET cancel_reason = 'Another reason', version = version + 1 WHERE id = $1", [itemId]), { userId: v.doctorUserId })).toBe("HIS11");
  });

  it("what an item is never changes, and a paid item is never cancelled", async () => {
    const { v, itemId, chargeId } = await ordered();
    for (const set of ["note = 'changed'", "priority = 'URGENT'", `service_id = '${svc.urine.id}'`]) {
      expect(await ownerCode((c) => c.query(`UPDATE clinical_order_item SET ${set}, version = version + 1 WHERE id = $1`, [itemId]), { userId: v.doctorUserId }), set).toBe("HIS11");
    }
    for (const col of ["note", "priority", "service_id", "encounter_id", "cancelled_at"]) {
      expect(await sqlCode(`UPDATE clinical_order_item SET ${col} = ${col} WHERE id = $1`, [itemId], v.doctorUserId), col).toBe("42501");
    }
    const paid = await payOrderCharges(v, [{ chargeId, amount: 30_000 }]);
    expect(paid.code).toBeNull();
    expect(await appCode(async (c) => { await cancelSql(c, itemId); await reverseSql(c, v, itemId); }, v.doctorUserId)).toBe("HIS11");
  });
});

// ---- Charges and reversals (HIS12)

describe("charge for an order item (HIS12)", () => {
  it("is written on the hospital date of ordering, for the item's own visit, patient and service, at the first price in force", async () => {
    const v = await consulting();
    expect(await appCode((c) => placeInSql(c, v, { over: { charge: { service_date: addDays(today, -1) } } }), v.doctorUserId)).toBe("HIS12");
    expect(await appCode((c) => placeInSql(c, v, { over: { charge: { service_date: addDays(today, 1) } } }), v.doctorUserId)).toBe("HIS12");
    expect(await appCode((c) => placeInSql(c, v, { amount: 29_999 }), v.doctorUserId)).toBe("HIS12"); // not the tariff's amount
    expect(await appCode((c) => placeInSql(c, v, { tariffId: tariff.cbcPanel, amount: 25_000 }), v.doctorUserId)).toBe("HIS12"); // a panel's row on the cash list
    expect(await appCode((c) => placeInSql(c, v, { tariffId: tariff.urineCash, amount: 20_000 }), v.doctorUserId)).toBe("HIS12"); // another service's row
    const other = await consulting();
    expect(await appCode(async (c) => {
      const x = await placeInSql(c, v, { noCharge: true });
      await insert(c, "charge", { patient_id: other.patient_id, encounter_id: other.id, source_type: "OPD_ORDER_ITEM", source_id: x.itemId, service_id: svc.cbc.id, price_list_id: other.price_list_id, tariff_id: tariff.cbcCash, amount_paise: 30_000, service_date: today });
    }, v.doctorUserId)).toBe("HIS12"); // a charge on another visit for this item
    expect(await appCode((c) => placeInSql(c, v, { over: { charge: { source_id: v.id } } }), v.doctorUserId)).toBe("HIS12"); // the source is not an item
    // A panel visit's item is charged to the panel at the panel's row.
    const pv = await consulting({ panel: true });
    expect((await inTx(app, pv.doctorUserId, (c) => placeInSql(c, pv, { tariffId: tariff.cbcPanel, amount: 25_000 }))).error).toBeNull();
  });

  it("a REVERSAL repeats the cancelled item's CHARGE exactly, once, and only of an order item", async () => {
    const { v, itemId, chargeId } = await ordered();
    // The item must be cancelled first.
    expect(await appCode((c) => reverseSql(c, v, itemId), v.doctorUserId)).toBe("HIS12");
    expect(await appCode(async (c) => { await cancelSql(c, itemId); await reverseSql(c, v, itemId, { amount_paise: 29_000 }); }, v.doctorUserId)).toBe("HIS12");
    expect(await appCode(async (c) => { await cancelSql(c, itemId); await reverseSql(c, v, itemId, { service_date: addDays(today, 1) }); }, v.doctorUserId)).toBe("HIS12");
    expect(await appCode(async (c) => { await cancelSql(c, itemId); await reverseSql(c, v, itemId, { source_id: v.id, source_type: "OPD_CONSULTATION" }); }, v.doctorUserId)).toBe("HIS12");
    const twice = await inTx(app, v.doctorUserId, async (c) => {
      await cancelSql(c, itemId);
      await reverseSql(c, v, itemId);
      await reverseSql(c, v, itemId);
    });
    expect(twice.error?.code).toBe("23505");
    expect((await inTx(app, v.doctorUserId, async (c) => { await cancelSql(c, itemId); await reverseSql(c, v, itemId); })).error).toBeNull();
    expect((await q(owner, "SELECT count(*)::int AS n FROM charge WHERE source_id = $1", [itemId]))[0].n).toBe(2);
    expect(chargeId).toBeTruthy();
  });

  it("a paid charge is not reversed, and a reversed charge is not paid", async () => {
    const paidOne = await ordered();
    expect((await payOrderCharges(paidOne.v, [{ chargeId: paidOne.chargeId, amount: 30_000 }])).code).toBeNull();
    // The item guard is off here so the charge guard's own rule is reached.
    expect(
      await ownerCode(
        async (c) => {
          await c.query("UPDATE clinical_order_item SET status = 'CANCELLED', cancel_reason = 'Patient declined', cancelled_at = now(), version = version + 1 WHERE id = $1", [paidOne.itemId]);
          await reverseSql(c, paidOne.v, paidOne.itemId);
        },
        { disable: [["clinical_order_item", "clinical_order_item_guard"]], userId: paidOne.v.doctorUserId },
      ),
    ).toBe("HIS12");

    const reversed = await ordered();
    expect((await inTx(app, reversed.v.doctorUserId, async (c) => { await cancelSql(c, reversed.itemId); await reverseSql(c, reversed.v, reversed.itemId); })).error).toBeNull();
    const pay = await payOrderCharges(reversed.v, [{ chargeId: reversed.chargeId, amount: 30_000 }]);
    expect(pay.code).toBe("HIS12");
    // Even with the item back to ORDERED (guard off), the reversal row alone refuses the allocation.
    const sneaky = await ownerCode(
      async (c) => {
        await c.query("UPDATE clinical_order_item SET status = 'ORDERED', cancel_reason = NULL, cancelled_at = NULL WHERE id = $1", [reversed.itemId]);
        const receiptId = await insert(c, "receipt", { receipt_no: await nextReceiptNo(c), cashier_session_id: cashierUser.sessionId, patient_id: reversed.v.patient_id, encounter_id: reversed.v.id, amount_paise: 30_000, mode: "CASH" });
        await insert(c, "receipt_allocation", { receipt_id: receiptId, charge_id: reversed.chargeId, amount_paise: 30_000 });
      },
      { disable: [["clinical_order_item", "clinical_order_item_guard"]], userId: cashierUser.userId },
    );
    expect(sneaky).toBe("HIS12");
  });

  it("charges and reversals are never changed or deleted", async () => {
    const { v, chargeId } = await ordered();
    expect(await sqlCode("UPDATE charge SET amount_paise = 1 WHERE id = $1", [chargeId], v.doctorUserId)).toBe("42501");
    expect(await sqlCode("DELETE FROM charge WHERE id = $1", [chargeId], v.doctorUserId)).toBe("42501");
    expect(await ownerCode((c) => c.query("UPDATE charge SET amount_paise = 1 WHERE id = $1", [chargeId]), { userId: v.doctorUserId })).toBe("HIS12");
  });
});

// ---- Receipts for orders (HIS12)

describe("receipts and allocations for order items (HIS12)", () => {
  it("pay the visit's order charges while it is with the doctor, one receipt for several items that add up", async () => {
    const v = await consulting();
    const a = await inTx(app, v.doctorUserId, (c) => placeInSql(c, v));
    const b = await inTx(app, v.doctorUserId, (c) => placeInSql(c, v, { service: svc.urine, tariffId: tariff.urineCash, amount: 20_000 }));
    expect(a.error).toBeNull();
    expect(b.error).toBeNull();
    const charges = [
      { chargeId: a.value.chargeId, amount: 30_000 },
      { chargeId: b.value.chargeId, amount: 20_000 },
    ];
    expect((await payOrderCharges(v, charges.slice(0, 1))).code).toBeNull();
    expect((await payOrderCharges(v, charges.slice(0, 1))).code).toBe("23505"); // paid once
    expect((await payOrderCharges(v, charges.slice(1), { receipt: { amount_paise: 19_999 } })).code).toBe("HIS12"); // receipt and allocation must add up
    expect((await payOrderCharges(v, charges.slice(1), { allocation: { amount_paise: 19_999 } })).code).toBe("HIS12");
    expect((await payOrderCharges(v, charges.slice(1))).code).toBeNull();
  });

  it("a finished visit's orders can still be paid; a visit not yet with the doctor has none to pay", async () => {
    const { v, chargeId } = await ordered();
    await complete(v.id);
    expect((await payOrderCharges(v, [{ chargeId, amount: 30_000 }])).code).toBeNull();
    // A receipt for a visit that is only WAITING (its fee already paid or free) is refused.
    const waiting = await waitingVisit();
    const out = await inTx(app, cashierUser.userId, async (c) => {
      await insert(c, "receipt", { receipt_no: await nextReceiptNo(c), cashier_session_id: cashierUser.sessionId, patient_id: waiting.patient_id, encounter_id: waiting.id, amount_paise: 100, mode: "CASH" });
    });
    expect(out.error?.code).toBe("HIS12");
  });
});

// ---- Grants

describe("grants for orders", () => {
  it("his_app inserts and selects; it never deletes, and changes only an item's cancel columns", async () => {
    const rows = (
      await owner.query(
        `SELECT t AS "table",
                has_table_privilege('his_app', t, 'SELECT') AS sel, has_table_privilege('his_app', t, 'INSERT') AS ins,
                has_table_privilege('his_app', t, 'UPDATE') AS upd, has_table_privilege('his_app', t, 'DELETE') AS del
           FROM unnest(ARRAY['clinical_order', 'clinical_order_item']) t`,
      )
    ).rows;
    expect(rows).toEqual([
      { table: "clinical_order", sel: true, ins: true, upd: false, del: false },
      { table: "clinical_order_item", sel: true, ins: true, upd: false, del: false },
    ]);
    const cols = await owner.query(
      `SELECT table_name, array_agg(column_name::text ORDER BY column_name) AS cols FROM information_schema.column_privileges
        WHERE grantee = 'his_app' AND privilege_type = 'UPDATE' AND table_name IN ('clinical_order', 'clinical_order_item') GROUP BY table_name`,
    );
    expect(Object.fromEntries(cols.rows.map((r) => [r.table_name, r.cols]))).toEqual({ clinical_order_item: ["cancel_reason", "status", "version"] });
    const { v, orderId } = await ordered();
    expect(await sqlCode("UPDATE clinical_order SET ordered_at = now() WHERE id = $1", [orderId], v.doctorUserId)).toBe("42501");
    expect(await sqlCode("DELETE FROM clinical_order WHERE id = $1", [orderId], v.doctorUserId)).toBe("42501");
    expect(await ownerCode((c) => c.query("UPDATE clinical_order SET ordered_at = now() WHERE id = $1", [orderId]), { userId: v.doctorUserId })).toBe("HIS11");
  });

  it("the CHECKs: a note is clean, one line and at most 500 characters; the priority is Routine or Urgent", async () => {
    const v = await consulting();
    const noteCode = (note) => appCode((c) => placeInSql(c, v, { over: { item: { note } } }), v.doctorUserId);
    expect(await noteCode("a  b")).toBe("23514");
    expect(await noteCode("")).toBe("23514");
    expect(await noteCode("x".repeat(501))).toBe("22001");
    expect(await noteCode("fasting​sample")).toBe("23514");
    expect(await appCode((c) => placeInSql(c, v, { over: { item: { priority: "STAT" } } }), v.doctorUserId)).toBe("22P02");
  });

  it("his_report reads ids, services, priorities and statuses, never the note or the cancel reason, and writes nothing", async () => {
    report = new pg.Client({ connectionString: testDb().appUrl.replace(/\/\/[^@]+@/, "//") });
    const priv = async (table, column) => (await owner.query("SELECT has_column_privilege('his_report', $1, $2, 'SELECT') AS ok", [table, column])).rows[0].ok;
    expect(await priv("clinical_order_item", "note")).toBe(false);
    expect(await priv("clinical_order_item", "cancel_reason")).toBe(false);
    for (const col of ["id", "service_id", "priority", "status", "encounter_id", "patient_id", "cancelled_at"]) expect(await priv("clinical_order_item", col), col).toBe(true);
    expect(await priv("clinical_order", "ordered_at")).toBe(true);
    for (const t of ["clinical_order", "clinical_order_item"]) {
      for (const p of ["INSERT", "UPDATE", "DELETE"]) {
        expect((await owner.query("SELECT has_table_privilege('his_report', $1, $2) AS ok", [t, p])).rows[0].ok, `${t} ${p}`).toBe(false);
      }
    }
  });
});
