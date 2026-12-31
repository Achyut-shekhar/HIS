// Bed setup and room classes and deposits through approvals (slice 17, W12, W15): who may do what, each op through the real routes and the
// engine, outdated proposals, a bed that stopped being vacant, codes that were taken meanwhile, one pending proposal per object, the
// deposit-rule bounds, and what the database refuses when the app role tries the same writes in SQL (HIS23, CHECKs).
import pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BED_CLASS_SEED, seedInpatientReference } from "#modules/inpatient/index.js";
import { createService, createTestContext, loginAs, ownerClient, testDb } from "#test/helpers.js";
import { IP, inWard, ipWorld, key } from "#test/inpatient-fixtures.js";

const APPROVALS = "/api/v1/approvals";
let ctx;
let w;
let owner;
let app;
let exec; // billing executive
let head; // billing head
let departmentId;
let semi; // the SEMI_PRIVATE class (money tests use it, so the shared GENERAL and PRIVATE classes stay as other files expect)
let accommodation2;
let investigation;

const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();
const q = async (c, sql, params = []) => (await c.query(sql, params)).rows;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600, SESSION_MAX_SEC: 4 * 3600 } });
  w = await ipWorld(ctx);
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  exec = await loginAs(ctx, { roles: ["billing_executive"] });
  head = await loginAs(ctx, { roles: ["billing_head"] });
  departmentId = (await w.desk.browser.get(`${IP}/setup/wards`)).body.departments[0].id;
  // A SEMI_PRIVATE class priced by an accommodation service, a second accommodation service, and a service that is not one.
  const have = await q(owner, "SELECT 1 FROM billable_service WHERE code = 'BED-SEMI'");
  if (have.length === 0) await createService(ctx.prisma, { code: "BED-SEMI", category: "ACCOMMODATION", name: "Room SEMI_PRIVATE" });
  await seedInpatientReference(ctx.prisma, { seed: { SEMI_PRIVATE: BED_CLASS_SEED.SEMI_PRIVATE } });
  accommodation2 = await createService(ctx.prisma, { category: "ACCOMMODATION", name: `Deluxe room ${hex()}` });
  investigation = await createService(ctx.prisma, { category: "INVESTIGATION", name: `Test ${hex()}` });
  semi = (await q(owner, "SELECT id::text AS id FROM bed_class WHERE code = 'SEMI_PRIVATE'"))[0].id;
}, 240_000);
afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

const bedPost = (change, { who = w.desk, note = null, headers = key() } = {}) => who.browser.post(`${IP}/setup/bed-proposals`, { note, change }, headers);
const moneyPost = (change, { who = exec, note = null, headers = key() } = {}) => who.browser.post(`${IP}/setup/money-proposals`, { note, change }, headers);
const proposed = async (res) => {
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.approvalId;
};
const detail = async (id, who) => {
  const res = await who.browser.get(`${APPROVALS}/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.request;
};
const approve = async (id, who) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: (await detail(id, who)).payloadHash });
const refusedApprove = (id, who) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: "0".repeat(64) });
const approved = async (id, who) => {
  const res = await approve(id, who);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};
const statusOf = async (id) => (await q(owner, "SELECT status::text AS s FROM approval_request WHERE id = $1", [id]))[0].s;
const wards = async () => (await w.desk.browser.get(`${IP}/setup/wards`)).body;
const ward = async (id) => (await wards()).wards.find((x) => x.id === id);
const bedOf = async (id) => (await q(owner, "SELECT b.id::text AS id, b.version, b.active, b.state::text AS state, c.code::text AS \"bedClass\" FROM bed b JOIN bed_class c ON c.id = b.bed_class_id WHERE b.id = $1", [id]))[0];
const unitOf = async (id) => (await q(owner, "SELECT id::text AS id, name, version, active FROM unit WHERE id = $1", [id]))[0];
async function newWard(kind = "WARD") {
  const code = `SW-${hex()}`;
  const id = await proposed(await bedPost({ op: "WARD_CREATE", code, name: `Setup ward ${code}`, kind, departmentId }));
  await approved(id, w.ms);
  return (await q(owner, "SELECT id::text AS id, code, version FROM unit WHERE code = $1", [code]))[0];
}
async function newBeds(unit, codes, bedClass = "GENERAL") {
  await approved(await proposed(await bedPost({ op: "BEDS_ADD", unitId: unit.id, bedClass, codes })), w.ms);
  return Promise.all(codes.map(async (c) => (await q(owner, "SELECT id::text AS id FROM bed WHERE code = $1", [c]))[0].id));
}
const code = () => `ZB-${hex()}`;
/** Stands in for "another change was approved meanwhile": the owner moves the row's version (a real second approval cannot exist: one waits per object). */
async function bump(table, trigger, id) {
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.user_id', $1, true)", [head.user.id]);
    if (trigger) await owner.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    await owner.query(`UPDATE ${table} SET version = version + 1 WHERE id = $1`, [id]);
    if (trigger) await owner.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK");
    throw e;
  }
}

describe("who may do what", () => {
  it("the lists open for the proposer and the approver of their own kind only; money stays off the bed list", async () => {
    for (const who of [w.desk, w.ms]) expect((await who.browser.get(`${IP}/setup/wards`)).status).toBe(200);
    for (const who of [exec, head]) expect((await who.browser.get(`${IP}/setup/money`)).status).toBe(200);
    expect((await w.desk.browser.get(`${IP}/setup/money`)).status).toBe(403);
    expect((await exec.browser.get(`${IP}/setup/wards`)).status).toBe(403);
    expect((await w.nurseA.browser.get(`${IP}/setup/wards`)).status).toBe(403);
    expect((await w.nurseA.browser.get(`${IP}/setup/money`)).status).toBe(403);
    const list = (await exec.browser.get(`${IP}/setup/money`)).body;
    expect(list.reviewNote).toMatch(/follows the new rule/);
    expect(list.services.map((s) => s.id)).toContain(accommodation2.id);
    expect(list.services.map((s) => s.id)).not.toContain(investigation.id);
    expect(JSON.stringify((await w.desk.browser.get(`${IP}/setup/wards`)).body)).not.toMatch(/paise/i);
  });

  it("only the proposer's permission proposes; only the approver's approves; nobody approves their own", async () => {
    const change = { op: "WARD_CREATE", code: `SW-${hex()}`, name: "Nobody's ward", kind: "WARD", departmentId };
    for (const who of [w.ms, w.nurseA, exec, head]) expect((await bedPost(change, { who })).status).toBe(403);
    const id = await proposed(await bedPost(change));
    for (const who of [w.desk, exec, head, w.nurseA]) expect((await refusedApprove(id, who)).status).toBe(403);
    expect(await statusOf(id)).toBe("PENDING");
    await approved(id, w.ms);
    const rule = { op: "DEPOSIT_RULE", bedClass: "SEMI_PRIVATE", minimumPaise: 1_100_000, lowBalancePaise: 400_000, baseVersion: (await ruleOf("SEMI_PRIVATE")).version };
    for (const who of [w.desk, w.ms, head]) expect((await moneyPost(rule, { who })).status).toBe(403);
    const mid = await proposed(await moneyPost(rule));
    for (const who of [exec, w.ms, w.desk]) expect((await refusedApprove(mid, who)).status).toBe(403);
    expect((await approve(mid, head)).status).toBe(200);
  });
});

const ruleOf = async (bedClass) =>
  (await q(owner, "SELECT r.id::text AS id, r.version, r.minimum_paise::text AS min, r.low_balance_paise::text AS low, r.status FROM deposit_rule r JOIN bed_class c ON c.id = r.bed_class_id WHERE c.code = $1::inpatient_ward_type", [bedClass]))[0];
const classRow = async (bedClass) => (await q(owner, "SELECT id::text AS id, name, version, service_id::text AS \"serviceId\" FROM bed_class WHERE code = $1::inpatient_ward_type", [bedClass]))[0];

describe("wards", () => {
  it("adds a ward (waiting first, then there), renames it and deactivates it only when every bed is inactive", async () => {
    const wardCode = `SW-${hex()}`;
    const res = await bedPost({ op: "WARD_CREATE", code: wardCode.toLowerCase(), name: "  Setup   ward  ", kind: "ICU", departmentId }, { note: "A new unit" });
    const id = await proposed(res);
    expect(res.body.pending).toMatchObject({ approvalId: id, op: "WARD_CREATE", subject: { label: "Setup ward", code: wardCode }, objectId: null, note: "A new unit" });
    expect((await wards()).pending.map((p) => p.approvalId)).toContain(id);
    expect((await q(owner, "SELECT 1 FROM unit WHERE code = $1", [wardCode])).length).toBe(0);
    const review = await detail(id, w.ms);
    expect(review).toMatchObject({ kind: "inpatient.bed_setup", blockedBy: null });
    await approved(id, w.ms);
    const u = (await q(owner, "SELECT id::text AS id, kind::text AS kind, name, active, version FROM unit WHERE code = $1", [wardCode]))[0];
    expect(u).toMatchObject({ kind: "ICU", name: "Setup ward", active: true });
    expect((await wards()).pending.map((p) => p.approvalId)).not.toContain(id);

    await approved(await proposed(await bedPost({ op: "WARD_RENAME", unitId: u.id, name: "Setup ward B", baseVersion: u.version })), w.ms);
    const renamed = await unitOf(u.id);
    expect(renamed).toMatchObject({ name: "Setup ward B", version: u.version + 1 });

    const [b1, b2] = await newBeds(u, [code(), code()]);
    const shown = await ward(u.id);
    expect(shown).toMatchObject({ active: true, canDeactivate: false, pendingCount: 0 });
    expect(shown.beds.map((b) => b.id).sort()).toEqual([b1, b2].sort());
    // Deactivating the ward with active beds is refused at proposal time.
    const refused = await bedPost({ op: "WARD_SET_ACTIVE", unitId: u.id, active: false, baseVersion: renamed.version });
    expect(refused.status).toBe(422);
    expect(refused.body.errors[0].code).toBe("WARD_HAS_ACTIVE_BEDS");
    for (const b of [b1, b2]) await approved(await proposed(await bedPost({ op: "BED_SET_ACTIVE", bedId: b, active: false, baseVersion: (await bedOf(b)).version })), w.ms);
    expect((await ward(u.id)).canDeactivate).toBe(true);
    await approved(await proposed(await bedPost({ op: "WARD_SET_ACTIVE", unitId: u.id, active: false, baseVersion: renamed.version })), w.ms);
    expect((await unitOf(u.id)).active).toBe(false);
    expect((await ward(u.id)).active).toBe(false);
    // Reactivation, and no beds in an inactive ward.
    const off = await unitOf(u.id);
    expect((await bedPost({ op: "BEDS_ADD", unitId: u.id, bedClass: "GENERAL", codes: [code()] })).status).toBe(422);
    await approved(await proposed(await bedPost({ op: "WARD_SET_ACTIVE", unitId: u.id, active: true, baseVersion: off.version })), w.ms);
    expect((await unitOf(u.id)).active).toBe(true);
  });

  it("refuses a ward code that exists, an inactive department, and a second waiting ward with one code", async () => {
    const existing = (await q(owner, "SELECT code FROM unit WHERE kind = 'WARD' AND code ~ '^[A-Z0-9][A-Z0-9-]+$' AND length(code) >= 2 LIMIT 1"))[0].code;
    const taken = await bedPost({ op: "WARD_CREATE", code: existing, name: "Again", kind: "WARD", departmentId });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe("unit_code_taken"); // its own code: a stale version is "conflict", which reads as "another change was approved"
    expect((await bedPost({ op: "WARD_CREATE", code: `SW-${hex()}`, name: "Nowhere", kind: "WARD", departmentId: randomUUID() })).status).toBe(422);
    const c = `SW-${hex()}`;
    await proposed(await bedPost({ op: "WARD_CREATE", code: c, name: "First", kind: "WARD", departmentId }));
    const second = await bedPost({ op: "WARD_CREATE", code: c, name: "Second", kind: "WARD", departmentId });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("setup_proposal_pending");
  });
});

describe("beds", () => {
  it("adds up to 50 beds in one request; a bed code is unique hospital-wide; the same code twice in one request is refused", async () => {
    const u = await newWard();
    const many = Array.from({ length: 51 }, (_, i) => `M${hex()}${i}`);
    expect((await bedPost({ op: "BEDS_ADD", unitId: u.id, bedClass: "GENERAL", codes: many })).status).toBe(422);
    const fifty = many.slice(0, 50);
    await approved(await proposed(await bedPost({ op: "BEDS_ADD", unitId: u.id, bedClass: "GENERAL", codes: fifty })), w.ms);
    expect((await q(owner, "SELECT count(*)::int AS n FROM bed WHERE unit_id = $1 AND state = 'VACANT_CLEAN'", [u.id]))[0].n).toBe(50);
    const taken = await bedPost({ op: "BEDS_ADD", unitId: (await newWard()).id, bedClass: "GENERAL", codes: [fifty[3], code()] });
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ code: "bed_code_taken", codes: [fifty[3]] });
    const c = code();
    expect((await bedPost({ op: "BEDS_ADD", unitId: u.id, bedClass: "GENERAL", codes: [c, c] })).status).toBe(422);
  });

  it("a code taken after the proposal is refused when it is approved; the proposal stays waiting", async () => {
    const u1 = await newWard();
    const u2 = await newWard();
    const shared = code();
    const first = await proposed(await bedPost({ op: "BEDS_ADD", unitId: u1.id, bedClass: "GENERAL", codes: [shared] }));
    const second = await proposed(await bedPost({ op: "BEDS_ADD", unitId: u2.id, bedClass: "GENERAL", codes: [shared] }));
    expect((await detail(second, w.ms)).blockedBy).toBeNull();
    await approved(first, w.ms);
    expect((await detail(second, w.ms)).blockedBy).not.toBeNull();
    const res = await approve(second, w.ms);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("bed_code_taken");
    expect(await statusOf(second)).toBe("PENDING");
  });

  it("changes a vacant bed's class and switches it off and on; a bed in use is refused when proposing and, if it fills meanwhile, when approving", async () => {
    const u = await newWard();
    const [bed] = await newBeds(u, [code()]);
    const v0 = await bedOf(bed);
    await approved(await proposed(await bedPost({ op: "BED_CLASS_CHANGE", bedId: bed, bedClass: "PRIVATE", baseVersion: v0.version })), w.ms);
    expect(await bedOf(bed)).toMatchObject({ bedClass: "PRIVATE", version: v0.version + 1 });
    expect((await bedPost({ op: "BED_CLASS_CHANGE", bedId: bed, bedClass: "PRIVATE", baseVersion: v0.version + 1 })).status).toBe(422); // already that class
    const shown = (await ward(u.id)).beds[0];
    expect(shown).toMatchObject({ bedClass: "PRIVATE", canChangeClass: true, canDeactivate: true, canReactivate: false });

    // A proposal made while the bed was vacant, approved after a patient took it: refused, still waiting.
    const [busy] = await newBeds(await newWard(), [code()]);
    const waiting = await proposed(await bedPost({ op: "BED_SET_ACTIVE", bedId: busy, active: false, baseVersion: (await bedOf(busy)).version }));
    const { admission } = await moveIn(busy);
    expect(admission.status).toBe("IN_WARD");
    const detailNow = await detail(waiting, w.ms);
    expect(detailNow.detail.blocked).toBe("BED_NOT_VACANT_FOR_SETUP");
    const res = await approve(waiting, w.ms);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("bed_not_vacant_for_setup");
    expect(await statusOf(waiting)).toBe("PENDING");
    expect((await bedOf(busy)).active).toBe(true);

    // The desk withdraws it; proposing for a bed in use is then refused at once, for both ops.
    expect((await w.desk.browser.post(`${APPROVALS}/${waiting}/withdraw`, {})).status).toBe(200);
    const live = await bedOf(busy);
    expect((await bedPost({ op: "BED_CLASS_CHANGE", bedId: busy, bedClass: "PRIVATE", baseVersion: live.version })).body.code).toBe("bed_not_vacant_for_setup");
    expect((await bedPost({ op: "BED_SET_ACTIVE", bedId: busy, active: false, baseVersion: live.version })).status).toBe(409);
    // A blocked bed may be switched off, then on again.
    const [blockable] = await newBeds(u, [code()]);
    expect((await (await nurseFor(blockable)).browser.post(`${IP}/beds/${blockable}/block`, { version: (await bedOf(blockable)).version, reason: "Plumbing repair" })).status).toBe(200);
    expect((await bedOf(blockable)).state).toBe("BLOCKED");
    await approved(await proposed(await bedPost({ op: "BED_SET_ACTIVE", bedId: blockable, active: false, baseVersion: (await bedOf(blockable)).version })), w.ms);
    expect(await bedOf(blockable)).toMatchObject({ active: false, state: "BLOCKED" });
    expect((await ward(u.id)).beds.find((b) => b.id === blockable)).toMatchObject({ active: false, canReactivate: true });
    await approved(await proposed(await bedPost({ op: "BED_SET_ACTIVE", bedId: blockable, active: true, baseVersion: (await bedOf(blockable)).version })), w.ms);
    expect((await bedOf(blockable)).active).toBe(true);
  });

  it("an outdated proposal is refused: when proposing against an old version, and when another change was approved after it was written", async () => {
    const u = await newWard();
    const [bed] = await newBeds(u, [code()]);
    const v = (await bedOf(bed)).version;
    expect((await bedPost({ op: "BED_CLASS_CHANGE", bedId: bed, bedClass: "PRIVATE", baseVersion: v + 5 })).status).toBe(409);
    const unit = await unitOf(u.id);
    const rename = await proposed(await bedPost({ op: "WARD_RENAME", unitId: u.id, name: "Renamed once", baseVersion: unit.version }));
    // The ward moves on by another route (an owner-side change standing in for a change approved meanwhile).
    await bump("unit", null, u.id);
    expect((await detail(rename, w.ms)).blockedBy).toBe("master_changed");
    const res = await approve(rename, w.ms);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("master_changed");
    expect(res.body.title).toMatch(/Another change was approved/);
    expect(await statusOf(rename)).toBe("PENDING");
    expect((await unitOf(u.id)).name).not.toBe("Renamed once");
  });

  it("one change at a time per ward or bed; a replay of the same key answers the same request", async () => {
    const u = await newWard();
    const [bed] = await newBeds(u, [code()]);
    const change = { op: "BED_SET_ACTIVE", bedId: bed, active: false, baseVersion: (await bedOf(bed)).version };
    const headers = key();
    const first = await bedPost(change, { headers });
    expect(first.status).toBe(201);
    const again = await bedPost(change, { headers });
    expect(again.status).toBe(201);
    expect(again.body.approvalId).toBe(first.body.approvalId);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    const other = await bedPost({ ...change, active: false });
    expect(other.status).toBe(409);
    expect(other.body.code).toBe("setup_proposal_pending");
    expect((await ward(u.id)).pendingCount).toBe(1);
    expect((await ward(u.id)).beds[0]).toMatchObject({ canDeactivate: true }); // the screen hides the button from the pending list
    expect((await w.desk.browser.post(`${IP}/setup/bed-proposals`, { note: null, change })).status).toBe(400); // an Idempotency-Key is required
  });

  it("validates the body: unknown keys, a bed state, a status and an approver are refused", async () => {
    const u = await newWard();
    const bad = [
      { op: "BEDS_ADD", unitId: u.id, bedClass: "GENERAL", codes: [code()], state: "OCCUPIED" },
      { op: "WARD_CREATE", code: "X", name: "x", kind: "OT", departmentId },
      { op: "BED_SET_ACTIVE", bedId: randomUUID(), active: false, baseVersion: 0, approvedBy: randomUUID() },
    ];
    for (const change of bad) expect((await bedPost(change)).status).toBe(422);
    expect((await w.desk.browser.post(`${IP}/setup/bed-proposals`, { note: null, change: bad[1], status: "APPROVED" }, key())).status).toBe(422);
    expect((await bedPost({ op: "BED_SET_ACTIVE", bedId: randomUUID(), active: false, baseVersion: 0 })).status).toBe(404);
  });
});

async function moveIn(bedId) {
  const out = await inWard(ctx, w, bedId, await nurseFor(bedId));
  return out;
}
async function nurseFor(bedId) {
  const unitId = (await q(owner, "SELECT unit_id::text AS id FROM bed WHERE id = $1", [bedId]))[0].id;
  const n = await loginAs(ctx, { roles: ["ward_nurse"], unitId });
  return n;
}

describe("room classes and deposit rules", () => {
  it("changes a class's name and room service; the service must be an active accommodation service", async () => {
    const cls = await classRow("SEMI_PRIVATE");
    const base = { op: "CLASS_UPDATE", bedClass: "SEMI_PRIVATE", baseVersion: cls.version };
    const wrong = await moneyPost({ ...base, name: "Semi room", serviceId: investigation.id });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe("service_not_accommodation");
    expect((await moneyPost({ ...base, name: "Semi room", serviceId: randomUUID() })).body.code).toBe("service_not_accommodation");
    const res = await moneyPost({ ...base, name: "  Semi-private   suite ", serviceId: accommodation2.id });
    const id = await proposed(res);
    expect(res.body.pending).toMatchObject({ op: "CLASS_UPDATE", subject: { code: "SEMI_PRIVATE" }, objectId: cls.id });
    const review = await detail(id, head);
    expect(review.detail).toMatchObject({ before: { name: cls.name }, reviewNote: expect.stringMatching(/Waivers already approved/) });
    // One proposal per object: the rule of the same class is a different object.
    expect((await moneyPost({ ...base, name: "Another", serviceId: accommodation2.id })).body.code).toBe("setup_proposal_pending");
    await approved(id, head);
    expect(await classRow("SEMI_PRIVATE")).toMatchObject({ name: "Semi-private suite", serviceId: accommodation2.id, version: cls.version + 1 });
    expect((await moneyPost({ ...base, name: "Late", serviceId: accommodation2.id })).status).toBe(409); // written against the old version
    const list = (await exec.browser.get(`${IP}/setup/money`)).body.classes.find((c) => c.code === "SEMI_PRIVATE");
    expect(list).toMatchObject({ name: "Semi-private suite", service: { id: accommodation2.id } });
  });

  it("a rule: bounds hold; approving the values as they are turns PROVISIONAL into APPROVED; a stale rule is refused", async () => {
    const rule = await ruleOf("PRIVATE");
    expect(rule.status).toBe("PROVISIONAL");
    const base = { op: "DEPOSIT_RULE", bedClass: "PRIVATE", baseVersion: rule.version };
    for (const [minimumPaise, lowBalancePaise] of [[1000, 1000], [1000, 2000], [-1, 0], [1.5, 1]]) {
      expect((await moneyPost({ ...base, minimumPaise, lowBalancePaise })).status).toBe(422);
    }
    expect((await moneyPost({ ...base, minimumPaise: 1_000_000_000_000_000, lowBalancePaise: 1 })).status).toBe(422);
    const asIs = await moneyPost({ ...base, minimumPaise: Number(rule.min), lowBalancePaise: Number(rule.low) });
    const id = await proposed(asIs);
    await approved(id, head);
    const after = await ruleOf("PRIVATE");
    expect(after).toMatchObject({ status: "APPROVED", min: rule.min, low: rule.low, version: rule.version + 1 });
    expect((await q(owner, "SELECT approval_request_id::text AS r FROM deposit_rule WHERE id = $1", [rule.id]))[0].r).toBe(id);
    // The next change: new values, against the new version; the old version is refused.
    expect((await moneyPost({ ...base, minimumPaise: 2_500_000, lowBalancePaise: 900_000 })).status).toBe(409);
    await approved(await proposed(await moneyPost({ ...base, baseVersion: after.version, minimumPaise: 2_500_000, lowBalancePaise: 900_000 })), head);
    expect(await ruleOf("PRIVATE")).toMatchObject({ min: "2500000", low: "900000", status: "APPROVED" });
    const list = (await exec.browser.get(`${IP}/setup/money`)).body.classes.find((c) => c.code === "PRIVATE");
    expect(list.rule).toMatchObject({ minimumPaise: 2_500_000, status: "APPROVED" });
    expect(list.rule.lowBalancePaise).toBe(900_000);
  });

  it("a proposal that went stale while waiting is marked and refused when approved; nothing changes", async () => {
    const rule = await ruleOf("SEMI_PRIVATE");
    const id = await proposed(await moneyPost({ op: "DEPOSIT_RULE", bedClass: "SEMI_PRIVATE", minimumPaise: 1_200_000, lowBalancePaise: 500_000, baseVersion: rule.version }));
    // Another approved change moves the rule on (made by hand, as the guard allows only through an approved request: use a real second proposal path is blocked by the pending one).
    await bump("deposit_rule", "deposit_rule_guard", rule.id);
    expect((await detail(id, head)).blockedBy).toBe("master_changed");
    const res = await approve(id, head);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("master_changed");
    expect(await statusOf(id)).toBe("PENDING");
    expect((await ruleOf("SEMI_PRIVATE")).min).toBe(rule.min);
  });
  it("a class with no deposit rule is refused at proposal with a stated reason (M8), not as a missing record", async () => {
    const [bare] = await q(owner, "SELECT c.code::text AS code FROM bed_class c WHERE NOT EXISTS (SELECT 1 FROM deposit_rule r WHERE r.bed_class_id = c.id) LIMIT 1");
    if (!bare) return; // every class has its rule here: the case exists only for a class added later
    const res = await moneyPost({ op: "DEPOSIT_RULE", bedClass: bare.code, minimumPaise: 2_600_000, lowBalancePaise: 1_000_000, baseVersion: 0 });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain("no_deposit_rule");
  });
});

describe("what the database refuses to the app role", () => {
  async function as(userId, fn) {
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      await fn(app);
      return null;
    } catch (e) {
      return e.code ?? String(e);
    } finally {
      await app.query("ROLLBACK").catch(() => {});
    }
  }
  const user = () => exec.user.id;

  it("a deposit rule, a bed class and a bed change only as an approved request of their own says", async () => {
    const rule = await ruleOf("GENERAL");
    expect(await as(user(), (c) => c.query("UPDATE deposit_rule SET minimum_paise = 999999999, low_balance_paise = 1, version = version + 1 WHERE id = $1", [rule.id]))).toBe("HIS23");
    expect(await as(user(), (c) => c.query("UPDATE deposit_rule SET status = 'APPROVED', version = version + 1 WHERE id = $1", [rule.id]))).toBe("HIS23");
    // A request that exists and is approved, but pending (not decided in this transaction): not a backing for anything.
    const pend = await proposed(await moneyPost({ op: "DEPOSIT_RULE", bedClass: "GENERAL", minimumPaise: 600_000, lowBalancePaise: 200_000, baseVersion: rule.version }));
    expect(await as(user(), (c) => c.query("UPDATE deposit_rule SET minimum_paise = 600000, low_balance_paise = 200000, status = 'APPROVED', approval_request_id = $2, version = version + 1 WHERE id = $1", [rule.id, pend]))).toBe("HIS23");
    const cls = await classRow("GENERAL");
    expect(await as(user(), (c) => c.query("UPDATE bed_class SET name = 'Hacked', version = version + 1 WHERE id = $1", [cls.id]))).toBe("HIS23");
    expect(await as(user(), (c) => c.query("UPDATE bed_class SET active = false WHERE id = $1", [cls.id]))).toBe("42501");
    expect(await as(user(), (c) => c.query("INSERT INTO deposit_rule (bed_class_id, minimum_paise, low_balance_paise, status) VALUES ($1, 100, 50, 'APPROVED')", [semi]))).not.toBeNull();
    expect(await as(user(), (c) => c.query("DELETE FROM deposit_rule WHERE id = $1", [rule.id]))).toBe("42501");
    expect(await as(user(), (c) => c.query("UPDATE deposit_rule SET low_balance_paise = minimum_paise WHERE id = $1", [rule.id]))).not.toBeNull();
  });

  it("a bed's class or active flag changes only while it is vacant or blocked and only as its approved request says; two codes never coexist", async () => {
    const u = await newWard();
    const [bed, other] = await newBeds(u, [code(), code()]);
    const b = await bedOf(bed);
    const priv = (await q(owner, "SELECT id::text AS id FROM bed_class WHERE code = 'PRIVATE'"))[0].id;
    expect(await as(user(), (c) => c.query("UPDATE bed SET bed_class_id = $2, version = version + 1 WHERE id = $1", [bed, priv]))).toBe("HIS23");
    expect(await as(user(), (c) => c.query("UPDATE bed SET active = false, version = version + 1 WHERE id = $1", [bed]))).toBe("HIS23");
    expect(await as(user(), (c) => c.query("UPDATE bed SET active = false, bed_class_id = $2, version = version + 1 WHERE id = $1", [bed, priv]))).toBe("HIS23");
    expect(await as(user(), (c) => c.query("UPDATE bed SET code = 'ZZ-RENAMED', version = version + 1 WHERE id = $1", [bed]))).toBe("42501");
    // A pending request does not back a change; naming another bed's request does not either.
    const pend = await proposed(await bedPost({ op: "BED_SET_ACTIVE", bedId: bed, active: false, baseVersion: b.version }));
    expect(
      await as(user(), async (c) => {
        await c.query("SELECT set_config('app.setup_request_id', $1, true)", [pend]);
        await c.query("UPDATE bed SET active = false, version = version + 1 WHERE id = $1", [bed]);
      }),
    ).toBe("HIS23");
    // An occupied bed: refused even for its own approved request (the apply refuses first; the trigger is the backstop).
    const [busy] = await newBeds(await newWard(), [code()]);
    await moveIn(busy);
    expect(await as(user(), (c) => c.query("UPDATE bed SET bed_class_id = $2, version = version + 1 WHERE id = $1", [busy, priv]))).toBe("HIS23");
    expect(await as(user(), (c) => c.query("UPDATE bed SET active = false, version = version + 1 WHERE id = $1", [busy]))).toBe("HIS23");
    // The same code twice: unique.
    expect(await as(user(), (c) => c.query("INSERT INTO bed (code, unit_id, bed_class_id) SELECT code, unit_id, bed_class_id FROM bed WHERE id = $1", [other]))).toBe("23505");
    // A ward with an active bed is not deactivated.
    expect(await as(user(), (c) => c.query("UPDATE unit SET active = false, version = version + 1 WHERE id = $1", [u.id]))).toBe("HIS23");
  });

  it("maker is never the checker: the approval of a setup request by its maker is refused by the database too", async () => {
    const general = await classRow("GENERAL");
    const id = await proposed(await moneyPost({ op: "CLASS_UPDATE", bedClass: "GENERAL", name: general.name, serviceId: general.serviceId, baseVersion: general.version }));
    const maker = exec.user.id;
    const code = await as(maker, (c) => c.query("UPDATE approval_request SET status = 'APPROVED', decided_by_id = $2, decided_at = now() WHERE id = $1", [id, maker]));
    expect(code).not.toBeNull();
    expect(await statusOf(id)).toBe("PENDING");
  });
});
