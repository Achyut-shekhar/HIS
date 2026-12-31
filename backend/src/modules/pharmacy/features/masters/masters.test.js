// The formulary masters (slice 13, M1, M3, M5, M6): every op proposed and approved through the real routes and the approvals engine,
// the staleness and taken-meanwhile refusals, maker = checker, the permission checks, and the effects on goods receipts and prescriptions.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, loginAs, ownerClient } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { key, pharmacyWorld, receive, receiptLine, signedRx } from "#test/pharmacy-fixtures.js";

const M = "/api/v1/pharmacy/masters";
const APPROVALS = "/api/v1/approvals";
let ctx;
let owner;
let w; // pharmacist world
let superintendent;
let both; // proposes and could approve: maker = checker
let nurse;
const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  w = await pharmacyWorld(ctx);
  superintendent = await loginAs(ctx, { roles: ["medical_superintendent"] });
  both = await loginAs(ctx, { roles: ["pharmacist", "medical_superintendent"] });
  nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
});
afterAll(async () => {
  await owner.end();
  await ctx.close();
});

const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const propose = (change, { who = w.pharmacist, note = null, headers = key() } = {}) => who.browser.post(`${M}/changes`, { note, change }, headers);
const proposed = async (change, opts) => {
  const res = await propose(change, opts);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  expect(res.body.status).toBe("PENDING");
  return res.body.requestId;
};
const detail = async (id, who = superintendent) => {
  const res = await who.browser.get(`${APPROVALS}/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.request;
};
const approve = async (id, who = superintendent) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: (await detail(id, who)).payloadHash });
const approved = async (id) => {
  const res = await approve(id);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
};
const doseRules = async () => (await superintendent.browser.get(`${M}/dose-rules`)).body.doseRules;
const generic = (over = {}) => ({ op: "GENERIC_CREATE", name: `Testgeneric ${hex()}`, allergyTerms: ["testterm"], ...over });
const itemCreate = (over = {}) => ({
  op: "ITEM_CREATE", code: `T-${hex()}`, genericId: null, newGeneric: { name: `Newgeneric ${hex()}`, allergyTerms: ["newterm"] }, form: "TABLET", strength: "10 mg",
  doseUnit: "TABLET", brandName: null, defaultRoute: "ORAL", schedule: "NONE", inFormulary: true, ...over,
});

describe("who may do what", () => {
  it("reads need pharmacy.master.read; proposing needs .propose; the approver reads but cannot propose", async () => {
    expect((await nurse.browser.post(`${M}/formulary/search`, {})).status).toBe(403);
    expect((await nurse.browser.get(`${M}/dose-rules`)).status).toBe(403);
    expect((await w.pharmacist.browser.post(`${M}/formulary/search`, {})).status).toBe(200);
    expect((await superintendent.browser.post(`${M}/vendors/search`, {})).status).toBe(200);
    expect((await superintendent.browser.post(`${M}/changes`, { note: null, change: generic() }, key())).status).toBe(403);
    expect((await superintendent.browser.post(`${M}/changes/check`, { note: null, change: generic() })).status).toBe(403);
    expect((await nurse.browser.post(`${M}/changes`, { note: null, change: generic() }, key())).status).toBe(403);
  });

  it("refuses a decision by someone without pharmacy.master.approve, and the maker approving their own request", async () => {
    const id = await proposed(generic());
    expect((await approve(id, w.pharmacist)).status).toBe(403);
    const own = await proposed(generic(), { who: both });
    const res = await approve(own, both);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("approval_own_request");
    expect((await approve(own)).status).toBe(200); // someone else can
  });

  it("needs a recent login to approve (re-authentication)", async () => {
    const id = await proposed(generic());
    const hash = (await detail(id)).payloadHash;
    ctx.clock.advance(6 * 60_000);
    try {
      const stale = await superintendent.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: hash });
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe("reauth_required");
    } finally {
      ctx.clock.advance(-6 * 60_000);
    }
    expect((await approve(id)).status).toBe(200);
  });
});

describe("generics and items", () => {
  it("creates a generic and a new generic with its first item in one approval, and lists them with their states", async () => {
    const g = generic();
    const gid = await proposed(g, { note: "Needed for the allergy clinic" });
    expect((await detail(gid)).detail).toMatchObject({ op: "GENERIC_CREATE", note: "Needed for the allergy clinic", before: null, existsNow: false, stale: false, subject: { label: g.name } });
    await approved(gid);
    const found = (await w.pharmacist.browser.post(`${M}/formulary/search`, { q: g.name, kind: "GENERICS" })).body;
    expect(found.items).toEqual([]);
    expect(found.generics).toHaveLength(1);
    expect(found.generics[0]).toMatchObject({ name: g.name, allergyTerms: ["testterm"], active: true, itemCount: 0, activeItemCount: 0, pending: [] });

    const c = itemCreate();
    const iid = await proposed(c);
    await approved(iid);
    const items = (await w.pharmacist.browser.post(`${M}/formulary/search`, { q: c.code })).body.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ code: c.code, genericName: c.newGeneric.name, form: "TABLET", strength: "10 mg", active: true, inFormulary: true, schedule: "NONE", pending: [] });
    const got = await w.pharmacist.browser.get(`${M}/items/${items[0].id}`);
    expect(got.body.item.code).toBe(c.code);
    const gen = await w.pharmacist.browser.get(`${M}/generics/${items[0].genericId}`);
    expect(gen.body.generic).toMatchObject({ itemCount: 1, activeItemCount: 1 });
    expect(gen.body.items.map((i) => i.code)).toEqual([c.code]);
    expect((await w.pharmacist.browser.get(`${M}/items/${randomUUID()}`)).status).toBe(404);
  });

  it("refuses a code or name already taken, at proposal and when it was taken meanwhile", async () => {
    const c = itemCreate();
    const first = await proposed(c);
    // A second request for the same code waits behind the first.
    expect((await propose(itemCreate({ code: c.code }))).body.code).toBe("code_in_use");
    // Taken by someone else before the first is approved: refused at approval, the request stays pending.
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [superintendent.user.id]);
    await owner.query("INSERT INTO drug_generic (name) VALUES ($1)", [c.newGeneric.name]);
    await owner.query("COMMIT");
    const d = await detail(first);
    expect(d.detail).toMatchObject({ existsNow: true });
    const res = await approve(first);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("code_in_use");
    expect((await rows("SELECT status::text AS s FROM approval_request WHERE id = $1", [first]))[0].s).toBe("PENDING");
    expect(await rows("SELECT 1 FROM drug_item WHERE code = $1", [c.code])).toHaveLength(0);
    expect((await propose(generic({ name: c.newGeneric.name.toLowerCase() }))).body.code).toBe("code_in_use");
  });

  it("changes only the changeable fields of an item (brand, route, schedule, in formulary, active)", async () => {
    const c = itemCreate();
    await approved(await proposed(c));
    const item = (await w.pharmacist.browser.post(`${M}/formulary/search`, { q: c.code })).body.items[0];
    const change = { op: "ITEM_UPDATE", itemId: item.id, brandName: "Testbrand", defaultRoute: "SUBLINGUAL", schedule: "H", inFormulary: false, active: true };
    const id = await proposed(change);
    const shown = (await w.pharmacist.browser.post(`${M}/formulary/search`, { q: c.code })).body.items[0];
    expect(shown.pending).toHaveLength(1);
    expect(shown.pending[0]).toMatchObject({ requestId: id, op: "ITEM_UPDATE" });
    expect(shown.pending[0].proposedBy.fullName).toBeTruthy();
    expect((await detail(id)).detail.before).toMatchObject({ code: c.code, brandName: null, defaultRoute: "ORAL", schedule: "NONE", inFormulary: true, active: true });
    await approved(id);
    expect((await w.pharmacist.browser.get(`${M}/items/${item.id}`)).body.item).toMatchObject({ brandName: "Testbrand", defaultRoute: "SUBLINGUAL", schedule: "H", inFormulary: false, pending: [] });
    // Nothing different: refused. A fixed field is not in the contract at all.
    const same = await propose({ ...change });
    expect(same.status).toBe(422);
    expect(same.body.code).toBe("rule_violated");
    expect((await propose({ ...change, strength: "20 mg" })).status).toBe(422);
    expect((await propose({ ...change, code: "X-1" })).status).toBe(422);
  });

  it("will not deactivate a generic that has an active item, but will once the items are inactive", async () => {
    const c = itemCreate();
    await approved(await proposed(c));
    const item = (await w.pharmacist.browser.post(`${M}/formulary/search`, { q: c.code })).body.items[0];
    const off = { op: "GENERIC_UPDATE", genericId: item.genericId, allergyTerms: ["newterm"], active: false };
    const refused = await propose(off);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("generic_has_active_items");
    await approved(await proposed({ op: "ITEM_UPDATE", itemId: item.id, brandName: null, defaultRoute: "ORAL", schedule: "NONE", inFormulary: true, active: false }));
    await approved(await proposed(off));
    expect((await w.pharmacist.browser.get(`${M}/generics/${item.genericId}`)).body.generic).toMatchObject({ active: false, activeItemCount: 0 });
    // A generic with the same name is not offered for a new item: it is inactive.
    const again = await propose(itemCreate({ genericId: item.genericId, newGeneric: null }));
    expect(again.status).toBe(422);
  });

  it("keeps a high-alert flag on a generic: set at creation, changed by an update, and an update that changes nothing is refused", async () => {
    const g = generic({ highAlert: true });
    await approved(await proposed(g));
    const flag = async (id) => (await rows("SELECT high_alert FROM drug_generic WHERE id = $1", [id]))[0].high_alert;
    const found = (await w.pharmacist.browser.post(`${M}/formulary/search`, { q: g.name, kind: "GENERICS" })).body.generics[0];
    expect(found.highAlert).toBe(true);
    expect(await flag(found.id)).toBe(true);
    const same = await propose({ op: "GENERIC_UPDATE", genericId: found.id, allergyTerms: ["testterm"], active: true, highAlert: true });
    expect(same.status).toBe(422);
    expect(JSON.stringify(same.body)).toContain("no_change");
    // an older payload without the field means unchanged: it changes nothing
    const old = await propose({ op: "GENERIC_UPDATE", genericId: found.id, allergyTerms: ["testterm"], active: true });
    expect(old.status).toBe(422);
    const off = await proposed({ op: "GENERIC_UPDATE", genericId: found.id, allergyTerms: ["testterm"], active: true, highAlert: false });
    expect((await detail(off)).detail.before).toMatchObject({ highAlert: true });
    await approved(off);
    expect(await flag(found.id)).toBe(false);
    expect((await w.pharmacist.browser.post(`${M}/changes`, { note: null, change: { ...generic(), highAlert: "yes" } }, key())).status).toBe(422);
  });

  it("refuses allergy terms the contract does not accept, and bodies with a price or an approver", async () => {
    expect((await propose(generic({ allergyTerms: ["ab"] }))).status).toBe(422);
    expect((await propose(generic({ allergyTerms: ["penicillin", "penicillin"] }))).status).toBe(422);
    expect((await w.pharmacist.browser.post(`${M}/changes`, { note: null, change: generic(), approvedBy: "me" }, key())).status).toBe(422);
    expect((await w.pharmacist.browser.post(`${M}/changes`, { note: null, change: { ...generic(), pricePaise: 100 } }, key())).status).toBe(422);
  });
});

describe("propose, check and withdraw", () => {
  it("replays one Idempotency-Key as one request, and needs the header", async () => {
    const headers = key();
    const change = generic();
    const a = await propose(change, { headers });
    const b = await propose(change, { headers });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.requestId).toBe(a.body.requestId);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect((await w.pharmacist.browser.post(`${M}/changes`, { note: null, change: generic() })).status).toBe(400);
  });

  it("checks without saving: ok, or rule_violated with paths", async () => {
    const before = (await rows("SELECT count(*)::int AS n FROM master_change"))[0].n;
    const ok = await w.pharmacist.browser.post(`${M}/changes/check`, { note: null, change: generic() });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true });
    const rules = await doseRules();
    const bad = await w.pharmacist.browser.post(`${M}/changes/check`, { note: null, change: { op: "DOSE_RULES", baseVersion: rules.version, changes: [{ op: "REMOVE", genericId: randomUUID(), route: "ORAL", doseUnit: "MG" }] } });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe("rule_violated");
    expect(bad.body.errors[0]).toMatchObject({ path: "changes[0]", code: "not_in_set" });
    expect((await rows("SELECT count(*)::int AS n FROM master_change"))[0].n).toBe(before);
  });

  it("lets the maker withdraw and nobody else; a withdrawn request cannot be approved", async () => {
    const id = await proposed(generic());
    expect((await superintendent.browser.post(`${APPROVALS}/${id}/withdraw`, {})).status).toBe(403);
    expect((await w.pharmacist.browser.post(`${APPROVALS}/${id}/withdraw`, {})).status).toBe(200);
    expect((await approve(id)).status).toBe(409);
  });
});

describe("the dose rules", () => {
  it("approves the current rules as they are: a new APPROVED version naming the request, the old one untouched", async () => {
    const before = await doseRules();
    const id = await proposed({ op: "DOSE_RULES", baseVersion: before.version, changes: [] }, { note: "Approve as they are" });
    expect((await detail(id)).detail).toMatchObject({ op: "DOSE_RULES", stale: false, before: { version: before.version } });
    await approved(id);
    const after = await doseRules();
    expect(after.version).toBe(before.version + 1);
    expect(after.status).toBe("APPROVED");
    expect(after.rules).toEqual(before.rules);
    expect(after.note).toBe("Approve as they are");
    const sets = await rows("SELECT version, status::text AS status, approval_request_id::text AS request FROM dose_rule_set WHERE version IN ($1, $2) ORDER BY version", [before.version, after.version]);
    expect(sets[0]).toMatchObject({ version: before.version });
    expect(sets[1]).toMatchObject({ status: "APPROVED", request: id });
  });

  it("sets, changes and removes a rule, canonically, and refuses what the merge breaks", async () => {
    const g = generic({ name: `Dosegeneric ${hex()}` });
    await approved(await proposed(g));
    const genericId = (await w.pharmacist.browser.post(`${M}/formulary/search`, { q: g.name, kind: "GENERICS" })).body.generics[0].id;
    const base = await doseRules();
    const set = { op: "SET", genericId, route: "ORAL", doseUnit: "MG", minSingle: "250.0", maxSingle: "500", maxDaily: "1500.500" };
    await approved(await proposed({ op: "DOSE_RULES", baseVersion: base.version, changes: [set] }));
    const v2 = await doseRules();
    expect(v2.rules.find((r) => r.genericId === genericId)).toMatchObject({ genericName: g.name, minSingle: "250", maxSingle: "500", maxDaily: "1500.5" });
    expect(v2.rules.length).toBe(base.rules.length + 1);
    // Removing it again; removing what is not there is refused.
    const remove = { op: "REMOVE", genericId, route: "ORAL", doseUnit: "MG" };
    const gone = await propose({ op: "DOSE_RULES", baseVersion: v2.version, changes: [remove, remove] });
    expect(gone.status).toBe(422); // twice the same key: the contract
    await approved(await proposed({ op: "DOSE_RULES", baseVersion: v2.version, changes: [remove] }));
    const v3 = await doseRules();
    expect(v3.rules.find((r) => r.genericId === genericId)).toBeUndefined();
    const again = await propose({ op: "DOSE_RULES", baseVersion: v3.version, changes: [remove] });
    expect(again.status).toBe(422);
    expect(again.body.errors[0]).toMatchObject({ path: "changes[0]", code: "not_in_set" });
    // A rule for an unknown generic, and a rule above its daily maximum.
    const unknown = await propose({ op: "DOSE_RULES", baseVersion: v3.version, changes: [{ ...set, genericId: randomUUID() }] });
    expect(unknown.body.errors[0]).toMatchObject({ path: "changes[0].genericId", code: "unknown_generic" });
    expect((await propose({ op: "DOSE_RULES", baseVersion: v3.version, changes: [{ ...set, maxSingle: "2000" }] })).status).toBe(422);
  });

  it("refuses a request written against an older version: at proposal, and at approval when another was approved first", async () => {
    const base = await doseRules();
    const a = await proposed({ op: "DOSE_RULES", baseVersion: base.version, changes: [] }, { note: "First" });
    const b = await proposed({ op: "DOSE_RULES", baseVersion: base.version, changes: [] }, { note: "Second" });
    await approved(a);
    expect((await detail(b)).detail.stale).toBe(true);
    const inbox = (await superintendent.browser.get(`${APPROVALS}/inbox`)).body.data.find((r) => r.id === b);
    expect(inbox.blockedBy).toBe("master_changed");
    const res = await approve(b);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("master_changed");
    expect((await rows("SELECT status::text AS s FROM approval_request WHERE id = $1", [b]))[0].s).toBe("PENDING");
    const stale = await propose({ op: "DOSE_RULES", baseVersion: base.version, changes: [] });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("master_changed");
    await w.pharmacist.browser.post(`${APPROVALS}/${b}/withdraw`, {});
  });

  it("is what a prescription is checked against: the newest version, stored on the prescription", async () => {
    const o = await opdWorld(ctx);
    expect((await openSession(o.cashier.browser)).status).toBe(201);
    const base = await doseRules();
    await approved(await proposed({ op: "DOSE_RULES", baseVersion: base.version, changes: [] }));
    const newest = await doseRules();
    const rx = await signedRx(ctx, w, o, [["PARA-500"]]);
    const [row] = await rows("SELECT s.version FROM prescription p JOIN dose_rule_set s ON s.id = p.dose_rule_set_id WHERE p.id = $1", [rx.rxId]);
    expect(row.version).toBe(newest.version);
  });
});

describe("vendors, and the receipts that follow", () => {
  it("creates a vendor with a GSTIN, then deactivates it: an inactive vendor is refused at goods receipt (vendor_inactive)", async () => {
    const name = `Testvendor ${hex()}`;
    await approved(await proposed({ op: "VENDOR_CREATE", name, gstin: "05CCCCC2222C1Z7" }));
    expect((await propose({ op: "VENDOR_CREATE", name: name.toLowerCase(), gstin: null })).body.code).toBe("code_in_use");
    expect((await propose({ op: "VENDOR_CREATE", name: "Badgstin", gstin: "123" })).status).toBe(422);
    const vendor = (await w.pharmacist.browser.post(`${M}/vendors/search`, { q: name })).body.vendors[0];
    expect(vendor).toMatchObject({ name, gstin: "05CCCCC2222C1Z7", active: true, pending: [] });
    const lines = [receiptLine(w, "IBU-400", `B-${hex()}`)];
    expect((await receive(w.pharmacist.browser, w, lines, { vendorId: vendor.id })).status).toBe(201);
    expect((await propose({ op: "VENDOR_UPDATE", vendorId: vendor.id, active: true })).status).toBe(422); // nothing different
    await approved(await proposed({ op: "VENDOR_UPDATE", vendorId: vendor.id, active: false }));
    const refused = await receive(w.pharmacist.browser, w, lines, { vendorId: vendor.id });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("vendor_inactive");
    expect((await w.pharmacist.browser.post(`${M}/vendors/search`, { q: name })).body.vendors).toEqual([]);
    expect((await w.pharmacist.browser.post(`${M}/vendors/search`, { q: name, includeInactive: true })).body.vendors[0].active).toBe(false);
  });

  it("refuses an inactive item at goods receipt (item_inactive) and at prescribing (not_in_formulary)", async () => {
    const c = itemCreate({ newGeneric: null, genericId: (await rows("SELECT id::text AS id FROM drug_generic WHERE name = 'Ibuprofen'"))[0].id });
    await approved(await proposed(c));
    const item = (await w.pharmacist.browser.post(`${M}/formulary/search`, { q: c.code })).body.items[0];
    const fresh = { ...w, item: { ...w.item, [c.code]: item.id } };
    expect((await receive(w.pharmacist.browser, fresh, [receiptLine(fresh, c.code, `B-${hex()}`)])).status).toBe(201);
    await approved(await proposed({ op: "ITEM_UPDATE", itemId: item.id, brandName: null, defaultRoute: "ORAL", schedule: "NONE", inFormulary: true, active: false }));
    const refused = await receive(w.pharmacist.browser, fresh, [receiptLine(fresh, c.code, `B-${hex()}`)]);
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("item_inactive");
    const o = await opdWorld(ctx);
    expect((await openSession(o.cashier.browser)).status).toBe(201);
    await expect(signedRx(ctx, fresh, o, [[c.code]])).rejects.toThrow(/not_in_formulary/);
  });
});
