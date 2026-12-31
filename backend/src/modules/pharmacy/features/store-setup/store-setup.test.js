// Stores setup (slice 29, E1-E3): the roles and their grants, the stores and units, essential through the formulary change, reorder levels,
// Below reorder level, and rate contracts through the approvals engine (overlaps, races, ending, the permissions, guessed ids).
// Every test uses medicines it makes itself; stock and contracts of other files are never read.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { reauth } from "#test/admin-fixtures.js";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { key as pkey, pharmacyWorld, receive, receiptLine } from "#test/pharmacy-fixtures.js";
import { APPROVALS, P, hex, key, newDrug, rows, withTriggersOff } from "./store-setup-fixtures.js";

let ctx;
let w;
let storeKeeper;
let purchaser;
let manager;
let superintendent;
let nurse;
const today = () => hospitalDate(new Date());

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  w = await pharmacyWorld(ctx);
  storeKeeper = await loginAs(ctx, { roles: ["store_keeper"] });
  purchaser = await loginAs(ctx, { roles: ["purchase_officer"] });
  manager = await loginAs(ctx, { roles: ["materials_manager"] });
  superintendent = await loginAs(ctx, { roles: ["medical_superintendent"] });
  nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
}, 240_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const decide = async (who, id, action = "approve") => {
  await reauth(ctx, who.browser, who.user);
  const detail = await who.browser.get(`${APPROVALS}/${id}`);
  return who.browser.post(`${APPROVALS}/${id}/${action}`, action === "approve" ? { expectedPayloadHash: detail.body.request.payloadHash } : { note: "Not needed now" });
};

describe("E1: the roles, the units and the stores", () => {
  it("seeds the three roles with the permissions of the spec, and their designations", async () => {
    const held = async (role) => (await rows("SELECT rp.permission FROM role_permission rp JOIN role r ON r.id = rp.role_id WHERE r.code = $1 ORDER BY 1", [role])).map((r) => r.permission);
    expect(await held("store_keeper")).toEqual(expect.arrayContaining(["pharmacy.issue", "pharmacy.count.do", "pharmacy.reorder.set", "pharmacy.receipt.create"]));
    expect(await held("store_keeper")).not.toEqual(expect.arrayContaining(["pharmacy.purchase.create"]));
    expect(await held("purchase_officer")).toEqual(expect.arrayContaining(["pharmacy.purchase.create", "pharmacy.rate_contract.propose"]));
    expect(await held("purchase_officer")).not.toEqual(expect.arrayContaining(["pharmacy.rate_contract.approve", "pharmacy.purchase.approve"]));
    expect(await held("materials_manager")).toEqual(expect.arrayContaining(["pharmacy.purchase.approve", "pharmacy.adjustment.approve", "pharmacy.rate_contract.approve", "pharmacy.approval_limit.change.propose"]));
    expect(await held("materials_manager")).not.toContain("pharmacy.approval_limit.change.approve");
    expect(await held("medical_superintendent")).toEqual(expect.arrayContaining(["pharmacy.approval_limit.change.approve", "pharmacy.non_formulary.approve"]));
    for (const [d, r] of [["STORE_KEEPER", "store_keeper"], ["PURCHASE_OFFICER", "purchase_officer"], ["MATERIALS_MANAGER", "materials_manager"]]) {
      expect(await rows("SELECT 1 FROM designation_role dr JOIN designation d ON d.id = dr.designation_id JOIN role r ON r.id = dr.role_id WHERE d.code = $1 AND r.code = $2", [d, r])).toHaveLength(1);
    }
  });

  it("lists the stores with their kind and unit; MAIN and TRANSIT exist, OPD_PHARMACY and OT sit on their units", async () => {
    const res = await storeKeeper.browser.get(`${P}/store-directory`);
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.stores.map((s) => [s.code, s]));
    expect(by.MAIN).toMatchObject({ kind: "MAIN", active: true, unit: { code: "MAIN-STORE" } });
    expect(by.TRANSIT).toMatchObject({ kind: "TRANSIT", unit: null });
    expect(by.OPD_PHARMACY).toMatchObject({ kind: "PHARMACY", unit: { code: "PHARMACY" } });
    expect(by.OT).toMatchObject({ kind: "OT", unit: { code: "OT-MAIN" } });
  });

  it("needs one of the stores permissions: a ward nurse (indents) reads it, the OPD nurse and a guest do not", async () => {
    const wardNurse = await loginAs(ctx, { roles: ["ward_nurse"] });
    expect((await wardNurse.browser.get(`${P}/store-directory`)).status).toBe(200);
    expect((await nurse.browser.get(`${P}/store-directory`)).status).toBe(403);
    expect((await nurse.browser.get(`${P}/store-items?q=abc`)).status).toBe(403);
    expect((await nurse.browser.get(`${P}/store-vendors`)).status).toBe(403);
    expect((await purchaser.browser.get(`${P}/store-vendors`)).status).toBe(200);
  });

  it("the database keeps a store's kind and unit together: TRANSIT has no unit, every other store has one", async () => {
    const bad = await rows("SELECT code FROM pharmacy_store WHERE (kind = 'TRANSIT') <> (unit_id IS NULL)");
    expect(bad).toEqual([]);
    await expect(ownerExec("UPDATE pharmacy_store SET unit_id = NULL WHERE code = 'MAIN'")).rejects.toMatchObject({ code: "23514" });
  });
});

describe("E2: essential through the formulary change", () => {
  const MASTERS = `${P}/masters`;
  const propose = (change) => w.pharmacist.browser.post(`${MASTERS}/changes`, { note: null, change }, pkey());
  const approveChange = async (id) => {
    const detail = await superintendent.browser.get(`${APPROVALS}/${id}`);
    return superintendent.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
  };
  const essentialOf = async (name) => (await rows("SELECT essential, id::text AS id FROM drug_generic WHERE name = $1", [name]))[0];

  it("a generic is created with the flag; a proposal that does not carry it (a waiting one from before) makes it not essential", async () => {
    const withFlag = `Essgen ${hex()}`;
    const without = `Plaingen ${hex()}`;
    const a = await propose({ op: "GENERIC_CREATE", name: withFlag, allergyTerms: ["testterm"], essential: true });
    const b = await propose({ op: "GENERIC_CREATE", name: without, allergyTerms: ["testterm"] });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(b.status).toBe(201);
    expect((await approveChange(a.body.requestId)).status).toBe(200);
    expect((await approveChange(b.body.requestId)).status).toBe(200);
    expect((await essentialOf(withFlag)).essential).toBe(true);
    expect((await essentialOf(without)).essential).toBe(false);
  });

  it("an update that says nothing about the flag leaves it; one that says false clears it; the Review shows the before and after", async () => {
    const name = `Upgen ${hex()}`;
    const created = await propose({ op: "GENERIC_CREATE", name, allergyTerms: ["testterm"], essential: true });
    await approveChange(created.body.requestId);
    const g = await essentialOf(name);
    const keep = await propose({ op: "GENERIC_UPDATE", genericId: g.id, allergyTerms: ["testterm", "another"], active: true });
    expect(keep.status, JSON.stringify(keep.body)).toBe(201);
    expect((await approveChange(keep.body.requestId)).status).toBe(200);
    expect((await essentialOf(name)).essential).toBe(true);
    const clear = await propose({ op: "GENERIC_UPDATE", genericId: g.id, allergyTerms: ["testterm", "another"], active: true, essential: false });
    expect(clear.status).toBe(201);
    const detail = await superintendent.browser.get(`${APPROVALS}/${clear.body.requestId}`);
    expect(JSON.stringify(detail.body)).toContain("essential");
    expect((await approveChange(clear.body.requestId)).status).toBe(200);
    expect((await essentialOf(name)).essential).toBe(false);
    // changing nothing is still refused
    const same = await propose({ op: "GENERIC_UPDATE", genericId: g.id, allergyTerms: ["testterm", "another"], active: true, essential: false });
    expect(same.status).toBe(422);
  });

  it("the app role may write the flag and nothing else of drug_generic's identity", async () => {
    const [{ priv }] = await rows("SELECT has_column_privilege('his_app', 'drug_generic', 'essential', 'UPDATE') AS priv");
    expect(priv).toBe(true);
    const [{ name }] = await rows("SELECT has_column_privilege('his_app', 'drug_generic', 'name', 'UPDATE') AS name");
    expect(name).toBe(false);
  });
});

describe("E2: reorder levels and Below reorder level", () => {
  const put = (who, body) => who.browser.put(`${P}/reorder-levels`, body);
  const level = (itemId, over = {}) => ({ storeCode: "OPD_PHARMACY", itemId, reorderLevel: 20, maxLevel: 100, ...over });

  it("sets, reads and changes a level (version moves, one row per store and item)", async () => {
    const d = await newDrug({ inFormulary: true });
    const first = await put(storeKeeper, level(d.id));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const second = await put(w.pharmacist, level(d.id, { reorderLevel: 0, maxLevel: 0 }));
    expect(second.status).toBe(200);
    const list = await storeKeeper.browser.get(`${P}/reorder-levels?storeCode=OPD_PHARMACY`);
    expect(list.status).toBe(200);
    const mine = list.body.levels.filter((l) => l.itemId === d.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ reorderLevel: 0, maxLevel: 0, itemCode: d.code });
    expect(list.body.youCan.set).toBe(true);
    const [{ version }] = await rows("SELECT version FROM pharmacy_reorder_level WHERE item_id = $1::uuid", [d.id]);
    expect(version).toBe(1);
    expect(await rows("SELECT 1 FROM audit_event WHERE table_name = 'pharmacy_reorder_level' AND action = 'UPDATE' AND row_id = (SELECT id::text FROM pharmacy_reorder_level WHERE item_id = $1::uuid)", [d.id])).toHaveLength(1);
  });

  it("refuses a maximum below the level, a negative or fractional level, TRANSIT, an unknown store and item, and an inactive item", async () => {
    const d = await newDrug({ inFormulary: true });
    expect((await put(storeKeeper, level(d.id, { reorderLevel: 50, maxLevel: 49 }))).status).toBe(422);
    expect((await put(storeKeeper, level(d.id, { reorderLevel: -1 }))).status).toBe(422);
    expect((await put(storeKeeper, level(d.id, { reorderLevel: 1.5 }))).status).toBe(422);
    expect((await put(storeKeeper, level(d.id, { reorderLevel: 1_000_001 }))).status).toBe(422);
    expect((await put(storeKeeper, level(d.id, { storeCode: "TRANSIT" }))).status).toBe(409);
    expect((await put(storeKeeper, level(d.id, { storeCode: "NOPE_STORE" }))).status).toBe(404);
    expect((await put(storeKeeper, level(randomUUID()))).status).toBe(404);
    await ownerExec("UPDATE drug_item SET active = false WHERE id = $1::uuid", [d.id]);
    const inactive = await put(storeKeeper, level(d.id));
    expect(inactive.status).toBe(422);
    expect(inactive.body.code).toBe("item_inactive");
    expect(await rows("SELECT 1 FROM pharmacy_reorder_level WHERE item_id = $1::uuid", [d.id])).toEqual([]);
  });

  it("is for the holders of pharmacy.reorder.set only (hospital-wide); the reads need the stock permission", async () => {
    const d = await newDrug({ inFormulary: true });
    expect((await put(purchaser, level(d.id))).status).toBe(403);
    expect((await put(nurse, level(d.id))).status).toBe(403);
    expect((await put(manager, level(d.id))).status).toBe(200);
    expect((await nurse.browser.get(`${P}/reorder-levels?storeCode=OPD_PHARMACY`)).status).toBe(403);
    expect((await nurse.browser.get(`${P}/below-reorder?storeCode=OPD_PHARMACY`)).status).toBe(403);
    expect((await storeKeeper.browser.get(`${P}/below-reorder?storeCode=TRANSIT`)).status).toBe(409);
    expect((await storeKeeper.browser.get(`${P}/below-reorder?storeCode=NOPE_STORE`)).status).toBe(404);
  });

  it("lists an item whose usable stock is at or below its level, and suggests up to the maximum", async () => {
    const d = await newDrug({ inFormulary: true });
    const item = { [d.code]: d.id };
    const world = { ...w, item };
    const good = await receive(w.pharmacist.browser, world, [receiptLine(world, d.code, `G${hex()}`, { quantity: 30, expiryDate: addDays(today(), 400) })]);
    expect(good.status, JSON.stringify(good.body)).toBe(201);
    expect((await put(storeKeeper, level(d.id, { reorderLevel: 30, maxLevel: 100 }))).status).toBe(200);
    const below = await storeKeeper.browser.get(`${P}/below-reorder?storeCode=OPD_PHARMACY`);
    expect(below.status).toBe(200);
    const row = below.body.rows.find((r) => r.itemId === d.id);
    expect(row).toMatchObject({ usableUnits: 30, reorderLevel: 30, maxLevel: 100, onOrderUnits: 0, inTransitUnits: 0, suggestedUnits: 70, bouncedOften: false });
    // above the level: gone
    expect((await put(storeKeeper, level(d.id, { reorderLevel: 29, maxLevel: 100 }))).status).toBe(200);
    expect((await storeKeeper.browser.get(`${P}/below-reorder?storeCode=OPD_PHARMACY`)).body.rows.find((r) => r.itemId === d.id)).toBeUndefined();
  });
});

describe("E3: rate contracts", () => {
  let vendorId;
  let vendor2;
  beforeAll(async () => {
    vendorId = w.vendorId;
    const [v] = await rows("INSERT INTO vendor (name, active) VALUES ($1, true) RETURNING id::text AS id", [`St1 Vendor ${hex()}`]).catch(() => [{ id: null }]);
    vendor2 = v.id;
  });
  const contract = (itemId, over = {}) => ({ vendorId, itemId, packSize: 10, ratePackPaise: 12_500, validFrom: today(), validTo: null, note: null, ...over });
  const propose = (itemId, over, who = purchaser, headers = key()) => who.browser.post(`${P}/rate-contracts`, contract(itemId, over), headers);
  const proposed = async (itemId, over) => {
    const res = await propose(itemId, over);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.approvalRequest.id;
  };
  const contractsOf = async (itemId) => (await manager.browser.get(`${P}/rate-contracts?itemId=${itemId}`)).body;

  it("the purchase officer proposes; nothing is in force until the materials manager approves; then it lists", async () => {
    const d = await newDrug({ inFormulary: true });
    const id = await proposed(d.id);
    let out = await contractsOf(d.id);
    expect(out.contracts).toEqual([]);
    expect(out.pending).toHaveLength(1);
    expect(out.pending[0]).toMatchObject({ approvalRequestId: id, op: "CREATE" });
    const approved = await decide(manager, id);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    out = await contractsOf(d.id);
    expect(out.pending).toEqual([]);
    expect(out.contracts).toHaveLength(1);
    expect(out.contracts[0]).toMatchObject({ packSize: 10, ratePackPaise: 12_500, validFrom: today(), validTo: null, status: "CURRENT", item: { id: d.id } });
    expect(out.youCan.propose).toBe(false);
    expect((await purchaser.browser.get(`${P}/rate-contracts?itemId=${d.id}`)).body.youCan.propose).toBe(true);
  });

  it("the maker cannot approve it, and a role without the approve permission cannot either", async () => {
    const d = await newDrug({ inFormulary: true });
    const id = await proposed(d.id);
    expect((await decide(purchaser, id)).status).toBe(403);
    expect((await decide(storeKeeper, id)).status).toBe(403);
    expect((await decide(manager, id, "reject")).status).toBe(200);
    expect((await contractsOf(d.id)).contracts).toEqual([]);
  });

  it("refuses an overlapping contract at the proposal, one proposal at a time for a vendor and item, and the same key replays", async () => {
    const d = await newDrug({ inFormulary: true });
    const id = await proposed(d.id, { validFrom: today(), validTo: addDays(today(), 30) });
    const again = await propose(d.id, { validFrom: addDays(today(), 60) });
    expect(again.status).toBe(409);
    expect((await decide(manager, id)).status).toBe(200);
    const overlap = await propose(d.id, { validFrom: addDays(today(), 10) });
    expect(overlap.status).toBe(409);
    const after = await propose(d.id, { validFrom: addDays(today(), 31), ratePackPaise: 13_000 });
    expect(after.status, JSON.stringify(after.body)).toBe(201);
    const h = key();
    const d2 = await newDrug({ inFormulary: true });
    const one = await propose(d2.id, {}, purchaser, h);
    const two = await propose(d2.id, {}, purchaser, h);
    expect(one.status).toBe(201);
    expect(two.status).toBe(201);
    expect(two.body.approvalRequest.id).toBe(one.body.approvalRequest.id);
  });

  it("two proposals racing for one vendor and item: one is taken, the other is refused", async () => {
    const d = await newDrug({ inFormulary: true });
    const [a, b] = await Promise.all([propose(d.id), propose(d.id, { ratePackPaise: 11_000 })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await rows("SELECT 1 FROM pharmacy_rate_contract_change WHERE item_id = $1::uuid AND status = 'PENDING'", [d.id])).toHaveLength(1);
  });

  it("a contract that appeared after the proposal blocks its approval, and the database's exclusion constraint refuses an overlap whatever the path", async () => {
    const d = await newDrug({ inFormulary: true });
    const id = await proposed(d.id, { validFrom: today() });
    await withTriggersOff("pharmacy_rate_contract", ["pharmacy_rate_contract_guard"], (c) =>
      c.query("INSERT INTO pharmacy_rate_contract (vendor_id, item_id, pack_size, rate_pack_paise, valid_from) VALUES ($1::uuid, $2::uuid, 10, 9000, $3::date)", [vendorId, d.id, addDays(today(), -5)]),
    );
    const res = await decide(manager, id);
    expect(res.status).toBe(409);
    expect((await manager.browser.get(`${APPROVALS}/${id}`)).body.request.status).toBe("PENDING");
    await expect(
      withTriggersOff("pharmacy_rate_contract", ["pharmacy_rate_contract_guard"], (c) =>
        c.query("INSERT INTO pharmacy_rate_contract (vendor_id, item_id, pack_size, rate_pack_paise, valid_from) VALUES ($1::uuid, $2::uuid, 10, 9100, $3::date)", [vendorId, d.id, today()]),
      ),
    ).rejects.toMatchObject({ code: "23P01" });
    expect((await decide(manager, id, "reject")).status).toBe(200);
  });

  it("ends a contract through a second approval: the last valid day, never before it started, one waiting end at a time", async () => {
    const d = await newDrug({ inFormulary: true });
    const id = await proposed(d.id, { validFrom: addDays(today(), -10) });
    expect((await decide(manager, id)).status).toBe(200);
    const [c] = (await contractsOf(d.id)).contracts;
    const end = (body, headers = key()) => purchaser.browser.post(`${P}/rate-contracts/${c.id}/end`, body, headers);
    expect((await end({ validFrom: today() })).status).toBe(422);
    expect((await end({ validTo: addDays(today(), -11), note: null })).status).toBe(422);
    const ok = await end({ validTo: addDays(today(), 5), note: null });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((await end({ validTo: addDays(today(), 6), note: null })).status).toBe(409);
    expect((await decide(purchaser, ok.body.approvalRequest.id)).status).toBe(403);
    expect((await decide(manager, ok.body.approvalRequest.id)).status).toBe(200);
    const after = (await contractsOf(d.id)).contracts[0];
    expect(after.validTo).toBe(addDays(today(), 5));
    // a day on or after the end is refused as nothing to end
    expect((await end({ validTo: addDays(today(), 9), note: null })).status).toBe(409);
  });

  it("guessed ids: an unknown contract, vendor or item is a 404; an inactive vendor or item is refused; a read without the permission is a 403", async () => {
    const d = await newDrug({ inFormulary: true });
    expect((await purchaser.browser.post(`${P}/rate-contracts/${randomUUID()}/end`, { validTo: today(), note: null }, key())).status).toBe(404);
    expect((await purchaser.browser.post(`${P}/rate-contracts/not-a-uuid/end`, { validTo: today(), note: null }, key())).status).toBe(422);
    expect((await propose(randomUUID())).status).toBe(404);
    expect((await propose(d.id, { vendorId: randomUUID() })).status).toBe(404);
    if (vendor2) {
      await ownerExec("UPDATE vendor SET active = false WHERE id = $1::uuid", [vendor2]);
      const res = await propose(d.id, { vendorId: vendor2 });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("vendor_inactive");
    }
    await ownerExec("UPDATE drug_item SET active = false WHERE id = $1::uuid", [d.id]);
    expect((await propose(d.id)).body.code).toBe("item_inactive");
    expect((await nurse.browser.get(`${P}/rate-contracts`)).status).toBe(403);
    expect((await nurse.browser.post(`${P}/rate-contracts`, contract(d.id), key())).status).toBe(403);
    expect((await manager.browser.post(`${P}/rate-contracts`, contract(d.id), key())).status).toBe(403); // approves, does not propose
    const noKey = await purchaser.browser.post(`${P}/rate-contracts`, contract(d.id));
    expect(noKey.status).toBe(400);
  });
});
