// Regressions for the slice 27 probe findings, each proved on the fixed code:
//  BI-M1  a case counts the payer's credit on a superseded final bill too (credit, outstanding and payment limit doubled)
//  BI-M2  after a denied case was closed, the general Payer will pay was accepted for the whole bill
//  BI-M3  a payer change approved while an OT item line is recorded left the line's charge on the old payer's list
//  BI-M4  cancelling an insured admission left its case open, in the desk's To act list
//  BI-P1  a medico-legal stay's release link let the desk send documents the superintendent never approved
//  BI-P3  cashless was impossible for a medico-legal stay in the ward (no insurer release could name an open stay)
//  BI-P4  cancelling an admission left its case open: steps and document releases were still recorded
//  BIV-1  remaking the final bill after the claim was submitted dropped the credit (payments refused)
//  BIV-2  an insurer release named the open stay of a cash patient
//  BIV-3  a decided package price change showed the new price as the old
// Synthetic data; no clock value here is compared with the real clock except as an offset from now.
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { getAdmission, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { confirmedBooking, createStockItem, otWorld } from "#test/ot-fixtures.js";
import { OTAPI, checkIn, ok, sync as otSync } from "#test/ot-case-fixtures.js";
import { inDays, pharmacyWorld, receive, receiptLine } from "#test/pharmacy-fixtures.js";
import { RECORDS, decide as decideRelease, recordsWorld, staffOf } from "#test/records-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, key, wardPatient } from "#test/ward-care-fixtures.js";

const APPROVALS = "/api/v1/approvals";
const INS = `${BILLING}/insurance`;
let ctx;
let r;
let w;
let ow;
let pw;
let ph;
let exec;
let head;
let app;

beforeAll(async () => {
  const month = 30 * 24 * 3600;
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: month, SESSION_IDLE_SEC: month, SESSION_MAX_SEC: month } });
  r = await recordsWorld(ctx);
  w = r.w;
  pw = await pharmacyWorld(ctx);
  ph = pw.pharmacist;
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  ow = await otWorld(ctx, { name: "payer race" });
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
const today = () => hospitalDate(new Date());
const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const ago = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const hashOf = async (id) => (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (id) => {
  await reauth(ctx, head.browser, head.user);
  return head.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });
};
const versionOf = async (id) => (await rows("SELECT version FROM ins_case WHERE id = $1", [id]))[0].version;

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

/** A ledger row planted as the owner with the charge guard off (a real charge needs an order or a census line). */
async function plantCharge(admission, paise) {
  const c = await ownerClient();
  try {
    await c.query("ALTER TABLE charge DISABLE TRIGGER charge_guard");
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await c.query(
      `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, price_list_id, amount_paise, quantity, service_date, description)
       SELECT a.patient_id, a.encounter_id, 'OT_ITEM_USE', $2::uuid, 'CHARGE', e.price_list_id, $3::bigint, 1, hospital_today(), 'Planted ledger row'
         FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
      [admission.id, randomUUID(), paise],
    );
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.query("ALTER TABLE charge ENABLE TRIGGER charge_guard");
    await c.end();
  }
}

/** Ends the stay as the owner (the discharge journey is tested elsewhere): ENDED, a used gate pass for `bill` and the end row. */
async function endStay(admission, bill) {
  const c = await ownerClient();
  const tables = ["admission", "admission_end", "ip_gate_pass"];
  try {
    for (const t of tables) await c.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`);
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    const staff = "(SELECT staff_id FROM app_user WHERE id = $2::uuid)";
    await c.query("UPDATE admission SET status = 'ENDED' WHERE id = $1::uuid", [admission.id]);
    const gp = await c.query(
      `INSERT INTO ip_gate_pass (number, admission_id, patient_id, final_bill_id, status, issued_by_staff_id, issued_at, used_at, used_by_staff_id)
       VALUES ('GP-2026-' || lpad((floor(random() * 900000) + 100000)::text, 6, '0'), $1::uuid, $3::uuid, $4::uuid, 'USED', ${staff}, now(), now(), ${staff}) RETURNING id::text AS id`,
      [admission.id, exec.user.id, admission.patient.id, bill.id],
    );
    await c.query(`INSERT INTO admission_end (admission_id, patient_id, kind, ended_at, gate_pass_id, recorded_by_staff_id) VALUES ($1::uuid, $3::uuid, 'DISCHARGED', now(), $4::uuid, ${staff})`, [
      admission.id,
      exec.user.id,
      admission.patient.id,
      gp.rows[0].id,
    ]);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    for (const t of tables) await c.query(`ALTER TABLE ${t} ENABLE TRIGGER USER`);
    await c.end();
  }
}

const eligibility = async (id, over = {}) =>
  exec.browser.put(`${INS}/cases/${id}/eligibility`, {
    version: await versionOf(id),
    payerId: w.o.panel.id,
    policyNumber: `POL/2026/${hex()}`,
    memberName: "Test Member",
    relationship: "SELF",
    policyValidUntil: hospitalDate(new Date(Date.now() + 200 * 86_400_000)),
    policyWarningAcknowledged: false,
    idProof: { type: "AADHAAR", last4: "4321" },
    sumInsuredPaise: 50_000_000,
    coPayPercent: 10,
    eligibleBedClass: "GENERAL",
    consentSignedOn: today(),
    ...over,
  });
const BODIES = {
  PREAUTH_SENT: () => ({ kind: "PREAUTH_SENT", occurredAt: ago(2), requestedPaise: 700_000, provisionalDiagnosis: "Acute appendicitis", diagnosisCode: null, plannedTreatment: "Laparoscopic appendicectomy", expectedDays: 3, reference: "PRE-0001", howSent: "PORTAL", documents: ["PREAUTH_FORM", "ID_AND_CARD_COPIES"] }),
  APPROVED: () => ({ kind: "APPROVED", occurredAt: ago(1), approvedPaise: 700_000, reference: "APR-0001" }),
  FINAL_SENT: () => ({ kind: "FINAL_SENT", occurredAt: ago(0.5), reference: null, howSent: "PORTAL", documents: ["CLAIM_FORM"] }),
  FINAL_RECEIVED: () => ({ kind: "FINAL_RECEIVED", occurredAt: ago(0.2), approvedPaise: 450_000, reference: "FIN-0001", coPayPaise: 100_000, nonPayablePaise: 50_000, note: null }),
  CLAIM_SUBMITTED: () => ({ kind: "CLAIM_SUBMITTED", occurredAt: ago(0.1), claimNumber: "CLM-0001", howSent: "PORTAL", documents: ["CLAIM_FORM"] }),
  PAYMENT_RECEIVED: () => ({ kind: "PAYMENT_RECEIVED", amountPaise: 1_000, receivedOn: today(), paymentReference: "UTR-0001" }),
};
const step = async (id, kind, over = {}) => exec.browser.post(`${INS}/cases/${id}/events`, { ...BODIES[kind](), version: await versionOf(id), ...over }, key());
const must = async (id, kind, over = {}) => {
  sync();
  const res = await step(id, kind, over);
  expect(res.status, `${kind}: ${JSON.stringify(res.body)}`).toBe(201);
  return res.body.case;
};
const payerCredit = (caseId, bill) => exec.browser.post(`${INS}/cases/${caseId}/payer-credit`, { finalBillId: bill.id, note: null }, key());
const caseOf = async (admission) => (await rows("SELECT id::text AS id FROM ins_case WHERE admission_id = $1 AND status <> 'CANCELLED'", [admission.id]))[0].id;

/** Discharge advised, pharmacy cleared, the final bill made. */
async function finalBill(admission) {
  sync();
  expect((await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-advice`, { expectedDepartureAt: inHours(3), note: null }, key())).status).toBe(201);
  expect((await ph.browser.post(`${IP}/admissions/${admission.id}/discharge-clearances/pharmacy`, {}, key())).status).toBe(201);
  const fin = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/final`, {}, key());
  expect(fin.status, JSON.stringify(fin.body)).toBe(201);
  return fin.body.bill;
}

/** A panel admission whose case reached FINAL_APPROVED, the patient's part settled and Payer will pay approved, then the stay ended. */
async function endedInsuredStay() {
  const { admission } = await wardPatient(ctx, w);
  await backdateArrival(admission, 3);
  const caseId = await caseOf(admission);
  await plantCharge(admission, 600_000);
  expect((await eligibility(caseId)).status).toBe(200);
  await must(caseId, "PREAUTH_SENT");
  await must(caseId, "APPROVED");
  const bill = await finalBill(admission);
  await must(caseId, "FINAL_SENT");
  await must(caseId, "FINAL_RECEIVED");
  expect((await w.o.cashier.browser.post(`${BILLING}/admissions/${admission.id}/settlement`, { finalBillId: bill.id, amountPaise: 150_000, mode: "CASH", reference: null }, key())).status).toBe(201);
  const credit = await payerCredit(caseId, bill);
  expect(credit.status, JSON.stringify(credit.body)).toBe(201);
  expect((await approve(credit.body.approvalRequest.id)).status).toBe(200);
  await endStay(admission, bill);
  return { admission, caseId };
}

/** Runs fn with records_stay_medico_legal answering yes for one admission (restored after). */
async function medicoLegal(admissionId, fn) {
  const def = (await rows("SELECT pg_get_functiondef('records_stay_medico_legal(uuid)'::regprocedure) AS d"))[0].d;
  const patched = def.replace("SELECT public.ip_admission_is_mlc(p_admission)", `SELECT p_admission = '${admissionId}'::uuid OR public.ip_admission_is_mlc(p_admission)`);
  expect(patched).not.toBe(def);
  try {
    await ownerExec(patched);
    return await fn();
  } finally {
    await ownerExec(def);
  }
}

describe("BI-M1: the payer's credit is counted once after the final bill is made again", () => {
  it("counts the credit of the live final bill only", async () => {
    const { admission } = await wardPatient(ctx, w);
    await backdateArrival(admission, 0.1);
    const caseId = await caseOf(admission);
    await plantCharge(admission, 600_000);
    expect((await eligibility(caseId)).status).toBe(200);
    await must(caseId, "PREAUTH_SENT");
    await must(caseId, "APPROVED");
    const fin1 = await finalBill(admission);
    await must(caseId, "FINAL_SENT");
    await must(caseId, "FINAL_RECEIVED");
    expect((await w.o.cashier.browser.post(`${BILLING}/admissions/${admission.id}/settlement`, { finalBillId: fin1.id, amountPaise: 150_000, mode: "CASH", reference: null }, key())).status).toBe(201);
    const c1 = await payerCredit(caseId, fin1);
    expect(c1.status, JSON.stringify(c1.body)).toBe(201);
    expect((await approve(c1.body.approvalRequest.id)).status).toBe(200);
    const fin2 = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/final/again`, { billId: fin1.id, reason: "Final bill made again after a correction" }, key());
    expect(fin2.status, JSON.stringify(fin2.body)).toBe(201);
    const c2 = await payerCredit(caseId, fin2.body.bill);
    expect(c2.status, JSON.stringify(c2.body)).toBe(201);
    expect((await approve(c2.body.approvalRequest.id)).status).toBe(200);
    expect((await rows("SELECT ins_case_credit_paise($1::uuid)::bigint AS credit", [caseId]))[0].credit).toBe("450000");
    expect((await exec.browser.get(`${INS}/cases/${caseId}`)).body.case.amounts.creditPaise).toBe(450_000);
    await endStay(admission, fin2.body.bill);
    await must(caseId, "CLAIM_SUBMITTED");
    sync();
    const tooMuch = await step(caseId, "PAYMENT_RECEIVED", { amountPaise: 900_000 });
    expect(tooMuch.status, JSON.stringify(tooMuch.body)).toBe(409);
    expect(tooMuch.body.code).toBe("payment_above_credit");
  });
});

describe("BI-M2: Payer will pay is refused after the denied case was closed", () => {
  it("refuses a typed Payer will pay on an admission whose pre-authorisation was denied", async () => {
    const { admission } = await wardPatient(ctx, w);
    await backdateArrival(admission, 0.1);
    const caseId = await caseOf(admission);
    await plantCharge(admission, 600_000);
    expect((await eligibility(caseId, { sumInsuredPaise: null, coPayPercent: null, eligibleBedClass: null })).status).toBe(200);
    await must(caseId, "PREAUTH_SENT", { reference: "PRE-0002" });
    const denied = await exec.browser.post(`${INS}/cases/${caseId}/events`, { kind: "DENIED", occurredAt: ago(1), reason: "Not covered under the policy", reference: null, version: await versionOf(caseId) }, key());
    expect(denied.status, JSON.stringify(denied.body)).toBe(201);
    const closed = await exec.browser.post(`${INS}/cases/${caseId}/close`, { version: await versionOf(caseId), writeOff: null }, key());
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    const bill = await finalBill(admission);
    const generic = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/discharge-credit`, { finalBillId: bill.id, reason: "PAYER_WILL_PAY", payerReference: "TYPED-REF-1", note: null }, key());
    expect(generic.status, JSON.stringify(generic.body)).toBe(409);
    expect(generic.body.code).toBe("credit_not_matching_case");
  });
});

describe("BI-M3: a payer change and an OT item line never leave a charge on another list than the encounter's", () => {
  async function stockedConsumable() {
    const item = await createStockItem({ kind: "CONSUMABLE", code: `CN-${hex()}`, name: `CONSUMABLE ${hex()} race item` });
    const stock = { ...pw, item: { X: item.id } };
    const res = await receive(pw.pharmacist.browser, stock, [receiptLine(stock, "X", `B-${hex()}`, { quantity: 50, packSize: 10, mrpPackPaise: 2500, costPackPaise: 1000, expiryDate: inDays(400) })], { storeCode: "OT" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return item;
  }
  async function caseInProgress() {
    const a = (await wardPatient(ctx, ow)).admission;
    const t = await ownerExec("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, 'Race theatre', $2::uuid) RETURNING id::text AS id", [`R${randomUUID().slice(0, 8).toUpperCase()}`, ow.otUnit.id]);
    const b = await confirmedBooking(ow, a, { theatreId: t.rows[0].id, startAt: new Date(Date.now() + 5 * 60_000).toISOString() });
    const c = await ok(await checkIn(ow.otNurse, b.id, a.patient.uhid), 201);
    return { a, c };
  }
  /** The backends waiting on a lock held by `pid` (the app's backends run as another role, so pg_stat_activity hides them). */
  const blockedBy = async (pid) => (await rows("SELECT DISTINCT l.pid FROM pg_locks l WHERE NOT l.granted AND $1::int = ANY(pg_blocking_pids(l.pid))", [pid])).map((x) => x.pid);

  it("either refuses the change or prices the line on the new list", async () => {
    otSync(ctx);
    const item = await stockedConsumable();
    const { a, c } = await caseInProgress();
    const enc = (await rows("SELECT encounter_id::text AS id FROM admission WHERE id = $1::uuid", [a.id]))[0].id;
    expect(await rows("SELECT id FROM charge WHERE encounter_id = $1::uuid", [enc])).toEqual([]);
    const payers = (await exec.browser.get(`${BILLING}/payers`)).body.payers;
    const cash = payers.find((p) => p.payerType === "CASH");
    const proposed = await exec.browser.post(`${BILLING}/admissions/${a.id}/payer-change`, { priceListId: cash.id, reason: "The patient's policy lapsed, the family pays in cash" }, key());
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const approvalId = proposed.body.approvalRequestId;
    const changeId = (await rows("SELECT id::text AS id FROM ip_payer_change WHERE admission_id = $1::uuid AND status = 'PENDING'", [a.id]))[0].id;
    await reauth(ctx, head.browser, head.user);
    const hash = await hashOf(approvalId);
    // The blocker holds the payer change row: apply locks the admission and the encounter, then waits here.
    const blocker = await ownerClient();
    let approveRes;
    let useRes;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT 1 FROM ip_payer_change WHERE id = $1::uuid FOR UPDATE", [changeId]);
      const blockerPid = (await blocker.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const approving = head.browser.post(`${APPROVALS}/${approvalId}/approve`, { expectedPayloadHash: hash });
      let deadline = Date.now() + 2500;
      let approver = [];
      while (Date.now() < deadline && approver.length === 0) {
        approver = await blockedBy(blockerPid);
        if (approver.length === 0) await sleep(20);
      }
      expect(approver, "the approval waits inside apply").toHaveLength(1);
      let settled = false;
      const using = ow.otNurse.browser.post(`${OTAPI}/cases/${c.id}/items`, { itemId: item.id, units: 2, batchId: null, serialNo: null }, key()).finally(() => {
        settled = true;
      });
      deadline = Date.now() + 2000;
      while (Date.now() < deadline && !settled && (await blockedBy(approver[0])).length === 0) await sleep(20);
      await blocker.query("COMMIT");
      [approveRes, useRes] = await Promise.all([approving, using]);
    } finally {
      await blocker.query("ROLLBACK").catch(() => {});
      await blocker.end();
    }
    const state = await rows(
      `SELECT c.price_list_id::text AS charge_list, e.price_list_id::text AS encounter_list
         FROM charge c JOIN encounter e ON e.id = c.encounter_id WHERE c.encounter_id = $1::uuid`,
      [enc],
    );
    const info = JSON.stringify({ approve: approveRes.status, approveCode: approveRes.body?.code, use: useRes.status, useCode: useRes.body?.code, state });
    expect(state.filter((x) => x.charge_list !== x.encounter_list), info).toEqual([]);
  }, 120_000);
});

describe("BI-M4 and BI-P4: a cancelled admission closes its insurance case", () => {
  /** Every row of a case tab, all pages. */
  async function allRows(tab) {
    const out = [];
    let cursor;
    for (;;) {
      const res = await exec.browser.post(`${INS}/cases/search`, cursor ? { tab, cursor } : { tab });
      expect(res.status).toBe(200);
      out.push(...res.body.rows);
      if (!res.body.nextCursor) return out;
      cursor = res.body.nextCursor;
    }
  }
  const cancelledAdmission = async () => {
    const { requestId } = await waitingRequest(ctx, w);
    const admission = await startAdmission(w, requestId, { panel: true });
    const caseId = (await rows("SELECT id::text AS id FROM ins_case WHERE admission_id = $1::uuid", [admission.id]))[0].id;
    return { admission, caseId };
  };
  const cancel = async (admission) => w.desk.browser.post(`${IP}/admissions/${admission.id}/cancel`, { version: (await getAdmission(w.desk.browser, admission.id)).version, reason: "The patient chose another hospital today" });

  it("BI-M4: leaves the desk's lists and takes no more steps", async () => {
    const { admission, caseId } = await cancelledAdmission();
    const cancelled = await cancel(admission);
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect((await rows("SELECT status FROM ins_case WHERE id = $1::uuid", [caseId]))[0].status).toBe("CANCELLED");
    const list = await exec.browser.post(`${INS}/cases/search`, { tab: "TO_ACT", text: admission.admissionNo });
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.counts).toEqual({ TO_ACT: 0, WAITING: 0, CLAIMS: 0, OUTSTANDING: 0 });
    const elig = await eligibility(caseId, { sumInsuredPaise: null, coPayPercent: null, eligibleBedClass: null });
    expect(elig.status).toBeGreaterThanOrEqual(400);
  });

  it("BI-P4: no step is recorded and no pack is logged as sent to the payer", async () => {
    const { admission, caseId } = await cancelledAdmission();
    sync();
    expect((await eligibility(caseId)).status).toBe(200);
    const cancelled = await cancel(admission);
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    sync();
    const sent = await step(caseId, "PREAUTH_SENT");
    expect(sent.status, JSON.stringify(sent.body)).toBe(409);
    expect(sent.body.code).toBe("case_closed");
    expect((await rows("SELECT count(*)::int AS n FROM record_release WHERE ins_case_id = $1", [caseId]))[0].n).toBe(0);
    for (const tab of ["TO_ACT", "WAITING", "CLAIMS", "OUTSTANDING"]) expect((await allRows(tab)).some((x) => x.id === caseId), tab).toBe(false);
  });
});

describe("BI-P1: a payer receives of a medico-legal stay only what the superintendent approved", () => {
  const askRelease = async (admission, documents, purpose) => {
    const asked = await r.officer.browser.post(
      `${RECORDS}/releases`,
      {
        patientId: admission.patient.id,
        items: [{ admissionId: admission.id, documents }],
        purpose,
        requesterKind: "INSURER",
        requesterName: "Test Insurance TPA",
        relation: null,
        idProof: null,
        legalBasis: "PATIENT_CONSENT",
        evidence: { reference: "CONSENT-12", date: today(), authority: null, officer: null },
      },
      key(),
    );
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect((await decideRelease(r.ms, asked.body.release.approvalRequestId)).status).toBe(200);
    return asked.body.release.id;
  };

  it("refuses the full file on a release approved for the discharge summary, in the API and in the database", async () => {
    const { admission, caseId } = await endedInsuredStay();
    await medicoLegal(admission.id, async () => {
      const link = await askRelease(admission, ["DISCHARGE_SUMMARY"], "Insurance claim for a medico-legal stay");
      const before = (await rows("SELECT count(*)::int AS n FROM record_release WHERE ins_case_id = $1", [caseId]))[0].n;
      sync();
      const wide = await step(caseId, "CLAIM_SUBMITTED", { documents: ["FULL_FILE", "CLAIM_FORM"], medicoLegalReleaseId: link });
      expect(wide.status, JSON.stringify(wide.body)).toBe(409);
      expect(wide.body.code).toBe("medico_legal_release_required");
      expect((await rows("SELECT count(*)::int AS n FROM record_release WHERE ins_case_id = $1", [caseId]))[0].n).toBe(before);
      const staffId = await staffOf(exec);
      const refused = await rawAs(exec, async () => {
        const rel = await app.query(
          `INSERT INTO record_release (number, status, origin, ins_case_id, medico_legal_release_id, patient_id, requester_kind, requester_name, purpose, legal_basis,
                                       evidence_reference, evidence_date, needs_ms, requested_by_staff_id, released_by_staff_id, released_at, release_mode, release_copies, received_by)
           VALUES ('RL-2026-9' || lpad((floor(random() * 90000))::text, 5, '0'), 'RELEASED', 'INSURANCE', $1, $2, $3, 'INSURER', 'Test payer', 'Cashless claim: probe', 'PATIENT_CONSENT',
                   'Consent recorded on the insurance case', $4::date, false, $5, $5, now(), 'EMAIL', 1, 'Test payer') RETURNING id::text AS id`,
          [caseId, link, admission.patient.id, today(), staffId],
        );
        await app.query("INSERT INTO record_release_item (release_id, admission_id, documents) VALUES ($1, $2, ARRAY['FULL_FILE'])", [rel.rows[0].id, admission.id]);
      });
      expect(refused).toMatch(/^HIS35/);
      sync();
      const narrow = await step(caseId, "CLAIM_SUBMITTED", { documents: ["DISCHARGE_SUMMARY", "CLAIM_FORM"], medicoLegalReleaseId: link });
      expect(narrow.status, JSON.stringify(narrow.body)).toBe(201);
    });
  });
});

describe("BI-P3: a medico-legal stay in the ward can send its pre-authorisation", () => {
  it("on a release for the insurer that the superintendent approved for the open stay (named, or picked by the server)", async () => {
    const { admission } = await wardPatient(ctx, w);
    await backdateArrival(admission, 0.1);
    const caseId = await caseOf(admission);
    expect((await eligibility(caseId, { coPayPercent: null })).status).toBe(200);
    const preauth = async (over = {}) => step(caseId, "PREAUTH_SENT", { occurredAt: ago(0.05), requestedPaise: 700_000, expectedDays: 5, ...over });
    await medicoLegal(admission.id, async () => {
      sync();
      const none = await preauth();
      expect(none.status).toBe(409);
      expect(none.body.code).toBe("medico_legal_release_required");
      // the release screen's patient search lists the open stay of an insured admission (no end yet)
      const found = await r.officer.browser.post(`${RECORDS}/releases/patients/search`, { text: admission.patient.uhid });
      expect(found.status, JSON.stringify(found.body)).toBe(200);
      const stay = found.body.rows.flatMap((x) => x.stays).find((x) => x.admissionId === admission.id);
      expect(stay).toMatchObject({ endKind: null, endedAt: null });
      const asked = await r.officer.browser.post(
        `${RECORDS}/releases`,
        {
          patientId: admission.patient.id,
          items: [{ admissionId: admission.id, documents: ["LAB_REPORTS"] }],
          purpose: "Cashless pre-authorisation for a medico-legal stay",
          requesterKind: "INSURER",
          requesterName: "Test Insurance TPA",
          relation: null,
          idProof: null,
          legalBasis: "PATIENT_CONSENT",
          evidence: { reference: "CONSENT-77", date: today(), authority: null, officer: null },
        },
        key(),
      );
      expect(asked.status, JSON.stringify(asked.body)).toBe(201);
      expect((await decideRelease(r.ms, asked.body.release.approvalRequestId)).status).toBe(200);
      sync();
      // the server picks the approved release when none is named
      const sent = await preauth();
      expect(sent.status, JSON.stringify(sent.body)).toBe(201);
      expect(sent.body.case.status).toBe("PREAUTH_SENT");
      expect((await rows("SELECT medico_legal_release_id::text AS id FROM record_release WHERE ins_case_id = $1", [caseId]))[0].id).toBe(asked.body.release.id);
    });
  });
});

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
  witnessStaffId: r.witness,
  formSignedAt: new Date().toISOString(),
  paperFormNo: null,
});

describe("BIV fixes", () => {
  it("BIV-1: the credit stays when the final bill of a LAMA stay is made again after the claim was submitted", async () => {
    const { admission } = await wardPatient(ctx, w);
    await backdateArrival(admission, 3);
    const caseId = await caseOf(admission);
    await plantCharge(admission, 600_000);
    expect((await eligibility(caseId)).status).toBe(200);
    await must(caseId, "PREAUTH_SENT");
    await must(caseId, "APPROVED");
    sync();
    const lama = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/lama`, lamaBody(), key());
    expect(lama.status, JSON.stringify(lama.body)).toBe(201);
    const rec = lama.body.endRecord;
    expect((await w.nurseA.browser.post(`${IP}/end-records/${rec.id}/departure`, { version: rec.version })).status).toBe(200);
    sync();
    const fin1 = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/final`, {}, key());
    expect(fin1.status, JSON.stringify(fin1.body)).toBe(201);
    const bill1 = fin1.body.bill;
    await must(caseId, "FINAL_SENT");
    await must(caseId, "FINAL_RECEIVED");
    expect((await w.o.cashier.browser.post(`${BILLING}/admissions/${admission.id}/settlement`, { finalBillId: bill1.id, amountPaise: 150_000, mode: "CASH", reference: null }, key())).status).toBe(201);
    const credit = await payerCredit(caseId, bill1);
    expect(credit.status, JSON.stringify(credit.body)).toBe(201);
    expect((await approve(credit.body.approvalRequest.id)).status).toBe(200);
    await must(caseId, "CLAIM_SUBMITTED");
    await must(caseId, "PAYMENT_RECEIVED", { amountPaise: 100_000 });
    await plantCharge(admission, 5_000);
    sync();
    const fin2 = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/final/again`, { billId: bill1.id, reason: "A late charge posted after the patient left" }, key());
    expect(fin2.status, JSON.stringify(fin2.body)).toBe(201);
    expect((await rows("SELECT ins_case_outstanding_paise($1::uuid)::text AS o", [caseId]))[0].o).toBe("350000");
    const rest = await step(caseId, "PAYMENT_RECEIVED", { amountPaise: 350_000, paymentReference: "UTR-0002" });
    expect(rest.status, JSON.stringify(rest.body)).toBe(201);
  });

  it("BIV-2: an INSURER release of the open stay of a cash patient (no case) is refused", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    expect(await rows("SELECT 1 FROM ins_case WHERE admission_id = $1", [admission.id])).toEqual([]);
    const asked = await r.officer.browser.post(
      `${RECORDS}/releases`,
      {
        patientId: admission.patient.id,
        items: [{ admissionId: admission.id, documents: ["FULL_FILE"] }],
        purpose: "Records for an insurer while the patient is in the ward",
        requesterKind: "INSURER",
        requesterName: "Any Insurance Company",
        relation: null,
        idProof: null,
        legalBasis: "PATIENT_CONSENT",
        evidence: { reference: "CONSENT-99", date: today(), authority: null, officer: null },
      },
      key(),
    );
    expect(asked.status, JSON.stringify(asked.body)).toBe(422);
  });

  it("BIV-3: a decided package price change shows the price it replaced", async () => {
    const REASON = "Agreed with the hospital's package rate card";
    const propose = (body) => exec.browser.post(`${BILLING}/package-changes`, { reason: REASON, ...body }, key());
    const decided = async (res) => {
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect((await approve(res.body.approvalRequestId)).status).toBe(200);
      return res.body.approvalRequestId;
    };
    const c = `T${hex()}${hex().slice(0, 2)}`;
    const version = { validFrom: today(), bedDays: 3, bedClass: "GENERAL", exclusionsNote: null, inclusions: [{ kind: "SERVICE", serviceCode: w.tests.cbc.code, quantityLimit: 1 }, { kind: "MEDICINES", limitPaise: 100_000 }] };
    await decided(await propose({ op: "PACKAGE_CREATE", code: c, name: "Synthetic package", description: null, version }));
    let [pkg] = await rows("SELECT id::text AS id, version FROM billing_package WHERE code = $1", [c]);
    await decided(await propose({ op: "PRICE_SET", packageId: pkg.id, packageVersion: pkg.version, priceListId: w.o.panel.id, pricePaise: 500_000, validFrom: today(), validTo: null }));
    [pkg] = await rows("SELECT id::text AS id, version FROM billing_package WHERE code = $1", [c]);
    const tomorrow = hospitalDate(new Date(Date.now() + 86_400_000));
    const id = await decided(await propose({ op: "PRICE_SET", packageId: pkg.id, packageVersion: pkg.version, priceListId: w.o.panel.id, pricePaise: 400_000, validFrom: tomorrow, validTo: null }));
    const review = (await head.browser.get(`${APPROVALS}/${id}`)).body.request;
    expect(review.status).toBe("APPROVED");
    expect(review.detail.packageChange.price).toMatchObject({ pricePaise: 400_000, oldPricePaise: 500_000 });
  });
});
