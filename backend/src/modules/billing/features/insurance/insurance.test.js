// The insurance case (slice 27, E4 to E6, E9), through the real API on the real database: eligibility, every step with its order and checks, the final approval on the bill,
// Payer will pay from the case against a settlement, claim payments and deductions, the write-off through the billing head, the releases an insurance step logs (consent and
// the medico-legal rule), the reports and payer rules, the payer change opening and cancelling a case, and the guards (HIS35) tried in SQL as the app role.
// Synthetic data. Every test makes its own admission (a fresh bed of ward A); a stay is ended by planting the end as the owner (the discharge journey is tested elsewhere).
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { ageingBucket, ageingDaysAt } from "@his/shared/insurance-rules";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";
import { BILLING, IP, backdateArrival, cashWardPatient, key, wardPatient } from "#test/ward-care-fixtures.js";
import { RECORDS, decide as decideRelease, recordsWorld, staffOf } from "#test/records-fixtures.js";

const APPROVALS = "/api/v1/approvals";
const INS = `${BILLING}/insurance`;
const REASON = "Agreed with the insurance desk after the payer's letter";
let ctx;
let r;
let w;
let ph;
let exec;
let head;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  r = await recordsWorld(ctx);
  w = r.w;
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
const rejectReq = (id, who = head) => who.browser.post(`${APPROVALS}/${id}/reject`, { note: "Not agreed with the claim desk" });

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

/** Runs fn on an owner connection with the user triggers of the stay-end tables off (the discharge journey is tested elsewhere). */
async function asOwner(fn) {
  const c = await ownerClient();
  const tables = ["admission", "admission_end", "ip_gate_pass"];
  try {
    for (const t of tables) await c.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`);
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await fn(c);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    for (const t of tables) await c.query(`ALTER TABLE ${t} ENABLE TRIGGER USER`);
    await c.end();
  }
}
/** Ends the stay as the owner: the admission ENDED, a used gate pass for the final bill and the end row, `daysAgo` days back. */
const endStay = (admission, bill, { daysAgo = 0 } = {}) =>
  asOwner(async (c) => {
    const when = `now() - interval '${Number(daysAgo)} days'`;
    const staff = "(SELECT staff_id FROM app_user WHERE id = $2::uuid)";
    await c.query("UPDATE admission SET status = 'ENDED' WHERE id = $1::uuid", [admission.id]);
    const gp = await c.query(
      `INSERT INTO ip_gate_pass (number, admission_id, patient_id, final_bill_id, status, issued_by_staff_id, issued_at, used_at, used_by_staff_id)
       VALUES ('GP-2026-' || lpad((floor(random() * 900000) + 100000)::text, 6, '0'), $1::uuid, $3::uuid, $4::uuid, 'USED', ${staff}, ${when}, ${when}, ${staff}) RETURNING id::text AS id`,
      [admission.id, exec.user.id, admission.patient.id, bill.id],
    );
    await c.query(`INSERT INTO admission_end (admission_id, patient_id, kind, ended_at, gate_pass_id, recorded_by_staff_id) VALUES ($1::uuid, $3::uuid, 'DISCHARGED', ${when}, $4::uuid, ${staff})`, [admission.id, exec.user.id, admission.patient.id, gp.rows[0].id]);
  });
/** Moves the end of an ended stay (and its gate pass) to `ago`, a Postgres interval such as '45 days'. */
const moveEnd = (admission, ago) =>
  asOwner(async (c) => {
    await c.query(`UPDATE admission_end SET ended_at = now() - $2::interval WHERE admission_id = $1::uuid`, [admission.id, ago]);
    await c.query(`UPDATE ip_gate_pass SET issued_at = now() - $2::interval, used_at = now() - $2::interval WHERE admission_id = $1::uuid`, [admission.id, ago]);
  });

const caseOf = async (admission) => (await rows("SELECT id::text AS id, status, version, price_list_id::text AS pl FROM ins_case WHERE admission_id = $1 AND status <> 'CANCELLED'", [admission.id]))[0];
const getCase = async (id, who = exec) => (await who.browser.get(`${INS}/cases/${id}`)).body.case;
const versionOf = async (id) => (await rows("SELECT version FROM ins_case WHERE id = $1", [id]))[0].version;

const eligBody = async (id, over = {}) => ({
  version: await versionOf(id),
  payerId: w.o.panel.id,
  policyNumber: "POL/2026/00123",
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
const eligibility = async (id, over = {}, who = exec) => who.browser.put(`${INS}/cases/${id}/eligibility`, await eligBody(id, over));

/** The body of one step; the version is the case's now unless `version` is given. */
const BODIES = {
  PREAUTH_SENT: () => ({ kind: "PREAUTH_SENT", occurredAt: ago(2), requestedPaise: 700_000, provisionalDiagnosis: "Acute appendicitis", diagnosisCode: null, plannedTreatment: "Laparoscopic appendicectomy", expectedDays: 3, reference: "PRE-0001", howSent: "PORTAL", documents: ["PREAUTH_FORM", "ID_AND_CARD_COPIES"] }),
  QUERY_RECEIVED: () => ({ kind: "QUERY_RECEIVED", occurredAt: ago(1.5), question: "Send the investigation reports", reference: null }),
  QUERY_ANSWERED: () => ({ kind: "QUERY_ANSWERED", occurredAt: ago(1.2), answer: "Reports sent through the portal", howSent: "PORTAL", documents: ["ESTIMATE"] }),
  APPROVED: () => ({ kind: "APPROVED", occurredAt: ago(1), approvedPaise: 700_000, reference: "APR-0001" }),
  FINAL_SENT: () => ({ kind: "FINAL_SENT", occurredAt: ago(0.5), reference: null, howSent: "PORTAL", documents: ["CLAIM_FORM"] }),
  FINAL_RECEIVED: () => ({ kind: "FINAL_RECEIVED", occurredAt: ago(0.2), approvedPaise: 450_000, reference: "FIN-0001", coPayPaise: 100_000, nonPayablePaise: 50_000, note: null }),
  PAYMENT_RECEIVED: () => ({ kind: "PAYMENT_RECEIVED", amountPaise: 1_000, receivedOn: today(), paymentReference: "UTR-0001" }),
  DEDUCTION: () => ({ kind: "DEDUCTION", occurredAt: ago(0.05), amountPaise: 1_000, reasonCode: "CO_PAY", note: "Co-pay as per the policy" }),
  CLAIM_REJECTED: () => ({ kind: "CLAIM_REJECTED", occurredAt: ago(0.05), reason: "Policy exclusion applied by the payer", reference: null }),
  DENIED: () => ({ kind: "DENIED", occurredAt: ago(1), reason: "Not covered under the policy", reference: null }),
  CLAIM_SUBMITTED: () => ({ kind: "CLAIM_SUBMITTED", occurredAt: ago(0.1), claimNumber: "CLM-0001", howSent: "PORTAL", documents: ["CLAIM_FORM"] }),
};
const step = async (id, kind, over = {}, who = exec, k = key()) => who.browser.post(`${INS}/cases/${id}/events`, { ...BODIES[kind](), version: await versionOf(id), ...over }, k);
const must = async (id, kind, over = {}) => {
  sync();
  const res = await step(id, kind, over);
  expect(res.status, `${kind}: ${JSON.stringify(res.body)}`).toBe(201);
  return res.body.case;
};

const advise = async (admission) => {
  sync();
  const res = await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-advice`, { expectedDepartureAt: inHours(3), note: null }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const cl = await ph.browser.post(`${IP}/admissions/${admission.id}/discharge-clearances/pharmacy`, {}, key());
  expect(cl.status, JSON.stringify(cl.body)).toBe(201);
};
const makeFinal = (admission) => exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/final`, {}, key());
const settle = (admission, bill, amountPaise) =>
  w.o.cashier.browser.post(`${BILLING}/admissions/${admission.id}/settlement`, { finalBillId: bill.id, amountPaise, mode: "CASH", reference: null }, key());
const account = async (admission, who = exec) => (await who.browser.get(`${BILLING}/admissions/${admission.id}/bill`)).body.account;
const payerCredit = (id, bill, who = exec, k = key()) => who.browser.post(`${INS}/cases/${id}/payer-credit`, { finalBillId: bill.id, note: null }, k);

/** A panel admission with a case at ELIGIBILITY: { admission, caseId }. */
async function insured() {
  const { admission } = await wardPatient(ctx, w);
  await backdateArrival(admission, 0.1);
  const c = await caseOf(admission);
  expect(c, "the admission opened its case").toBeTruthy();
  return { admission, caseId: c.id };
}
/** A case at FINAL_APPROVED (final bill 6,00,000; payer approved 4,50,000) with the patient's part collected and Payer will pay approved; the stay is still in the ward. */
async function withCredit({ charge = 600_000 } = {}) {
  const { admission, caseId } = await insured();
  await plantCharge(admission, charge);
  expect((await eligibility(caseId)).status).toBe(200);
  await must(caseId, "PREAUTH_SENT");
  await must(caseId, "APPROVED");
  await advise(admission);
  const fin = await makeFinal(admission);
  expect(fin.status, JSON.stringify(fin.body)).toBe(201);
  const bill = fin.body.bill;
  await must(caseId, "FINAL_SENT");
  await must(caseId, "FINAL_RECEIVED");
  const patientPart = charge - 450_000;
  expect((await settle(admission, bill, patientPart)).status).toBe(201);
  const credit = await payerCredit(caseId, bill);
  expect(credit.status, JSON.stringify(credit.body)).toBe(201);
  expect((await approve(credit.body.approvalRequest.id)).status).toBe(200);
  return { admission, caseId, bill };
}
/** A case with a submitted claim for 4,50,000 on an ended stay. */
async function submitted(opts = {}) {
  const x = await withCredit(opts);
  await endStay(x.admission, x.bill);
  await must(x.caseId, "CLAIM_SUBMITTED");
  return x;
}

describe("eligibility and the order of the steps", () => {
  it("opens with the admission, keeps the ID to its last 4, shows the policy only to the desk, and refuses a pre-authorisation before eligibility", async () => {
    const { admission, caseId } = await insured();
    const view = await getCase(caseId);
    expect(view).toMatchObject({ id: caseId, status: "ELIGIBILITY", admissionId: admission.id, eligibility: null });
    expect(view.nextStep.code).toBeTruthy();
    const early = await step(caseId, "PREAUTH_SENT");
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("case_step_not_allowed");

    const saved = await eligibility(caseId);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.case.eligibility).toMatchObject({ policyNumber: "POL/2026/00123", idProof: { type: "AADHAAR", last4: "4321" }, relationship: "SELF", consentSignedOn: today() });
    expect(JSON.stringify(saved.body)).not.toMatch(/1234567/);
    const stored = (await rows("SELECT id_proof_type, id_proof_last4 FROM ins_case_eligibility WHERE case_id = $1", [caseId]))[0];
    expect(stored).toEqual({ id_proof_type: "AADHAAR", id_proof_last4: "4321" });
    // a stale version, a full ID, a payer other than the admission's, and an expired policy without the warning
    expect((await eligibility(caseId, { version: 0 })).status).toBe(409);
    expect((await eligibility(caseId, { idProof: { type: "AADHAAR", last4: "432112345678" } })).status).toBe(422);
    expect((await eligibility(caseId, { payerId: randomUUID() })).status).toBeGreaterThanOrEqual(400);
    const expired = await eligibility(caseId, { policyValidUntil: hospitalDate(new Date(Date.now() - 400 * 86_400_000)) });
    expect(expired.status).toBeGreaterThanOrEqual(400);
    const acknowledged = await eligibility(caseId, { policyValidUntil: hospitalDate(new Date(Date.now() - 400 * 86_400_000)), policyWarningAcknowledged: true });
    expect(acknowledged.status, JSON.stringify(acknowledged.body)).toBe(200);
    // strangers
    expect((await w.doctor.browser.get(`${INS}/cases/${caseId}`)).status).toBe(403);
    expect((await w.o.cashier.browser.put(`${INS}/cases/${caseId}/eligibility`, await eligBody(caseId))).status).toBe(403);
  });

  it("takes the steps in order and refuses the rest, with the time rules and the documents each step needs", async () => {
    const { caseId } = await insured();
    expect((await eligibility(caseId)).status).toBe(200);
    sync();
    const ahead = await step(caseId, "PREAUTH_SENT", { occurredAt: inHours(2) });
    expect(ahead.status).toBe(422);
    expect(ahead.body.code).toBe("case_step_time_invalid");
    expect((await step(caseId, "PREAUTH_SENT", { occurredAt: ago(24 * 8) })).body.code).toBe("case_step_time_invalid");
    expect((await step(caseId, "PREAUTH_SENT", { documents: [] })).status).toBe(422);
    expect((await step(caseId, "PREAUTH_SENT", { version: 0 })).status).toBe(409);
    expect((await step(caseId, "PREAUTH_SENT", { diagnosisCode: "ZZ9.99" })).status).toBeGreaterThanOrEqual(400);
    let c = await must(caseId, "PREAUTH_SENT");
    expect(c.status).toBe("PREAUTH_SENT");
    expect(c.events.map((e) => e.kind)).toEqual(["ELIGIBILITY", "PREAUTH_SENT"]);
    expect(c.events[1].releaseNumber).toMatch(/^RL-\d{4}-\d{6}$/);
    // out of order: the final bill steps before the approval, a payment, a second pre-authorisation
    for (const kind of ["FINAL_SENT", "FINAL_RECEIVED", "CLAIM_SUBMITTED"]) {
      const res = await step(caseId, kind);
      expect(res.status, kind).toBe(409);
      expect(res.body.code).toBe("case_step_not_allowed");
      expect(res.body.allowed).toEqual(expect.arrayContaining(["APPROVED"]));
    }
    expect((await step(caseId, "PREAUTH_SENT")).body.code).toBe("case_step_not_allowed");
    // a query and its answer return the case to where it was
    c = await must(caseId, "QUERY_RECEIVED");
    expect(c.status).toBe("QUERY");
    expect((await step(caseId, "APPROVED")).body.code).toBe("case_step_not_allowed");
    c = await must(caseId, "QUERY_ANSWERED");
    expect(c.status).toBe("PREAUTH_SENT");
    c = await must(caseId, "APPROVED");
    expect(c).toMatchObject({ status: "APPROVED", amounts: { approvedPaise: 700_000 } });
    // a denial allows a new pre-authorisation
    const d = await insured();
    expect((await eligibility(d.caseId)).status).toBe(200);
    await must(d.caseId, "PREAUTH_SENT");
    const denied = await must(d.caseId, "DENIED", {});
    expect(denied.status).toBe("DENIED");
  });

  it("replays the same key without a second step, and the form is available once a pre-authorisation is sent", async () => {
    const { caseId } = await insured();
    expect((await eligibility(caseId)).status).toBe(200);
    expect((await exec.browser.get(`${INS}/cases/${caseId}/preauth-form`)).status).toBe(404);
    sync();
    const k = key();
    const body = { ...BODIES.PREAUTH_SENT(), version: await versionOf(caseId) };
    const one = await exec.browser.post(`${INS}/cases/${caseId}/events`, body, k);
    const two = await exec.browser.post(`${INS}/cases/${caseId}/events`, body, k);
    expect(one.status).toBe(201);
    expect(two.status).toBe(201);
    expect((await rows("SELECT count(*)::int AS n FROM ins_case_event WHERE case_id = $1 AND kind = 'PREAUTH_SENT'", [caseId]))[0].n).toBe(1);
    const form = await exec.browser.get(`${INS}/cases/${caseId}/preauth-form`);
    expect(form.status, JSON.stringify(form.body)).toBe(200);
    expect(form.body.form).toMatchObject({ case: { id: caseId }, requestedPaise: 700_000, provisionalDiagnosis: "Acute appendicitis", policyNumber: "POL/2026/00123" });
  });

  it("answers 404 to a guessed id and 403 to a role without the permission", async () => {
    const id = randomUUID();
    expect((await exec.browser.get(`${INS}/cases/${id}`)).status).toBe(404);
    expect((await exec.browser.put(`${INS}/cases/${id}/eligibility`, { ...(await eligBody((await insured()).caseId)), version: 0 })).status).toBe(404);
    expect((await exec.browser.post(`${INS}/cases/${id}/events`, { ...BODIES.PREAUTH_SENT(), version: 0 }, key())).status).toBe(404);
    expect((await exec.browser.post(`${INS}/cases/${id}/close`, { version: 0, writeOff: null }, key())).status).toBe(404);
    expect((await exec.browser.get(`${INS}/cases/${id}/preauth-form`)).status).toBe(404);
    expect((await exec.browser.get(`${BILLING}/admissions/${randomUUID()}/insurance`)).body).toEqual({ insurance: null });
    expect((await w.doctor.browser.post(`${INS}/cases/search`, { tab: "TO_ACT" })).status).toBe(403);
  });
});

describe("the documents a step sends are logged as a release", () => {
  it("writes a release of origin INSURANCE with the step, and a refused step leaves none behind; without the patient's consent nothing is sent", async () => {
    const { caseId } = await insured();
    expect((await eligibility(caseId, { consentSignedOn: null })).status).toBe(200);
    sync();
    const refused = await step(caseId, "PREAUTH_SENT");
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("consent_missing");
    expect((await rows("SELECT count(*)::int AS n FROM record_release WHERE ins_case_id = $1", [caseId]))[0].n).toBe(0);
    expect((await eligibility(caseId)).status).toBe(200);
    await must(caseId, "PREAUTH_SENT");
    const rel = (await rows("SELECT number, origin, status, requester_kind, legal_basis, release_mode, release_copies, received_by FROM record_release WHERE ins_case_id = $1", [caseId]))[0];
    expect(rel).toMatchObject({ origin: "INSURANCE", status: "RELEASED", requester_kind: "INSURER", legal_basis: "PATIENT_CONSENT", release_copies: 1 });
    expect(rel.number).toMatch(/^RL-/);
    // the records log shows it, with its origin, and the stay still in the ward
    const log = await r.officer.browser.post(`${RECORDS}/releases/search`, { patientText: (await rows("SELECT uhid FROM patient p JOIN ins_case c ON c.patient_id = p.id WHERE c.id = $1", [caseId]))[0].uhid });
    expect(log.status, JSON.stringify(log.body)).toBe(200);
    const row = log.body.rows.find((x) => x.number === rel.number);
    expect(row).toMatchObject({ origin: "INSURANCE", status: "RELEASED" });
    expect(row.items[0].endedAt).toBeNull();
  });

  it("refuses a medico-legal stay without a linked release the superintendent approved, and accepts it with one", async () => {
    const x = await withCredit();
    await endStay(x.admission, x.bill);
    // make this one stay medico-legal for the test: the function answers yes for it (restored below)
    const def = (await rows("SELECT pg_get_functiondef('records_stay_medico_legal(uuid)'::regprocedure) AS d"))[0].d;
    const patched = def.replace("SELECT public.ip_admission_is_mlc(p_admission)", `SELECT p_admission = '${x.admission.id}'::uuid OR public.ip_admission_is_mlc(p_admission)`);
    expect(patched).not.toBe(def);
    try {
      await ownerExec(patched);
      expect(await rows("SELECT records_stay_medico_legal($1::uuid) AS yes", [x.admission.id])).toEqual([{ yes: true }]);
      sync();
      const none = await step(x.caseId, "CLAIM_SUBMITTED");
      expect(none.status).toBe(409);
      expect(none.body.code).toBe("medico_legal_release_required");
      // a release the officers asked for but the superintendent has not approved is not enough
      const idProof = null;
      const body = {
        patientId: x.admission.patient.id,
        items: [{ admissionId: x.admission.id, documents: ["FULL_FILE"] }],
        purpose: "Insurance claim for a medico-legal stay",
        requesterKind: "INSURER",
        requesterName: "Test Insurance TPA",
        relation: null,
        idProof,
        legalBasis: "PATIENT_CONSENT",
        evidence: { reference: "CONSENT-12", date: today(), authority: null, officer: null },
      };
      const asked = await r.officer.browser.post(`${RECORDS}/releases`, body, key());
      expect(asked.status, JSON.stringify(asked.body)).toBe(201);
      const link = asked.body.release.id;
      const pending = await step(x.caseId, "CLAIM_SUBMITTED", { medicoLegalReleaseId: link });
      expect(pending.status).toBe(409);
      expect(pending.body.code).toBe("medico_legal_release_required");
      expect((await decideRelease(r.officer2, asked.body.release.approvalRequestId)).body.code).toBe("release_needs_ms");
      expect((await decideRelease(r.ms, asked.body.release.approvalRequestId)).status).toBe(200);
      sync();
      const done = await step(x.caseId, "CLAIM_SUBMITTED", { medicoLegalReleaseId: link });
      expect(done.status, JSON.stringify(done.body)).toBe(201);
      const rel = (await rows("SELECT medico_legal_release_id::text AS ml, origin FROM record_release WHERE ins_case_id = $1 ORDER BY created_at DESC LIMIT 1", [x.caseId]))[0];
      expect(rel).toEqual({ ml: link, origin: "INSURANCE" });
    } finally {
      await ownerExec(def);
    }
  });
});

describe("the final approval, Payer will pay from the case and a settlement", () => {
  it("shows the payer's and the patient's parts, refuses the generic credit, and takes the credit only for the amount still due that equals the payer's part", async () => {
    const { admission, caseId } = await insured();
    await plantCharge(admission, 600_000);
    expect((await eligibility(caseId)).status).toBe(200);
    await must(caseId, "PREAUTH_SENT");
    await must(caseId, "APPROVED");
    await advise(admission);
    // running bill 6,00,000 against 7,00,000 approved: no enhancement needed; the case flags show it
    expect((await getCase(caseId)).amounts).toMatchObject({ approvedPaise: 700_000, runningBillPaise: 600_000 });
    await plantCharge(admission, 150_000);
    expect((await getCase(caseId)).flags).toContain("ENHANCEMENT_NEEDED");
    const fin0 = await makeFinal(admission);
    expect(fin0.status, JSON.stringify(fin0.body)).toBe(201);
    // the final bill needs a current final bill to be sent: charges posted after it make it stale
    await plantCharge(admission, 1_000);
    sync();
    expect((await step(caseId, "FINAL_SENT")).body.code).toBe("bill_not_current");
    const fin = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/final/again`, { billId: fin0.body.bill.id, reason: "Charges were posted after the first final bill" }, key());
    expect(fin.status, JSON.stringify(fin.body)).toBe(201);
    const bill = fin.body.bill;
    const total = 751_000;
    await must(caseId, "FINAL_SENT");
    // the Discharges board flags the stay while the payer's final approval is awaited, and stops once it is received
    const waiting = (await exec.browser.get(`${IP}/discharges`)).body.rows.find((x) => x.admissionId === admission.id);
    expect(waiting.insurance).toEqual({ caseId, waitingFinalApproval: true });
    const got = await must(caseId, "FINAL_RECEIVED", { approvedPaise: 450_000, coPayPaise: 200_000, nonPayablePaise: 101_000 });
    expect((await exec.browser.get(`${IP}/discharges`)).body.rows.find((x) => x.admissionId === admission.id).insurance).toEqual({ caseId, waitingFinalApproval: false });
    expect(got.status).toBe("FINAL_APPROVED");
    expect((await account(admission)).insurance).toMatchObject({ caseId, status: "FINAL_APPROVED", finalApprovedPaise: 450_000, payerPaysPaise: 450_000, patientPaysPaise: total - 450_000 });

    // the generic credit is refused for an admission with a case
    const generic = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/discharge-credit`, { finalBillId: bill.id, reason: "PAYER_WILL_PAY", payerReference: "FIN-0001", note: null }, key());
    expect(generic.status).toBe(409);
    expect(generic.body.code).toBe("credit_not_matching_case");
    // the whole bill is due while the patient's part is not collected: not equal to the payer's part
    const tooMuch = await payerCredit(caseId, bill);
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body).toMatchObject({ code: "credit_not_matching_case", payerPartPaise: 450_000, duePaise: total });
    expect((await payerCredit(caseId, bill, w.o.cashier)).status).toBe(403);
    // the patient's part first (a settlement), then the credit equals both
    expect((await settle(admission, bill, total - 450_000)).status).toBe(201);
    const k = key();
    const credit = await payerCredit(caseId, bill, exec, k);
    expect(credit.status, JSON.stringify(credit.body)).toBe(201);
    expect(credit.body.credit).toMatchObject({ status: "PENDING", amountPaise: 450_000, reason: "PAYER_WILL_PAY", payerReference: "FIN-0001" });
    expect((await payerCredit(caseId, bill, exec, k)).status).toBe(201); // the same key replays
    expect((await payerCredit(caseId, bill)).body.code).toBe("discharge_credit_exists");
    expect((await rows("SELECT case_id::text AS c, final_approval_reference AS f FROM ip_discharge_credit WHERE final_bill_id = $1", [bill.id]))[0]).toEqual({ c: caseId, f: "FIN-0001" });
    // a settlement is refused while the credit is live
    const late = await settle(admission, bill, 1_000);
    expect(late.status).toBe(409);
    expect(late.body.reason).toBe("CREDIT_LIVE");
    // the maker cannot approve; the head can, and the case shows the credit
    expect((await approve(credit.body.approvalRequest.id, exec)).status).toBe(403);
    // the approver's Review carries the claim: the payer, the final approval and both parts
    const review = await head.browser.get(`${APPROVALS}/${credit.body.approvalRequest.id}`);
    expect(review.body.request.detail.credit.insuranceCase).toEqual({ caseId, payerName: expect.any(String), finalApprovalReference: "FIN-0001", finalApprovedPaise: 450_000, payerPartPaise: 450_000, patientPartPaise: total - 450_000 });
    expect((await approve(credit.body.approvalRequest.id)).status).toBe(200);
    expect((await getCase(caseId)).credit).toMatchObject({ status: "APPROVED", amountPaise: 450_000 });
    expect((await account(admission)).balancePaise ?? 0).toBeDefined();
  });

  it("is refused by the database when the credit from a case is not the payer's part (raw SQL as the app role)", async () => {
    const { admission, caseId } = await insured();
    await plantCharge(admission, 600_000);
    expect((await eligibility(caseId)).status).toBe(200);
    await must(caseId, "PREAUTH_SENT");
    await must(caseId, "APPROVED");
    await advise(admission);
    const bill = (await makeFinal(admission)).body.bill;
    await must(caseId, "FINAL_SENT");
    await must(caseId, "FINAL_RECEIVED");
    // before the patient's part is collected, a credit of the whole due amount does not equal the payer's part
    const insert = (paise, caseRef) => () =>
      app.query(
        "INSERT INTO ip_discharge_credit (admission_id, patient_id, final_bill_id, amount_paise, reason, payer_reference, case_id, final_approval_reference) VALUES ($1, $2, $3, $4, 'PAYER_WILL_PAY', 'FIN-0001', $5, 'FIN-0001')",
        [admission.id, admission.patient.id, bill.id, paise, caseRef],
      );
    expect(await rawAs(exec, insert(600_000, caseId))).toMatch(/^HIS/);
    expect(await rawAs(exec, insert(450_000, caseId))).toMatch(/^HIS/);
    expect(await rawAs(exec, insert(600_000, null))).toMatch(/^HIS/);
  });
});

describe("payments, deductions, rejection and the close", () => {
  it("takes payments and deductions up to the credit, one at a time under concurrency, and settles at nothing outstanding", async () => {
    const x = await submitted();
    sync();
    const view = await getCase(x.caseId);
    expect(view.amounts).toMatchObject({ creditPaise: 450_000, outstandingPaise: 450_000, paymentsPaise: 0 });
    const pay = (amountPaise, over = {}) => step(x.caseId, "PAYMENT_RECEIVED", { ...{ kind: "PAYMENT_RECEIVED", amountPaise, receivedOn: today(), paymentReference: "UTR-0001" }, ...over });
    // two at once from the same screen: one wins, the other sees a stale case
    const version = await versionOf(x.caseId);
    const body = { kind: "PAYMENT_RECEIVED", amountPaise: 300_000, receivedOn: today(), paymentReference: "UTR-0001", version };
    const both = await Promise.all([exec.browser.post(`${INS}/cases/${x.caseId}/events`, body, key()), exec.browser.post(`${INS}/cases/${x.caseId}/events`, body, key())]);
    expect(both.map((p) => p.status).sort()).toEqual([201, 409]);
    expect((await getCase(x.caseId)).amounts).toMatchObject({ paymentsPaise: 300_000, outstandingPaise: 150_000 });
    // above the outstanding amount, a date out of range, a deduction without its note
    const above = await pay(150_001);
    expect(above.status).toBe(409);
    expect(above.body).toMatchObject({ code: "payment_above_credit", outstandingPaise: 150_000 });
    expect((await pay(1_000, { receivedOn: hospitalDate(new Date(Date.now() + 2 * 86_400_000)) })).status).toBeGreaterThanOrEqual(400);
    expect((await pay(1_000, { receivedOn: hospitalDate(new Date(Date.now() - 9 * 86_400_000)) })).body.code).toBe("case_step_time_invalid");
    const ded = (amountPaise, over = {}) => step(x.caseId, "DEDUCTION", { occurredAt: ago(0.05), amountPaise, reasonCode: "CO_PAY", note: "Co-pay as per the policy", ...over });
    expect((await ded(10_000, { reasonCode: "OTHER", note: "" })).status).toBe(422);
    expect((await ded(150_001)).body.code).toBe("payment_above_credit");
    sync();
    expect((await ded(50_000)).status).toBe(201);
    // the close: money is outstanding, so a close without a write-off is refused
    const closeNow = async (writeOff, who = exec) => who.browser.post(`${INS}/cases/${x.caseId}/close`, { version: await versionOf(x.caseId), writeOff }, key());
    const refused = await closeNow(null);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "claim_not_closable", outstandingPaise: 100_000 });
    sync();
    expect((await pay(100_000, { paymentReference: "UTR-0002" })).status).toBe(201);
    const settled = await getCase(x.caseId);
    expect(settled).toMatchObject({ status: "SETTLED", amounts: { outstandingPaise: 0 } });
    // a deduction was recorded (slice 28, E7): even at nothing outstanding the claim is not closed directly; closing for nothing goes to the billing head
    // BL-A7: a deduction nobody approved yet has no approver role and no limit row to speak of
    const t0 = today();
    const rpt = await head.browser.get(`/api/v1/billing/discounts/report?from=${t0}&to=${t0}`);
    const dedRow = rpt.body.rows.find((r) => r.kind === "CLAIM_DEDUCTION" && r.amountPaise === 50_000 && r.approvedBy.roleCode === "");
    expect(dedRow).toMatchObject({ hasLimit: false, aboveLimit: false, limitPaise: null });
    // BL-A9: the case view offers Propose closing (not a direct close that would fail) while a deduction exists
    expect((await getCase(x.caseId)).youCan.close).toBe("PROPOSE");
    const direct = await closeNow(null);
    expect(direct.status).toBe(409);
    expect(direct.body).toMatchObject({ code: "claim_not_closable", outstandingPaise: 0, deductionsPaise: 50_000 });
    const proposed = await closeNow({ amountPaise: 0, reason: "The deduction was the whole shortfall; closing the claim" });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    // BL-A3: the Review lists each deduction with its date
    const review = (await head.browser.get(`/api/v1/approvals/${proposed.body.approvalRequestId}`)).body.request.detail;
    expect(review.claimClose.deductions[0]).toMatchObject({ amountPaise: 50_000, receivedOn: today() });
    expect((await approve(proposed.body.approvalRequestId)).status).toBe(200);
    expect((await getCase(x.caseId)).status).toBe("CLOSED");
    const after = await step(x.caseId, "PAYMENT_RECEIVED", { amountPaise: 1, receivedOn: today(), paymentReference: "UTR-9" });
    expect(after.status).toBe(409);
    expect(after.body.code).toBe("case_closed");
    // the deduction shows in the month's report
    const month = today().slice(0, 7);
    const rep = await head.browser.get(`${INS}/deductions?month=${month}`);
    expect(rep.status).toBe(200);
    expect(rep.body.byReason.find((b) => b.reason === "CO_PAY").amountPaise).toBeGreaterThanOrEqual(50_000);
    expect(rep.body.rows.some((row) => row.priceListId === w.o.panel.id && row.reason === "CO_PAY")).toBe(true);
    expect((await head.browser.get(`${INS}/deductions?month=2026-13`)).status).toBe(422);
  });

  it("closes with a write-off only through the billing head: exact amount, one proposal at a time, the maker cannot approve, and a payment since makes it stale", async () => {
    const x = await submitted();
    sync();
    const pay = (amountPaise) => step(x.caseId, "PAYMENT_RECEIVED", { amountPaise, receivedOn: today(), paymentReference: "UTR-0003" });
    expect((await pay(100_000)).status).toBe(201);
    const propose = async (amountPaise, who = exec, k = key()) =>
      who.browser.post(`${INS}/cases/${x.caseId}/close`, { version: await versionOf(x.caseId), writeOff: { amountPaise, reason: "The payer will not pay the non-payable items; written off" } }, k);
    expect((await propose(349_999)).body.code).toBe("claim_not_closable");
    expect((await propose(350_000, head)).status).toBe(403);
    const k = key();
    const res = await propose(350_000, exec, k);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await propose(350_000, exec, k)).status).toBe(201); // replay
    const dup = await propose(350_000);
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("claim_close_pending");
    const id = res.body.approvalRequestId;
    const detail = (await head.browser.get(`${APPROVALS}/${id}`)).body;
    expect(JSON.stringify(detail)).toContain("350000");
    expect((await approve(id, exec)).status).toBe(403);
    // a payment arrives while the proposal waits: approving would write off the wrong amount
    expect((await pay(50_000)).status).toBe(201);
    const stale = await approve(id);
    expect(stale.status).toBe(409);
    expect((await caseOf({ id: x.admission.id })).status).toBe("CLAIM_SUBMITTED");
    expect((await rejectReq(id)).status).toBe(200);
    // propose again for what is outstanding now, and have it approved
    const again = await propose(300_000);
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect((await approve(again.body.approvalRequestId)).status).toBe(200);
    const view = await getCase(x.caseId);
    expect(view.status).toBe("CLOSED");
    expect(view.events.at(-1)).toMatchObject({ kind: "CLOSED", amountPaise: 300_000 });
    expect(view.amounts).toMatchObject({ writtenOffPaise: 300_000, outstandingPaise: 0 });
  });

  it("records a rejection only while money is outstanding, and the database refuses a payment above the credit in raw SQL", async () => {
    const x = await submitted();
    sync();
    const rej = await step(x.caseId, "CLAIM_REJECTED", { occurredAt: ago(0.05), reason: "Policy exclusion applied by the payer", reference: null });
    expect(rej.status, JSON.stringify(rej.body)).toBe(201);
    const insert = (kind, paise) => () =>
      app.query("INSERT INTO ins_case_event (case_id, kind, occurred_at, received_on, amount_paise, reference) VALUES ($1, $2, now(), hospital_today(), $3, 'UTR-X')", [x.caseId, kind, paise]);
    expect(await rawAs(exec, insert("PAYMENT_RECEIVED", 450_001))).toMatch(/^HIS35/);
    expect(await rawAs(exec, insert("PAYMENT_RECEIVED", 450_000))).toMatch(/^(HIS35|23|42)/); // the case row must follow the event: an event alone is refused too
    expect(await rawAs(w.o.cashier, insert("PAYMENT_RECEIVED", 1))).not.toBeNull(); // not the insurance desk
  });
});

describe("the reports and the payer rules", () => {
  it("ages outstanding claims in hospital dates and shows an overdue upload only after the deadline day", async () => {
    // midnight IST: 23:59:59 IST and 00:00:00 IST are one day apart in the ageing
    expect(ageingDaysAt("2026-12-19T18:29:59Z", new Date("2026-12-20T18:29:59Z"))).toBe(1);
    expect(ageingDaysAt("2026-12-19T18:29:59Z", new Date("2026-12-20T18:30:00Z"))).toBe(2);
    expect(ageingBucket(30)).toBe("D0_30");
    expect(ageingBucket(31)).toBe("D31_60");

    const x = await withCredit();
    await endStay(x.admission, x.bill, { daysAgo: 7 }); // gate pass date = today - 7, the 7-day default deadline is today: not overdue
    sync();
    let view = await getCase(x.caseId);
    expect(view).toMatchObject({ uploadDays: 7, uploadOverdue: false });
    expect(view.flags).not.toContain("UPLOAD_OVERDUE");
    await moveEnd(x.admission, "8 days");
    view = await getCase(x.caseId);
    expect(view.uploadOverdue).toBe(true);
    expect(view.flags).toContain("UPLOAD_OVERDUE");
    // a payer rule of 10 days makes it on time again
    expect((await head.browser.put(`${INS}/payer-rules/${w.o.panel.id}`, { claimUploadDays: 10, note: "TPA allows ten days" })).status).toBe(200);
    try {
      expect((await getCase(x.caseId)).uploadOverdue).toBe(false);
      // outstanding claims: after the submission the case is in a bucket
      await moveEnd(x.admission, "45 days");
      const out = await head.browser.get(`${INS}/outstanding`);
      expect(out.status).toBe(200);
      expect(out.body.claims.find((c) => c.caseId === x.caseId)).toMatchObject({ bucket: "D31_60", ageingDays: 45 }); // owed from the approval, even before the claim is sent
      await moveEnd(x.admission, "1 hour");
      await must(x.caseId, "CLAIM_SUBMITTED");
      await moveEnd(x.admission, "45 days");
      const after = await head.browser.get(`${INS}/outstanding`);
      const mine = after.body.claims.find((c) => c.caseId === x.caseId);
      expect(mine).toMatchObject({ outstandingPaise: 450_000, creditPaise: 450_000, ageingDays: 45, bucket: "D31_60" });
      const payer = after.body.payers.find((p) => p.priceListId === w.o.panel.id);
      expect(payer.byBucket.D31_60.amountPaise).toBeGreaterThanOrEqual(450_000);
      expect(after.body.totals.amountPaise).toBeGreaterThanOrEqual(450_000);
      expect(after.body.buckets.map((b) => b.code)).toEqual(["D0_30", "D31_60", "D61_90", "D91_180", "D181_PLUS"]);
    } finally {
      expect((await head.browser.put(`${INS}/payer-rules/${w.o.panel.id}`, { claimUploadDays: 7, note: null })).status).toBe(200);
    }
  });

  it("sets claim upload days only for the billing head, keeps the history, and lists the reasons", async () => {
    const rules = await exec.browser.get(`${INS}/payer-rules`);
    expect(rules.status).toBe(200);
    expect(rules.body).toMatchObject({ defaultUploadDays: 7, youCan: { set: false } });
    expect((await exec.browser.put(`${INS}/payer-rules/${w.o.panel.id}`, { claimUploadDays: 9, note: null })).status).toBe(403);
    expect((await head.browser.put(`${INS}/payer-rules/${w.o.panel.id}`, { claimUploadDays: 0, note: null })).status).toBe(422);
    expect((await head.browser.put(`${INS}/payer-rules/${w.o.panel.id}`, { claimUploadDays: 91, note: null })).status).toBe(422);
    expect((await head.browser.put(`${INS}/payer-rules/${randomUUID()}`, { claimUploadDays: 9, note: null })).status).toBe(404);
    const cash = (await exec.browser.get(`${BILLING}/payers`)).body.payers.find((p) => p.payerType === "CASH");
    expect((await head.browser.put(`${INS}/payer-rules/${cash.id}`, { claimUploadDays: 9, note: null })).status).toBe(404);
    const set = await head.browser.put(`${INS}/payer-rules/${w.o.panel.id}`, { claimUploadDays: 12, note: "Agreed with the TPA" });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body.rule).toMatchObject({ priceListId: w.o.panel.id, claimUploadDays: 12, isDefault: false });
    try {
      const after = (await head.browser.get(`${INS}/payer-rules`)).body;
      const mine = after.rules.find((x) => x.priceListId === w.o.panel.id);
      expect(mine).toMatchObject({ claimUploadDays: 12 });
      expect(mine.history[0]).toMatchObject({ claimUploadDays: 12, note: "Agreed with the TPA" });
      expect(after.youCan.set).toBe(true);
      // a rule never changes: raw SQL
      expect(await rawAs(head, () => app.query("UPDATE ins_payer_rule SET claim_upload_days = 3 WHERE price_list_id = $1", [w.o.panel.id]))).not.toBeNull();
      expect(await rawAs(exec, () => app.query("INSERT INTO ins_payer_rule (price_list_id, claim_upload_days) VALUES ($1, 5)", [w.o.panel.id]))).toMatch(/^HIS35/);
    } finally {
      await head.browser.put(`${INS}/payer-rules/${w.o.panel.id}`, { claimUploadDays: 7, note: null });
    }
    const reasons = await exec.browser.get(`${INS}/deduction-reasons`);
    expect(reasons.body.reasons.map((x) => x.code)).toContain("CO_PAY");
    expect(reasons.body.reasons.at(-1).code).toBe("OTHER");
  });

  it("searches cases by tab and text, with the counts, and never returns another tab's rows", async () => {
    const { admission, caseId } = await insured();
    const uhid = (await rows("SELECT uhid FROM patient WHERE id = $1", [admission.patient.id]))[0].uhid;
    const res = await exec.browser.post(`${INS}/cases/search`, { text: uhid, tab: "TO_ACT" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.rows.map((x) => x.id)).toContain(caseId);
    expect(res.body.rows.every((x) => x.tab === "TO_ACT")).toBe(true);
    const other = await exec.browser.post(`${INS}/cases/search`, { text: uhid, tab: "CLAIMS" });
    expect(other.body.rows.map((x) => x.id)).not.toContain(caseId);
    expect(res.body.counts.TO_ACT).toBeGreaterThanOrEqual(1);
    expect((await exec.browser.post(`${INS}/cases/search`, { text: uhid, tab: "TO_ACT", unknown: 1 })).status).toBe(422);
  });
});

describe("the payer change and the case", () => {
  const change = (admission, priceListId, who = exec) => who.browser.post(`${BILLING}/admissions/${admission.id}/payer-change`, { priceListId, reason: REASON }, key());

  it("opens a case when a cash admission moves to a panel, cancels it when it moves back before any step, and refuses once a step is recorded", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    expect(await caseOf(admission)).toBeUndefined();
    const res = await change(admission, w.o.panel.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await approve(res.body.approvalRequestId)).status).toBe(200);
    const opened = await caseOf(admission);
    expect(opened).toMatchObject({ status: "ELIGIBILITY", pl: w.o.panel.id });
    const cash = (await exec.browser.get(`${BILLING}/payers`)).body.payers.find((p) => p.payerType === "CASH");
    const back = await change(admission, cash.id);
    expect(back.status, JSON.stringify(back.body)).toBe(201);
    expect((await approve(back.body.approvalRequestId)).status).toBe(200);
    expect(await caseOf(admission)).toBeUndefined();
    expect((await rows("SELECT status FROM ins_case WHERE id = $1", [opened.id]))[0].status).toBe("CANCELLED");
    // a new case for the second move, then a step is recorded: the payer can no longer change
    const again = await change(admission, w.o.panel.id);
    expect((await approve(again.body.approvalRequestId)).status).toBe(200);
    const second = await caseOf(admission);
    expect(second.id).not.toBe(opened.id);
    expect((await eligibility(second.id)).status).toBe(200);
    const blocked = await change(admission, cash.id);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: "payer_change_not_allowed", reason: "INSURANCE_CASE_STARTED" });
  });
});

describe("the database guarantees, in SQL as the app role", () => {
  it("refuses direct writes to the case tables, a cancel by anyone, a release without a case, and any delete", async () => {
    const { admission, caseId } = await insured();
    expect((await eligibility(caseId)).status).toBe(200);
    const close = () => app.query("UPDATE ins_case SET status = 'CLOSED', version = version + 1 WHERE id = $1", [caseId]);
    expect(await rawAs(exec, close)).toMatch(/^HIS35/);
    expect(await rawAs(exec, () => app.query("UPDATE ins_case SET approved_paise = 1, version = version + 1 WHERE id = $1", [caseId]))).toMatch(/^HIS35/);
    expect(await rawAs(exec, () => app.query("INSERT INTO ins_case (admission_id, patient_id, price_list_id) VALUES ($1, $2, $3)", [admission.id, admission.patient.id, w.o.panel.id]))).not.toBeNull();
    const cancel = () => app.query("INSERT INTO ins_case_event (case_id, kind, occurred_at) VALUES ($1, 'CANCELLED', now())", [caseId]);
    expect(await rawAs(head, cancel)).toMatch(/^HIS35/);
    expect(await rawAs(exec, () => app.query("UPDATE ins_case_event SET note = 'x' WHERE case_id = $1", [caseId]))).not.toBeNull();
    expect(await rawAs(exec, () => app.query("DELETE FROM ins_case_event WHERE case_id = $1", [caseId]))).toMatch(/^42501/);
    expect(await rawAs(exec, () => app.query("DELETE FROM ins_case WHERE id = $1", [caseId]))).toMatch(/^42501/);
    // a step by someone who does not work the insurance desk, and an event ahead of its order
    const preauth = () =>
      app.query("INSERT INTO ins_case_event (case_id, kind, occurred_at, amount_paise, reference, how_sent, documents, note) VALUES ($1, 'PREAUTH_SENT', now(), 100, 'R', 'PORTAL', ARRAY['PREAUTH_FORM'], 'x')", [caseId]);
    expect(await rawAs(w.o.cashier, preauth)).toMatch(/^HIS35/);
    expect(await rawAs(exec, () => app.query("INSERT INTO ins_case_event (case_id, kind, occurred_at, amount_paise, reference) VALUES ($1, 'APPROVED', now(), 100, 'R')", [caseId]))).toMatch(/^HIS35/);
    // a release that claims to be an insurer's but has no case, or a case of another stay
    const rel = (caseRef) => () =>
      app.query(
        `INSERT INTO record_release (number, status, requester_kind, requester_name, purpose, legal_basis, evidence_reference, evidence_date, requested_by_staff_id, patient_id, origin, ins_case_id, release_mode, release_copies, received_by, released_by_staff_id, released_at)
         VALUES ('RL-2026-999999', 'RELEASED', 'INSURER', 'Test TPA', 'Claim', 'PATIENT_CONSENT', 'C', hospital_today(), (SELECT staff_id FROM app_user WHERE id = $2::uuid), $1, 'INSURANCE', $3, 'EMAIL', 1, 'Test TPA',
                 (SELECT staff_id FROM app_user WHERE id = $2::uuid), now())`,
        [admission.patient.id, exec.user.id, caseRef],
      );
    expect(await rawAs(exec, rel(null))).not.toBeNull();
    expect(await rawAs(exec, rel(caseId))).not.toBeNull(); // no step of this transaction logs it
    expect(await staffOf(exec)).toBeTruthy();
  });
});
