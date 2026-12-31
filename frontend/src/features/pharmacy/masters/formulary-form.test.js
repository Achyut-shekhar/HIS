import { describe, expect, it } from "vitest";
import { formularyChangeRequest } from "@his/shared/contracts/masters";
import { doseChanges, genericCreate, genericUpdate, itemCreate, itemUpdate, newRuleRow, parseTerms, ruleRow, vendorCreate, vendorUpdate } from "./formulary-form.js";
import { generic, GENERIC_ID, item, rule, vendor } from "../../../shared/masters/test-fixtures.js";

const accepted = (change) => formularyChangeRequest.safeParse({ note: null, change });

describe("parseTerms", () => {
  it("lower-cases, trims, splits on commas and new lines and keeps each once", () => {
    expect(parseTerms("Penicillin,  Amoxicillin \n penicillin, ")).toEqual(["penicillin", "amoxicillin"]);
    expect(parseTerms("")).toEqual([]);
  });
});

describe("the changes the forms build are accepted by the shared contract", () => {
  const f = { mode: "existing", generic: { id: GENERIC_ID, name: "Zq" }, newName: "", terms: "", code: "zq-new1", form: "TABLET", strength: "10 mg", doseUnit: "MG", brandName: "", defaultRoute: "ORAL", schedule: "NONE", inFormulary: true };
  it("a medicine of an existing generic, and one with a new generic (exactly one of the two)", () => {
    const a = itemCreate(f);
    expect(a).toMatchObject({ genericId: GENERIC_ID, newGeneric: null, brandName: null });
    expect(accepted(a).success).toBe(true);
    const b = itemCreate({ ...f, mode: "new", generic: null, newName: "Zq cetirizine", terms: "cetirizine" });
    expect(b).toMatchObject({ genericId: null, newGeneric: { name: "Zq cetirizine", allergyTerms: ["cetirizine"] } });
    expect(accepted(b).success).toBe(true);
    expect(accepted(itemCreate({ ...f, generic: null })).success).toBe(false); // neither chosen
  });
  it("generic, item and vendor creates and updates", () => {
    expect(accepted(genericCreate({ name: "Zq x", terms: "penicillin" })).success).toBe(true);
    expect(accepted(genericUpdate(generic(), { terms: "paracetamol", active: true })).success).toBe(true);
    expect(accepted(itemUpdate(item(), { brandName: "", defaultRoute: "ORAL", schedule: "H", inFormulary: true, active: true })).success).toBe(true);
    expect(accepted(vendorCreate({ name: "Zq Vendor", gstin: " 05abcde1234f1z5 " })).success).toBe(true);
    expect(vendorCreate({ name: "Zq Vendor", gstin: "" }).gstin).toBeNull();
    expect(accepted(vendorUpdate(vendor(), false)).success).toBe(true);
  });
  it("a changed item carries nothing fixed (no code, generic, form, strength or dose unit)", () => {
    expect(Object.keys(itemUpdate(item(), { brandName: "x", defaultRoute: "ORAL", schedule: "NONE", inFormulary: true, active: true })).sort()).toEqual(["active", "brandName", "defaultRoute", "inFormulary", "itemId", "op", "schedule"]);
  });
});

describe("doseChanges: only what differs from the current set", () => {
  const current = [rule(), rule({ route: "IV" })];
  const rows = () => current.map(ruleRow);
  it("sends nothing for an untouched set (approve as they are)", () => {
    expect(doseChanges(current, rows())).toEqual([]);
  });
  it("sets an edited rule, removes a removed one, adds a new one", () => {
    const [a, b] = rows();
    const added = { ...newRuleRow({ id: "00000000-0000-4000-8000-0000000000aa", name: "Zq new" }), minSingle: "1", maxSingle: "2", maxDaily: "3" };
    expect(doseChanges(current, [{ ...a, maxDaily: "3000" }, { ...b, removed: true }, added])).toEqual([
      { op: "SET", genericId: GENERIC_ID, route: "ORAL", doseUnit: "MG", minSingle: "250", maxSingle: "1000", maxDaily: "3000" },
      { op: "REMOVE", genericId: GENERIC_ID, route: "IV", doseUnit: "MG" },
      { op: "SET", genericId: "00000000-0000-4000-8000-0000000000aa", route: "ORAL", doseUnit: "MG", minSingle: "1", maxSingle: "2", maxDaily: "3" },
    ]);
    expect(accepted({ op: "DOSE_RULES", baseVersion: 1, changes: doseChanges(current, [{ ...a, maxDaily: "3000" }, { ...b, removed: true }, added]) }).success).toBe(true);
  });
  it("a new row that is then removed sends nothing", () => {
    const added = { ...newRuleRow({ id: GENERIC_ID, name: "Zq" }), route: "SC", removed: true };
    expect(doseChanges(current, [...rows(), added])).toEqual([]);
  });
});

describe("the high-alert setting (slice 20)", () => {
  it("a new generic sends it only when turned on", () => {
    expect(genericCreate({ name: "Zq x", terms: "penicillin", highAlert: false })).not.toHaveProperty("highAlert");
    expect(genericCreate({ name: "Zq x", terms: "penicillin", highAlert: true })).toMatchObject({ highAlert: true });
    const f = { mode: "new", generic: null, newName: "Zq y", terms: "cetirizine", highAlert: true, code: "zq-y1", form: "TABLET", strength: "10 mg", doseUnit: "MG", brandName: "", defaultRoute: "ORAL", schedule: "NONE", inFormulary: true };
    expect(itemCreate(f).newGeneric).toEqual({ name: "Zq y", allergyTerms: ["cetirizine"], highAlert: true });
    expect(itemCreate({ ...f, highAlert: false }).newGeneric).not.toHaveProperty("highAlert");
  });
  it("a generic change sends it only when it changes", () => {
    const base = { terms: "paracetamol", active: true };
    expect(genericUpdate(generic(), { ...base, highAlert: false })).not.toHaveProperty("highAlert");
    expect(genericUpdate(generic(), { ...base, highAlert: true })).toMatchObject({ highAlert: true });
    expect(genericUpdate(generic({ highAlert: true }), { ...base, highAlert: false })).toMatchObject({ highAlert: false });
    expect(genericUpdate(generic({ highAlert: true }), { ...base, highAlert: true })).not.toHaveProperty("highAlert");
  });
});

describe("the essential setting (slice 29)", () => {
  it("a new generic sends it only when turned on", () => {
    expect(genericCreate({ name: "Zq x", terms: "penicillin", essential: false })).not.toHaveProperty("essential");
    expect(genericCreate({ name: "Zq x", terms: "penicillin" })).not.toHaveProperty("essential");
    expect(genericCreate({ name: "Zq x", terms: "penicillin", essential: true })).toMatchObject({ essential: true });
  });
  it("a new generic inside a new medicine never carries it (the contract has generic changes only)", () => {
    const f = { mode: "new", generic: null, newName: "Zq y", terms: "cetirizine", essential: true, code: "zq-y1", form: "TABLET", strength: "10 mg", doseUnit: "MG", brandName: "", defaultRoute: "ORAL", schedule: "NONE", inFormulary: true };
    expect(itemCreate(f).newGeneric).not.toHaveProperty("essential");
  });
  it("a generic change sends it only when it changes", () => {
    const base = { terms: "paracetamol", active: true };
    expect(genericUpdate(generic(), { ...base, essential: false })).not.toHaveProperty("essential");
    expect(genericUpdate(generic(), { ...base, essential: true })).toMatchObject({ essential: true });
    expect(genericUpdate(generic({ essential: true }), { ...base, essential: false })).toMatchObject({ essential: false });
    expect(genericUpdate(generic({ essential: true }), { ...base, essential: true })).not.toHaveProperty("essential");
  });
});
