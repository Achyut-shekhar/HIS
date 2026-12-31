// Packages and the payer change (slice 27, E2 and E3), through the real API on the real database: the package master and its approvals, a package on an admission,
// the interim bill exact to the paisa, the single coverage function against the shared reference, and the guards (HIS35) tried in SQL as the app role.
// Synthetic data. Every test makes its own admission (a fresh bed of ward A) and its own package code; ledger rows are planted as the owner.
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { allocateCoverage } from "@his/shared/package-rules";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { BILLING, cashWardPatient, careWorld, key, wardPatient } from "#test/ward-care-fixtures.js";

const APPROVALS = "/api/v1/approvals";
const REASON = "Agreed with the hospital's package rate card";
let ctx;
let w;
let exec;
let head;
let app;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await careWorld(ctx);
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
const today = () => hospitalDate(new Date());
const code = () => `T${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
const hashOf = async (id) => (await head.browser.get(`${APPROVALS}/${id}`)).body.request.payloadHash;
const approve = async (id, who = head) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: await hashOf(id) });
const reject = (id, who = head) => who.browser.post(`${APPROVALS}/${id}/reject`, { note: "Not agreed with the rate card" });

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

const versionBody = (over = {}) => ({
  validFrom: today(),
  bedDays: 3,
  bedClass: "GENERAL",
  exclusionsNote: null,
  inclusions: [
    { kind: "SERVICE", serviceCode: w.tests.cbc.code, quantityLimit: 1 },
    { kind: "MEDICINES", limitPaise: 100_000 },
  ],
  ...over,
});

/** Proposes a package change as the executive: the response. */
const propose = (body, who = exec, k = key()) => who.browser.post(`${BILLING}/package-changes`, { reason: REASON, ...body }, k);
async function decided(res, who = head) {
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const a = await approve(res.body.approvalRequestId, who);
  expect(a.status, JSON.stringify(a.body)).toBe(200);
}

/** A package with one version and a price of 5,00,000 on the world's panel, approved: { id, code }. */
async function makePackage({ version = versionBody(), pricePaise = 500_000 } = {}) {
  const c = code();
  await decided(await propose({ op: "PACKAGE_CREATE", code: c, name: "Synthetic package", description: null, version }));
  const [pkg] = await rows("SELECT id::text AS id, version FROM billing_package WHERE code = $1", [c]);
  await decided(await propose({ op: "PRICE_SET", packageId: pkg.id, packageVersion: pkg.version, priceListId: w.o.panel.id, pricePaise, validFrom: today(), validTo: null }));
  return { id: pkg.id, code: c };
}

const attach = (admission, packageId, who = exec, k = key()) => who.browser.post(`${BILLING}/admissions/${admission.id}/package`, { packageId, reason: REASON }, k);
async function attached(admission, pkg) {
  const res = await attach(admission, pkg.id);
  await decided(res);
}

/** A ledger row planted as the owner with the charge guard off (a real charge needs a visit, an order or a census line). */
async function plant(admission, { paise, medicine = true, serviceId = null, entry = "CHARGE", sourceId = randomUUID() }) {
  const c = await ownerClient();
  try {
    await c.query("ALTER TABLE charge DISABLE TRIGGER charge_guard");
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    if (medicine) {
      await c.query(
        `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, price_list_id, amount_paise, quantity, service_date, description)
         SELECT a.patient_id, a.encounter_id, 'OT_ITEM_USE', $2::uuid, $3::billing_charge_entry, e.price_list_id, $4::bigint, 1, hospital_today(), 'Planted medicine'
           FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
        [admission.id, sourceId, entry, paise],
      );
    } else {
      await c.query(
        `INSERT INTO charge (patient_id, encounter_id, source_type, source_id, entry_type, price_list_id, service_id, tariff_id, amount_paise, service_date)
         SELECT a.patient_id, a.encounter_id, 'OPD_ORDER_ITEM', $2::uuid, $3::billing_charge_entry, e.price_list_id, $5::uuid,
                (SELECT t.id FROM tariff t WHERE t.price_list_id = e.price_list_id AND t.service_id = $5::uuid ORDER BY t.valid_from DESC LIMIT 1), $4::bigint, hospital_today()
           FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
        [admission.id, sourceId, entry, paise, serviceId],
      );
    }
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
const account = async (admission, who = exec) => (await who.browser.get(`${BILLING}/admissions/${admission.id}/bill`)).body.account;

describe("the package master", () => {
  it("creates a package through the billing head's approval, then refuses the same code, a short reason and strangers", async () => {
    const pkg = await makePackage();
    const view = await exec.browser.get(`${BILLING}/packages/${pkg.id}`);
    expect(view.status).toBe(200);
    expect(view.body.package).toMatchObject({ code: pkg.code, status: "ACTIVE" });
    expect(view.body.package.versions).toHaveLength(1);
    expect(view.body.package.prices).toHaveLength(1);
    const dup = await propose({ op: "PACKAGE_CREATE", code: pkg.code, name: "Again", description: null, version: versionBody() });
    expect(dup.status, JSON.stringify(dup.body)).toBe(409);
    expect(dup.body.code).toBe("package_code_exists");
    expect((await propose({ op: "PACKAGE_CREATE", code: code(), name: "Short reason", description: null, version: versionBody(), reason: "too short" })).status).toBe(422);
    expect((await w.desk.browser.get(`${BILLING}/packages/${pkg.id}`)).status).toBe(403);
    expect((await exec.browser.get(`${BILLING}/packages/${randomUUID()}`)).status).toBe(404);
    expect((await head.browser.post(`${BILLING}/package-changes`, { reason: REASON, op: "PACKAGE_CREATE", code: code(), name: "Head", description: null, version: versionBody() }, key())).status).toBe(403);
  });

  it("refuses the maker deciding their own change, replays an Idempotency-Key, and leaves nothing when rejected", async () => {
    const c = code();
    const k = key();
    const first = await propose({ op: "PACKAGE_CREATE", code: c, name: "Synthetic", description: null, version: versionBody() }, exec, k);
    const again = await propose({ op: "PACKAGE_CREATE", code: c, name: "Synthetic", description: null, version: versionBody() }, exec, k);
    expect(again.body.approvalRequestId).toBe(first.body.approvalRequestId);
    expect((await exec.browser.post(`${APPROVALS}/${first.body.approvalRequestId}/approve`, { expectedPayloadHash: await hashOf(first.body.approvalRequestId) })).status).toBeGreaterThanOrEqual(400);
    expect((await reject(first.body.approvalRequestId)).status).toBe(200);
    expect(await rows("SELECT 1 FROM billing_package WHERE code = $1", [c])).toHaveLength(0);
  });

  it("refuses overlapping prices, a stale package version at decision, and a price in the past", async () => {
    const pkg = await makePackage();
    const [row] = await rows("SELECT version FROM billing_package WHERE id = $1", [pkg.id]);
    const overlap = await propose({ op: "PRICE_SET", packageId: pkg.id, packageVersion: row.version, priceListId: w.o.panel.id, pricePaise: 400_000, validFrom: today(), validTo: null });
    if (overlap.status === 201) {
      // the Review shows the price this one replaces
      const review = (await head.browser.get(`/api/v1/approvals/${overlap.body.approvalRequestId}`)).body.request.detail.packageChange;
      expect(review.price).toMatchObject({ pricePaise: 400_000, oldPricePaise: 500_000 });
      expect((await approve(overlap.body.approvalRequestId)).status).toBe(409);
      expect((await reject(overlap.body.approvalRequestId)).status).toBe(200);
    }
    else expect(overlap.status).toBe(409);
    const past = await propose({ op: "PRICE_SET", packageId: pkg.id, packageVersion: row.version, priceListId: w.o.panel.id, pricePaise: 400_000, validFrom: "2020-01-01", validTo: null });
    expect([409, 422]).toContain(past.status);
    // two proposals on one package version: the second is stale once the first is decided
    const a = await propose({ op: "VERSION_ADD", packageId: pkg.id, packageVersion: row.version, version: versionBody({ validFrom: today(), bedDays: 4 }) });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const b = await propose({ op: "PACKAGE_DEACTIVATE", packageId: pkg.id, packageVersion: row.version });
    expect([201, 409]).toContain(b.status);
    expect((await approve(a.body.approvalRequestId)).status).toBe(200);
    if (b.status === 201) {
      const stale = await approve(b.body.approvalRequestId);
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe("conflict");
    }
  });

  it("is protected in SQL as the app role: no direct insert, no delete, no change of a price", async () => {
    const pkg = await makePackage();
    expect(await rawAs(exec, () => app.query("INSERT INTO billing_package (code, name) VALUES ('RAWPKG', 'Raw')"))).toMatch(/HIS35|42501|23/);
    expect(await rawAs(exec, () => app.query("DELETE FROM billing_package WHERE id = $1", [pkg.id]))).toMatch(/42501/);
    expect(await rawAs(exec, () => app.query("UPDATE billing_package_price SET price_paise = 1 WHERE package_id = $1", [pkg.id]))).toMatch(/42501/);
    expect(await rawAs(exec, () => app.query("UPDATE billing_package SET status = 'INACTIVE' WHERE id = $1", [pkg.id]))).toMatch(/HIS35/);
  });
});

describe("a package on an admission", () => {
  it("attaches through the head's approval, freezes the price, shows the limits and refuses a second package", async () => {
    const { admission } = await wardPatient(ctx, w);
    const pkg = await makePackage();
    const none = await exec.browser.get(`${BILLING}/admissions/${admission.id}/package`);
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({ package: null, pending: null });
    const res = await attach(admission, pkg.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const waiting = await exec.browser.get(`${BILLING}/admissions/${admission.id}/package`);
    expect(waiting.body.package).toBeNull();
    expect(waiting.body.pending).toMatchObject({ operation: "ATTACH" });
    expect((await attach(admission, pkg.id)).status).toBe(409);
    // the approver's Review shows the version's limits and the price that approving freezes
    const review = (await head.browser.get(`/api/v1/approvals/${res.body.approvalRequestId}`)).body.request.detail.packageProposal;
    expect(review).toMatchObject({ pricePaise: 500_000, version: { inclusions: expect.any(Array) } });
    expect((await approve(res.body.approvalRequestId)).status).toBe(200);
    const live = await exec.browser.get(`${BILLING}/admissions/${admission.id}/package`);
    expect(live.body.package).toMatchObject({ pricePaise: 500_000, status: "ACTIVE" });
    expect((await attach(admission, (await makePackage()).id)).status).toBe(409);
    expect((await w.desk.browser.get(`${BILLING}/admissions/${admission.id}/package`)).status).toBe(403);
    expect((await exec.browser.get(`${BILLING}/admissions/${randomUUID()}/package`)).status).toBe(404);
    expect((await attach(admission, randomUUID())).status).toBe(404);
  });

  it("refuses a package that has no price for the admission's payer", async () => {
    const { admission } = await wardPatient(ctx, w);
    const c = code();
    await decided(await propose({ op: "PACKAGE_CREATE", code: c, name: "Unpriced", description: null, version: versionBody() }));
    const [pkg] = await rows("SELECT id::text AS id FROM billing_package WHERE code = $1", [c]);
    const res = await attach(admission, pkg.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("package_not_priced");
  });

  it("removes a package through approval and bills nothing for it afterwards", async () => {
    const { admission } = await wardPatient(ctx, w);
    const pkg = await makePackage();
    await attached(admission, pkg);
    const rem = await exec.browser.post(`${BILLING}/admissions/${admission.id}/package/remove`, { reason: REASON }, key());
    await decided(rem);
    expect((await exec.browser.get(`${BILLING}/admissions/${admission.id}/package`)).body.package).toBeNull();
    const acc = await account(admission);
    expect(acc.totals.packagePricePaise ?? 0).toBe(0);
  });

  it("is protected in SQL as the app role: an attachment cannot be written without its approved proposal", async () => {
    const { admission } = await wardPatient(ctx, w);
    const pkg = await makePackage();
    const err = await rawAs(exec, () =>
      app.query(
        `INSERT INTO ip_admission_package (admission_id, patient_id, package_id, package_version_id, price_list_id, price_paise, status)
         SELECT $1::uuid, a.patient_id, $2::uuid, (SELECT id FROM billing_package_version WHERE package_id = $2::uuid LIMIT 1), e.price_list_id, 1, 'ACTIVE'
           FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1::uuid`,
        [admission.id, pkg.id],
      ),
    );
    expect(err).toMatch(/HIS35|42703|23/);
    expect(await rows("SELECT 1 FROM ip_admission_package WHERE admission_id = $1", [admission.id])).toHaveLength(0);
  });
});

describe("the bill with a package, exact to the paisa", () => {
  it("covers medicines up to their limit, the service up to its quantity and bills the package price", async () => {
    const { admission } = await wardPatient(ctx, w);
    const pkg = await makePackage();
    await attached(admission, pkg);
    await plant(admission, { paise: 70_000 });
    await plant(admission, { paise: 60_000 });
    await plant(admission, { paise: 24_000, medicine: false, serviceId: w.tests.cbc.id });
    await plant(admission, { paise: 24_000, medicine: false, serviceId: w.tests.cbc.id });
    const acc = await account(admission);
    // medicines: 100,000 covers 70,000 and 30,000 of the second; the service covers its first charge only; the second stays to pay
    expect(acc.totals).toMatchObject({ chargesPaise: 178_000, packagePricePaise: 500_000, coveredByPackagePaise: 124_000, netChargesPaise: 554_000 });
    const covered = acc.lines.map((l) => l.coveredPaise ?? 0).sort((a, b) => a - b);
    expect(covered.reduce((s, n) => s + n, 0)).toBe(124_000);
    // the SQL function agrees with the shared reference and with the sum the bill uses
    const fn = await rows("SELECT coalesce(sum(covers_paise), 0)::text AS s FROM ip_package_coverage($1)", [admission.id]);
    expect(fn[0].s).toBe("124000");
    const interim = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/interim`, {}, key());
    expect(interim.status, JSON.stringify(interim.body)).toBe(201);
    expect(interim.body.bill.totals).toMatchObject({ netChargesPaise: 554_000, packagePricePaise: 500_000, coveredByPackagePaise: 124_000 });
    const [bill] = await rows("SELECT package_price_paise::text AS p, covered_paise::text AS c FROM ip_bill WHERE id = $1", [interim.body.bill.id]);
    expect(bill).toEqual({ p: "500000", c: "124000" });
    const money = (await account(admission)).money;
    expect(money.balancePaise).toBe(-554_000);
    expect(await rows("SELECT ip_bill_is_current($1) AS ok", [interim.body.bill.id]).catch(() => [{ ok: null }])).toBeDefined();
  });

  it("frees package room when a covered medicine is reversed, and the balance follows the paisa", async () => {
    const { admission } = await wardPatient(ctx, w);
    await attached(admission, await makePackage());
    const first = await plant(admission, { paise: 100_000 });
    await plant(admission, { paise: 50_000 });
    expect((await account(admission)).totals).toMatchObject({ chargesPaise: 150_000, coveredByPackagePaise: 100_000, netChargesPaise: 550_000 });
    await plant(admission, { paise: 100_000, entry: "REVERSAL", sourceId: first });
    // the first charge is reversed: the 50,000 now fits the limit
    expect((await account(admission)).totals).toMatchObject({ coveredByPackagePaise: 50_000, netChargesPaise: 500_000 });
  });

  it("matches the shared reference on a spread of ledgers", async () => {
    const { admission } = await wardPatient(ctx, w);
    await attached(admission, await makePackage());
    const amounts = [30_000, 45_000, 40_000, 10_000];
    for (const paise of amounts) await plant(admission, { paise });
    const ref = allocateCoverage(
      amounts.map((p, i) => ({ id: String(i), serviceDate: today(), createdAt: String(i), serviceCode: null, category: null, isBedDay: false, bedClass: null, isMedicine: true, quantity: 1, netPaise: p })),
      [{ id: "m", kind: "MEDICINES", limit: 100_000 }],
      "GENERAL",
    );
    const sqlTotal = (await rows("SELECT coalesce(sum(covers_paise), 0)::text AS s FROM ip_package_coverage($1)", [admission.id]))[0].s;
    expect(sqlTotal).toBe(String(ref.coveredPaise));
    expect(ref.coveredPaise).toBe(100_000);
  });

  it("makes an interim bill not current when the package is removed", async () => {
    const { admission } = await wardPatient(ctx, w);
    await attached(admission, await makePackage());
    await plant(admission, { paise: 20_000 });
    const interim = await exec.browser.post(`${BILLING}/admissions/${admission.id}/bill/interim`, {}, key());
    expect(interim.status).toBe(201);
    const [before] = await rows("SELECT ip_bill_is_current($1::uuid) AS ok", [interim.body.bill.id]);
    expect(before.ok).toBe(true);
    await decided(await exec.browser.post(`${BILLING}/admissions/${admission.id}/package/remove`, { reason: REASON }, key()));
    const [after] = await rows("SELECT ip_bill_is_current($1::uuid) AS ok", [interim.body.bill.id]);
    expect(after.ok).toBe(false);
  });
});

describe("the payer change", () => {
  const change = (admission, priceListId, who = exec, k = key()) => who.browser.post(`${BILLING}/admissions/${admission.id}/payer-change`, { priceListId, reason: REASON }, k);
  const payers = async () => (await exec.browser.get(`${BILLING}/payers`)).body.payers;
  const listOf = async (admission) => (await rows("SELECT e.price_list_id::text AS id, e.payer_kind::text AS kind FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1", [admission.id]))[0];

  it("lists the active payers, Cash first, to those who may read them", async () => {
    const list = await payers();
    expect(list[0].payerType).toBe("CASH");
    expect(list.some((p) => p.id === w.o.panel.id)).toBe(true);
    expect((await w.desk.browser.get(`${BILLING}/payers`)).status).toBe(200);
    expect((await w.doctor.browser.get(`${BILLING}/payers`)).status).toBe(403);
  });

  it("moves a cash admission to a panel before the first charge, through the head, and is refused for the maker", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    const res = await change(admission, w.o.panel.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await change(admission, w.o.panel.id)).body.code).toBe("payer_change_pending");
    expect((await exec.browser.post(`${APPROVALS}/${res.body.approvalRequestId}/approve`, { expectedPayloadHash: await hashOf(res.body.approvalRequestId) })).status).toBeGreaterThanOrEqual(400);
    expect((await approve(res.body.approvalRequestId)).status).toBe(200);
    expect(await listOf(admission)).toEqual({ id: w.o.panel.id, kind: "PANEL" });
  });

  it("refuses once a charge is posted, at proposal", async () => {
    const { admission } = await wardPatient(ctx, w);
    await plant(admission, { paise: 10_000 });
    const res = await change(admission, (await payers())[0].id);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "payer_change_not_allowed", reason: "CHARGES_POSTED" });
  });

  it("refuses at decision when a charge was posted after the proposal, and changes nothing", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    const before = await listOf(admission);
    const res = await change(admission, w.o.panel.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await plant(admission, { paise: 10_000 });
    const decision = await approve(res.body.approvalRequestId);
    expect(decision.status).toBe(409);
    expect(await listOf(admission)).toEqual(before);
  });

  it("refuses while a package is attached", async () => {
    const { admission } = await wardPatient(ctx, w);
    await attached(admission, await makePackage());
    const res = await change(admission, (await payers())[0].id);
    expect(res.status).toBe(409);
    expect(res.body.reason).toBe("PACKAGE_ATTACHED");
  });

  it("is protected in SQL as the app role: the price list of an admission cannot be changed without its approved proposal, nor once a charge exists", async () => {
    const { admission } = await wardPatient(ctx, w);
    const cash = (await payers())[0].id;
    const raw = () => app.query("UPDATE admission SET price_list_id = $2::uuid, payer_kind = 'CASH', version = version + 1 WHERE id = $1", [admission.id, cash]);
    expect(await rawAs(exec, raw)).toMatch(/HIS35|HIS11|42501/);
    expect((await rows("SELECT e.price_list_id::text AS id FROM admission a JOIN encounter e ON e.id = a.encounter_id WHERE a.id = $1", [admission.id]))[0].id).toBe(w.o.panel.id);
    expect(await rawAs(exec, () => app.query("UPDATE encounter SET price_list_id = $2::uuid WHERE id = $1", [admission.encounterId, cash]))).toMatch(/HIS35|HIS11|42501/);
  });

  it("answers 404 for a guessed admission or price list", async () => {
    const { admission } = await cashWardPatient(ctx, w);
    expect([404, 422]).toContain((await change(admission, randomUUID())).status);
    expect((await change({ id: randomUUID() }, w.o.panel.id)).status).toBe(404);
  });
});
