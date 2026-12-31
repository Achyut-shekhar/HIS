// Billing after the other ways a stay ends (slice 25, E8, SE20): the final bill, settlement, refund and discharge credit on an ENDED or end-recorded admission with
// no gate pass; the refund split across deposit and settlement receipts (DCV-2); the payee after a death; the Dues page; the guards tried in SQL as the app role.
// Synthetic data. Every test makes its own admission (a fresh bed of ward A).
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, careWorld, key } from "#test/ward-care-fixtures.js";

const APPROVALS = "/api/v1/approvals";
let ctx;
let w;
let exec;
let head;
let witness;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  witness = (await rows("SELECT staff_id::text AS id FROM app_user WHERE id = $1", [w.resident.user?.id ?? w.resident.userId]))[0].id;
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

async function rows(sql, params = []) {
  return (await ownerExec(sql, params)).rows;
}
const sync = () => ctx.clock.set(new Date());
const uid = (login) => login.user?.id ?? login.userId;
const ok = (res, status = 201) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
async function rawAs(login, fn) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [uid(login)]);
    await fn();
    return null;
  } catch (e) {
    return `${e.code} ${e.message}`;
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}

/** A ledger row planted as the owner with the charge guard off (a charge of an OT item, or its reversal). */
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

const lamaBody = () => ({
  counsellingDone: true,
  counselledById: null,
  risksExplained: "Explained that leaving now risks worsening of the infection and need for ventilation.",
  reasonCategory: "FINANCIAL",
  reasonText: "Family cannot stay",
  formSignedBy: "RELATIVE",
  patientUnableToSign: false,
  signerName: "Test Relative",
  signerRelation: "SON",
  witnessStaffId: witness,
  formSignedAt: new Date().toISOString(),
  paperFormNo: null,
});
const abscondBody = () => ({
  noticedAt: new Date().toISOString(),
  lastSeenAt: new Date(Date.now() - 600_000).toISOString(),
  searchDone: "Searched the ward, canteen and gate with security.",
  msInformedAt: new Date().toISOString(),
  relativesInformed: false,
  relativeName: null,
  relativeRelation: null,
  relativeInformedAt: null,
  securityInformed: true,
  policeInformed: false,
  policeStation: null,
  policeReference: null,
  policeNotInformedReason: "Not a medico-legal case; family to inform",
});
const deathBody = () => ({
  timeOfDeath: new Date().toISOString(),
  resuscitationAttempted: false,
  resuscitationNote: null,
  cause: { immediate: { text: "Septic shock", interval: "2 days" }, antecedentB: { text: "Pneumonia", interval: "5 days" }, antecedentC: null, otherConditions: null, mannerOfDeath: "NATURAL" },
  medicoLegal: false,
  medicoLegalNote: null,
});

async function patient() {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, 0.1);
  sync();
  return admission;
}
const lama = async (a) => ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/lama`, lamaBody(), key())).endRecord;
const abscond = async (a) => ok(await w.nurseA.browser.post(`${IP}/admissions/${a.id}/absconding`, abscondBody(), key())).endRecord;
const die = async (a) => ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/death`, deathBody(), key())).endRecord;
const leave = async (rec) => ok(await w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version }), 200);
const statusOf = async (a) => (await rows("SELECT status::text AS s FROM admission WHERE id = $1", [a.id]))[0].s;
const makeFinal = (a) => exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final`, {}, key());
const okFinal = async (a) => ok(await makeFinal(a)).bill;
const finalAgain = async (a, bill) => ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "The implant was charged in error" }, key())).bill;
const account = async (a) => ok(await exec.browser.get(`${BILLING}/admissions/${a.id}/bill`), 200).account;
const settle = (a, bill, amountPaise) =>
  w.o.cashier.browser.post(`${BILLING}/admissions/${a.id}/settlement`, { finalBillId: bill.id, amountPaise, mode: "CASH", reference: null }, key());
const requestRefund = (a, bill, extra = {}) => exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: null, ...extra }, key());
async function approve(id) {
  expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
  const hash = (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
  return head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: hash });
}
async function duesOf(a, query = "") {
  let cursor = null;
  for (let page = 0; page < 40; page += 1) {
    const sep = query ? "&" : "";
    const res = ok(await exec.browser.get(`${BILLING}/dues?${query}${cursor ? `${sep}cursor=${cursor}` : ""}`), 200);
    const row = res.rows.find((r) => r.admissionId === a.id);
    if (row) return row;
    cursor = res.nextCursor;
    if (!cursor) return null;
  }
  throw new Error("dues: too many pages");
}

describe("the final bill after the other ends (E8)", () => {
  it("is not loosened for a patient with no end record: a live advice and the pharmacy clearance are still needed", async () => {
    const a = await patient();
    const res = await makeFinal(a);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("final_bill_blocked");
    expect(res.body.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(["NO_LIVE_ADVICE", "PHARMACY_CLEARANCE_MISSING"]));
  });

  it("is made for an absconded patient (stay already ended) with no advice and no pharmacy clearance", async () => {
    const a = await patient();
    await abscond(a);
    expect(await statusOf(a)).toBe("ENDED");
    const before = await account(a);
    expect(before.readiness.finalBill).toEqual({ ready: true, reasons: [] });
    expect(before.youCan.makeFinal).toBe(true);
    expect(before.youCan.issueGatePass).toBe(false);
    const bill = await okFinal(a);
    expect(bill).toMatchObject({ kind: "FINAL", status: "LIVE", current: true });
    const again = await makeFinal(a);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("final_bill_exists");
  });

  it("is made for a LAMA recorded and waiting to leave, and stays current when the patient leaves", async () => {
    const a = await patient();
    const rec = await lama(a);
    expect(await statusOf(a)).toBe("IN_WARD");
    const bill = await okFinal(a);
    await leave(rec);
    expect(await statusOf(a)).toBe("ENDED");
    expect((await account(a)).finalBillCurrent).toBe(true);
    expect(bill.current).toBe(true);
  });
});

describe("settlement, refund and credit on an ended admission, and DCV-2 (SE20)", () => {
  it("splits the whole credit at the paisa: the deposit first, then the settlement, never above a receipt's room", async () => {
    const a = await patient();
    const rec = await lama(a);
    const big = await plantCharge(a, 1_000_001); // an implant
    await plantCharge(a, 400_000);
    const bill = await okFinal(a);
    expect(bill.amountDuePaise).toBe(500_001); // 1,400,001 charges - 900,000 deposit
    await leave(rec);
    expect(await statusOf(a)).toBe("ENDED");
    ok(await settle(a, bill, 500_001)); // on the ended admission, no gate pass
    await plantCharge(a, 1_000_001, "REVERSAL", big); // the implant was charged in error
    const again = await finalAgain(a, bill);
    expect(again.depositToRefundPaise).toBe(1_000_001);
    const res = await requestRefund(a, again);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.refunds.map((r) => [r.receiptKind, r.amountPaise, r.kind])).toEqual([
      ["DEPOSIT", 900_000, "DEPOSIT"],
      ["SETTLEMENT", 100_001, "DEPOSIT"],
    ]);
    expect(res.body.refunds.every((r) => r.payee === null)).toBe(true);
    const rows1 = await rows(
      "SELECT r.kind::text AS kind, f.amount_paise::text AS amount FROM billing_refund f JOIN receipt r ON r.id = f.receipt_id JOIN admission a ON a.encounter_id = r.encounter_id WHERE a.id = $1 ORDER BY r.kind",
      [a.id],
    );
    expect(rows1).toEqual([
      { kind: "DEPOSIT", amount: "900000" },
      { kind: "SETTLEMENT", amount: "100001" },
    ]);
    // Nothing is left to request while these two stand.
    const second = await requestRefund(a, again);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("no_credit_to_refund");
    // The settlement receipt has 400,000 of room left: one paisa more is refused by the database, as the app role.
    const [{ id: settlementReceipt }] = await rows("SELECT r.id::text AS id FROM receipt r JOIN admission a ON a.encounter_id = r.encounter_id WHERE a.id = $1 AND r.kind = 'SETTLEMENT'", [a.id]);
    const over = await rawAs(exec, () =>
      app.query("INSERT INTO billing_refund (receipt_id, amount_paise, reason_code, final_bill_id) VALUES ($1::uuid, 400001, 'DISCHARGE_EXCESS', $2::uuid)", [settlementReceipt, again.id]),
    );
    expect(over).toMatch(/^HIS23/);
    // Approval and payment of a refund of settlement money: the same engine, the same guards.
    const pending = res.body.approvalRequests.map((r) => r.id);
    for (const id of pending) expect((await approve(id)).status).toBe(200);
    const [paid] = await rows("SELECT count(*)::int AS n FROM billing_refund f JOIN receipt r ON r.id = f.receipt_id JOIN admission a ON a.encounter_id = r.encounter_id WHERE a.id = $1 AND f.status = 'APPROVED'", [a.id]);
    expect(paid.n).toBe(2);
    const pay = await w.o.cashier.browser.post(`${BILLING}/refunds/${res.body.refunds[1].id}/pay`, { version: 1, mode: "CASH", reference: null }, key());
    expect(pay.status, JSON.stringify(pay.body)).toBe(200);
    expect((await account(a)).money.depositRefundsPaidPaise).toBe(100_001); // the balance counts the refund paid on the settlement receipt
  }, 180_000);

  it("takes a discharge credit on an ended admission (dues accepted) and then the Dues page no longer lists it", async () => {
    const a = await patient();
    await abscond(a);
    await plantCharge(a, 1_400_001);
    const noBill = await duesOf(a);
    expect(noBill).toMatchObject({ endKind: "ABSCONDED", state: "FINAL_BILL_NOT_MADE", amountDuePaise: null, finalBill: null, credit: null, payerKind: "CASH", daysSinceEnd: 0, youCan: { openBill: true } });
    const bill = await okFinal(a);
    const due = await duesOf(a);
    expect(due).toMatchObject({ state: "AMOUNT_DUE", amountDuePaise: 500_001, finalBill: { id: bill.id, current: true }, credit: null });
    const proposed = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/discharge-credit`, { finalBillId: bill.id, reason: "DUES_ACCEPTED", payerReference: null, note: "The family cannot pay; the dues are accepted by the hospital." }, key()));
    expect((await duesOf(a)).credit).toEqual({ status: "PENDING" });
    expect((await approve(proposed.approvalRequest.id)).status).toBe(200);
    expect(await duesOf(a)).toBeNull();
  }, 180_000);

  it("asks for the payee after a death (422 refund_payee_required) and stores it; the database refuses a refund without it (HIS33)", async () => {
    const a = await patient();
    await die(a);
    const bill = await okFinal(a); // no advice, no pharmacy clearance: a death needs neither
    expect(bill.current).toBe(true);
    const bare = await requestRefund(a, bill);
    expect(bare.status).toBe(422);
    expect(bare.body.code).toBe("refund_payee_required");
    const half = await requestRefund(a, bill, { payeeName: "Test Relative" });
    expect(half.status).toBe(422); // both or neither: the contract refuses it
    const named = await requestRefund(a, bill, { payeeName: "Test Relative", payeeRelation: "Son" });
    expect(named.status, JSON.stringify(named.body)).toBe(201);
    expect(named.body.refunds).toHaveLength(1);
    expect(named.body.refunds[0]).toMatchObject({ receiptKind: "DEPOSIT", amountPaise: 900_000, payee: { name: "Test Relative", relation: "Son" } });
    const stored = await rows("SELECT f.payee_name, f.payee_relation FROM billing_refund f JOIN receipt r ON r.id = f.receipt_id JOIN admission a ON a.encounter_id = r.encounter_id WHERE a.id = $1", [a.id]);
    expect(stored).toEqual([{ payee_name: "Test Relative", payee_relation: "Son" }]);
  }, 120_000);
});

describe("a departure against making the final bill", () => {
  it("both go through in either order: one live final bill, the admission ended, no failure", async () => {
    const a = await patient();
    const rec = await lama(a);
    await plantCharge(a, 400_000);
    const [dep, bill] = await Promise.all([
      w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version }),
      makeFinal(a),
    ]);
    expect([dep.status, bill.status], JSON.stringify([dep.body, bill.body])).toEqual([200, 201]);
    expect(await statusOf(a)).toBe("ENDED");
    const live = await rows("SELECT count(*)::int AS n FROM ip_bill b WHERE b.admission_id = $1 AND b.kind = 'FINAL' AND b.status = 'LIVE'", [a.id]);
    expect(live[0].n).toBe(1);
    expect((await account(a)).finalBillCurrent).toBe(true);
  }, 120_000);
});

describe("the Dues page (E8)", () => {
  it("needs billing.dues.read, and its query is enums and a cursor only", async () => {
    const doctor = await w.doctor.browser.get(`${BILLING}/dues`);
    expect(doctor.status).toBe(403);
    const cashier = await w.o.cashier.browser.get(`${BILLING}/dues?state=AMOUNT_DUE`);
    expect(cashier.status).toBe(200);
    expect(cashier.body).toMatchObject({ rows: expect.any(Array) });
    expect((await exec.browser.get(`${BILLING}/dues?state=EVERYTHING`)).status).toBe(422);
    expect((await exec.browser.get(`${BILLING}/dues?endKind=SOMETHING`)).status).toBe(422);
    expect((await exec.browser.get(`${BILLING}/dues?cursor=garbage`)).status).toBe(422);
    expect((await exec.browser.get(`${BILLING}/dues?patient=Asha`)).status).toBe(422);
  });

  it("filters by end kind and state; a discharged patient with dues would show too, an in-ward one never", async () => {
    const dead = await patient();
    const inWard = await patient();
    await die(dead);
    await plantCharge(dead, 1_400_001);
    await plantCharge(inWard, 1_400_001);
    // The death is recorded but the body has not left: the admission is not ENDED yet, so it is not on the page.
    expect(await duesOf(dead)).toBeNull();
    expect(await duesOf(inWard)).toBeNull();
    const gone = await patient();
    await abscond(gone);
    await plantCharge(gone, 1_400_001);
    expect(await duesOf(gone, "endKind=ABSCONDED")).toMatchObject({ endKind: "ABSCONDED", state: "FINAL_BILL_NOT_MADE" });
    expect(await duesOf(gone, "endKind=LAMA")).toBeNull();
    expect(await duesOf(gone, "state=AMOUNT_DUE")).toBeNull();
    expect(await duesOf(gone, "state=FINAL_BILL_NOT_MADE")).toMatchObject({ admissionId: gone.id });
    await okFinal(gone);
    expect(await duesOf(gone, "state=FINAL_BILL_NOT_MADE")).toBeNull();
    expect(await duesOf(gone, "state=AMOUNT_DUE")).toMatchObject({ amountDuePaise: 500_001, state: "AMOUNT_DUE" });
    // Settled in full: no longer a due.
    const bill = (await account(gone)).finalBill;
    ok(await settle(gone, bill, 500_001));
    expect(await duesOf(gone)).toBeNull();
  }, 240_000);
});

describe("the guards, as the app role (HIS23, HIS32, HIS33)", () => {
  it("ip_end_billable is true in the ward and after an absconding, and a refund of a settlement receipt needs a final bill", async () => {
    const a = await patient();
    const [before] = (await app.query("SELECT ip_end_billable($1::uuid) AS yes", [a.id])).rows;
    expect(before.yes).toBe(true);
    await abscond(a);
    const [after] = (await app.query("SELECT ip_end_billable($1::uuid) AS yes", [a.id])).rows;
    expect(after.yes).toBe(true);
    const [none] = (await app.query("SELECT ip_end_billable($1::uuid) AS yes", [randomUUID()])).rows;
    expect(none.yes).toBe(false);
    await plantCharge(a, 1_400_001);
    const bill = await okFinal(a);
    ok(await settle(a, bill, 500_001));
    const [{ id: settlementReceipt }] = await rows("SELECT r.id::text AS id FROM receipt r JOIN admission x ON x.encounter_id = r.encounter_id WHERE x.id = $1 AND r.kind = 'SETTLEMENT'", [a.id]);
    // No final bill: the subject CHECK (or the guard) refuses a refund of a settlement receipt.
    const bare = await rawAs(exec, () => app.query("INSERT INTO billing_refund (receipt_id, amount_paise, reason_code) VALUES ($1::uuid, 100, 'DISCHARGE_EXCESS')", [settlementReceipt]));
    expect(bare).toMatch(/^(23514|HIS23)/);
    // A payee on a row that is not a refund of the credit is refused by the shape CHECK.
    const stray = await rawAs(exec, () =>
      app.query("INSERT INTO billing_refund (receipt_id, amount_paise, reason_code, payee_name, payee_relation) VALUES ($1::uuid, 100, 'DISCHARGE_EXCESS', 'A Name', 'Son')", [settlementReceipt]),
    );
    expect(stray).toMatch(/^(23514|HIS23)/);
    // One half of the payee is refused too.
    expect(await rawAs(exec, () => app.query("INSERT INTO billing_refund (receipt_id, amount_paise, reason_code, final_bill_id, payee_name) VALUES ($1::uuid, 100, 'DISCHARGE_EXCESS', $2::uuid, 'A Name')", [settlementReceipt, bill.id]))).toMatch(/^(23514|HIS23)/);
  }, 120_000);

  it("a refund after a death without a payee is refused (HIS33), with one it passes the guard; a payee never changes afterwards (HIS12)", async () => {
    const a = await patient();
    await die(a);
    const bill = await okFinal(a);
    const [{ id: depositReceipt }] = await rows("SELECT r.id::text AS id FROM receipt r JOIN admission x ON x.encounter_id = r.encounter_id WHERE x.id = $1 AND r.kind = 'DEPOSIT'", [a.id]);
    const without = await rawAs(exec, () => app.query("INSERT INTO billing_refund (receipt_id, amount_paise, reason_code, final_bill_id) VALUES ($1::uuid, 100, 'DISCHARGE_EXCESS', $2::uuid)", [depositReceipt, bill.id]));
    expect(without).toMatch(/^HIS33/);
    const withPayee = await rawAs(exec, () =>
      app.query("INSERT INTO billing_refund (receipt_id, amount_paise, reason_code, final_bill_id, payee_name, payee_relation) VALUES ($1::uuid, 100, 'DISCHARGE_EXCESS', $2::uuid, 'A Name', 'Son')", [depositReceipt, bill.id]),
    );
    expect(withPayee).toBeNull();
    ok(await requestRefund(a, bill, { payeeName: "Test Relative", payeeRelation: "Son" }));
    const change = await rawAs(exec, () =>
      app.query("UPDATE billing_refund f SET payee_name = 'Somebody Else', version = version + 1 FROM receipt r JOIN admission x ON x.encounter_id = r.encounter_id WHERE r.id = f.receipt_id AND x.id = $1", [a.id]),
    );
    expect(change).toBeTruthy(); // column-level UPDATE grants stop it before the guard does
  }, 120_000);
});
