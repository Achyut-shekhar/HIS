// Slice 28 probe regressions: each test names its finding and failed on the code it was found on.
//   BL-M1  a concession on an insured stay with a deposit lowers what the payer pays, not what the patient pays
//   BL-M2  the concession Review gives the approver the patient, IP number, payer, reason and position (and the limit change and claim close Reviews the fields they read)
//   BL-M3  the discounts report judges an approval by the limit in force when it was made, not one that started later the same day
//   BL-M4  BL14: a concession on the dues left at departure is possible for a discharged patient
//   BL-M5  the bill's category totals do not count the concession under Other
//   BL-P1  the database refuses a limit change decided by anyone without the change approve permission (HIS36)
//   BL-P2  opening a concession's Review writes an ACCESS row on the admission
//   BL-P3  proposing a limit change (and a concession) needs a recent re-authentication
// Synthetic data. Every test makes its own admission (a fresh bed of ward A); ledger rows and the end of a stay are planted as the owner, as the slice's own tests do.
// Instants are relative to now; a limit changed in a test is put back in the same test.
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createPriceList, createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";
import { allot, receive, startAdmission, waitingRequest } from "#test/inpatient-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, key, reviewAdmission, wardPatient } from "#test/ward-care-fixtures.js";
import { recordsWorld } from "#test/records-fixtures.js";

const APPROVALS = "/api/v1/approvals";
const INS = `${BILLING}/insurance`;
let ctx;
let w;
let ph;
let exec;
let head;
let ms;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  const r = await recordsWorld(ctx);
  w = r.w;
  ms = r.ms;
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
const today = () => hospitalDate(new Date());
const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const ago = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const hashOf = async (id) => (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (id, who = head) => {
  await reauth(ctx, who.browser, who.user);
  return who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });
};

/** A ledger row planted as the owner with the charge guard off (a real charge needs a visit, an order or a census line). */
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

/** Ends the stay as the owner, as a discharge does: the admission ENDED, a used gate pass for the final bill and a DISCHARGED end row (the discharge journey is tested elsewhere). */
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

const CONC = (admission) => `${BILLING}/admissions/${admission.id}/concessions`;
const propose = async (admission, over = {}, who = exec, k = key()) => {
  await reauth(ctx, who.browser, who.user);
  return who.browser.post(CONC(admission), { amountPaise: 300_000, reasonCode: "STAFF", note: null, ...over }, k);
};
const account = async (admission, who = exec) => (await who.browser.get(`${BILLING}/admissions/${admission.id}/bill`)).body.account;
const concessionsOf = async (admission, who = exec) => (await who.browser.get(CONC(admission))).body;
const balanceOf = async (admission) => Number((await rows("SELECT admission_balance_paise($1::uuid)::text AS b", [admission.id]))[0].b);
const advise = async (admission) => {
  sync();
  const res = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-advice`, { expectedDepartureAt: inHours(3), note: null }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const cl = await ph.browser.post(`${IP}/admissions/${admission.id}/discharge-clearances/pharmacy`, {}, key());
  expect(cl.status, JSON.stringify(cl.body)).toBe(201);
};
const makeFinal = async (admission) => {
  const fin = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/final`, {}, key());
  expect(fin.status, JSON.stringify(fin.body)).toBe(201);
  return fin.body.bill;
};

// ---- the insurance case, as slice 27's tests drive it
const versionOf = async (id) => (await rows("SELECT version FROM ins_case WHERE id = $1", [id]))[0].version;
const STEPS = {
  PREAUTH_SENT: () => ({ kind: "PREAUTH_SENT", occurredAt: ago(2), requestedPaise: 1_000_000, provisionalDiagnosis: "Acute appendicitis", diagnosisCode: null, plannedTreatment: "Laparoscopic appendicectomy", expectedDays: 3, reference: "PRE-0001", howSent: "PORTAL", documents: ["PREAUTH_FORM", "ID_AND_CARD_COPIES"] }),
  APPROVED: () => ({ kind: "APPROVED", occurredAt: ago(1), approvedPaise: 900_000, reference: "APR-0001" }),
  FINAL_SENT: () => ({ kind: "FINAL_SENT", occurredAt: ago(0.5), reference: null, howSent: "PORTAL", documents: ["CLAIM_FORM"] }),
  FINAL_RECEIVED: () => ({ kind: "FINAL_RECEIVED", occurredAt: ago(0.2), approvedPaise: 800_000, reference: "FIN-0001", coPayPaise: 100_000, nonPayablePaise: 100_000, note: null }),
};
const must = async (caseId, kind) => {
  sync();
  const res = await exec.browser.post(`${INS}/cases/${caseId}/events`, { ...STEPS[kind](), version: await versionOf(caseId) }, key());
  expect(res.status, `${kind}: ${JSON.stringify(res.body)}`).toBe(201);
};
const eligibility = async (caseId) =>
  exec.browser.put(`${INS}/cases/${caseId}/eligibility`, {
    version: await versionOf(caseId),
    payerId: w.o.panel.id,
    policyNumber: "POL/2026/00777",
    memberName: "Test Member",
    relationship: "SELF",
    policyValidUntil: hospitalDate(new Date(Date.now() + 200 * 86_400_000)),
    policyWarningAcknowledged: false,
    idProof: { type: "AADHAAR", last4: "4321" },
    sumInsuredPaise: 50_000_000,
    coPayPercent: 10,
    eligibleBedClass: "GENERAL",
    consentSignedOn: today(),
  });

describe("BL-M1: a concession on an insured stay with a deposit lowers what the payer pays, not what the patient pays", () => {
  it("leaves the payer's part as it was, and the card agrees with the bill", async () => {
    const { admission } = await wardPatient(ctx, w);
    await backdateArrival(admission, 0.1);
    const [c] = await rows("SELECT id::text AS id FROM ins_case WHERE admission_id = $1 AND status <> 'CANCELLED'", [admission.id]);
    // the patient pays a deposit of 3,00,000 at admission; the stay costs 10,00,000; the payer's final approval is 8,00,000
    const dep = await w.o.cashier.browser.post(`${BILLING}/deposits`, { admissionId: admission.id, amountPaise: 300_000, mode: "CASH", reference: null }, key());
    expect(dep.status, JSON.stringify(dep.body)).toBe(201);
    await plantCharge(admission, 1_000_000);
    expect((await eligibility(c.id)).status).toBe(200);
    await must(c.id, "PREAUTH_SENT");
    await must(c.id, "APPROVED");
    await advise(admission);
    await makeFinal(admission);
    await must(c.id, "FINAL_SENT");
    await must(c.id, "FINAL_RECEIVED");

    // the deposit covers the stay first, the payer pays the 7,00,000 left (within its 8,00,000), the patient nothing more
    const before = (await account(admission)).insurance;
    expect(before).toMatchObject({ finalApprovedPaise: 800_000, payerPaysPaise: 700_000, patientPaysPaise: 0 });

    const card = (await concessionsOf(admission)).position;
    expect(card.payerPaysPaise).toBe(before.payerPaysPaise);
    expect(card.maxConcessionPaise).toBe(0);
    // the proposal is refused (the patient's part is 0); the database's own function agrees
    const res = await propose(admission, { amountPaise: 200_000 });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect((await rows("SELECT ip_concession_patient_part_paise($1::uuid)::text AS p", [admission.id]))[0].p).toBe("0");
    expect((await account(admission)).insurance.payerPaysPaise).toBe(before.payerPaysPaise);
  });
});

describe("BL-M2: the Reviews give the approver the fields they read", () => {
  it("the concession Review has the patient, IP number, payer, reason and position inside concession", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    await plantCharge(admission, 1_000_000);
    const first = await propose(admission, { amountPaise: 100_000 });
    expect((await approve(first.body.approvalRequest.id)).status).toBe(200);
    const res = await propose(admission, { amountPaise: 200_000 });
    expect(res.status).toBe(201);
    const detail = (await head.browser.get(`${APPROVALS}/${res.body.approvalRequest.id}`)).body.request.detail;
    expect(detail.concession).toMatchObject({
      amountPaise: 200_000,
      patient: { fullName: expect.any(String), uhid: expect.any(String) },
      ipNo: expect.any(String),
      payer: { kind: expect.any(String), priceList: { name: expect.any(String) } },
      approvedOnAdmissionPaise: 100_000,
      reason: { code: "STAFF" },
      position: { duePaise: 900_000, patientPaysPaise: 900_000 },
    });
  });

  it("the limit change Review has roleCode and roleName", async () => {
    await reauth(ctx, head.browser, head.user);
    const res = await head.browser.post(`${BILLING}/approval-limit-changes`, { roleCode: "billing_head", scope: "WRITE_OFF", maxPaise: 3_000_000, reason: "Probe: the Review of a limit change names the role" }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    try {
      const detail = (await ms.browser.get(`${APPROVALS}/${res.body.approvalRequest.id}`)).body.request.detail;
      expect(detail.limitChange).toMatchObject({ role: { code: "billing_head" }, roleCode: "billing_head", roleName: expect.any(String) });
    } finally {
      await head.browser.post(`${APPROVALS}/${res.body.approvalRequest.id}/withdraw`, {});
    }
  });
});

describe("BL-M3: the monthly report judges an approval by a limit that started after it", () => {
  it("does not flag a concession approved within the limit in force at the time, when the limit is lowered later the same day", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    await plantCharge(admission, 3_000_000);
    const res = await propose(admission, { amountPaise: 2_000_000 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await approve(res.body.approvalRequest.id)).status).toBe(200); // within the billing head's 25,000 rupees
    const change = async (maxPaise, reason) => {
      await reauth(ctx, head.browser, head.user);
      return head.browser.post(`${BILLING}/approval-limit-changes`, { roleCode: "billing_head", scope: "CONCESSION", maxPaise, reason }, key());
    };
    const lowered = await change(1_000_000, "Concessions are to be reviewed more closely this quarter");
    expect(lowered.status, JSON.stringify(lowered.body)).toBe(201);
    try {
      expect((await approve(lowered.body.approvalRequest.id, ms)).status).toBe(200);
      const t = today();
      const rep = await head.browser.get(`${BILLING}/discounts/report?from=${addDays(t, -1)}&to=${t}`);
      expect(rep.status).toBe(200);
      const row = rep.body.rows.find((r) => r.id === res.body.concession.id);
      expect(row).toMatchObject({ aboveLimit: false, limitPaise: 2_500_000, hasLimit: true });
    } finally {
      // back to the seeded limit (another same-day change: nothing is edited in place)
      const back = await change(2_500_000, "Back to the seeded concession limit after the probe");
      if (back.status === 201) await approve(back.body.approvalRequest.id, ms);
    }
    expect((await rows("SELECT max_paise::text AS m FROM billing_approval_limit WHERE role_code = 'billing_head' AND scope = 'CONCESSION' AND valid_to IS NULL"))[0].m).toBe("2500000");
  });
});

describe("BL-M4: BL14 (a concession on the dues left at departure) applies to a discharged patient", () => {
  it("lets the desk propose a concession on the dues of a patient who left on Dues accepted, and the bill stays current", async () => {
    const { admission } = await cashWardPatient(ctx, w); // a deposit of 9,00,000
    await plantCharge(admission, 1_000_000);
    await advise(admission);
    const bill = await makeFinal(admission);
    // the patient leaves owing 1,00,000: the billing head accepts the dues (the gate pass needs it), then the stay ends
    const cr = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/discharge-credit`, { finalBillId: bill.id, reason: "DUES_ACCEPTED", payerReference: null, note: "The family will pay the rest next week" }, key());
    expect(cr.status, JSON.stringify(cr.body)).toBe(201);
    expect((await approve(cr.body.approvalRequest.id)).status).toBe(200);
    await endStay(admission, bill);
    expect(await balanceOf(admission)).toBe(-100_000);
    const card = (await concessionsOf(admission)).position;
    expect(card.refusal).toBeNull();
    const res = await propose(admission, { amountPaise: 50_000 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await approve(res.body.approvalRequest.id)).status).toBe(200);
    expect(await balanceOf(admission)).toBe(-50_000);
    // the departed patient's final bill cannot be made again, so it stays current
    expect((await rows("SELECT ip_bill_is_current($1::uuid) AS c", [bill.id]))[0].c).toBe(true);
  });
});

describe("BL-M5: the bill's category totals do not count the concession under Other", () => {
  it("keeps every category total equal to its own charge lines", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    await plantCharge(admission, 1_000_000);
    const res = await propose(admission, { amountPaise: 300_000 });
    expect(res.status).toBe(201);
    expect((await approve(res.body.approvalRequest.id)).status).toBe(200);
    const acc = await account(admission);
    const own = new Map();
    for (const l of acc.lines) if (l.kind !== "CONCESSION") own.set(l.category, (own.get(l.category) ?? 0) + l.amountPaise);
    expect(Object.fromEntries(acc.categories.map((c) => [c.category, c.totalPaise]))).toEqual(Object.fromEntries(own));
  });
});

describe("BL-P1: the database refuses a limit change decided by anyone but a holder of the change approve permission", () => {
  it("a second billing head or a cashier cannot approve a raise of the billing head's write-off limit in SQL (HIS36)", async () => {
    const head2 = await loginAs(ctx, { roles: ["billing_head"] });
    const cashier = await loginAs(ctx, { roles: ["cashier"] });
    // Tried as the app role acting as `user`, in a transaction that is always rolled back: the first error ("<code> <message>") or the limit in force at the end.
    const decideInSql = async (user, { requestId, changeId }) => {
      await app.query("BEGIN");
      try {
        await app.query("SELECT set_config('app.user_id', $1, true)", [user.user.id]);
        await app.query("UPDATE approval_request SET status = 'APPROVED' WHERE id = $1::uuid", [requestId]);
        await app.query("UPDATE billing_limit_change SET status = 'APPROVED', version = version + 1 WHERE id = $1::uuid", [changeId]);
        await app.query("UPDATE billing_approval_limit SET valid_to = hospital_today() - 1 WHERE role_code = 'billing_head' AND scope = 'WRITE_OFF' AND valid_to IS NULL");
        await app.query(
          "INSERT INTO billing_approval_limit (role_code, scope, max_paise, valid_from, change_id) SELECT role_code, scope, max_paise, hospital_today(), id FROM billing_limit_change WHERE id = $1::uuid",
          [changeId],
        );
        return "raised";
      } catch (e) {
        return `${e.code} ${e.message}`;
      } finally {
        await app.query("ROLLBACK").catch(() => {});
      }
    };
    await reauth(ctx, head.browser, head.user);
    const res = await head.browser.post(`${BILLING}/approval-limit-changes`, { roleCode: "billing_head", scope: "WRITE_OFF", maxPaise: 900_000_000, reason: "Probe: the billing head asks for a far higher write-off limit" }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const requestId = res.body.approvalRequest.id;
    const [{ id: changeId }] = await rows("SELECT subject_id::text AS id FROM approval_request WHERE id = $1::uuid", [requestId]);
    try {
      expect((await head2.browser.post(`${APPROVALS}/${requestId}/approve`, { expectedPayloadHash: "0".repeat(64) })).status).toBe(403);
      expect(await decideInSql(head2, { requestId, changeId })).toMatch(/^HIS36 /);
      expect(await decideInSql(cashier, { requestId, changeId })).toMatch(/^HIS36 /);
    } finally {
      await head.browser.post(`${APPROVALS}/${requestId}/withdraw`, {});
    }
    expect((await rows("SELECT status FROM billing_limit_change WHERE id = $1::uuid", [changeId]))[0].status).toBe("WITHDRAWN");
  });
});

describe("BL-P2: opening a concession's Review is logged as an access to the admission", () => {
  it("the billing head and the cashier each leave an ACCESS row on the admission when the Review names the patient", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    await plantCharge(admission, 1_000_000);
    const res = await propose(admission, { amountPaise: 100_000 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.approvalRequest.id;
    const [p] = await rows("SELECT p.full_name AS name, p.uhid FROM admission a JOIN patient p ON p.id = a.patient_id WHERE a.id = $1::uuid", [admission.id]);
    for (const who of [await loginAs(ctx, { roles: ["billing_head"] }), await loginAs(ctx, { roles: ["cashier"] })]) {
      const detail = await who.browser.get(`${APPROVALS}/${id}`);
      expect(detail.status).toBe(200);
      const text = JSON.stringify(detail.body);
      expect(text.includes(p.name) && text.includes(p.uhid)).toBe(true);
      const logged = await rows("SELECT count(*)::int AS n FROM audit_event WHERE action = 'ACCESS' AND table_name = 'admission' AND row_id = $1 AND user_id = $2::uuid", [admission.id, who.user.id]);
      expect(logged[0].n, "an ACCESS row for the admission by the reader").toBe(1);
    }
  });
});

describe("BL-P3: a limit change proposal needs a recent re-authentication", () => {
  it("refuses it 6 minutes after the sign-in, and takes it after the password is confirmed", async () => {
    sync();
    const who = await loginAs(ctx, { roles: ["billing_head"] });
    const body = { roleCode: "billing_head", scope: "WRITE_OFF", maxPaise: 3_000_000, reason: "Probe: a walked-away billing head PC proposes a raise" };
    let ok;
    ctx.clock.advance(6 * 60_000);
    try {
      const stale = await who.browser.post(`${BILLING}/approval-limit-changes`, body, key());
      if (stale.status === 201) await who.browser.post(`${APPROVALS}/${stale.body.approvalRequest.id}/withdraw`, {});
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe("reauth_required");
      expect((await reauth(ctx, who.browser, who.user)).status).toBe(204);
      ok = await who.browser.post(`${BILLING}/approval-limit-changes`, body, key());
    } finally {
      sync();
    }
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((await who.browser.post(`${APPROVALS}/${ok.body.approvalRequest.id}/withdraw`, {})).status).toBe(200);
  });

  it("refuses a concession proposal from a session signed in more than 5 minutes ago", async () => {
    sync();
    const who = await loginAs(ctx, { roles: ["billing_executive"] });
    const { admission } = await cashWardPatient(ctx, w);
    await plantCharge(admission, 1_000_000);
    ctx.clock.advance(6 * 60_000);
    try {
      const stale = await who.browser.post(CONC(admission), { amountPaise: 100_000, reasonCode: "STAFF", note: null }, key());
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe("reauth_required");
    } finally {
      sync();
    }
  });
});

describe("BLV-1: a concession after departure is capped at the dues still owed", () => {
  it("refuses a concession larger than the dues of a cash patient who left on Dues accepted", async () => {
    const { admission } = await cashWardPatient(ctx, w); // a deposit of 9,00,000
    await plantCharge(admission, 1_000_000);
    await advise(admission);
    const bill = await makeFinal(admission);
    const cr = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/discharge-credit`, { finalBillId: bill.id, reason: "DUES_ACCEPTED", payerReference: null, note: "The family will pay the rest next week" }, key());
    expect(cr.status, JSON.stringify(cr.body)).toBe(201);
    expect((await approve(cr.body.approvalRequest.id)).status).toBe(200);
    await endStay(admission, bill);
    const duesBefore = -(await balanceOf(admission));
    const cardMax = (await concessionsOf(admission)).position.maxConcessionPaise;
    const sqlPart = Number((await rows("SELECT ip_concession_patient_part_paise($1::uuid)::text AS p", [admission.id]))[0].p);
    const res = await propose(admission, { amountPaise: 300_000 });
    expect({ duesBefore, cardMax, sqlPart, status: res.status }).toEqual({ duesBefore: 100_000, cardMax: 100_000, sqlPart: 100_000, status: 409 });
    const ok = await propose(admission, { amountPaise: 100_000 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });
});

describe("BLV-2: a concession after departure never lowers what a payer agreed to pay", () => {
  it("refuses a concession on the dues of a corporate-panel patient who left on an approved Payer will pay credit", async () => {
    const corp = await createPriceList(ctx.prisma, { payerType: "CORPORATE", fallbackToCash: true });
    const { requestId } = await waitingRequest(ctx, w);
    const a = await startAdmission(w, requestId, { over: { payer: { kind: "PANEL", priceListId: corp.id, reference: "CORP-778" } } });
    const out = await receive(w.nurseA, await allot(w, a, w.nextBed()));
    await reviewAdmission(w.doctor.browser, out.admission);
    const admission = out.admission;
    await plantCharge(admission, 1_000_000);
    await advise(admission);
    const bill = await makeFinal(admission);
    const cr = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/discharge-credit`, { finalBillId: bill.id, reason: "PAYER_WILL_PAY", payerReference: "CORP-778-AUTH", note: null }, key());
    expect(cr.status, JSON.stringify(cr.body)).toBe(201);
    expect((await approve(cr.body.approvalRequest.id)).status).toBe(200);
    await endStay(admission, bill);
    const [credit] = await rows("SELECT amount_paise::text AS a FROM ip_discharge_credit WHERE admission_id = $1::uuid AND status = 'APPROVED'", [admission.id]);
    const cardMax = (await concessionsOf(admission)).position.maxConcessionPaise;
    const res = await propose(admission, { amountPaise: 500_000 });
    expect({ credit: Number(credit.a), cardMax, status: res.status }).toEqual({ credit: 1_000_000, cardMax: 0, status: 409 });
  });
});

describe("BLV-3: BL14 for an insured patient, a concession on dues found after departure", () => {
  it("offers a concession on a charge posted after an insured patient left on the payer's credit", async () => {
    const { admission } = await wardPatient(ctx, w);
    await backdateArrival(admission, 0.1);
    const [c] = await rows("SELECT id::text AS id FROM ins_case WHERE admission_id = $1 AND status <> 'CANCELLED'", [admission.id]);
    const dep = await w.o.cashier.browser.post(`${BILLING}/deposits`, { admissionId: admission.id, amountPaise: 300_000, mode: "CASH", reference: null }, key());
    expect(dep.status, JSON.stringify(dep.body)).toBe(201);
    await plantCharge(admission, 1_000_000);
    expect((await eligibility(c.id)).status).toBe(200);
    await must(c.id, "PREAUTH_SENT");
    await must(c.id, "APPROVED");
    await advise(admission);
    const bill = await makeFinal(admission);
    await must(c.id, "FINAL_SENT");
    await must(c.id, "FINAL_RECEIVED");
    const pc = await exec.browser.post(`${INS}/cases/${c.id}/payer-credit`, { finalBillId: bill.id, note: null }, key());
    expect(pc.status, JSON.stringify(pc.body)).toBe(201);
    expect((await approve(pc.body.approvalRequest.id)).status).toBe(200);
    await endStay(admission, bill);
    await plantCharge(admission, 50_000); // found after departure
    const card = (await concessionsOf(admission)).position;
    const res = await propose(admission, { amountPaise: 50_000 });
    expect({ credit: pc.body.credit.amountPaise, dues: -(await balanceOf(admission)), payerPays: card.payerPaysPaise, max: card.maxConcessionPaise, status: res.status }).toEqual({ credit: 700_000, dues: 750_000, payerPays: 700_000, max: 50_000, status: 201 });
  });
});
