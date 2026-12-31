// Independent probes of the slice 24 probe fixes (dcverify). Each test fails on the code as fixed.
import { randomUUID } from "node:crypto";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, key } from "#test/ward-care-fixtures.js";
import { icuWorld, staffOf } from "#test/icu-chart-fixtures.js";
import { P, pharmacyWorld, receiptLine, stockUp } from "#test/pharmacy-fixtures.js";
import { WARD_DISPENSE_SCOPE, createWardDispense } from "#modules/pharmacy/features/ward-dispensing/ward-dispensing.service.js";

const APPROVALS = "/api/v1/approvals";
let ctx;
let w;
let pw;
let ph;
let exec;
let head;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "silent" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = (await icuWorld(ctx)).w;
  pw = await pharmacyWorld(ctx);
  ph = pw.pharmacist;
  w.nurseA.staffId ??= await staffOf(w.nurseA);
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
}, 300_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const sync = () => ctx.clock.set(new Date());
const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (res, status = 201) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

async function plantCharge(admission, paise, entry = "CHARGE", sourceId = randomUUID()) {
  const c = await ownerClient();
  try {
    await c.query("ALTER TABLE charge DISABLE TRIGGER charge_guard");
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await c.query(
      `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, price_list_id, amount_paise, quantity, service_date, description)
       SELECT a.patient_id, a.encounter_id, 'OT_ITEM_USE', $2::uuid, $3::billing_charge_entry, e.price_list_id, $4::bigint, 1, hospital_today(), 'Planted ledger row'
         FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
      [admission.id, sourceId, entry, paise],
    );
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.query("ALTER TABLE charge ENABLE TRIGGER charge_guard");
    await c.end();
  }
  return sourceId;
}

const advise = async (a) => {
  sync();
  ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-advice`, { expectedDepartureAt: inHours(3), note: null }, key()));
};
const clearPharmacy = async (a) => ok(await ph.browser.post(`${IP}/admissions/${a.id}/discharge-clearances/pharmacy`, {}, key()));
const okFinal = async (a) => ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final`, {}, key())).bill;
const requestRefund = (a, bill) => exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: null }, key());
async function approve(id) {
  expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
  const hash = (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
  return head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: hash });
}
const payRefund = async (refundId) => {
  const [{ version }] = await rows("SELECT version FROM billing_refund WHERE id = $1", [refundId]);
  return w.o.cashier.browser.post(`${BILLING}/refunds/${refundId}/pay`, { version, mode: "CASH", reference: null }, key());
};

/** The real prisma, except that every transaction waits for `gate` after its work and before it commits; `ready` fires then. */
function holdingPrisma(real, gate, ready) {
  return new Proxy(real, {
    get(target, prop) {
      if (prop === "$transaction") {
        return (cb, opts) =>
          target.$transaction(
            async (tx) => {
              const out = await cb(tx);
              ready();
              await gate;
              return out;
            },
            { ...opts, timeout: 30_000 },
          );
      }
      const v = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** A verified medicine order with stock for the admission; returns { orderId, batchId }. */
async function verifiedOrder(a) {
  const batchNo = `V${randomUUID().slice(0, 8).toUpperCase()}`;
  await stockUp(pw, [receiptLine(pw, "CET-10", batchNo, { quantity: 40 })]);
  const [batch] = await rows("SELECT b.id::text AS id FROM drug_batch b JOIN drug_item i ON i.id = b.item_id WHERE i.code = 'CET-10' AND b.batch_no = $1", [batchNo]);
  const order = ok(
    await w.doctor.browser.post(
      `${IP}/admissions/${a.id}/medication-orders`,
      { itemId: pw.item["CET-10"], dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null },
      key(),
    ),
  ).order;
  ok(await ph.browser.post(`${P}/medication-orders/${order.id}/verify`, { version: order.version }, key()), 200);
  return { orderId: order.id, batchId: batch.id };
}

describe("DC-P3 fix: paying a refund races a late charge", () => {
  it("a refund is not paid while a ward dispense that makes the final bill not current is being written", async () => {
    const { admission: a } = await cashWardPatient(ctx, w);
    await backdateArrival(a, 0.1);
    const { orderId, batchId } = await verifiedOrder(a);
    await advise(a);
    await clearPharmacy(a);
    await plantCharge(a, 400_000); // 9,000 deposit - 4,000 charges: 5,000 to refund
    const bill = await okFinal(a);
    const req = ok(await requestRefund(a, bill));
    ok(await approve(req.approvalRequests[0].id), 200);

    // The pharmacist dispenses to the ward (a late charge on the admission); its transaction is held open just before it commits.
    let release;
    const gate = new Promise((r) => (release = r));
    let readyNow;
    const ready = new Promise((r) => (readyNow = r));
    const body = { admissionId: a.id, lines: [{ orderId, quantity: 10, batchId }] };
    const dispensing = createWardDispense({
      prisma: holdingPrisma(ctx.prisma, gate, readyNow),
      ctx: { userId: ph.user.id, requestId: randomUUID() },
      idem: { key: randomUUID(), scope: WARD_DISPENSE_SCOPE, requestHash: fingerprint(WARD_DISPENSE_SCOPE, body) },
      body,
      now: new Date(),
    });
    await ready; // the charge is written, not committed
    const paying = payRefund(req.refunds[0].id);
    await Promise.race([paying, sleep(1500)]);
    release();
    const [paid] = await Promise.all([paying, dispensing]);

    const [{ current }] = await rows("SELECT ip_bill_is_current($1::uuid) AS current", [bill.id]);
    expect(current).toBe(false); // the dispense made the final bill not current
    const [{ s }] = await rows("SELECT status::text AS s FROM billing_refund WHERE id = $1", [req.refunds[0].id]);
    expect({ pay: paid.status, refund: s }).toEqual({ pay: 409, refund: "APPROVED" });
  }, 120_000);
});

describe("DC-P3 fix: a refund approved on a superseded final bill", () => {
  it("leaves the cashier's Refunds to pay list once it can no longer be paid", async () => {
    const { admission: a } = await cashWardPatient(ctx, w);
    await backdateArrival(a, 0.1);
    await advise(a);
    await clearPharmacy(a);
    await plantCharge(a, 400_000);
    const bill = await okFinal(a);
    const req = ok(await requestRefund(a, bill));
    ok(await approve(req.approvalRequests[0].id), 200);
    await plantCharge(a, 100_000); // a late charge: the bill is made again, the approval above is dead
    ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "A late charge was posted after the bill" }, key()));
    const dead = req.refunds[0].id;
    expect((await payRefund(dead)).status).toBe(409); // it cannot be paid (the fix)
    const [{ version }] = await rows("SELECT version FROM billing_refund WHERE id = $1", [dead]);
    expect((await exec.browser.post(`${BILLING}/refunds/${dead}/withdraw`, { version })).status).toBe(409); // nor withdrawn
    const listed = [];
    let cursor;
    do {
      const page = ok(await w.o.cashier.browser.get(`${BILLING}/refunds/to-pay${cursor ? `?cursor=${cursor}` : ""}`), 200);
      listed.push(...page.refunds.map((r) => r.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(listed).not.toContain(dead);
  }, 120_000);
});

describe("DC-P6 neighbour: a credit made of a settlement", () => {
  it("the whole credit is requested after a settlement was taken and a charge reversed: deposit first, then the settlement (slice 25, DCV-2 settled by SE20)", async () => {
    const { admission: a } = await cashWardPatient(ctx, w);
    await backdateArrival(a, 0.1);
    await advise(a);
    await clearPharmacy(a);
    const big = await plantCharge(a, 1_000_000); // an implant, 10,000
    await plantCharge(a, 400_000); // 4,000 more: 14,000 charges - 9,000 deposit = 5,000 due
    const bill = await okFinal(a);
    expect(bill.amountDuePaise).toBe(500_000);
    ok(await w.o.cashier.browser.post(`${BILLING}/admissions/${a.id}/settlement`, { finalBillId: bill.id, amountPaise: 500_000, mode: "CASH", reference: null }, key()));
    await plantCharge(a, 1_000_000, "REVERSAL", big); // the implant was charged in error: 10,000 is the patient's again
    const again = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "The implant was charged in error" }, key())).bill;
    expect(again.depositToRefundPaise).toBe(1_000_000); // 9,000 deposit + 5,000 settlement - 4,000 charges
    const res = await requestRefund(a, again);
    expect(res.status, JSON.stringify(res.body)).toBe(201); // without it the gate pass is refused (a positive balance needs a refund request)
    const parts = res.body.refunds.map((r) => [r.receiptKind, r.amountPaise]);
    expect(parts).toEqual([
      ["DEPOSIT", 900_000],
      ["SETTLEMENT", 100_000],
    ]); // the whole 10,000 credit: the 9,000 deposit, then 1,000 of the 5,000 settlement
    expect(res.body.refunds.reduce((sum, r) => sum + r.amountPaise, 0)).toBe(again.depositToRefundPaise);
  }, 120_000);
});

describe("DC-P7 fix: the contract header", () => {
  it("no longer says that opening the bill account writes no ACCESS row", async () => {
    const { readFileSync } = await import("node:fs");
    const header = readFileSync(new URL("../../shared/src/contracts/discharge.js", import.meta.url), "utf8");
    expect(header).not.toMatch(/Opening the bill account is read-only and writes no ACCESS row/);
  });
});
