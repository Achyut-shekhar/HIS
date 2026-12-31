// Slice 28: approval limits, inpatient concessions and the monthly discounts report, through the real API on the real database; the guards (HIS36, HIS32) tried in SQL.
// Synthetic data. Every test makes its own admission (a fresh bed of ward A) and plants its charges as the owner (a real charge needs a visit, an order or a census line).
// Limits changed for a test are restored in the same test (the seeded limits are the billing head's ₹5,000 / ₹25,000 / ₹25,000; the medical superintendent's none).
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CSV_COLUMNS } from "@his/shared/billing-control-rules";
import { hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { reauth } from "#test/admin-fixtures.js";
import { pharmacyWorld } from "#test/pharmacy-fixtures.js";
import { BILLING, IP, cashWardPatient, key } from "#test/ward-care-fixtures.js";
import { recordsWorld } from "#test/records-fixtures.js";

const APPROVALS = "/api/v1/approvals";
let ctx;
let w;
let ph;
let exec;
let head;
let ms;
let both;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  const r = await recordsWorld(ctx);
  w = r.w;
  ms = r.ms;
  ph = (await pharmacyWorld(ctx)).pharmacist;
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  both = await loginAs(ctx, { roles: ["billing_head", "medical_superintendent"] });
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
const hashOf = async (id) => (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (id, who = head) => {
  await reauth(ctx, who.browser, who.user);
  return who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });
};
const rejectReq = async (id, who = head) => {
  await reauth(ctx, who.browser, who.user);
  return who.browser.post(`${APPROVALS}/${id}/reject`, { note: "Not agreed with the concession" });
};
const summary = async (id, who) => (await who.browser.get(`${APPROVALS}/${id}`)).body.request;

/** Runs fn in a transaction as the owner (the system user) with the named triggers off, then turns them on again. */
async function asOwner(fn, { tables = [] } = {}) {
  const c = await ownerClient();
  try {
    for (const t of tables) await c.query(`ALTER TABLE ${t[0]} DISABLE TRIGGER ${t[1]}`);
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    await fn(c);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    for (const t of tables) await c.query(`ALTER TABLE ${t[0]} ENABLE TRIGGER ${t[1]}`);
    await c.end();
  }
}
/** Sets the current limit of a role and scope in place (the limit guard off), for a test that needs a lower one; restore it with the value it had. */
const setLimit = (roleCode, scope, maxPaise) =>
  asOwner((c) => c.query("UPDATE billing_approval_limit SET max_paise = $3 WHERE role_code = $1 AND scope = $2 AND valid_to IS NULL", [roleCode, scope, maxPaise]), {
    tables: [["billing_approval_limit", "billing_approval_limit_guard"]],
  });
const limitOf = async (roleCode, scope) => (await rows("SELECT max_paise::text AS m FROM billing_approval_limit WHERE role_code = $1 AND scope = $2 AND valid_to IS NULL", [roleCode, scope]))[0];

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

const CONC = (admission) => `${BILLING}/admissions/${admission.id}/concessions`;
const propose = (admission, over = {}, who = exec, k = key()) => who.browser.post(CONC(admission), { amountPaise: 300_000, reasonCode: "STAFF", note: null, ...over }, k);
const account = async (admission, who = exec) => (await who.browser.get(`${BILLING}/admissions/${admission.id}/bill`)).body.account;
const concessionsOf = async (admission, who = exec) => (await who.browser.get(CONC(admission))).body;
/** A cash admission in the ward with a ledger of `charge` paise. */
async function cashStay(charge = 1_000_000) {
  const { admission } = await cashWardPatient(ctx, w);
  if (charge) await plantCharge(admission, charge);
  return admission;
}
const netOf = async (admission) =>
  (await rows("SELECT admission_net_charges_paise($1::uuid)::text AS n, admission_balance_paise($1::uuid)::text AS b, ip_concession_applied_paise($1::uuid)::text AS c", [admission.id]))[0];

describe("proposing and approving a concession: the bill, to the paisa", () => {
  it("lowers the amount due, shows a Concession line with the reason, and is exact in the interim bill, the net and the balance", async () => {
    const admission = await cashStay(1_000_000);
    const before = await concessionsOf(admission);
    expect(before.position).toMatchObject({ known: true, insured: false, netChargesPaise: 1_000_000, approvedConcessionsPaise: 0, duePaise: 1_000_000, patientPaysPaise: 1_000_000, maxConcessionPaise: 1_000_000, refusal: null });
    expect(before.youCan.propose).toBe(true);
    const res = await propose(admission, { amountPaise: 300_000, reasonCode: "STAFF" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.concession).toMatchObject({ amountPaise: 300_000, reasonCode: "STAFF", status: "PENDING", blockedBy: null });
    expect(res.body.concession.proposedById).toBeUndefined();
    const id = res.body.approvalRequest.id;
    // pending: the bill is unchanged
    expect((await netOf(admission)).n).toBe("1000000");
    expect((await account(admission)).concessions).toHaveLength(1);
    // the maker cannot decide
    expect((await approve(id, exec)).status).toBe(403);
    const ok = await approve(id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const n = await netOf(admission);
    expect(n).toMatchObject({ n: "700000", c: "300000" });
    const acc = await account(admission);
    expect(acc.concessionsApprovedPaise).toBe(300_000);
    expect(acc.totals).toMatchObject({ discountsPaise: 300_000, concessionsPaise: 300_000, netChargesPaise: 700_000 });
    const line = acc.lines.find((l) => l.kind === "CONCESSION");
    expect(line).toMatchObject({ category: "OTHER", description: "Concession: Staff", amountPaise: -300_000, quantity: 1 });
    expect(acc.concessions[0]).toMatchObject({ status: "APPROVED", amountPaise: 300_000 });
    // 9,00,000 of deposit less 7,00,000 owed: 2,00,000 to refund; the shared rule and the SQL balance agree
    expect(acc.money).toMatchObject({ depositsPaise: 900_000, balancePaise: 200_000 });
    expect(n.b).toBe("200000");
    // the interim bill carries the concession as its own column and line, and the guard (HIS32) accepted it
    const interim = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/interim`, {}, key());
    expect(interim.status, JSON.stringify(interim.body)).toBe(201);
    const [b] = await rows("SELECT concessions_paise::text AS c, discounts_paise::text AS d, net_charges_paise::text AS n FROM ip_bill WHERE admission_id = $1", [admission.id]);
    expect(b).toEqual({ c: "300000", d: "0", n: "700000" });
    // the monthly report lists it by approval date, names no patient, and checks it against the head's limit then
    const rep = await head.browser.get(`${BILLING}/discounts/report?month=${hospitalDate(new Date()).slice(0, 7)}`);
    expect(rep.status).toBe(200);
    const mine = rep.body.rows.find((r) => r.id === res.body.concession.id);
    expect(mine).toMatchObject({ kind: "IP_CONCESSION", amountPaise: 300_000, reasonCode: "STAFF", aboveLimit: false, limitPaise: 2_500_000 });
    expect(mine.approvedBy.roleCode).toBe("billing_head");
  });

  it("makes a final bill not current when a concession is approved after it, and current again when it is made again", async () => {
    const admission = await cashStay(1_000_000);
    sync();
    expect((await w.doctor.browser.post(`${IP}/admissions/${admission.id}/discharge-advice`, { expectedDepartureAt: inHours(3), note: null }, key())).status).toBe(201);
    expect((await ph.browser.post(`${IP}/admissions/${admission.id}/discharge-clearances/pharmacy`, {}, key())).status).toBe(201);
    const fin = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/final`, {}, key());
    expect(fin.status, JSON.stringify(fin.body)).toBe(201);
    expect((await account(admission)).finalBillCurrent).toBe(true);
    const res = await propose(admission, { amountPaise: 100_000 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await approve(res.body.approvalRequest.id)).status).toBe(200);
    expect((await account(admission)).finalBillCurrent).toBe(false);
    const again = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/final/again`, { billId: fin.body.bill.id, reason: "A concession was approved after the final bill" }, key());
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    const [b] = await rows("SELECT concessions_paise::text AS c, net_charges_paise::text AS n FROM ip_bill WHERE admission_id = $1 AND status = 'LIVE' AND kind = 'FINAL'", [admission.id]);
    expect(b).toEqual({ c: "100000", n: "900000" });
    expect((await account(admission)).finalBillCurrent).toBe(true);
  });
});

describe("refusals", () => {
  it("refuses more than the patient owes, nothing owed, and one concession at a time (two at once: one wins)", async () => {
    const admission = await cashStay(500_000);
    const more = await propose(admission, { amountPaise: 500_001 });
    expect(more.status).toBe(409);
    expect(more.body).toMatchObject({ code: "concession_not_allowed", reason: "MORE_THAN_OWED", maxPaise: 500_000 });
    const other = await propose(admission, { reasonCode: "OTHER", note: null });
    expect(other.status).toBe(422);
    const both2 = await Promise.all([propose(admission, { amountPaise: 100_000 }), propose(admission, { amountPaise: 200_000 })]);
    expect(both2.map((p) => p.status).sort()).toEqual([201, 409]);
    expect(both2.find((p) => p.status === 409).body.code).toBe("concession_pending");
    const empty = await cashStay(0);
    const nothing = await propose(empty, { amountPaise: 1 });
    expect(nothing.status).toBe(409);
    expect(nothing.body.reason).toBe("NOTHING_OWED");
  });

  it("is a 404 for a guessed id, and a 403 without the permission or with a unit-scoped grant; only the proposer withdraws", async () => {
    const admission = await cashStay(400_000);
    expect((await propose({ id: randomUUID() })).status).toBe(404);
    expect((await exec.browser.get(CONC({ id: randomUUID() }))).status).toBe(404);
    expect((await w.o.cashier.browser.post(CONC(admission), { amountPaise: 1_000, reasonCode: "STAFF", note: null }, key())).status).toBe(403);
    expect((await w.o.cashier.browser.get(CONC(admission))).status).toBe(200);
    const scoped = await loginAs(ctx, { roles: ["billing_executive"], unitId: w.wardA.id });
    expect((await propose(admission, {}, scoped)).status).toBe(403);
    expect((await exec.browser.post(`${BILLING}/concessions/${randomUUID()}/withdraw`, { version: 0 }, key())).status).toBe(404);
    const res = await propose(admission, { amountPaise: 50_000 });
    expect(res.status).toBe(201);
    const cid = res.body.concession.id;
    const other = await loginAs(ctx, { roles: ["billing_executive"] });
    expect([403, 404]).toContain((await other.browser.post(`${BILLING}/concessions/${cid}/withdraw`, { version: 0 }, key())).status);
    expect((await exec.browser.post(`${BILLING}/concessions/${cid}/withdraw`, { version: 5 }, key())).status).toBe(409);
    const out = await exec.browser.post(`${BILLING}/concessions/${cid}/withdraw`, { version: 0 }, key());
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.concession.status).toBe("WITHDRAWN");
    expect((await propose(admission, { amountPaise: 60_000 })).status).toBe(201);
  });
});

describe("approval limits", () => {
  it("lets the billing head decide up to exactly the limit, and not a paisa more, approve or reject; the medical superintendent decides above; concessions add up (BL4)", async () => {
    const admission = await cashStay(6_000_000);
    const first = await propose(admission, { amountPaise: 2_500_000, reasonCode: "FINANCIAL_HARDSHIP" });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const id1 = first.body.approvalRequest.id;
    expect((await summary(id1, head)).canDecide).toBe(true);
    expect((await approve(id1)).status).toBe(200); // exactly the limit
    // one paisa more on the same admission: the sum is 25,00,001 > 25,00,000
    const second = await propose(admission, { amountPaise: 1, reasonCode: "STAFF" });
    expect(second.status).toBe(201);
    const id2 = second.body.approvalRequest.id;
    expect(await summary(id2, head)).toMatchObject({ canDecide: false, blockedBy: "above_your_limit" });
    const refused = await approve(id2);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: "above_approval_limit", limitPaise: 2_500_000, amountPaise: 2_500_001 });
    const rej = await rejectReq(id2);
    expect(rej.status).toBe(403);
    expect(rej.body.code).toBe("above_approval_limit");
    // the proposer sees no "above your limit" mark (they hold no limit); the superintendent can decide it
    expect((await summary(id2, exec)).blockedBy).toBeNull();
    expect((await summary(id2, ms)).canDecide).toBe(true);
    // unit-scoped grants never count, and a holder of both roles has no limit
    const scoped = await loginAs(ctx, { roles: ["billing_head"], unitId: w.wardA.id });
    expect((await approve(id2, scoped)).status).toBe(403);
    expect((await approve(id2, both)).status).toBe(200);
    expect((await netOf(admission)).n).toBe("3499999");
  });

  it("is checked against the limit in force at the decision: a limit changed between the proposal and the decision refuses it", async () => {
    const was = (await limitOf("billing_head", "CONCESSION")).m;
    const admission = await cashStay(3_000_000);
    const res = await propose(admission, { amountPaise: 2_000_000 });
    expect(res.status).toBe(201);
    await setLimit("billing_head", "CONCESSION", 1_000_000);
    try {
      const refused = await approve(res.body.approvalRequest.id);
      expect(refused.status).toBe(403);
      expect(refused.body).toMatchObject({ code: "above_approval_limit", limitPaise: 1_000_000, amountPaise: 2_000_000 });
    } finally {
      await setLimit("billing_head", "CONCESSION", was);
    }
    expect((await approve(res.body.approvalRequest.id)).status).toBe(200);
  });

  it("changes a limit only through the medical superintendent: one at a time, never to the same value, never the proposer, a new row from today (nothing edited in place)", async () => {
    expect((await limitOf("billing_head", "DISCOUNT")).m).toBe("500000");
    const listed = await head.browser.get(`${BILLING}/approval-limits`);
    expect(listed.status).toBe(200);
    expect(listed.body.limits.find((l) => l.roleCode === "billing_head" && l.scope === "DISCOUNT")).toMatchObject({ maxPaise: 500_000 });
    expect(listed.body.limits.find((l) => l.roleCode === "medical_superintendent" && l.scope === "CONCESSION")).toMatchObject({ maxPaise: null });
    expect(listed.body.youCan.propose).toBe(true);
    const body = { roleCode: "billing_head", scope: "DISCOUNT", maxPaise: 700_000, reason: "The volume of discounts has grown this year" };
    expect((await exec.browser.post(`${BILLING}/approval-limit-changes`, body, key())).status).toBe(403);
    expect((await head.browser.post(`${BILLING}/approval-limit-changes`, { ...body, maxPaise: 500_000 }, key())).body.code).toBe("approval_limit_unchanged");
    expect((await head.browser.post(`${BILLING}/approval-limit-changes`, { ...body, roleCode: "no_such_role" }, key())).status).toBe(404);
    const k = key();
    const res = await head.browser.post(`${BILLING}/approval-limit-changes`, body, k);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await head.browser.post(`${BILLING}/approval-limit-changes`, body, k)).status).toBe(201); // replay
    const dup = await head.browser.post(`${BILLING}/approval-limit-changes`, { ...body, maxPaise: 800_000 }, key());
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("approval_limit_change_pending");
    const id = res.body.approvalRequest.id;
    expect((await head.browser.get(`${BILLING}/approval-limits`)).body.pendingChanges.find((p) => p.approvalRequestId === id)).toMatchObject({ currentMaxPaise: 500_000, proposedMaxPaise: 700_000, currentExists: true });
    expect((await approve(id, head)).status).toBe(403); // the maker cannot approve (and the billing head does not hold the approve permission)
    const done = await approve(id, ms);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const all = await rows("SELECT max_paise::text AS m, valid_from::text AS f, valid_to::text AS t FROM billing_approval_limit WHERE role_code = 'billing_head' AND scope = 'DISCOUNT' ORDER BY created_at");
    expect(all.at(-1)).toMatchObject({ m: "700000", f: hospitalDate(new Date()), t: null });
    expect(all.at(-2).t).toBe(hospitalDate(new Date(Date.now() - 86_400_000)));
    // change it back (the same day: the ended row is an empty range, still never edited in place)
    const back = await head.browser.post(`${BILLING}/approval-limit-changes`, { ...body, maxPaise: 500_000, reason: "Back to the original limit after the review" }, key());
    expect(back.status, JSON.stringify(back.body)).toBe(201);
    expect((await approve(back.body.approvalRequest.id, ms)).status).toBe(200);
    expect((await limitOf("billing_head", "DISCOUNT")).m).toBe("500000");
  });
});

describe("the guards, tried in SQL as the app role", () => {
  it("refuses a concession decided without its approval, above the patient's part, or by someone who may not propose; a limit written or edited outside an approved change; and above-limit approvals (HIS36)", async () => {
    const admission = await cashStay(400_000);
    const insert = (amount) =>
      app.query(
        `INSERT INTO ip_concession (admission_id, encounter_id, patient_id, amount_paise, reason_code) SELECT a.id, a.encounter_id, a.patient_id, $2, 'STAFF' FROM admission a WHERE a.id = $1::uuid`,
        [admission.id, amount],
      );
    expect(await rawAs(exec, () => insert(400_001))).toMatch(/^HIS36/); // more than the patient's part
    expect(await rawAs(head, () => insert(1_000))).toMatch(/^HIS36/); // the billing head does not propose
    expect(await rawAs(exec, () => insert(0))).toMatch(/^23514/);
    // a pending row, then a decision with no approval request behind it
    const res = await propose(admission, { amountPaise: 100_000 });
    expect(res.status).toBe(201);
    const cid = res.body.concession.id;
    expect(await rawAs(head, () => app.query("UPDATE ip_concession SET status = 'APPROVED', version = version + 1 WHERE id = $1::uuid", [cid]))).toMatch(/^HIS36/);
    expect(await rawAs(head, () => app.query("UPDATE ip_concession SET amount_paise = 1 WHERE id = $1::uuid", [cid]))).toMatch(/permission denied/);
    expect(await rawAs(exec, () => insert(1_000))).toMatch(/^23505/); // one pending per admission
    // a limit row: written or ended only by an approved change
    expect(await rawAs(head, () => app.query("INSERT INTO billing_approval_limit (role_code, scope, max_paise, valid_from) VALUES ('billing_head', 'DISCOUNT', 1, hospital_today())"))).toMatch(/^HIS36/);
    expect(await rawAs(head, () => app.query("UPDATE billing_approval_limit SET valid_to = hospital_today() - 1 WHERE role_code = 'billing_head' AND scope = 'DISCOUNT' AND valid_to IS NULL"))).toMatch(/^HIS36/);
    expect(await rawAs(head, () => app.query("UPDATE billing_approval_limit SET max_paise = 9 WHERE role_code = 'billing_head'"))).toMatch(/permission denied/);
    expect(await rawAs(head, () => app.query("DELETE FROM billing_approval_limit"))).toMatch(/permission denied/);
    // two limits at once for one role and scope (as the owner, the guard off)
    await expect(
      asOwner((c) => c.query("INSERT INTO billing_approval_limit (role_code, scope, max_paise, valid_from) VALUES ('billing_head', 'DISCOUNT', 1, hospital_today())"), {
        tables: [["billing_approval_limit", "billing_approval_limit_guard"]],
      }),
    ).rejects.toMatchObject({ code: "23P01" });
    // the backstop of the limit: the approval request is decided, then the concession's own row moves above the approver's limit (the services check first; this is the database)
    const big = await cashStay(4_000_000);
    const bigRes = await propose(big, { amountPaise: 3_000_000 });
    expect(bigRes.status).toBe(201);
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [head.user.id]);
      await c.query("UPDATE approval_request SET status = 'APPROVED', decided_by_id = $2, decided_at = now() WHERE id = $1::uuid", [bigRes.body.approvalRequest.id, head.user.id]);
      await expect(c.query("UPDATE ip_concession SET status = 'APPROVED', version = version + 1 WHERE id = $1::uuid", [bigRes.body.concession.id])).rejects.toMatchObject({ code: "HIS36" });
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      await c.end();
    }
  });

  it("keeps the bill totals exact: a bill that ignores an approved concession is refused (HIS32), and a concession line needs its concession", async () => {
    const admission = await cashStay(500_000);
    const res = await propose(admission, { amountPaise: 200_000 });
    expect((await approve(res.body.approvalRequest.id)).status).toBe(200);
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [exec.user.id]);
      await c.query("SAVEPOINT s1");
      // a bill that says the net without the concession: the guard compares it with the ledger
      await expect(
        c.query(
          `INSERT INTO ip_bill (number, kind, admission_id, patient_id, encounter_id, price_list_id, charges_paise, reversals_paise, credits_paise, discounts_paise, concessions_paise, net_charges_paise,
                                deposits_paise, settlements_paise, deposit_refunds_paid_paise, balance_paise)
           SELECT 'IB-2627-999999', 'INTERIM', a.id, a.patient_id, a.encounter_id, e.price_list_id, 500000, 0, 0, 0, 0, 500000, 900000, 0, 0, 400000
             FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
          [admission.id],
        ),
      ).rejects.toMatchObject({ code: expect.stringMatching(/^(HIS32|23514)$/) });
      await c.query("ROLLBACK TO SAVEPOINT s1");
      // a concession line with no concession is refused by the line guard
      await expect(
        c.query("INSERT INTO ip_bill_line (bill_id, line_no, service_date, category, kind, description, quantity, amount_paise, covered_paise) VALUES (gen_random_uuid(), 1, hospital_today(), 'OTHER', 'CONCESSION', 'x', 1, -5, 0)"),
      ).rejects.toMatchObject({ code: "HIS32" });
    } finally {
      await c.query("ROLLBACK").catch(() => {});
      await c.end();
    }
  });
});

describe("the monthly discounts report and its CSV", () => {
  it("lists by approval date, flags an approval above the limit in force then, downloads without patient names, and writes an event", async () => {
    const admission = await cashStay(2_000_000);
    const res = await propose(admission, { amountPaise: 1_200_000 });
    expect((await approve(res.body.approvalRequest.id)).status).toBe(200);
    const month = hospitalDate(new Date()).slice(0, 7);
    const url = `${BILLING}/discounts/report?month=${month}`;
    const rep = await head.browser.get(url);
    expect(rep.status).toBe(200);
    expect(rep.body.month).toBe(month);
    expect(rep.body.totals.byKind.find((k) => k.kind === "IP_CONCESSION").count).toBeGreaterThanOrEqual(1);
    expect(rep.body.rows.find((r) => r.id === res.body.concession.id)).toMatchObject({ aboveLimit: false });
    // the same decision, judged by a limit lower than the amount
    const was = (await limitOf("billing_head", "CONCESSION")).m;
    await setLimit("billing_head", "CONCESSION", 1_000_000);
    try {
      const low = (await head.browser.get(url)).body;
      expect(low.rows.find((r) => r.id === res.body.concession.id)).toMatchObject({ aboveLimit: true, limitPaise: 1_000_000 });
      expect(low.aboveLimitCount).toBeGreaterThanOrEqual(1);
    } finally {
      await setLimit("billing_head", "CONCESSION", was);
    }
    const csv = await head.browser.get(`${BILLING}/discounts/report.csv?month=${month}`);
    expect(csv.status).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toContain("attachment");
    const text = typeof csv.text === "string" ? csv.text : String(csv.body);
    expect(text.split("\r\n")[0]).toBe(CSV_COLUMNS.join(","));
    expect(text).toContain("IP_CONCESSION");
    // the amount is plain rupees (1250.50), written by the money helper, like the day close file
    const concessionLine = text.split("\r\n").find((l) => l.split(",")[1] === "IP_CONCESSION");
    expect(concessionLine.split(",")[4]).toMatch(/^[0-9]+\.[0-9]{2}$/);
    // the range forms: a month, or both a first and a last day, never both and never neither; at most 366 days
    expect((await head.browser.get(`${BILLING}/discounts/report`)).status).toBe(422);
    expect((await head.browser.get(`${BILLING}/discounts/report?month=${month}&from=2026-01-01&to=2026-01-31`)).status).toBe(422);
    expect((await head.browser.get(`${BILLING}/discounts/report?from=2020-01-01&to=2026-01-31`)).status).toBe(422);
    expect((await head.browser.get(`${BILLING}/discounts/report?from=${month}-01&to=${month}-28`)).status).toBe(200);
    expect((await w.o.cashier.browser.get(url)).status).toBe(403);
    const events = await rows("SELECT count(*)::int AS n FROM security_event WHERE kind = 'billing_report_opened' AND user_id = $1", [head.user.id]);
    expect(events[0].n).toBeGreaterThanOrEqual(3);
  });
});
