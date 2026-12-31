// Probe regressions for slice 24 (planned discharge and the inpatient bill): each test failed on the code as first built. Synthetic data, real API and
// database. Every test makes its own admission in a fresh bed, so the files that share this worker's database do not meet.
//   DC-P1  the census of a day a final bill is billed through, with a device in at the instant, succeeds (device counts match the HIS31 guard)
//   DC-P2  a discharge credit and a settlement never cover more than the amount due (settlement refused while a credit is live)
//   DC-P3  an approved deposit refund is not paid after the final bill stopped being current
//   DC-P4  no medicine return while the pharmacy clearance stands (so none is credited after the final bill)
//   DC-P5  a discount on an inpatient charge is refused, and the bill's "current" sees net charges
//   DC-P6  a receipt partly refunded already can carry the refund of a later credit
//   DC-P7  opening the inpatient bill account writes an ACCESS row
//   F1     the print route answers printedAt and printedBy
//   F4/F5  the approval details of a deposit refund and of a discharge credit carry what the Review reads
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { withJobTx } from "#platform/jobs/index.js";
import { SETTING_KEYS, getSetting, setSetting } from "#platform/settings/index.js";
import { createService, approvedTariffs, createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, items, key, place } from "#test/ward-care-fixtures.js";
import { icuWorld, staffOf } from "#test/icu-chart-fixtures.js";
import { T, deviceOp, plant } from "#test/icu-census-fixtures.js";
import { P, pharmacyWorld, receiptLine, stockUp } from "#test/pharmacy-fixtures.js";
import { takeCensus } from "#modules/inpatient/features/census/census.engine.js";

const APPROVALS = "/api/v1/approvals";
let ctx;
let w;
let pw;
let ph;
let exec;
let head;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "silent" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = (await icuWorld(ctx)).w;
  pw = await pharmacyWorld(ctx);
  ph = pw.pharmacist;
  w.nurseA.staffId ??= await staffOf(w.nurseA);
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
const ok = (res, status = 201) => {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

/** A ledger row planted on the admission as the owner (the charge guard off for the insert): a charge, or the reversal of `sourceId`. */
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
/** A cash patient in ward A with a deposit of 9,000 rupees (one receipt); with advice and the pharmacy clearance when `ready`. */
async function patient({ ready = true, hours = 0.1 } = {}) {
  const { admission } = await cashWardPatient(ctx, w);
  await backdateArrival(admission, hours);
  if (ready) {
    await advise(admission);
    await clearPharmacy(admission);
  }
  return admission;
}
const account = async (a, who = exec) => (await who.browser.get(`${BILLING}/admissions/${a.id}/bill`)).body.account;
const okFinal = async (a) => ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final`, {}, key())).bill;
const settle = (a, bill, amountPaise) => w.o.cashier.browser.post(`${BILLING}/admissions/${a.id}/settlement`, { finalBillId: bill.id, amountPaise, mode: "CASH", reference: null }, key());
const proposeCredit = (a, bill) =>
  exec.browser.post(`${BILLING}/admissions/${a.id}/bill/discharge-credit`, { finalBillId: bill.id, reason: "DUES_ACCEPTED", payerReference: null, note: "Dues accepted by the trust, letter on file" }, key());
const requestRefund = (a, bill) => exec.browser.post(`${BILLING}/admissions/${a.id}/bill/refund-request`, { finalBillId: bill.id, note: null }, key());
/** The billing head approves approval request `id` after a fresh re-authentication, signing the hash shown. */
async function approve(id) {
  expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
  const hash = (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
  return head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: hash });
}
const payRefund = async (refundId) => {
  const [{ version }] = await rows("SELECT version FROM billing_refund WHERE id = $1", [refundId]);
  return w.o.cashier.browser.post(`${BILLING}/refunds/${refundId}/pay`, { version, mode: "CASH", reference: null }, key());
};
/** The final bill's signed balance as it was frozen: positive is a deposit to refund, negative an amount due. */
const frozenBalance = (bill) => bill.depositToRefundPaise - bill.amountDuePaise;

describe("DC-P2: the discharge credit never covers more than is due (D7)", () => {
  it("a settlement taken while a credit waits for approval is refused", async () => {
    const a = await patient();
    await plantCharge(a, 1_400_000); // 14,000 charges - 9,000 deposit: 5,000 due
    const bill = await okFinal(a);
    expect(bill.amountDuePaise).toBe(500_000);
    const credit = ok(await proposeCredit(a, bill));
    const paid = await settle(a, bill, 200_000);
    expect(paid.status).toBe(409);
    ok(await approve(credit.approvalRequest.id), 200);
    const acc = await account(a);
    const credited = acc.dischargeCredit?.status === "APPROVED" ? acc.dischargeCredit.amountPaise : 0;
    expect(credited + acc.money.settlementsPaise).toBeLessThanOrEqual(bill.amountDuePaise);
  });

  it("a settlement taken after the credit is approved is refused", async () => {
    const a = await patient();
    await plantCharge(a, 1_400_000);
    const bill = await okFinal(a);
    const credit = ok(await proposeCredit(a, bill));
    ok(await approve(credit.approvalRequest.id), 200);
    expect((await settle(a, bill, 200_000)).status).toBe(409);
    const acc = await account(a);
    const credited = acc.dischargeCredit?.status === "APPROVED" ? acc.dischargeCredit.amountPaise : 0;
    expect(credited + acc.money.settlementsPaise).toBeLessThanOrEqual(bill.amountDuePaise);
  });

  it("the Review of a discharge credit names the patient, the IP number and the payer (F5)", async () => {
    const a = await patient();
    await plantCharge(a, 1_400_000);
    const bill = await okFinal(a);
    const credit = ok(await proposeCredit(a, bill));
    const detail = (await head.browser.get(`${APPROVALS}/${credit.approvalRequest.id}`)).body.request.detail.credit;
    expect(detail.patient.fullName).toBeTruthy();
    expect(detail.patient.uhid).toBeTruthy();
    expect(detail.ipNo).toBeTruthy();
    expect(detail.payer.kind).toBe("CASH");
    expect(detail.payer.priceList.name).toBeTruthy();
  });
});

describe("DC-P3 and DC-P6: the refund of the deposit left over follows the current final bill (D6, D7)", () => {
  it("an approved refund is not paid out once a late charge has used up the credit it was approved for", async () => {
    const a = await patient();
    await plantCharge(a, 400_000); // 9,000 deposit - 4,000 charges: 5,000 to refund
    const bill = await okFinal(a);
    const req = ok(await requestRefund(a, bill));
    expect(req.refunds.map((r) => r.amountPaise)).toEqual([500_000]);
    const detail = (await head.browser.get(`${APPROVALS}/${req.approvalRequests[0].id}`)).body.request.detail.refund; // F4
    expect(detail.finalBill.number).toBe(bill.number);
    ok(await approve(req.approvalRequests[0].id), 200);
    await plantCharge(a, 600_000); // a late charge: the patient now owes 1,000, nothing is left to refund
    expect((await account(a)).finalBillCurrent).toBe(false);
    const paid = await payRefund(req.refunds[0].id);
    expect(paid.status).not.toBe(200);
    expect((await rows("SELECT status::text AS s FROM billing_refund WHERE id = $1", [req.refunds[0].id]))[0].s).not.toBe("PAID");
  });

  it("a receipt partly refunded already can still carry the refund of a later credit", async () => {
    const a = await patient();
    const charge = await plantCharge(a, 400_000);
    const bill = await okFinal(a);
    const first = ok(await requestRefund(a, bill));
    ok(await approve(first.approvalRequests[0].id), 200);
    ok(await payRefund(first.refunds[0].id), 200); // 5,000 of the 9,000 receipt paid back
    await plantCharge(a, 400_000, "REVERSAL", charge); // the charge is reversed after the bill: 4,000 more is the patient's
    const again = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "A charge was reversed after the bill" }, key())).bill;
    expect(again.depositToRefundPaise).toBe(400_000);
    const second = await requestRefund(a, again);
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.refunds.map((r) => r.amountPaise)).toEqual([400_000]);
  });

  it("a stale approved refund of a superseded bill no longer counts as requested", async () => {
    const a = await patient();
    await plantCharge(a, 400_000);
    const bill = await okFinal(a);
    const req = ok(await requestRefund(a, bill));
    ok(await approve(req.approvalRequests[0].id), 200);
    await plantCharge(a, 100_000); // 1,000 more charges: the bill is made again
    const again = ok(await exec.browser.post(`${BILLING}/admissions/${a.id}/bill/final/again`, { billId: bill.id, reason: "A late charge was posted after the bill" }, key())).bill;
    expect(again.depositToRefundPaise).toBe(400_000);
    const second = await requestRefund(a, again);
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.refunds.map((r) => r.amountPaise)).toEqual([400_000]);
    expect((await payRefund(req.refunds[0].id)).status).toBe(409); // the old approval cannot be paid
  });
});

describe("DC-P5: the final bill matches the ledger while it is current (D6)", () => {
  it("a discount on an inpatient charge is refused", async () => {
    const svc = await createService(ctx.prisma, { category: "PROCEDURE", departmentId: w.o.department.id, name: "Probe bedside procedure" });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: svc.code, amountPaise: 300_000 }]);
    const a = await patient({ ready: false });
    ok(await place(w.doctor.browser, a.id, items(svc)));
    await advise(a);
    await clearPharmacy(a);
    const bill = await okFinal(a);
    const [{ id: chargeId }] = await rows("SELECT id::text AS id FROM charge WHERE encounter_id = $1 AND source_type = 'OPD_ORDER_ITEM' AND entry_type = 'CHARGE'", [a.encounterId]);
    const proposed = await exec.browser.post(`${BILLING}/discounts`, { chargeId, amountPaise: 100_000, reasonCode: "MANAGEMENT", note: "Probe: a concession after the final bill" }, key());
    expect(proposed.status).toBe(422);
    const acc = await account(a);
    if (acc.finalBillCurrent === true) expect(acc.money.balancePaise).toBe(frozenBalance(bill));
  });
});

describe("DC-P4: the end of the stay leaves nothing still to be posted (D6, D9)", () => {
  const sections = {
    finalDiagnoses: ["Community-acquired pneumonia"],
    bedsideProcedures: [],
    includedResults: [],
    course: "Admitted with fever and cough, treated with antibiotics, recovered.",
    condition: "IMPROVED",
    conditionText: null,
    medicines: [],
    followUpDate: null,
    followUpDepartmentId: null,
    followUpDoctorId: null,
    followUpInstructions: null,
    adviceDiet: null,
    adviceActivity: null,
    adviceWarningSigns: null,
  };
  const nursingBody = { linesAndDevicesRemoved: true, belongingsHandedOver: true, medicinesSentBack: true };
  async function signAndClear(a) {
    const s = ok(await w.doctor.browser.post(`${IP}/admissions/${a.id}/discharge-summary`, { sections }, key())).summary;
    ok(await w.doctor.browser.post(`${IP}/discharge-summary-versions/${s.head.id}/sign`, { version: s.head.version }), 200);
    ok(await w.nurseA.browser.post(`${IP}/admissions/${a.id}/discharge-clearances/nursing`, nursingBody, key()));
  }
  const issue = (a, bill) => w.o.cashier.browser.post(`${IP}/admissions/${a.id}/gate-pass`, { finalBillId: bill.id }, key());
  const leave = (a, number) => w.nurseA.browser.post(`${IP}/admissions/${a.id}/departure`, { gatePassNumber: number });

  it("a medicine return is refused while the pharmacy clearance stands, so the final bill of an ended stay stays current", async () => {
    const a = await patient({ ready: false });
    await advise(a);
    const batchNo = `D${randomUUID().slice(0, 8).toUpperCase()}`;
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
    const lineId = ok(await ph.browser.post(`${P}/ward-dispenses`, { admissionId: a.id, lines: [{ orderId: order.id, quantity: 10, batchId: batch.id }] }, key())).dispense.lines[0].id;
    await clearPharmacy(a); // nothing outstanding at the pharmacy yet
    await signAndClear(a);
    const bill = await okFinal(a);
    ok(await requestRefund(a, bill));
    const pass = ok(await issue(a, bill)).gatePass;
    const ret = await w.nurseA.browser.post(`${IP}/admissions/${a.id}/medication-returns`, { lineId, labelCode: null, units: 4, reason: "DISCHARGE", note: null }, key());
    expect(ret.status).toBe(409);
    expect(ret.body.reason ?? ret.body.extensions?.reason ?? JSON.stringify(ret.body)).toContain("PHARMACY_CLEARED");
    await leave(a, pass.number);
    const [{ status, current }] = await rows("SELECT a.status::text AS status, ip_bill_is_current($2::uuid) AS current FROM admission a WHERE a.id = $1", [a.id, bill.id]);
    if (status === "ENDED") expect(current).toBe(true);
  }, 120_000);
});

describe("DC-P7 and F1: reading the inpatient bill is logged and printed with its printer", () => {
  it("opening an admission's bill account writes an ACCESS row for the reader", async () => {
    const a = await patient({ ready: false });
    await plantCharge(a, 100_000);
    const reader = await loginAs(ctx, { roles: ["billing_executive"] });
    const res = await reader.browser.get(`${BILLING}/admissions/${a.id}/bill`);
    expect(res.status).toBe(200);
    expect(res.body.account.lines.length).toBeGreaterThan(0);
    const [{ n }] = await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND user_id = $1 AND row_id IN ($2, $3, $4)", [reader.user.id, a.id, a.encounterId, a.patient.id]);
    expect(n).toBeGreaterThanOrEqual(1);
  });

  it("the print route answers printedAt and printedBy", async () => {
    const a = await patient();
    const bill = await okFinal(a);
    const res = await exec.browser.get(`${BILLING}/ip-bills/${bill.id}/print`);
    expect(res.status).toBe(200);
    expect(res.body.bill.id).toBe(bill.id);
    expect(typeof res.body.printedAt).toBe("string");
    expect(res.body.printedBy.fullName).toBeTruthy();
  });
});

describe("DC-P1: the census and the final bill (D10)", () => {
  it("Run again of a date the final bill is billed through succeeds while the skipped patient has a urinary catheter in", async () => {
    const today = hospitalDate(new Date());
    const yesterday = addDays(today, -1);
    const firstDate = await getSetting(ctx.prisma, SETTING_KEYS.CENSUS_FIRST_DATE);
    const setFirstDate = (value) => withTx(ctx.prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, SETTING_KEYS.CENSUS_FIRST_DATE, value));
    await setFirstDate(yesterday);
    try {
      // The fixtures price the room from today; the bed-day here is of yesterday.
      await rows("ALTER TABLE tariff DISABLE TRIGGER tariff_before_write");
      await rows("ALTER TABLE tariff DISABLE TRIGGER his_stamp");
      try {
        await rows(`UPDATE tariff SET valid_from = '2026-01-01', created_at = '2026-01-01' WHERE service_id IN (SELECT id FROM billable_service WHERE code = 'BED-GENERAL') AND valid_from > '2026-01-01'`);
      } finally {
        await rows("ALTER TABLE tariff ENABLE TRIGGER his_stamp");
        await rows("ALTER TABLE tariff ENABLE TRIGGER tariff_before_write");
      }
      const a = await patient({ ready: false, hours: 30 }); // in the bed since before yesterday's census instant
      await plant([deviceOp(a, w.nurseA, "URINARY_CATHETER", { insertedAt: T(yesterday, -3600), recordedAt: T(yesterday, -3600) })]); // in at the instant, still in
      await takeCensus({ date: yesterday, triggeredBy: "SCHEDULER", runTx: (fn, opts) => withJobTx(ctx.prisma, fn, opts), log: pino({ level: "silent" }) });
      await advise(a);
      await clearPharmacy(a);
      const bill = await okFinal(a); // the final bill does not wait for the nursing clearance, so the catheter can still be in
      expect(bill.billedThrough).toBe(today);
      expect((await reauth(ctx, head.browser, head.user)).status).toBe(204);
      const again = await head.browser.post(`${IP}/census/${yesterday}/rerun`, { reason: "A stay was corrected after the first run" }, key());
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      const [{ status }] = await rows("SELECT status::text AS status FROM census_run WHERE census_date = $1::date ORDER BY version DESC LIMIT 1", [yesterday]);
      expect(status).toBe("SUCCEEDED");
    } finally {
      if (firstDate !== null) await setFirstDate(firstDate); // as the other files of this worker left it
    }
  }, 180_000);
});
