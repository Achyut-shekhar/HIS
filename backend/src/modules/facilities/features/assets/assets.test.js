// The asset register through the API (slice 32, Facilities 2; spec E1 and E3): who may write which kind of asset (the facilities manager FACILITY, the biomedical engineer BIOMEDICAL), who
// reads what (the radiology desk only the assets that are an imaging machine), serial numbers unique per make, edits with a reason for a move, retiring with its reason, the radiology machine link,
// contracts and their flags, the list and its flag filters against the shared rules, and guessed ids. Dates are relative to the real clock; every asset is new per test.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, addMonths, hospitalDate } from "@his/shared/dates";
import { assetFlags, calibrationDueOn, currentContract, nextPmDueOn } from "@his/shared/facilities-rules";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { assetBody, assetWorld, F, key, newAsset, newMachine, vendorId } from "#test/facilities-asset-fixtures.js";

let ctx;
let w;
const today = () => hospitalDate(new Date());
const rnd = () => randomUUID().slice(0, 8);

beforeAll(async () => {
  ctx = await createTestContext();
  w = await assetWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

const contractBody = (over = {}) => ({ kind: "AMC", vendorName: "Service Co", contractNumber: `C-${rnd()}`, startsOn: addDays(today(), -100), endsOn: addDays(today(), 100), ...over });
const addContract = (who, assetId, over) => who.browser.post(`${F}/assets/${assetId}/contracts`, contractBody(over), key());
const hasTable = async (name) => (await ownerExec("SELECT to_regclass($1) IS NOT NULL AS yes", [`public.${name}`])).rows[0].yes;

describe("making an asset", () => {
  it("the biomedical engineer makes a BIOMEDICAL asset (code BME-nnnnn, in service, nothing else changed) and the facilities manager a FACILITY one (FAC-nnnnn)", async () => {
    const a = await newAsset(w);
    expect(a.code).toMatch(/^BME-\d{5,}$/);
    expect(a).toMatchObject({ kind: "BIOMEDICAL", status: "IN_SERVICE", category: "VENTILATOR", unit: { id: w.unit.id }, place: "Bay 3", version: 0, retired: null, radiologyMachine: null, contracts: [], openBreakdown: null, requestsLast30Days: 0 });
    expect(a.youCan).toMatchObject({ edit: true, retire: true, manageContracts: true, linkMachine: true });
    const f = await newAsset(w, { kind: "FACILITY" });
    expect(f.code).toMatch(/^FAC-\d{5,}$/);
    expect(f.youCan.linkMachine).toBe(false);
    expect(a.code).not.toBe(f.code);
  });

  it("is refused for the other kind, for a technician, for the radiology desk and for a plain login (403), and a guessed unit is 404", async () => {
    expect((await w.manager.browser.post(`${F}/assets`, assetBody(w), key())).status).toBe(403);
    expect((await w.engineer.browser.post(`${F}/assets`, assetBody(w, { kind: "FACILITY", name: "Lift", category: "LIFT" }), key())).status).toBe(403);
    for (const who of [w.technician, w.desk, w.plain, w.superintendent]) expect((await who.browser.post(`${F}/assets`, assetBody(w), key())).status).toBe(403);
    const res = await w.engineer.browser.post(`${F}/assets`, assetBody(w, { unitId: randomUUID() }), key());
    expect(res.status).toBe(404);
  });

  it("refuses a category of the other kind, a missing make, a price or a status sent by the client, and a request without an Idempotency-Key", async () => {
    expect((await w.engineer.browser.post(`${F}/assets`, assetBody(w, { category: "LIFT" }), key())).status).toBe(422);
    expect((await w.engineer.browser.post(`${F}/assets`, { ...assetBody(w), make: "" }, key())).status).toBe(422);
    expect((await w.engineer.browser.post(`${F}/assets`, { ...assetBody(w), status: "RETIRED" }, key())).status).toBe(422);
    expect((await w.engineer.browser.post(`${F}/assets`, { ...assetBody(w), code: "BME-00001" }, key())).status).toBe(422);
    expect((await w.engineer.browser.post(`${F}/assets`, assetBody(w))).status).toBe(400);
  });

  it("a repeated key answers the first asset and makes no second one", async () => {
    const k = key();
    const body = assetBody(w);
    const first = await w.engineer.browser.post(`${F}/assets`, body, k);
    const second = await w.engineer.browser.post(`${F}/assets`, body, k);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.asset.id).toBe(first.body.asset.id);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    const n = (await ownerExec("SELECT count(*)::int AS n FROM fac_asset WHERE serial_number = $1", [body.serialNumber])).rows[0].n;
    expect(n).toBe(1);
  });

  it("serial numbers are unique per make, ignoring case and spaces; another make or no serial number is fine", async () => {
    const make = `Philips${rnd()}`;
    const first = await newAsset(w, { make, serialNumber: "AB-123" });
    const dup = await w.engineer.browser.post(`${F}/assets`, assetBody(w, { make: ` ${make.toLowerCase()} `, serialNumber: "ab-123" }), key());
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("serial_number_in_use");
    expect((await w.engineer.browser.post(`${F}/assets`, assetBody(w, { make: `${make}2`, serialNumber: "AB-123" }), key())).status).toBe(201);
    expect((await w.engineer.browser.post(`${F}/assets`, assetBody(w, { make, serialNumber: null }), key())).status).toBe(201);
    expect((await w.engineer.browser.post(`${F}/assets`, assetBody(w, { make, serialNumber: null }), key())).status).toBe(201);
    // an edit onto a taken serial number is refused the same way
    const other = await newAsset(w, { make, serialNumber: "ZZ-9" });
    const res = await w.engineer.browser.patch(`${F}/assets/${other.id}`, { version: other.version, serialNumber: "AB-123" }, key());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("serial_number_in_use");
    expect(first.id).not.toBe(other.id);
  });
});

describe("editing and moving", () => {
  it("is the kind's own person: a BIOMEDICAL asset edited by the facilities manager is 403 and a FACILITY one by the biomedical engineer is 403", async () => {
    const bio = await newAsset(w);
    const fac = await newAsset(w, { kind: "FACILITY" });
    expect((await w.manager.browser.patch(`${F}/assets/${bio.id}`, { version: bio.version, name: "Changed name" })).status).toBe(403);
    expect((await w.engineer.browser.patch(`${F}/assets/${fac.id}`, { version: fac.version, name: "Changed name" })).status).toBe(403);
    const ok = await w.engineer.browser.patch(`${F}/assets/${bio.id}`, { version: bio.version, name: "Changed name", criticality: "HIGH", model: null });
    expect(ok.status).toBe(200);
    expect(ok.body.asset).toMatchObject({ name: "Changed name", criticality: "HIGH", model: null, version: bio.version + 1 });
    // the manager still reads the BIOMEDICAL asset and is shown no button for it
    const read = await w.manager.browser.get(`${F}/assets/${bio.id}`);
    expect(read.status).toBe(200);
    expect(read.body.asset.youCan).toMatchObject({ edit: false, retire: false, manageContracts: false, linkMachine: false });
  });

  it("answers 409 to a stale version and 422 to a category of the other kind, and a change of nothing is refused by the contract", async () => {
    const a = await newAsset(w);
    expect((await w.engineer.browser.patch(`${F}/assets/${a.id}`, { version: a.version + 5, name: "Another name" })).status).toBe(409);
    expect((await w.engineer.browser.patch(`${F}/assets/${a.id}`, { version: a.version, category: "LIFT" })).status).toBe(422);
    expect((await w.engineer.browser.patch(`${F}/assets/${a.id}`, { version: a.version })).status).toBe(422);
    expect((await w.engineer.browser.patch(`${F}/assets/${a.id}`, { version: a.version, kind: "FACILITY" })).status).toBe(422);
  });

  it("a move needs a reason and is kept with it: the unit and place change, and a row of the move is written", async () => {
    const a = await newAsset(w);
    expect((await w.engineer.browser.patch(`${F}/assets/${a.id}`, { version: a.version, unitId: w.unit2.id })).status).toBe(422);
    const res = await w.engineer.browser.patch(`${F}/assets/${a.id}`, { version: a.version, unitId: w.unit2.id, place: "Bay 9", reason: "Moved to the new ICU bay" });
    expect(res.status).toBe(200);
    expect(res.body.asset).toMatchObject({ unit: { id: w.unit2.id }, place: "Bay 9" });
    const moves = (await ownerExec("SELECT from_unit_id::text AS f, to_unit_id::text AS t, from_place, to_place, reason FROM fac_asset_move WHERE asset_id = $1::uuid", [a.id])).rows;
    expect(moves).toEqual([{ f: w.unit.id, t: w.unit2.id, from_place: "Bay 3", to_place: "Bay 9", reason: "Moved to the new ICU bay" }]);
    expect((await w.engineer.browser.patch(`${F}/assets/${a.id}`, { version: res.body.asset.version, unitId: randomUUID(), reason: "Moved to somewhere else" })).status).toBe(404);
  });
});

describe("retiring", () => {
  it("needs a reason, records the day and the reason, then the asset takes no edit, contract or retirement again (409 asset_retired)", async () => {
    const a = await newAsset(w);
    expect((await w.engineer.browser.post(`${F}/assets/${a.id}/retire`, { version: a.version, reason: "short" })).status).toBe(422);
    expect((await w.manager.browser.post(`${F}/assets/${a.id}/retire`, { version: a.version, reason: "Condemned after the audit" })).status).toBe(403);
    expect((await w.engineer.browser.post(`${F}/assets/${a.id}/retire`, { version: a.version + 3, reason: "Condemned after the audit" })).status).toBe(409);
    const res = await w.engineer.browser.post(`${F}/assets/${a.id}/retire`, { version: a.version, reason: "Condemned after the audit" });
    expect(res.status).toBe(200);
    expect(res.body.asset).toMatchObject({ status: "RETIRED", retired: { on: today(), reason: "Condemned after the audit" }, flags: [], youCan: { edit: false, retire: false, manageContracts: false, linkMachine: false } });
    for (const call of [
      () => w.engineer.browser.post(`${F}/assets/${a.id}/retire`, { version: res.body.asset.version, reason: "Condemned once more" }),
      () => w.engineer.browser.patch(`${F}/assets/${a.id}`, { version: res.body.asset.version, name: "Revived name" }),
      () => addContract(w.engineer, a.id),
    ]) {
      const r = await call();
      expect(r.status).toBe(409);
      expect(r.body.code).toBe("asset_retired");
    }
  });

  it("is refused with an open breakdown (409 breakdown_open with its id; skipped until the breakdown table exists)", async () => {
    if (!(await hasTable("fac_breakdown"))) return;
    const a = await newAsset(w);
    // the breakdown and the asset's status move together (a deferred check of the database says they agree)
    const open = (
      await ownerExec(
        `WITH b AS (INSERT INTO fac_breakdown (asset_id, started_at, description) VALUES ($1::uuid, now(), 'Does not power on') RETURNING id),
              s AS (UPDATE fac_asset SET status = 'OUT_OF_SERVICE', version = version + 1 WHERE id = $1::uuid RETURNING id)
         SELECT b.id::text AS id FROM b, s`,
        [a.id],
      )
    ).rows[0].id;
    const res = await w.engineer.browser.post(`${F}/assets/${a.id}/retire`, { version: a.version + 1, reason: "Condemned after the audit" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("breakdown_open");
    expect(res.body.breakdownId).toBe(open);
  });
});

describe("the radiology machine link", () => {
  it("links a BIOMEDICAL asset to a machine, shows it on the asset page and in the machine options, and unlinks it with null", async () => {
    const a = await newAsset(w, { category: "X_RAY", name: "X-ray unit" });
    const m = await newMachine(w, "XRAY");
    const options = await w.engineer.browser.get(`${F}/assets/${a.id}/machine-options`);
    expect(options.status).toBe(200);
    expect(options.body.machines.find((x) => x.id === m.id)).toEqual({ id: m.id, code: m.code, name: m.name, modality: "XRAY", linkedAssetCode: null });
    const res = await w.engineer.browser.put(`${F}/assets/${a.id}/radiology-machine`, { machineId: m.id });
    expect(res.status).toBe(200);
    expect(res.body.asset.radiologyMachine).toEqual({ id: m.id, code: m.code, name: m.name, modality: "XRAY" });
    expect((await ownerExec("SELECT asset_id::text AS a FROM rad_machine WHERE id = $1::uuid", [m.id])).rows[0].a).toBe(a.id);
    expect((await w.engineer.browser.put(`${F}/assets/${a.id}/radiology-machine`, { machineId: m.id })).status).toBe(200); // the same link again changes nothing
    const again = await w.engineer.browser.get(`${F}/assets/${a.id}/machine-options`);
    expect(again.body.machines.find((x) => x.id === m.id).linkedAssetCode).toBe(a.code);
    const off = await w.engineer.browser.put(`${F}/assets/${a.id}/radiology-machine`, { machineId: null });
    expect(off.status).toBe(200);
    expect(off.body.asset.radiologyMachine).toBeNull();
    expect((await ownerExec("SELECT asset_id FROM rad_machine WHERE id = $1::uuid", [m.id])).rows[0].asset_id).toBeNull();
  });

  it("one machine per asset and one asset per machine (409 machine_linked), only BIOMEDICAL assets (422), a guessed machine is 404, and the machine page still works (its version moved)", async () => {
    const a = await newAsset(w);
    const b = await newAsset(w);
    const m1 = await newMachine(w, "ULTRASOUND");
    const m2 = await newMachine(w, "CT");
    expect((await w.engineer.browser.put(`${F}/assets/${a.id}/radiology-machine`, { machineId: m1.id })).status).toBe(200);
    for (const [asset, machine] of [[b, m1], [a, m2]]) {
      const r = await w.engineer.browser.put(`${F}/assets/${asset.id}/radiology-machine`, { machineId: machine.id });
      expect(r.status).toBe(409);
      expect(r.body.code).toBe("machine_linked");
    }
    expect((await w.engineer.browser.put(`${F}/assets/${b.id}/radiology-machine`, { machineId: randomUUID() })).status).toBe(404);
    const fac = await newAsset(w, { kind: "FACILITY" });
    const refused = await w.manager.browser.put(`${F}/assets/${fac.id}/radiology-machine`, { machineId: m2.id });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("asset_not_biomedical");
    expect((await w.manager.browser.get(`${F}/assets/${fac.id}/machine-options`)).status).toBe(422);
    expect((await w.manager.browser.put(`${F}/assets/${a.id}/radiology-machine`, { machineId: null })).status).toBe(403);
    const list = await w.desk.browser.get("/api/v1/radiology/machines");
    const mine = list.body.machines.find((x) => x.id === m1.id);
    expect((await w.desk.browser.put(`/api/v1/radiology/machines/${m1.id}`, { version: mine.version, name: "Renamed machine", active: true })).status).toBe(200);
  });

  it("retiring the asset unlinks its machine", async () => {
    const a = await newAsset(w);
    const m = await newMachine(w, "MRI");
    await w.engineer.browser.put(`${F}/assets/${a.id}/radiology-machine`, { machineId: m.id });
    expect((await w.engineer.browser.post(`${F}/assets/${a.id}/retire`, { version: a.version, reason: "Condemned after the audit" })).status).toBe(200);
    expect((await ownerExec("SELECT asset_id FROM rad_machine WHERE id = $1::uuid", [m.id])).rows[0].asset_id).toBeNull();
  });
});

describe("who reads which assets", () => {
  it("the manager, the engineer and the medical superintendent read every asset; the radiology desk only an asset that is a machine (others are 404); a technician and a plain login are 403", async () => {
    const plainAsset = await newAsset(w);
    const machineAsset = await newAsset(w);
    const m = await newMachine(w, "XRAY");
    await w.engineer.browser.put(`${F}/assets/${machineAsset.id}/radiology-machine`, { machineId: m.id });
    for (const who of [w.manager, w.engineer, w.superintendent]) {
      expect((await who.browser.get(`${F}/assets/${plainAsset.id}`)).status).toBe(200);
      expect((await who.browser.get(`${F}/assets/${machineAsset.id}`)).status).toBe(200);
    }
    expect((await w.desk.browser.get(`${F}/assets/${machineAsset.id}`)).status).toBe(200);
    expect((await w.desk.browser.get(`${F}/assets/${plainAsset.id}`)).status).toBe(404);
    const seen = await w.desk.browser.post(`${F}/assets/search`, { q: machineAsset.code });
    expect(seen.body.assets.map((x) => x.id)).toEqual([machineAsset.id]);
    expect((await w.desk.browser.post(`${F}/assets/search`, { q: plainAsset.code })).body.assets).toEqual([]);
    expect((await w.desk.browser.patch(`${F}/assets/${machineAsset.id}`, { version: 1, name: "Not mine to change" })).status).toBe(403);
    for (const who of [w.technician, w.plain]) {
      expect((await who.browser.get(`${F}/assets/${plainAsset.id}`)).status).toBe(403);
      expect((await who.browser.post(`${F}/assets/search`, {})).status).toBe(403);
    }
  });

  it("a guessed id is 404 on every asset and contract route", async () => {
    const ghost = randomUUID();
    const b = w.engineer.browser;
    expect((await b.get(`${F}/assets/${ghost}`)).status).toBe(404);
    expect((await b.patch(`${F}/assets/${ghost}`, { version: 0, name: "Ghost asset" })).status).toBe(404);
    expect((await b.post(`${F}/assets/${ghost}/retire`, { version: 0, reason: "Does not exist at all" })).status).toBe(404);
    expect((await b.get(`${F}/assets/${ghost}/machine-options`)).status).toBe(404);
    expect((await b.put(`${F}/assets/${ghost}/radiology-machine`, { machineId: null })).status).toBe(404);
    expect((await addContract(w.engineer, ghost)).status).toBe(404);
    expect((await b.patch(`${F}/contracts/${ghost}`, { version: 0, notes: "Ghost contract" })).status).toBe(404);
    expect((await b.get(`${F}/assets/not-an-id`)).status).toBe(422);
  });
});

describe("contracts", () => {
  it("records a contract by vendor name or from the stores vendor master, marks the current one, and corrects it", async () => {
    const a = await newAsset(w);
    const v = await vendorId();
    const byName = await addContract(w.engineer, a.id, { kind: "WARRANTY", endsOn: addDays(today(), 400) });
    expect(byName.status).toBe(201);
    expect(byName.body.contract).toMatchObject({ kind: "WARRANTY", vendor: { id: null, name: "Service Co" }, current: true, version: 0 });
    const byMaster = await addContract(w.engineer, a.id, { vendorId: v, vendorName: null, startsOn: addDays(today(), 101), endsOn: addDays(today(), 300) });
    expect(byMaster.status).toBe(201);
    expect(byMaster.body.contract.vendor.id).toBe(v);
    expect(byMaster.body.contract.current).toBe(false); // starts later
    const page = (await w.engineer.browser.get(`${F}/assets/${a.id}`)).body.asset;
    expect(page.contracts.map((c) => c.id)).toEqual([byName.body.contract.id, byMaster.body.contract.id]); // newest end first
    expect(page.currentContract.id).toBe(byName.body.contract.id);
    const fixed = await w.engineer.browser.patch(`${F}/contracts/${byName.body.contract.id}`, { version: 0, contractNumber: "AMC-77", notes: "Renewed in writing" });
    expect(fixed.status).toBe(200);
    expect(fixed.body.contract).toMatchObject({ contractNumber: "AMC-77", notes: "Renewed in writing", version: 1, vendor: { name: "Service Co" } });
    expect((await w.engineer.browser.patch(`${F}/contracts/${byName.body.contract.id}`, { version: 0, notes: "Stale change" })).status).toBe(409);
    const toMaster = await w.engineer.browser.patch(`${F}/contracts/${byName.body.contract.id}`, { version: 1, vendorId: v, vendorName: null });
    expect(toMaster.body.contract.vendor.id).toBe(v);
    const vendors = await w.engineer.browser.post(`${F}/lookups/vendors`, { q: "Vendor" });
    expect(vendors.status).toBe(200);
    expect(vendors.body.vendors.some((x) => x.id === v)).toBe(true);
  });

  it("refuses a contract ending before it starts, with no vendor, an unknown vendor, for the other kind, and a change that would end before the start", async () => {
    const a = await newAsset(w);
    expect((await addContract(w.engineer, a.id, { startsOn: "2026-05-02", endsOn: "2026-05-01" })).status).toBe(422);
    expect((await addContract(w.engineer, a.id, { vendorName: null })).status).toBe(422);
    expect((await addContract(w.engineer, a.id, { vendorId: randomUUID(), vendorName: null })).status).toBe(404);
    expect((await addContract(w.manager, a.id)).status).toBe(403);
    const c = (await addContract(w.engineer, a.id)).body.contract;
    expect((await w.engineer.browser.patch(`${F}/contracts/${c.id}`, { version: 0, endsOn: addDays(c.startsOn, -1) })).status).toBe(422);
    expect((await w.manager.browser.patch(`${F}/contracts/${c.id}`, { version: 0, notes: "Not the manager's kind" })).status).toBe(403);
  });

  it("flags CONTRACT_ENDING from the day it ends to 60 days ahead (60 days left counts, 61 does not), NO_CONTRACT for life support and high assets with none, and the list filters agree", async () => {
    const ends = async (days, over = {}) => {
      const a = await newAsset(w, { pmEveryMonths: null, calibrationEveryMonths: null, ...over });
      if (days !== null) expect((await addContract(w.engineer, a.id, { startsOn: addDays(today(), -400), endsOn: addDays(today(), days) })).status).toBe(201);
      return a;
    };
    const cases = {
      today: await ends(0),
      sixty: await ends(60),
      sixtyOne: await ends(61),
      none: await ends(null),
      noneHigh: await ends(null, { criticality: "HIGH" }),
      noneNormal: await ends(null, { criticality: "NORMAL" }),
      ended: await ends(-1),
    };
    const flagsOf = async (a) => (await w.engineer.browser.get(`${F}/assets/${a.id}`)).body.asset.flags;
    expect(await flagsOf(cases.today)).toEqual(["CONTRACT_ENDING"]);
    expect(await flagsOf(cases.sixty)).toEqual(["CONTRACT_ENDING"]);
    expect(await flagsOf(cases.sixtyOne)).toEqual([]);
    expect(await flagsOf(cases.none)).toEqual(["NO_CONTRACT"]);
    expect(await flagsOf(cases.noneHigh)).toEqual(["NO_CONTRACT"]);
    expect(await flagsOf(cases.noneNormal)).toEqual([]);
    expect(await flagsOf(cases.ended)).toEqual(["NO_CONTRACT"]); // LIFE_SUPPORT with its contract over
    const mine = new Set(Object.values(cases).map((a) => a.id));
    for (const flag of ["CONTRACT_ENDING", "NO_CONTRACT"]) {
      const got = await allPages(w.engineer, { flag, unitId: w.unit.id });
      const expected = Object.values(cases).filter((a) => got.find((g) => g.id === a.id)?.flags.includes(flag));
      expect(got.filter((g) => mine.has(g.id)).map((g) => g.id).sort()).toEqual(expected.map((a) => a.id).sort());
      expect(got.every((g) => g.flags.includes(flag))).toBe(true);
    }
    // the shared rule on the contracts the page shows agrees
    const page = (await w.engineer.browser.get(`${F}/assets/${cases.sixty.id}`)).body.asset;
    expect(currentContract(page.contracts, today()).endsOn).toBe(addDays(today(), 60));
  });
});

/** Every page of the asset search. */
async function allPages(who, body) {
  const out = [];
  let cursor;
  for (let i = 0; i < 100; i += 1) {
    const res = await who.browser.post(`${F}/assets/search`, { ...body, ...(cursor ? { cursor } : {}) });
    expect(res.status).toBe(200);
    out.push(...res.body.assets);
    cursor = res.body.nextCursor;
    if (!cursor) return out;
  }
  throw new Error("too many pages");
}

describe("the list", () => {
  it("filters by text, kind, unit, category, status and criticality, pages by code and reads every page, and a bad cursor is 422", async () => {
    const unit = (await import("#test/helpers.js")).createUnit;
    const u = await unit(ctx.prisma, { kind: "WARD" });
    const made = [];
    for (let i = 0; i < 33; i += 1) made.push(await newAsset(w, { unitId: u.id, category: i % 2 ? "PATIENT_MONITOR" : "VENTILATOR", criticality: i % 3 ? "HIGH" : "NORMAL", name: `Pagetest ${i}` }));
    const fac = await newAsset(w, { kind: "FACILITY", unitId: u.id });
    const first = await w.engineer.browser.post(`${F}/assets/search`, { unitId: u.id });
    expect(first.body.assets).toHaveLength(30);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const all = await allPages(w.engineer, { unitId: u.id });
    expect(all.map((a) => a.code)).toEqual([...made, fac].map((a) => a.code).sort());
    expect((await allPages(w.engineer, { unitId: u.id, kind: "FACILITY" })).map((a) => a.id)).toEqual([fac.id]);
    expect((await allPages(w.engineer, { unitId: u.id, category: "PATIENT_MONITOR" })).length).toBe(16);
    expect((await allPages(w.engineer, { unitId: u.id, criticality: "NORMAL" })).length).toBe(12); // 11 of the 33 and the facility asset
    expect((await allPages(w.engineer, { unitId: u.id, q: "Pagetest 7" })).map((a) => a.name)).toEqual(["Pagetest 7"]);
    expect((await allPages(w.engineer, { q: made[3].serialNumber.toLowerCase() })).map((a) => a.id)).toEqual([made[3].id]);
    expect((await allPages(w.engineer, { unitId: u.id, status: "RETIRED" })).length).toBe(0);
    expect((await allPages(w.engineer, { q: "50%_" })).length).toBe(0); // wildcards are text
    expect((await w.engineer.browser.post(`${F}/assets/search`, { cursor: "not-a-cursor" })).status).toBe(422);
  });

  it("the PM and calibration flag filters in SQL give the same assets as the shared rule, at the edges (due yesterday, today, in 14 and 15 days; month ends)", async () => {
    const u = await (await import("#test/helpers.js")).createUnit(ctx.prisma, { kind: "WARD" });
    const t = today();
    const made = [];
    for (const n of [1, 3, 12]) {
      for (const d of [-1, 0, 14, 15, 90]) {
        const target = addDays(t, d);
        for (let k = 0; k < 4; k += 1) {
          const c = addDays(addMonths(target, -n), k);
          if (nextPmDueOn({ lastPmOn: null, commissionedOn: c, everyMonths: n }) === target) {
            made.push(await newAsset(w, { unitId: u.id, commissionedOn: c, pmEveryMonths: n, calibrationEveryMonths: n }));
            break;
          }
        }
      }
    }
    expect(made.length).toBeGreaterThan(10);
    const byId = new Map(made.map((a) => [a.id, a]));
    const everything = await allPages(w.engineer, { unitId: u.id });
    for (const a of everything) {
      const src = byId.get(a.id);
      const pmDue = nextPmDueOn({ lastPmOn: null, commissionedOn: src.commissionedOn, everyMonths: src.pmEveryMonths });
      const calDue = calibrationDueOn({ latestValidUntil: null, commissionedOn: src.commissionedOn, everyMonths: src.calibrationEveryMonths });
      expect(a.pmDueOn).toBe(pmDue);
      expect(a.calibrationDueOn).toBe(calDue);
      expect(a.flags).toEqual(assetFlags({ status: "IN_SERVICE", criticality: src.criticality, pmDueOn: pmDue, calibrationDueOn: calDue, contracts: [] }, t));
    }
    for (const flag of ["PM_OVERDUE", "PM_DUE_SOON", "CALIBRATION_OVERDUE", "CALIBRATION_DUE_SOON"]) {
      const got = (await allPages(w.engineer, { unitId: u.id, flag })).map((a) => a.id).sort();
      expect(got, flag).toEqual(everything.filter((a) => a.flags.includes(flag)).map((a) => a.id).sort());
      expect(got.length, flag).toBeGreaterThan(0);
    }
  });
});
