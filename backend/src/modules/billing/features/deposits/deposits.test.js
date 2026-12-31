// Deposits through the API (slice 16, spec AD3, AD5): taking a deposit in the cashier's own session, the deposit status that gates the
// bed, the waiver (asked by the desk, approved by the billing head), cancelling an admission and refunding its deposit, the deposits and
// low-balance list, and the day close and accounts CSV with deposits in them. Each route with a permitted user and one without. Synthetic data.
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { IP, allot, consentBody, ipWorld, key, recordConsent, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { openSession } from "#test/opd-fixtures.js";

const BILLING = "/api/v1/billing";
const APPROVALS = "/api/v1/approvals";
const GENERAL_MIN = 500_000; // the seeded provisional minimum of the GENERAL class
const GENERAL_LOW = 200_000;
const NOBODY = "11111111-1111-4111-8111-111111111111";

let ctx;
let w;
let head;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await ipWorld(ctx);
  head = await loginAs(ctx, { roles: ["billing_head"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 180_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const sqlOf = async (sql, params) => (await ownerExec(sql, params)).rows;
const cashAdmission = async () => startAdmission(w, (await waitingRequest(ctx, w)).requestId);
const panelAdmission = async () => startAdmission(w, (await waitingRequest(ctx, w)).requestId, { panel: true });
const deposit = (admissionId, amountPaise, over = {}, who = w.o.cashier) =>
  who.browser.post(`${BILLING}/deposits`, { admissionId, amountPaise, mode: "CASH", reference: null, ...over }, key());
const deposits = (admissionId, who = w.o.billing) => who.browser.get(`${BILLING}/admissions/${admissionId}/deposits`);
const detail = async (id) => (await w.desk.browser.get(`${IP}/admissions/${id}`)).body.admission;
const hashOf = async (id) => (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (id, who = head) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });
const askWaiver = async (a, reason = "Family will pay at discharge", who = w.desk) =>
  who.browser.post(`${IP}/admissions/${a.id}/deposit-waivers`, { version: (await detail(a.id)).version, reason }, key());
/** Cancels the admission (STARTED, with whatever deposits it has). */
async function cancel(a) {
  const d = await detail(a.id);
  const res = await w.desk.browser.post(`${IP}/admissions/${a.id}/cancel`, { version: d.version, reason: "Family chose another hospital" }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

describe("POST /billing/deposits", () => {
  it("takes a deposit in the cashier's session: a DEPOSIT receipt with an RC number, no allocations, and the balance", async () => {
    const a = await cashAdmission();
    const res = await deposit(a.id, 300_000);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.receipt).toMatchObject({ kind: "DEPOSIT", admissionId: a.id, admissionNo: a.admissionNo, amountPaise: 300_000, mode: "CASH", reference: null, refund: null });
    expect(res.body.receipt.number).toMatch(/^RC-\d{4}-\d{6}$/);
    expect(res.body.receipt.patient).toMatchObject({ uhid: a.patient.uhid, fullName: a.patient.fullName });
    expect(res.body.balance).toMatchObject({ depositsPaise: 300_000, depositRefundsPaidPaise: 0, netChargesPaise: 0, balancePaise: 300_000, lowBalancePaise: GENERAL_LOW, isLow: false, canRefund: false });
    const row = (await sqlOf("SELECT kind::text AS kind, (SELECT count(*)::int FROM receipt_allocation x WHERE x.receipt_id = r.id) AS allocations FROM receipt r WHERE r.id = $1", [res.body.receipt.id]))[0];
    expect(row).toEqual({ kind: "DEPOSIT", allocations: 0 });
    const top = await deposit(a.id, 100_000, { mode: "UPI", reference: "UPI-REF-1" }); // a top-up
    expect(top.status).toBe(201);
    expect(top.body.balance.balancePaise).toBe(400_000);
    const view = (await w.o.cashier.browser.get(`${BILLING}/receipts/${res.body.receipt.id}`)).body.receipt;
    expect(view).toMatchObject({ kind: "DEPOSIT", admission: { id: a.id, admissionNo: a.admissionNo }, lines: [] });
    expect((await w.o.billing.browser.get(`${BILLING}/receipts/${res.body.receipt.id}`)).status).toBe(200); // the billing desk reads deposit receipts
    expect((await w.desk.browser.get(`${BILLING}/receipts/${res.body.receipt.id}`)).status).toBe(403);
  });

  it("a replay of the same key answers the same receipt; a new key makes another", async () => {
    const a = await cashAdmission();
    const k = key();
    const body = { admissionId: a.id, amountPaise: 10_000, mode: "CASH", reference: null };
    const one = await w.o.cashier.browser.post(`${BILLING}/deposits`, body, k);
    const two = await w.o.cashier.browser.post(`${BILLING}/deposits`, body, k);
    expect(two.status).toBe(201);
    expect(two.headers["idempotent-replayed"]).toBe("true");
    expect(two.body.receipt.id).toBe(one.body.receipt.id);
    expect((await sqlOf("SELECT count(*)::int AS n FROM receipt WHERE encounter_id = $1", [a.encounterId]))[0].n).toBe(1);
  });

  it("is refused for an unknown admission (404), a cancelled one (409 deposit_not_allowed), a typed price or a missing reference (422), and without a session (409)", async () => {
    expect((await deposit(NOBODY, 1000)).status).toBe(404);
    const a = await cashAdmission();
    const bad = await w.o.cashier.browser.post(`${BILLING}/deposits`, { admissionId: a.id, amountPaise: 1000, mode: "CARD", reference: null }, key());
    expect(bad.status).toBe(422);
    const extra = await w.o.cashier.browser.post(`${BILLING}/deposits`, { admissionId: a.id, amountPaise: 1000, mode: "CASH", reference: null, balancePaise: 5 }, key());
    expect(extra.status).toBe(422);
    expect((await deposit(a.id, 0)).status).toBe(422);
    expect((await deposit(a.id, 12.5)).status).toBe(422);
    const noSession = await loginAs(ctx, { roles: ["cashier"] });
    expect((await deposit(a.id, 1000, {}, noSession)).status).toBe(409);
    await cancel(a);
    const late = await deposit(a.id, 1000);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("deposit_not_allowed");
  });

  it("is for the cashier only: the desk, the billing executive, the ward nurse and front office are refused", async () => {
    const a = await cashAdmission();
    for (const who of [w.desk, w.o.billing, w.nurseA, w.o.frontOffice]) expect((await deposit(a.id, 1000, {}, who)).status).toBe(403);
  });
});

describe("the deposit status and the bed", () => {
  it("a cash admission is short until deposits reach the class minimum; then a bed is allotted (deposit_short before)", async () => {
    const a = await cashAdmission();
    const consented = await recordConsent(w, a.id);
    expect(consented.deposit).toMatchObject({ status: "SHORT", minimumPaise: GENERAL_MIN, depositedPaise: 0, shortByPaise: GENERAL_MIN });
    expect(consented.blockers).toEqual(["DEPOSIT_SHORT"]);
    const body = { bedId: w.bedsA.general[2], version: consented.version, classDifferenceReason: null };
    const short = await w.desk.browser.post(`${IP}/admissions/${a.id}/allotment`, body, key());
    expect(short.status).toBe(409);
    expect(short.body.code).toBe("deposit_short");
    expect((await deposit(a.id, GENERAL_MIN - 100)).status).toBe(201);
    expect((await detail(a.id)).deposit).toMatchObject({ status: "SHORT", shortByPaise: 100 });
    expect((await deposit(a.id, 100)).status).toBe(201);
    const met = await detail(a.id);
    expect(met.deposit).toMatchObject({ status: "MET", shortByPaise: 0 });
    expect(met.blockers).toEqual([]);
    const ok = await w.desk.browser.post(`${IP}/admissions/${a.id}/allotment`, { ...body, version: met.version }, key());
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });

  it("a panel admission needs no deposit but may take one; ward screens never carry the deposit", async () => {
    const a = await panelAdmission();
    const consented = await recordConsent(w, a.id);
    expect(consented.deposit.status).toBe("NOT_NEEDED_PANEL");
    expect((await deposit(a.id, 50_000)).status).toBe(201);
    await allot(w, consented, w.bedsA.general[3]);
    const nurse = (await w.nurseA.browser.get(`${IP}/admissions/${a.id}`)).body.admission;
    expect(nurse.deposit).toBeUndefined();
    expect(JSON.stringify(nurse)).not.toMatch(/depositsPaise|balancePaise|minimumPaise/);
  });
});

describe("GET /billing/admissions/:id/deposits and the deposits list", () => {
  it("shows the receipts, the status and the balance to the billing desk and the admission desk; not to the ward or front office", async () => {
    const a = await cashAdmission();
    await deposit(a.id, 120_000);
    const res = await deposits(a.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ admissionId: a.id, admissionNo: a.admissionNo, status: "STARTED", deposit: { status: "SHORT" }, balance: { depositsPaise: 120_000, balancePaise: 120_000, isLow: true, lowBalancePaise: GENERAL_LOW } });
    expect(res.body.receipts).toHaveLength(1);
    expect((await deposits(a.id, w.desk)).status).toBe(200);
    expect((await deposits(a.id, w.o.cashier)).status).toBe(200);
    for (const who of [w.nurseA, w.o.frontOffice, w.housekeeper]) expect((await deposits(a.id, who)).status).toBe(403);
    expect((await deposits(NOBODY)).status).toBe(404);
  });

  it("the list finds an admission by IP number or UHID, marks the Low ones first and keeps panel admissions out of Low", async () => {
    const low = await cashAdmission();
    await deposit(low.id, 100_000);
    const fine = await cashAdmission();
    await deposit(fine.id, 900_000);
    const panel = await panelAdmission();
    await deposit(panel.id, 10_000);
    const search = (body, who = w.o.billing) => who.browser.post(`${BILLING}/deposits/search`, body, {});
    // The list is paged (30 rows, Low first, then the smallest balance), and other test files on this worker's
    // database leave admissions with deposits of their own: read every page, never only the first.
    const searchAll = async (body) => {
      const entries = [];
      let cursor;
      for (let page = 0; page < 100; page += 1) {
        const res = await search(cursor === undefined ? body : { ...body, cursor });
        expect(res.status).toBe(200);
        entries.push(...res.body.entries);
        if (!res.body.nextCursor) return { entries, first: res };
        cursor = res.body.nextCursor;
      }
      throw new Error("the deposits list did not end within 100 pages");
    };
    const all = await searchAll({ lowOnly: false });
    expect(all.first.body.refreshSeconds).toEqual(expect.any(Number));
    const rows = new Map(all.entries.map((r) => [r.admissionId, r]));
    expect(rows.get(low.id)).toMatchObject({ isLow: true, balancePaise: 100_000, depositsPaise: 100_000, bedClass: "GENERAL", payerKind: "CASH", depositStatus: "SHORT" });
    expect(rows.get(fine.id)).toMatchObject({ isLow: false, balancePaise: 900_000, depositStatus: "MET" });
    expect(rows.get(panel.id)).toMatchObject({ isLow: false, depositStatus: "NOT_NEEDED_PANEL" });
    const order = all.entries.map((r) => r.admissionId);
    expect(order.indexOf(low.id)).toBeLessThan(order.indexOf(fine.id));
    const onlyLow = await searchAll({ lowOnly: true });
    expect(onlyLow.entries.every((r) => r.isLow)).toBe(true);
    expect(onlyLow.entries.map((r) => r.admissionId)).toContain(low.id);
    expect(onlyLow.entries.map((r) => r.admissionId)).not.toContain(fine.id);
    const byNo = await search({ text: low.admissionNo, lowOnly: false }, w.o.cashier);
    expect(byNo.body.entries.map((r) => r.admissionId)).toEqual([low.id]);
    const byUhid = await search({ text: fine.patient.uhid, lowOnly: false });
    expect(byUhid.body.entries.map((r) => r.admissionId)).toEqual([fine.id]);
    const nobody = await cashAdmission(); // no deposit yet: found by text only
    expect((await searchAll({ lowOnly: false })).entries.map((r) => r.admissionId)).not.toContain(nobody.id);
    expect((await search({ text: nobody.admissionNo, lowOnly: false })).body.entries.map((r) => r.admissionId)).toEqual([nobody.id]);
    expect((await search({ lowOnly: false }, w.nurseA)).status).toBe(403);
    expect((await search({ lowOnly: false, balance: 1 })).status).toBe(422);
    expect((await search({ lowOnly: false, cursor: "nope" })).status).toBe(422);
  });
});

describe("the patient and shortByPaise on the deposit answers (F6)", () => {
  it("the admission's deposits carry the patient even with no receipts; the list rows carry shortByPaise, 0 when there is no deposit state", async () => {
    const { requestId, patient } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId);
    const res = await deposits(a.id);
    expect(res.body.receipts).toEqual([]);
    expect(res.body.patient).toEqual({ id: patient.id, uhid: patient.uhid, fullName: patient.fullName });
    const search = async (text) => (await w.o.billing.browser.post(`${BILLING}/deposits/search`, { text, lowOnly: false }, {})).body.entries;
    const [short] = await search(a.admissionNo);
    expect(short).toMatchObject({ depositStatus: "SHORT", shortByPaise: GENERAL_MIN });
    const panel = await panelAdmission();
    const [row] = await search(panel.admissionNo);
    expect(row).toMatchObject({ depositStatus: "NOT_NEEDED_PANEL", shortByPaise: 0 });
  });
});

describe("the deposit waiver", () => {
  it("the desk asks, the billing head approves with a re-authentication, and the bed can be allotted without the deposit", async () => {
    const a = await cashAdmission();
    const consented = await recordConsent(w, a.id);
    const asked = await w.desk.browser.post(`${IP}/admissions/${a.id}/deposit-waivers`, { version: consented.version, reason: "Family will pay at discharge" }, key());
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body.admission.deposit).toMatchObject({ status: "WAIVER_PENDING", shortByPaise: GENERAL_MIN, waiver: { status: "PENDING", reason: "Family will pay at discharge" } });
    expect(asked.body.approvalId).toEqual(expect.any(String));
    expect(asked.headers.location).toBe(`/api/v1/approvals/${asked.body.approvalId}`);
    const again = await askWaiver(a);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("waiver_not_allowed");
    const request = (await head.browser.get(`${APPROVALS}/${asked.body.approvalId}`)).body.request;
    expect(request.kind).toBe("inpatient.deposit_waiver");
    expect(request.detail).toMatchObject({ admissionNo: a.admissionNo, bedClass: "GENERAL", minimumPaise: GENERAL_MIN, depositedPaise: 0, shortByPaise: GENERAL_MIN, patient: { uhid: a.patient.uhid }, stale: null });
    expect((await w.desk.browser.post(`${APPROVALS}/${asked.body.approvalId}/approve`, { expectedPayloadHash: request.payloadHash })).status).toBe(403); // the maker is no approver
    const blocked = await w.desk.browser.post(`${IP}/admissions/${a.id}/allotment`, { bedId: w.bedsA.general[0], version: (await detail(a.id)).version, classDifferenceReason: null }, key());
    expect(blocked.body.code).toBe("deposit_short"); // a pending waiver is not an approval
    const approved = await approve(asked.body.approvalId);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const waived = await detail(a.id);
    expect(waived.deposit).toMatchObject({ status: "WAIVED", waiver: { status: "APPROVED" } });
    expect(waived.blockers).toEqual([]);
    const ok = await w.desk.browser.post(`${IP}/admissions/${a.id}/allotment`, { bedId: w.bedsA.general[0], version: waived.version, classDifferenceReason: null }, key());
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });

  it("a rejected waiver leaves the admission short; the desk may ask again", async () => {
    const a = await cashAdmission();
    const asked = await askWaiver(a);
    expect(asked.status).toBe(201);
    const rejected = await head.browser.post(`${APPROVALS}/${asked.body.approvalId}/reject`, { note: "Pay the deposit" });
    expect(rejected.status).toBe(200);
    expect((await detail(a.id)).deposit).toMatchObject({ status: "SHORT", waiver: null });
    expect((await askWaiver(a, "Second request with more detail")).status).toBe(201);
  });

  it("is refused for a met or panel admission, a stale version, a missing reason, a typed amount, without the permission, and once the admission has a bed", async () => {
    const met = await cashAdmission();
    await deposit(met.id, GENERAL_MIN);
    const refused = await askWaiver(met);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("waiver_not_allowed");
    const panel = await panelAdmission();
    expect((await askWaiver(panel)).body.code).toBe("waiver_not_allowed");
    const a = await cashAdmission();
    const stale = await w.desk.browser.post(`${IP}/admissions/${a.id}/deposit-waivers`, { version: 99, reason: "Family will pay" }, key());
    expect(stale.status).toBe(409);
    expect((await w.desk.browser.post(`${IP}/admissions/${a.id}/deposit-waivers`, { version: 0, reason: "" }, key())).status).toBe(422);
    expect((await w.desk.browser.post(`${IP}/admissions/${a.id}/deposit-waivers`, { version: 0, reason: "Family will pay", amountPaise: 1 }, key())).status).toBe(422);
    for (const who of [w.o.cashier, w.o.billing, w.nurseA]) expect((await askWaiver(a, "Family will pay", who)).status).toBe(403);
    await deposit(a.id, GENERAL_MIN);
    await allot(w, await detail(a.id), w.bedsB.general[0]);
    expect((await askWaiver(a)).status).toBe(409);
  });

  it("a waiver that became moot (the deposit now meets the minimum) cannot be approved; the database refuses a forged approval", async () => {
    const a = await cashAdmission();
    const asked = await askWaiver(a);
    await deposit(a.id, GENERAL_MIN);
    const res = await approve(asked.body.approvalId);
    expect(res.status).toBe(409);
    const pending = (await head.browser.get(`${APPROVALS}/${asked.body.approvalId}`)).body.request;
    expect(pending.status).toBe("PENDING");
    expect(pending.detail.stale).toBe("deposit_met");
    // raw SQL: a waiver is decided only as its approval request says
    const waiver = (await sqlOf("SELECT id::text AS id FROM deposit_waiver WHERE admission_id = $1", [a.id]))[0].id;
    await app.query("BEGIN");
    await app.query("SELECT set_config('app.user_id', $1, true)", [w.desk.user.id]);
    const forged = await app.query("UPDATE deposit_waiver SET status = 'APPROVED', version = version + 1 WHERE id = $1", [waiver]).catch((e) => e);
    await app.query("ROLLBACK");
    expect(forged.code).toBe("HIS23");
  });
});

describe("cancelling an admission and refunding its deposit", () => {
  /** A cash admission with two deposits (cash 300,000 and card 200,000), cancelled: { a, receipts: [id, id] }. */
  async function cancelledWithDeposits() {
    const a = await cashAdmission();
    const one = await deposit(a.id, 300_000);
    const two = await deposit(a.id, 200_000, { mode: "CARD", reference: "SLIP-77" });
    await cancel(a);
    return { a, receipts: [one.body.receipt.id, two.body.receipt.id] };
  }
  const propose = (depositReceiptId, over = {}, who = w.o.billing) => who.browser.post(`${BILLING}/refunds`, { depositReceiptId, reasonCode: "OTHER", note: "Admission cancelled", ...over }, key());

  it("an admission with a deposit cancels (the deposit does not stop it); the refund is proposed, approved and paid out as for any refund", async () => {
    const { a, receipts } = await cancelledWithDeposits();
    expect((await sqlOf("SELECT status::text AS s FROM encounter WHERE id = $1", [a.encounterId]))[0].s).toBe("CANCELLED");
    expect((await deposits(a.id)).body).toMatchObject({ status: "CANCELLED", balance: { depositsPaise: 500_000, balancePaise: 500_000, canRefund: true } });
    const proposed = await propose(receipts[0]);
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    expect(proposed.body.refund).toMatchObject({ kind: "DEPOSIT", status: "PENDING", amountPaise: 300_000, charge: null, depositReceipt: { id: receipts[0], admissionNo: a.admissionNo } });
    expect(proposed.body.approvalRequest.summary).toMatch(/Advance deposit/);
    const twin = await propose(receipts[0]);
    expect(twin.status).toBe(409);
    expect(twin.body.code).toBe("already_refunded");
    expect((await deposits(a.id)).body.receipts[0].refund).toMatchObject({ status: "PENDING" });
    const review = (await head.browser.get(`${APPROVALS}/${proposed.body.approvalRequest.id}`)).body.request;
    expect(review.detail.refund).toMatchObject({ kind: "DEPOSIT", amountPaise: 300_000 });
    expect(review.detail.stale).toBeNull();
    const approved = await approve(proposed.body.approvalRequest.id);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect((await sqlOf("SELECT count(*)::int AS n FROM charge WHERE encounter_id = $1", [a.encounterId]))[0].n).toBe(0); // nothing to reverse
    const toPay = (await w.o.cashier.browser.get(`${BILLING}/refunds/to-pay`)).body.refunds.find((r) => r.id === proposed.body.refund.id);
    expect(toPay).toMatchObject({ kind: "DEPOSIT", status: "APPROVED", amountPaise: 300_000, patient: { uhid: a.patient.uhid } });
    const paid = await w.o.cashier.browser.post(`${BILLING}/refunds/${toPay.id}/pay`, { version: toPay.version, mode: "CASH", reference: null }, key());
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body.refund).toMatchObject({ status: "PAID", kind: "DEPOSIT", mode: "CASH" });
    expect(paid.body.refund.refundNo).toMatch(/^RF-\d{4}-\d{6}$/);
    expect((await deposits(a.id)).body.balance).toMatchObject({ depositsPaise: 500_000, depositRefundsPaidPaise: 300_000, balancePaise: 200_000 });
    const voucher = await w.o.billing.browser.get(`${BILLING}/refunds/${toPay.id}`);
    expect(voucher.body.refund).toMatchObject({ kind: "DEPOSIT", depositReceipt: { number: expect.stringMatching(/^RC-/) } });
    const second = await propose(receipts[1]);
    expect((await approve(second.body.approvalRequest.id)).status).toBe(200);
  });

  it("a live admission's deposit is not refunded (409 deposit_not_allowed); a charge id and a deposit id together, an unknown receipt and a typed amount are refused", async () => {
    const a = await cashAdmission();
    const d = await deposit(a.id, 100_000);
    const live = await propose(d.body.receipt.id);
    expect(live.status).toBe(409);
    expect(live.body.code).toBe("deposit_not_allowed");
    expect((await propose("22222222-2222-4222-8222-222222222222")).status).toBe(404);
    expect((await w.o.billing.browser.post(`${BILLING}/refunds`, { depositReceiptId: d.body.receipt.id, chargeId: "22222222-2222-4222-8222-222222222222", reasonCode: "OTHER", note: "x y z" }, key())).status).toBe(422);
    expect((await w.o.billing.browser.post(`${BILLING}/refunds`, { depositReceiptId: d.body.receipt.id, amountPaise: 5, reasonCode: "OTHER", note: "x y z" }, key())).status).toBe(422);
    expect((await propose(d.body.receipt.id, {}, w.o.cashier)).status).toBe(403);
  });

  it("a rejected refund can be proposed again; a withdrawn one too", async () => {
    const { receipts } = await cancelledWithDeposits();
    const first = await propose(receipts[0]);
    expect((await head.browser.post(`${APPROVALS}/${first.body.approvalRequest.id}/reject`, { note: "Check with the family" })).status).toBe(200);
    const second = await propose(receipts[0]);
    expect(second.status).toBe(201);
    const withdrawn = await w.o.billing.browser.post(`${BILLING}/refunds/${second.body.refund.id}/withdraw`, { version: 0 }, key());
    expect(withdrawn.status).toBe(200);
    expect((await propose(receipts[0])).status).toBe(201);
  });
});

describe("day close and the accounts CSV with deposits", () => {
  let nextDay = 70;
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

  it("a day of deposits and a paid deposit refund still balances: totals by mode, expected cash, and a kind column in the CSV", async () => {
    const date = addDays(hospitalDate(ctx.clock.now()), -nextDay++);
    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    expect((await openSession(cashier.browser)).status).toBe(201); // float 100,000
    const a = await cashAdmission();
    expect((await deposit(a.id, 300_000, {}, cashier)).status).toBe(201);
    expect((await deposit(a.id, 200_000, { mode: "CARD", reference: "SLIP-9" }, cashier)).status).toBe(201);
    const b = await cashAdmission();
    const cashTwo = await deposit(b.id, 150_000, {}, cashier);
    await cancel(b);
    const proposed = await w.o.billing.browser.post(`${BILLING}/refunds`, { depositReceiptId: cashTwo.body.receipt.id, reasonCode: "OTHER", note: "Admission cancelled" }, key());
    expect((await approve(proposed.body.approvalRequest.id)).status).toBe(200);
    const paid = await cashier.browser.post(`${BILLING}/refunds/${proposed.body.refund.id}/pay`, { version: 1, mode: "CASH", reference: null }, key());
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const session = (await cashier.browser.get(`${BILLING}/cashier-sessions/current`)).body.session;
    expect(session.expectedCashPaise).toBe(100_000 + 300_000 + 150_000 - 150_000); // float + cash deposits - cash refund
    await ownerTx(async (c) => {
      await c.query("ALTER TABLE cashier_session DISABLE TRIGGER cashier_session_guard");
      await c.query("UPDATE cashier_session SET business_date = $1 WHERE id = $2", [date, session.id]);
      await c.query("ALTER TABLE cashier_session ENABLE TRIGGER cashier_session_guard");
    });
    const closedSession = await cashier.browser.post(`${BILLING}/cashier-sessions/${session.id}/close`, { countedCashPaise: session.expectedCashPaise, differenceReason: null, version: session.version });
    expect(closedSession.status, JSON.stringify(closedSession.body)).toBe(200);
    const preview = await head.browser.get(`${BILLING}/day-closes/preview/${date}`);
    expect(preview.body.totals).toMatchObject({ receiptCount: 3, refundCount: 1, receiptsPaise: 650_000, refundsPaise: 150_000, netPaise: 500_000, expectedCashPaise: 400_000 });
    const closed = await head.browser.post(`${BILLING}/day-closes`, { businessDate: date, cardSettledPaise: 200_000, upiSettledPaise: 0, reason: null }, key());
    expect(closed.status, JSON.stringify(closed.body)).toBe(201);
    const csv = (await head.browser.get(`${BILLING}/day-closes/${date}/export`)).text.split("\r\n");
    expect(csv[0]).toBe("type,number,business_date,time_ist,counter,mode,reference,amount_rs,receipt_no,reason,kind");
    const rows = csv.slice(1, -1).map((l) => l.split(","));
    expect(rows.filter((r) => r[0] === "RECEIPT").map((r) => r[10])).toEqual(["DEPOSIT", "DEPOSIT", "DEPOSIT"]);
    expect(rows.find((r) => r[0] === "REFUND")[10]).toBe("DEPOSIT");
    expect(rows.find((r) => r[0] === "REFUND")[7]).toBe("1500.00");
  });
});

describe("the database's own rules for deposits (as the app role)", () => {
  const asApp = async (userId, fn) => {
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      await fn(app);
      await app.query("SET CONSTRAINTS ALL IMMEDIATE");
      return null;
    } catch (e) {
      return { code: e.code, message: e.message };
    } finally {
      await app.query("ROLLBACK").catch(() => {});
    }
  };
  const sessionOf = async () => (await sqlOf("SELECT id::text AS id FROM cashier_session WHERE cashier_user_id = $1 AND status = 'OPEN'", [w.o.cashier.user.id]))[0].id;
  /** The next receipt number out of the counter, in the caller's transaction (as the service does). */
  async function nextNo(c) {
    const day = hospitalDate(ctx.clock.now());
    const y = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);
    const label = `${String(y % 100).padStart(2, "0")}${String((y + 1) % 100).padStart(2, "0")}`;
    const n = (await c.query("INSERT INTO number_series_counter (series, period, last_value) VALUES ('billing.receipt', $1, 1) ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1 RETURNING last_value", [label])).rows[0].last_value;
    return `RC-${label}-${String(n).padStart(6, "0")}`;
  }
  const insertReceipt = async (c, { sessionId, a, kind = "DEPOSIT", amount = 1000, patientId = a.patient.id }) =>
    c.query("INSERT INTO receipt (receipt_no, cashier_session_id, patient_id, encounter_id, kind, amount_paise, mode) VALUES ($1, $2, $3, $4, $5::billing_receipt_kind, $6, 'CASH')", [await nextNo(c), sessionId, patientId, a.encounterId, kind, amount]);

  it("a deposit receipt balances without allocations; a CHARGES receipt on an inpatient encounter, another patient's, a stranger's session, a made-up number and a cancelled admission are refused", async () => {
    const a = await cashAdmission();
    const sessionId = await sessionOf();
    expect(await asApp(w.o.cashier.user.id, (c) => insertReceipt(c, { sessionId, a }))).toBeNull();
    expect((await asApp(w.o.cashier.user.id, (c) => insertReceipt(c, { sessionId, a, kind: "CHARGES" })))?.code).toBe("HIS23");
    const other = await cashAdmission();
    expect((await asApp(w.o.cashier.user.id, (c) => insertReceipt(c, { sessionId, a, patientId: other.patient.id })))?.code).toBe("HIS12");
    const made = await asApp(w.o.cashier.user.id, (c) => c.query("INSERT INTO receipt (receipt_no, cashier_session_id, patient_id, encounter_id, kind, amount_paise, mode) VALUES ('RC-2627-999999', $1, $2, $3, 'DEPOSIT', 10, 'CASH')", [sessionId, a.patient.id, a.encounterId]));
    expect(made?.code).toBe("HIS12");
    expect((await asApp(w.desk.user.id, (c) => insertReceipt(c, { sessionId, a })))?.code).toBe("HIS12"); // not the session's cashier
    await cancel(a);
    expect((await asApp(w.o.cashier.user.id, (c) => insertReceipt(c, { sessionId, a })))?.code).toBe("HIS23");
  });

  it("a deposit receipt takes no allocation, and a refund of one needs a cancelled admission, the whole amount and a deposit receipt; one live refund per receipt", async () => {
    const a = await cashAdmission();
    const dep = (await deposit(a.id, 120_000)).body.receipt;
    const charge = (await sqlOf("SELECT id::text AS id FROM charge LIMIT 1"))[0].id;
    const alloc = await asApp(w.o.cashier.user.id, (c) => c.query("INSERT INTO receipt_allocation (receipt_id, charge_id, amount_paise) VALUES ($1, $2, 1)", [dep.id, charge]));
    expect(alloc?.code).toBe("HIS12");
    const refund = (amount, receiptId = dep.id) =>
      asApp(w.o.billing.user.id, (c) => c.query("INSERT INTO billing_refund (charge_id, receipt_id, amount_paise, reason_code, note) VALUES (NULL, $1, $2, 'OTHER', 'Cancelled admission')", [receiptId, amount]));
    expect((await refund(120_000))?.code).toBe("HIS23"); // the admission is live
    await cancel(a);
    expect((await refund(100_000))?.code).toBe("HIS23"); // not the whole receipt
    expect(await refund(120_000)).toBeNull();
    const chargesReceipt = (await sqlOf("SELECT id::text AS id FROM receipt WHERE kind = 'CHARGES' LIMIT 1"))[0].id;
    expect((await refund(100, chargesReceipt))?.code).toBe("HIS23"); // a refund without a charge is of a deposit receipt (the guard; the CHECK says it too)
    await app.query("BEGIN");
    await app.query("SELECT set_config('app.user_id', $1, true)", [w.o.billing.user.id]);
    await app.query("INSERT INTO billing_refund (charge_id, receipt_id, amount_paise, reason_code, note) VALUES (NULL, $1, 120000, 'OTHER', 'Cancelled admission')", [dep.id]);
    const twin = await app.query("INSERT INTO billing_refund (charge_id, receipt_id, amount_paise, reason_code, note) VALUES (NULL, $1, 120000, 'OTHER', 'Cancelled admission')", [dep.id]).catch((e) => e);
    await app.query("ROLLBACK");
    expect(twin.code).toBe("23505");
  });

  it("the balance function reads deposits less refunds paid less net charges, and the app cannot delete or change a receipt, a refund or a waiver", async () => {
    const a = await cashAdmission();
    await deposit(a.id, 250_000);
    expect((await sqlOf("SELECT admission_balance_paise($1)::text AS b, inpatient_deposit_paise($1)::text AS d, admission_net_charges_paise($1)::text AS c", [a.id]))[0]).toEqual({ b: "250000", d: "250000", c: "0" });
    for (const table of ["receipt", "billing_refund", "deposit_waiver"]) expect((await asApp(w.o.cashier.user.id, (c) => c.query(`DELETE FROM ${table}`)))?.code, table).toBe("42501");
    expect((await asApp(w.o.cashier.user.id, (c) => c.query("UPDATE receipt SET kind = 'CHARGES'")))?.code).toBe("42501");
  });

  it("a consent recorded after a deposit still counts toward the allotment rules", async () => {
    const a = await cashAdmission();
    await deposit(a.id, GENERAL_MIN);
    const withConsent = await recordConsent(w, a.id, consentBody());
    expect(withConsent.consent).not.toBeNull();
    expect(withConsent.deposit.status).toBe("MET");
  });
});
