// The inpatient bill, settlement, deposit refund and discharge credit (slice 24, D5 to D7, D10, D13), through the real API on the real database,
// the guards (HIS32) tried in SQL as the app role. Synthetic data. Every test makes its own admission (a fresh bed of ward A), so the files
// that share this worker's database do not meet. Charges are planted as the owner (the bed-day census is tested in ip-bill-census.test.js).
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, careWorld, items, key, place } from "#test/ward-care-fixtures.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";

const APPROVALS = "/api/v1/approvals";
const MIN = 60_000;
let ctx;
let w;
let ph;
let exec;
let head;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  ph = (await pharmacyWorld(ctx)).pharmacist;
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const sync = () => ctx.clock.set(new Date());
const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();

/** Runs fn as the user in a transaction that is always rolled back: the error's SQLSTATE and text, or null when it succeeded. */
async function rawAs(user, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [user.user.id]);
    await fn();
    return null;
  } catch (e) {
    return `${e.code} ${e.message}`;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}

/**
 * Plants a ledger row on the admission as the owner, with the charge guard off for the insert (a real charge needs a visit, an order or a census
 * line; the bill reads the ledger, not where a row came from). Returns the row's source id.
 */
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

const topUp = async (admission, paise) => {
  const res = await w.o.cashier.browser.post(`${BILLING}/deposits`, { admissionId: admission.id, amountPaise: paise, mode: "CASH", reference: null }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.receipt;
};
const advise = async (admission) => {
  sync();
  const res = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-advice`, { expectedDepartureAt: inHours(3), note: null }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
};
const clearPharmacy = async (admission) => {
  const res = await ph.browser.post(`${IP}/admissions/${admission.id}/discharge-clearances/pharmacy`, {}, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
};
/** A cash patient in the ward with a deposit of 9,000 rupees; with advice and the pharmacy clearance when `ready`. */
async function patient({ ready = true } = {}) {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, 0.1);
  if (ready) {
    await advise(admission);
    await clearPharmacy(admission);
  }
  return admission;
}
const account = async (admission, who = exec) => (await who.browser.get(`${BILLING}/admissions/${admission.id}/bill`)).body.account;
const makeFinal = (admission, who = exec, k = key()) => who.browser.post(`${BILLING}/admissions/${admission.id}/bill/final`, {}, k);
const okFinal = async (admission) => {
  const res = await makeFinal(admission);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.bill;
};
const settle = (admission, bill, amountPaise, over = {}, who = w.o.cashier) =>
  who.browser.post(`${BILLING}/admissions/${admission.id}/settlement`, { finalBillId: bill.id, amountPaise, mode: "CASH", reference: null, ...over }, key());
const hashOf = async (id) => (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (id, who = head) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });
const codes = (body) => (body.reasons ?? []).map((r) => r.code);

describe("the inpatient bill account (D5)", () => {
  it("shows the ledger live, the money with a signed balance and every reason the final bill cannot be made yet", async () => {
    const a = await patient({ ready: false });
    await plantCharge(a, 1_200_000);
    const acc = await account(a);
    expect(acc).toMatchObject({ admissionId: a.id, status: "IN_WARD", payer: { kind: "CASH" }, finalBill: null, finalBillCurrent: null });
    expect(acc.totals).toMatchObject({ chargesPaise: 1_200_000, netChargesPaise: 1_200_000 });
    expect(acc.money).toMatchObject({ depositsPaise: 900_000, settlementsPaise: 0, balancePaise: -300_000, duePaise: 300_000, creditPaise: 0 });
    expect(acc.lines).toHaveLength(1);
    expect(acc.readiness.finalBill.ready).toBe(false);
    expect(acc.readiness.finalBill.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(["NO_LIVE_ADVICE", "PHARMACY_CLEARANCE_MISSING"]));
    expect(acc.youCan).toMatchObject({ makeInterim: true, makeFinal: true, makeFinalAgain: false, collectSettlement: false });
    expect((await w.desk.browser.get(`${BILLING}/admissions/${a.id}/bill`)).status).toBe(403);
    expect((await exec.browser.get(`${BILLING}/admissions/${randomUUID()}/bill`)).status).toBe(404);
  });

  it("finds the account by ward number and patient, with the signed balance; the ENDED filter does not show an admission in the ward", async () => {
    const a = await patient({ ready: false });
    await plantCharge(a, 1_000_000);
    const found = await exec.browser.post(`${BILLING}/ip-accounts/search`, { text: a.admissionNo, status: "IN_WARD" });
    expect(found.status).toBe(200);
    const entry = found.body.entries.find((e) => e.admissionId === a.id);
    expect(entry).toMatchObject({ payerKind: "CASH", balancePaise: -100_000, finalBill: null });
    const ended = await exec.browser.post(`${BILLING}/ip-accounts/search`, { text: a.admissionNo, status: "ENDED" });
    expect(ended.body.entries.find((e) => e.admissionId === a.id)).toBeUndefined();
    expect((await w.desk.browser.post(`${BILLING}/ip-accounts/search`, { text: "x" })).status).toBe(403);
  });
});

describe("interim and final bills (D5, D6)", () => {
  it("an interim bill needs no readiness, is numbered IB- and frozen, and many may be made", async () => {
    const a = await patient({ ready: false });
    await plantCharge(a, 250_000);
    const one = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/interim`, {}, key());
    expect(one.status, JSON.stringify(one.body)).toBe(201);
    expect(one.body.bill).toMatchObject({ kind: "INTERIM", status: "LIVE", billedThrough: null, totalPaise: 250_000, depositsPaise: 900_000 });
    expect(one.body.bill.number).toMatch(/^IB-\d{4}-\d{6}$/);
    await plantCharge(a, 50_000);
    const two = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/interim`, {}, key());
    expect(two.status).toBe(201);
    expect(two.body.bill.totalPaise).toBe(300_000);
    const again = (await exec.browser.get(`${BILLING}/ip-bills/${one.body.bill.id}`)).body.bill; // a snapshot: never recomputed
    expect(again.totalPaise).toBe(250_000);
    expect(again.lines).toHaveLength(1);
    expect((await account(a)).interimBills).toHaveLength(2);
    expect((await w.desk.browser.post(`${BILLING}/admissions/${a.id}/bill/interim`, {}, key())).status).toBe(403);
  });

  it("the final bill lists every reason at once while it cannot be made (409 final_bill_blocked)", async () => {
    const a = await patient({ ready: false });
    const ordered = await place(w.doctor.browser, a.id, items(w.tests.cbc));
    expect(ordered.status, JSON.stringify(ordered.body)).toBe(201);
    const res = await makeFinal(a);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("final_bill_blocked");
    expect(codes(res.body)).toEqual(expect.arrayContaining(["NO_LIVE_ADVICE", "PHARMACY_CLEARANCE_MISSING", "PENDING_LAB_ORDER"]));
    expect(res.body.reasons.find((r) => r.code === "PENDING_LAB_ORDER").count).toBe(1);
    expect((await rows("SELECT count(*)::int AS n FROM ip_bill WHERE admission_id = $1 AND kind = 'FINAL'", [a.id]))[0].n).toBe(0);
  });

  it("makes the final bill from a ready admission: FB- number, billed through today, lines equal the ledger, frozen; a plain second POST is final_bill_exists", async () => {
    const a = await patient();
    const first = await plantCharge(a, 400_000);
    await plantCharge(a, 100_000);
    await plantCharge(a, 400_000, "REVERSAL", first); // a reversal takes away the whole charge it reverses
    const bill = await okFinal(a);
    expect(bill).toMatchObject({ kind: "FINAL", status: "LIVE", totalPaise: 100_000, depositsPaise: 900_000, settlementsPaise: 0, balancePaise: 800_000, amountDuePaise: 0, depositToRefundPaise: 800_000 });
    expect(bill.number).toMatch(/^FB-\d{4}-\d{6}$/);
    expect(bill.lines.map((l) => l.amountPaise).sort((x, y) => x - y)).toEqual([-400_000, 100_000, 400_000]);
    expect(bill.packagesText ?? null).toBeNull();
    const sum = (await rows("SELECT sum(l.amount_paise)::text AS s FROM ip_bill_line l WHERE l.bill_id = $1", [bill.id]))[0].s;
    expect(Number(sum)).toBe(100_000);
    const second = await makeFinal(a);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("final_bill_exists");
    expect((await account(a)).finalBillCurrent).toBe(true);
  });

  it("replays one Idempotency-Key as the same bill; the key is for that admission only", async () => {
    const a = await patient();
    const k = key();
    const one = await makeFinal(a, exec, k);
    const two = await makeFinal(a, exec, k);
    expect(one.status).toBe(201);
    expect(two.status).toBe(201);
    expect(two.headers["idempotent-replayed"]).toBe("true");
    expect(two.body.bill.id).toBe(one.body.bill.id);
    const other = await patient();
    expect((await makeFinal(other, exec, k)).status).toBe(422); // the same key for another admission is a different request
    expect((await rows("SELECT count(*)::int AS n FROM ip_bill WHERE admission_id = $1 AND kind = 'FINAL'", [a.id]))[0].n).toBe(1);
  });

  it("two final bills made at once make one (the other is final_bill_exists), and only one is live in SQL", async () => {
    const a = await patient();
    await plantCharge(a, 100_000);
    const [r1, r2, r3] = await Promise.all([makeFinal(a), makeFinal(a), makeFinal(a)]);
    const statuses = [r1, r2, r3].map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409]);
    expect([r1, r2, r3].filter((r) => r.status === 409).every((r) => r.body.code === "final_bill_exists")).toBe(true);
    expect((await rows("SELECT count(*)::int AS n FROM ip_bill WHERE admission_id = $1 AND kind = 'FINAL' AND status = 'LIVE'", [a.id]))[0].n).toBe(1);
  });

  it("a late charge, a late credit or a late deposit makes the bill not current (read from the ledger); making it again supersedes it", async () => {
    const a = await patient();
    await plantCharge(a, 300_000);
    const bill = await okFinal(a);
    expect((await account(a)).finalBillCurrent).toBe(true);
    await plantCharge(a, 20_000); // a charge after the bill
    let acc = await account(a);
    expect(acc.finalBillCurrent).toBe(false);
    expect(acc.youCan).toMatchObject({ makeFinalAgain: true, collectSettlement: false, requestRefund: false, proposeCredit: false });
    expect((await settle(a, bill, 1_000)).status).toBe(409);
    const stale = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: null }, key());
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("bill_not_current");
    const wrong = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: randomUUID(), reason: "Charges came in after the bill" }, key());
    expect(wrong.status).toBe(409);
    const again = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "Charges came in after the bill" }, key());
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(again.body.bill.totalPaise).toBe(320_000);
    expect(again.body.bill.id).not.toBe(bill.id);
    const history = await rows("SELECT status::text AS s, supersedes_id::text AS prev FROM ip_bill WHERE admission_id = $1 AND kind = 'FINAL' ORDER BY created_at", [a.id]);
    expect(history).toEqual([{ s: "SUPERSEDED", prev: null }, { s: "LIVE", prev: bill.id }]);
    acc = await account(a);
    expect(acc.finalBillCurrent).toBe(true);
    expect(acc.finalBillHistory).toHaveLength(1);
    // a deposit taken after the bill also moves it out of date
    await topUp(a, 50_000);
    expect((await account(a)).finalBillCurrent).toBe(false);
  });

  it("a final bill made again needs a reason (422), the same readiness and the bill it replaces to be live", async () => {
    const a = await patient();
    const bill = await okFinal(a);
    expect((await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "short" }, key())).status).toBe(422);
    expect((await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "Making it again to check", price: 1 }, key())).status).toBe(422);
    await plantCharge(a, 10_000);
    const done = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "Charges came in after the bill" }, key());
    expect(done.status).toBe(201);
    const stale = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "Charges came in after the bill" }, key());
    expect(stale.status).toBe(409); // the bill it names is not the live one now
  });

  it("print writes an ACCESS row; nobody without the permission reads a bill", async () => {
    const a = await patient();
    const bill = await okFinal(a);
    const reader = await loginAs(ctx, { roles: ["billing_executive"] }); // a reader of its own: an ACCESS row is written once per session, patient and 15 minutes
    const printed = await reader.browser.get(`${BILLING}/ip-bills/${bill.id}/print`);
    expect(printed.status).toBe(200);
    expect(printed.body.bill.id).toBe(bill.id);
    expect(printed.body.printedBy.fullName).toBeTruthy();
    expect((await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND user_id = $1", [reader.user.id]))[0].n).toBeGreaterThan(0);
    expect((await w.desk.browser.get(`${BILLING}/ip-bills/${bill.id}`)).status).toBe(403);
    expect((await exec.browser.get(`${BILLING}/ip-bills/${randomUUID()}`)).status).toBe(404);
  });

  it("bill numbers are gap free: the refused and the replayed tries take none", async () => {
    const a = await patient({ ready: false });
    await makeFinal(a); // blocked: no number is taken
    const b = await patient();
    await okFinal(b);
    await makeFinal(b); // final_bill_exists: none taken
    for (const kind of ["INTERIM", "FINAL"]) {
      const nums = (await rows("SELECT split_part(number, '-', 3)::int AS n FROM ip_bill WHERE kind = $1 ORDER BY 1", [kind])).map((r) => r.n);
      expect(nums.length).toBeGreaterThan(0);
      expect(nums).toEqual(Array.from({ length: nums.length }, (_, i) => nums[0] + i));
      if (kind === "FINAL") expect(nums[0]).toBe(1);
    }
  });
});

describe("the settlement (D7)", () => {
  it("takes at most the amount due, in the cashier's session, as a SETTLEMENT receipt; the balance then reads zero", async () => {
    const a = await patient();
    await plantCharge(a, 1_500_000); // deposits 9,000 rupees: 6,000 due
    const bill = await okFinal(a);
    expect(bill).toMatchObject({ amountDuePaise: 600_000, depositToRefundPaise: 0 });
    expect((await settle(a, bill, 700_000)).body).toMatchObject({ code: "settlement_exceeds_due", duePaise: 600_000 });
    expect((await settle(a, bill, 0)).status).toBe(422);
    expect((await settle(a, bill, 1_000, { mode: "CARD" })).status).toBe(422); // a card needs a reference
    expect((await settle(a, bill, 1_000, { reference: "X1" })).status).toBe(422); // cash takes none
    expect((await settle(a, bill, 1_000, { price: 1 })).status).toBe(422);
    expect((await settle(a, bill, 600_000, {}, exec)).status).toBe(403);
    const part = await settle(a, bill, 250_000);
    expect(part.status, JSON.stringify(part.body)).toBe(201);
    expect(part.body.receipt).toMatchObject({ kind: "SETTLEMENT", amountPaise: 250_000, admissionId: a.id });
    expect(part.body.receipt.receiptNo).toMatch(/^RC-\d{4}-\d{6}$/);
    expect(part.body.account.money).toMatchObject({ settlementsPaise: 250_000, duePaise: 350_000, balancePaise: -350_000 });
    expect((await account(a)).finalBillCurrent).toBe(true); // a settlement does not make the bill out of date
    const rest = await settle(a, bill, 350_000, { mode: "UPI", reference: "UPI-777" });
    expect(rest.status).toBe(201);
    expect(rest.body.account.money).toMatchObject({ duePaise: 0, balancePaise: 0 });
    const none = await settle(a, bill, 100);
    expect(none.status).toBe(409);
    expect(none.body.code).toBe("settlement_not_allowed");
    expect((await rows("SELECT count(*)::int AS n FROM receipt_allocation x JOIN receipt r ON r.id = x.receipt_id WHERE r.encounter_id = $1", [a.encounterId]))[0].n).toBe(0);
  });

  it("replays one key as the same receipt, and is refused without a final bill or against another admission's bill", async () => {
    const a = await patient();
    await plantCharge(a, 1_000_000);
    const noBill = await w.o.cashier.browser.post(`${BILLING}/admissions/${a.id}/settlement`, { finalBillId: randomUUID(), amountPaise: 1_000, mode: "CASH", reference: null }, key());
    expect(noBill.status).toBe(409);
    const bill = await okFinal(a);
    const k = key();
    const body = { finalBillId: bill.id, amountPaise: 20_000, mode: "CASH", reference: null };
    const one = await w.o.cashier.browser.post(`${BILLING}/admissions/${a.id}/settlement`, body, k);
    const two = await w.o.cashier.browser.post(`${BILLING}/admissions/${a.id}/settlement`, body, k);
    expect(one.status).toBe(201);
    expect(two.body.receipt.id).toBe(one.body.receipt.id);
    expect((await rows("SELECT count(*)::int AS n FROM receipt WHERE encounter_id = $1 AND kind = 'SETTLEMENT'", [a.encounterId]))[0].n).toBe(1);
    const b = await patient();
    await plantCharge(b, 1_000_000);
    const other = await settle(b, bill, 1_000);
    expect(other.status).toBe(409);
  });

  it("the database refuses a settlement receipt without a current final bill, or above the amount due (HIS32), and a deleted or changed one", async () => {
    const a = await patient();
    await plantCharge(a, 1_000_000);
    const insert = (admission, paise) => async () =>
      app.query(
        `INSERT INTO receipt (receipt_no, cashier_session_id, patient_id, encounter_id, kind, amount_paise, mode)
         SELECT 'RC-0000-000000', (SELECT id FROM cashier_session WHERE cashier_user_id = $1 AND status = 'OPEN' LIMIT 1), a.patient_id, a.encounter_id, 'SETTLEMENT', $3::bigint, 'CASH' FROM admission a WHERE a.id = $2::uuid`,
        [w.o.cashier.user.id, admission.id, paise],
      );
    expect(await rawAs(w.o.cashier, insert(a, 1_000))).toMatch(/^HIS32/); // no final bill yet
    const bill = await okFinal(a);
    expect(await rawAs(w.o.cashier, insert(a, 200_000))).toMatch(/^HIS32/); // 1,000,000 charges - 900,000 deposits: only 100,000 is due
    expect(bill.amountDuePaise).toBe(100_000);
    expect(await rawAs(w.o.cashier, () => app.query("DELETE FROM receipt WHERE encounter_id = $1", [a.encounterId]))).toMatch(/^42501/);
  });
});

describe("the refund of the deposit left over (D7)", () => {
  it("is computed by the server and split oldest first over the deposit receipts (SE20), one refund and one approval each", async () => {
    const a = await patient();
    await topUp(a, 300_000);
    await topUp(a, 100_000);
    await plantCharge(a, 100_000); // deposits 13,000 rupees, charges 1,000: 12,000 comes back, from the 9,000 receipt and then the 3,000 one
    const bill = await okFinal(a);
    expect(bill.depositToRefundPaise).toBe(1_200_000);
    const typed = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, amountPaise: 1, note: null }, key());
    expect(typed.status).toBe(422); // an amount is never typed
    expect((await w.o.cashier.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: null }, key())).status).toBe(403);
    const res = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: "Patient asked" }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.refunds.map((r) => r.amountPaise)).toEqual([900_000, 300_000]);
    expect(res.body.refunds.every((r) => r.kind === "DEPOSIT" && r.receiptKind === "DEPOSIT" && r.status === "PENDING")).toBe(true);
    expect(res.body.approvalRequests).toHaveLength(2);
    const reasons = await rows("SELECT DISTINCT reason_code FROM billing_refund WHERE final_bill_id = $1", [bill.id]);
    expect(reasons).toEqual([{ reason_code: "DISCHARGE_EXCESS" }]);
    const acc = await account(a);
    expect(acc.refundRequested).toBe(true);
    expect(acc.youCan.requestRefund).toBe(false);
    const again = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: null }, key());
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("no_credit_to_refund"); // the requested refunds count against the credit
  });

  it("a replayed key answers the same refunds; each is approved by a second person (not the maker) and none is approved once the bill is out of date", async () => {
    const a = await patient();
    await topUp(a, 300_000);
    await plantCharge(a, 100_000); // 12,000 - 1,000: 11,000 comes back, 9,000 and 2,000
    const bill = await okFinal(a);
    const k = key();
    const body = { finalBillId: bill.id, note: null };
    const one = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, body, k);
    const two = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, body, k);
    expect(one.status).toBe(201);
    expect(two.body.refunds.map((r) => r.id)).toEqual(one.body.refunds.map((r) => r.id));
    expect(one.body.refunds.map((r) => r.amountPaise)).toEqual([900_000, 200_000]);
    const [first, second] = one.body.approvalRequests;
    expect((await approve(first.id, exec)).status).toBe(403); // the maker holds no approve permission
    const ok = await approve(first.id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    await plantCharge(a, 5_000); // a charge after the bill
    const late = await approve(second.id);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("bill_not_current");
    expect((await rows("SELECT status::text AS s FROM billing_refund WHERE id = (SELECT subject_id FROM approval_request WHERE id = $1)", [second.id]))[0].s).toBe("PENDING");
  });

  it("refuses a refund with no credit (409 no_credit_to_refund) and the database refuses an amount above the receipt's unrefunded part", async () => {
    const a = await patient();
    await plantCharge(a, 1_000_000); // the patient owes
    const bill = await okFinal(a);
    const none = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: null }, key());
    expect(none.status).toBe(409);
    expect(none.body.code).toBe("no_credit_to_refund");
    const receiptId = (await rows("SELECT id::text AS id FROM receipt WHERE encounter_id = $1 AND kind = 'DEPOSIT' LIMIT 1", [a.encounterId]))[0].id;
    const insert = (paise, finalBillId) => () =>
      app.query("INSERT INTO billing_refund (charge_id, receipt_id, amount_paise, reason_code, note, final_bill_id) VALUES (NULL, $1, $2, 'DISCHARGE_EXCESS', 'x', $3)", [receiptId, paise, finalBillId]);
    expect(await rawAs(exec, insert(900_001, bill.id))).not.toBeNull(); // more than the receipt
    expect(await rawAs(exec, insert(100_000, null))).not.toBeNull(); // a discharge refund is bound to a final bill
    expect(await rawAs(exec, insert(100_000, bill.id))).not.toBeNull(); // there is no credit: the bill's balance is negative
  });
});

describe("the discharge credit (D7, DC4, DC15)", () => {
  const credit = (a, bill, over = {}, who = exec) =>
    who.browser.post(`${BILLING}/admissions/${a.id}/bill/discharge-credit`, { finalBillId: bill.id, reason: "DUES_ACCEPTED", payerReference: null, note: "Dues accepted by the trust, letter on file", ...over }, key());

  it("is proposed for the amount due, computed by the server; the reason fields follow the reason", async () => {
    const a = await patient();
    await plantCharge(a, 1_100_000);
    const bill = await okFinal(a);
    expect((await credit(a, bill, { reason: "PAYER_WILL_PAY", payerReference: null, note: null })).status).toBe(422); // a payer needs a reference
    const cash = await credit(a, bill, { reason: "PAYER_WILL_PAY", payerReference: "TPA-2027-001", note: null });
    expect(cash.status).toBe(422); // a cash admission has no payer to wait for
    expect((await credit(a, bill, { note: "short" })).status).toBe(422);
    expect((await credit(a, bill, { payerReference: "X" })).status).toBe(422);
    expect((await credit(a, bill, { amountPaise: 1 })).status).toBe(422);
    expect((await credit(a, bill, {}, w.o.cashier)).status).toBe(403);
    const res = await credit(a, bill);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.credit).toMatchObject({ status: "PENDING", amountPaise: 200_000, reason: "DUES_ACCEPTED", payerReference: null, finalBill: { id: bill.id, number: bill.number } });
    const second = await credit(a, bill);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("discharge_credit_exists");
    expect((await account(a)).dischargeCredit).toMatchObject({ status: "PENDING", amountPaise: 200_000 });
  });

  it("is refused with nothing due (409 nothing_due) and for a bill that is out of date (409 bill_not_current)", async () => {
    const a = await patient();
    await plantCharge(a, 500_000);
    const bill = await okFinal(a);
    const none = await credit(a, bill);
    expect(none.status).toBe(409);
    expect(none.body.code).toBe("nothing_due");
    const b = await patient();
    await plantCharge(b, 1_300_000);
    const billB = await okFinal(b);
    await plantCharge(b, 1_000);
    expect((await credit(b, billB)).body.code).toBe("bill_not_current");
  });

  it("is approved by a second person with a recent re-authentication, bound to the final bill: the maker cannot, and approval after the bill was made again is refused", async () => {
    const a = await patient();
    await plantCharge(a, 1_400_000);
    const bill = await okFinal(a);
    const res = await credit(a, bill);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.approvalRequest.id;
    expect((await approve(id, exec)).status).toBe(403); // the maker has no approve permission
    ctx.clock.advance(6 * MIN);
    try {
      const stale = await approve(id);
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe("reauth_required");
      expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
      const ok = await approve(id);
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    } finally {
      sync();
    }
    expect((await account(a)).dischargeCredit).toMatchObject({ status: "APPROVED", amountPaise: 500_000, decidedBy: expect.anything() });
    expect((await rows("SELECT status::text AS s FROM ip_discharge_credit WHERE final_bill_id = $1", [bill.id]))[0].s).toBe("APPROVED");
    // a late charge and the bill made again: the approved credit is for the old bill and stops counting
    await plantCharge(a, 10_000);
    const again = await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "Charges came in after the bill" }, key());
    expect(again.status).toBe(201);
    expect((await account(a)).dischargeCredit).toBeNull();
  });

  it("a request waiting on a bill that is made again cannot be approved (409), and the head or the superintendent may reject it", async () => {
    const a = await patient();
    await plantCharge(a, 1_400_000);
    const bill = await okFinal(a);
    const res = await credit(a, bill);
    const id = res.body.approvalRequest.id;
    await plantCharge(a, 10_000);
    expect((await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "Charges came in after the bill" }, key())).status).toBe(201);
    expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
    const late = await approve(id);
    expect(late.status, JSON.stringify(late.body)).toBe(409);
    expect((await reauth(ctx, w.ms.browser, w.ms.user)).status).toBe(204);
    const rej = await w.ms.browser.post(`${APPROVALS}/${id}/reject`, { note: "The bill was made again" });
    expect(rej.status, JSON.stringify(rej.body)).toBe(200);
  });

  it("the database refuses a credit row written outside the approvals engine's path (HIS32) and a delete", async () => {
    const a = await patient();
    await plantCharge(a, 1_400_000);
    const bill = await okFinal(a);
    const res = await credit(a, bill);
    expect(res.status).toBe(201);
    const row = (await rows("SELECT id::text AS id FROM ip_discharge_credit WHERE final_bill_id = $1", [bill.id]))[0];
    expect(await rawAs(exec, () => app.query("UPDATE ip_discharge_credit SET status = 'APPROVED' WHERE id = $1", [row.id]))).toMatch(/^HIS32/);
    expect(await rawAs(exec, () => app.query("UPDATE ip_discharge_credit SET amount_paise = 1 WHERE id = $1", [row.id]))).not.toBeNull();
    expect(await rawAs(exec, () => app.query("DELETE FROM ip_discharge_credit WHERE id = $1", [row.id]))).toMatch(/^42501/);
  });
});

describe("the bill tables in SQL as the app role (HIS32)", () => {
  it("refuses a snapshot that does not say what the ledger says, a bill of a number the counter did not hand out, an edit and a delete", async () => {
    const a = await patient();
    await plantCharge(a, 100_000);
    const bill = await okFinal(a);
    const insert = (total, number) => () =>
      app.query(
        `INSERT INTO ip_bill (admission_id, patient_id, encounter_id, kind, number, status, billed_through, price_list_id, total_paise, net_charges_paise, deposits_paise, settlements_paise, deposit_refunds_paid_paise, balance_paise)
         SELECT a.id, a.patient_id, a.encounter_id, 'INTERIM', $2, 'LIVE', NULL, e.price_list_id, $3::bigint, $3::bigint, 900000, 0, 0, 900000 - $3::bigint
           FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
        [a.id, number, total],
      );
    expect(await rawAs(exec, insert(999, "IB-2627-000999"))).not.toBeNull();
    expect(await rawAs(exec, () => app.query("UPDATE ip_bill SET number = 'FB-0000-000001' WHERE id = $1", [bill.id]))).not.toBeNull();
    expect(await rawAs(exec, () => app.query("UPDATE ip_bill SET status = 'SUPERSEDED' WHERE id = $1", [bill.id]))).not.toBeNull(); // no successor at commit
    expect(await rawAs(exec, () => app.query("DELETE FROM ip_bill WHERE id = $1", [bill.id]))).toMatch(/^42501/);
    expect(await rawAs(exec, () => app.query("DELETE FROM ip_bill_line WHERE bill_id = $1", [bill.id]))).toMatch(/^42501/);
    expect(await rawAs(exec, () => app.query("UPDATE ip_bill_line SET amount_paise = 1 WHERE bill_id = $1", [bill.id]))).not.toBeNull();
  });
});
