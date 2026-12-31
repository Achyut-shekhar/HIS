import { describe, expect, it } from "vitest";
import {
  OPS_BY_KIND,
  doseRuleChange,
  formularyChangeRequest,
  formularySearchRequest,
  labSetupChangeRequest,
  masterIdParams,
  radiologySetupChangeRequest,
  serviceIdParams,
  setupSearchRequest,
  vendorSearchRequest,
} from "./masters.js";

// Synthetic values only.
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const ok = (schema, v) => {
  const r = schema.safeParse(v);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const pathsOf = (schema, v) => schema.safeParse(v).error.issues.map((i) => i.path.join("."));
const RLM = String.fromCharCode(0x200f);
const NUL = String.fromCharCode(0);
const HOSTILE = [`a${NUL}b`, `a${RLM}b`, "x".repeat(2000)];

const item = { op: "ITEM_CREATE", code: "cet-10", genericId: ID(1), form: "TABLET", strength: "10 mg", doseUnit: "TABLET", brandName: null, defaultRoute: "ORAL", schedule: "NONE", inFormulary: true };
const rule = { op: "SET", genericId: ID(1), route: "ORAL", doseUnit: "MG", minSingle: "250", maxSingle: "500", maxDaily: "2000" };
const param = { code: "HB", name: "Haemoglobin", unit: "g/dL", kind: "NUMERIC", decimals: 1 };
const range = { parameterCode: "HB", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "12", high: "16" };
const labCreate = { op: "DEFINITION_CREATE", serviceId: ID(2), container: "EDTA", needsPathologist: false, parameters: [param], ranges: [range], rules: [] };
const study = { slotMinutes: 20, usesContrast: false, preparation: null, templateTechnique: "T", templateFindings: "F", templateImpression: "I" };

describe("params and searches", () => {
  it("ids are UUIDs", () => {
    ok(masterIdParams, { id: ID(1) });
    ok(serviceIdParams, { serviceId: ID(1) });
    for (const v of [{}, { id: "x" }, { id: ID(1), extra: 1 }, { id: "1; DROP" }]) bad(masterIdParams, v);
    bad(serviceIdParams, { id: ID(1) });
  });
  it("searches are strict, q is 2..60 clean characters, blank means none", () => {
    expect(ok(formularySearchRequest, {}).kind).toBe("ITEMS");
    expect(ok(formularySearchRequest, { q: "  ", kind: "GENERICS" }).q).toBeNull();
    ok(vendorSearchRequest, { q: "ab", includeInactive: true });
    ok(setupSearchRequest, { state: "NOT_SET_UP", modality: "CT" });
    for (const q of ["a", ...HOSTILE]) { bad(formularySearchRequest, { q }); bad(vendorSearchRequest, { q }); bad(setupSearchRequest, { q }); }
    bad(formularySearchRequest, { kind: "ALL" });
    bad(formularySearchRequest, { includeInactive: "yes" });
    bad(setupSearchRequest, { state: "DONE" });
    bad(setupSearchRequest, { modality: "PET" });
    bad(vendorSearchRequest, { sort: "x" });
  });
});

describe("formulary changes", () => {
  const req = (change, extra = {}) => ({ change, ...extra });
  it("accepts each op and normalises codes and terms", () => {
    expect(ok(formularyChangeRequest, req({ op: "GENERIC_CREATE", name: "Cetirizine", allergyTerms: ["  Cetirizine ", "ANTIHISTAMINE"] })).change.allergyTerms).toEqual(["cetirizine", "antihistamine"]);
    ok(formularyChangeRequest, req({ op: "GENERIC_UPDATE", genericId: ID(1), allergyTerms: [], active: false }));
    expect(ok(formularyChangeRequest, req({ op: "GENERIC_UPDATE", genericId: ID(1), allergyTerms: [], active: true, highAlert: true })).change.highAlert).toBe(true);
    expect(ok(formularyChangeRequest, req({ op: "GENERIC_UPDATE", genericId: ID(1), allergyTerms: [], active: true })).change.highAlert).toBeNull(); // an older payload: unchanged
    expect(ok(formularyChangeRequest, req({ op: "GENERIC_CREATE", name: "Heparin", allergyTerms: [] })).change.highAlert).toBe(false);
    bad(formularyChangeRequest, req({ op: "GENERIC_CREATE", name: "Heparin", allergyTerms: [], highAlert: "yes" }));
    expect(ok(formularyChangeRequest, req(item)).change.code).toBe("CET-10");
    ok(formularyChangeRequest, req({ ...item, genericId: null, newGeneric: { name: "Cetirizine", allergyTerms: ["cetirizine"] } }));
    ok(formularyChangeRequest, req({ op: "ITEM_UPDATE", itemId: ID(3), brandName: "Okacet", defaultRoute: "ORAL", schedule: "H", inFormulary: false, active: true }));
    ok(formularyChangeRequest, req({ op: "DOSE_RULES", baseVersion: 1, changes: [rule, { op: "REMOVE", genericId: ID(2), route: "IV", doseUnit: "MG" }] }, { note: "Approve" }));
    ok(formularyChangeRequest, req({ op: "DOSE_RULES", baseVersion: 1, changes: [] }, { note: "Approve as they are" }));
    expect(ok(formularyChangeRequest, req({ op: "VENDOR_CREATE", name: "Himalaya Pharma", gstin: " 05abcde1234f1z5 " })).change.gstin).toBe("05ABCDE1234F1Z5");
    expect(ok(formularyChangeRequest, req({ op: "VENDOR_CREATE", name: "Himalaya Pharma" })).change.gstin).toBeNull();
    ok(formularyChangeRequest, req({ op: "VENDOR_UPDATE", vendorId: ID(4), active: false }));
  });
  it("an item names exactly one generic", () => {
    bad(formularyChangeRequest, req({ ...item, genericId: null }));
    bad(formularyChangeRequest, req({ ...item, newGeneric: { name: "Cetirizine", allergyTerms: [] } }));
  });
  it("fixed fields cannot be sent on an update", () => {
    const upd = { op: "ITEM_UPDATE", itemId: ID(3), brandName: null, defaultRoute: "ORAL", schedule: "NONE", inFormulary: true, active: true };
    for (const k of ["code", "genericId", "form", "strength", "doseUnit"]) bad(formularyChangeRequest, req({ ...upd, [k]: "ORAL" }));
    bad(formularyChangeRequest, req({ op: "GENERIC_UPDATE", genericId: ID(1), allergyTerms: [], active: true, name: "New" }));
    bad(formularyChangeRequest, req({ op: "VENDOR_UPDATE", vendorId: ID(4), active: true, name: "New" }));
    bad(formularyChangeRequest, req({ op: "VENDOR_UPDATE", vendorId: ID(4), active: true, gstin: "05ABCDE1234F1Z5" }));
  });
  it("refuses hostile and malformed values", () => {
    for (const code of ["a", "-AB", "AB CD", "A".repeat(21), NUL, "A_B"]) bad(formularyChangeRequest, req({ ...item, code }));
    for (const v of HOSTILE) {
      bad(formularyChangeRequest, req({ op: "GENERIC_CREATE", name: v, allergyTerms: [] }));
      bad(formularyChangeRequest, req({ op: "GENERIC_CREATE", name: "Cetirizine", allergyTerms: [v] }));
      bad(formularyChangeRequest, req({ ...item, brandName: v }));
      bad(formularyChangeRequest, req({ ...item, strength: v }));
      bad(formularyChangeRequest, req({ op: "VENDOR_CREATE", name: v }));
      bad(formularyChangeRequest, req(item, { note: v }));
    }
    for (const g of ["05ABCDE1234F1Z", "05ABCDE1234F0Z5", "x"]) bad(formularyChangeRequest, req({ op: "VENDOR_CREATE", name: "Vendor", gstin: g }));
    bad(formularyChangeRequest, req({ ...item, form: "PILL" }));
    bad(formularyChangeRequest, req({ ...item, schedule: "H2" }));
    bad(formularyChangeRequest, req({ ...item, inFormulary: "true" }));
    bad(formularyChangeRequest, req({ ...item, price: 10 }));
    bad(formularyChangeRequest, req({ ...item, status: "APPROVED" }));
    bad(formularyChangeRequest, { change: item, approver: ID(1) });
    bad(formularyChangeRequest, req({ op: "OTHER" }));
    bad(formularyChangeRequest, {});
    bad(formularyChangeRequest, null);
  });
  it("allergy terms: at least 4 letters, no repeats, at most 20", () => {
    bad(formularyChangeRequest, req({ op: "GENERIC_CREATE", name: "Cetirizine", allergyTerms: ["abc"] }));
    bad(formularyChangeRequest, req({ op: "GENERIC_CREATE", name: "Cetirizine", allergyTerms: ["cetirizine", "Cetirizine"] }));
    bad(formularyChangeRequest, req({ op: "GENERIC_CREATE", name: "Cetirizine", allergyTerms: Array.from({ length: 21 }, (_, i) => `term${i}x`) }));
    ok(formularyChangeRequest, req({ op: "GENERIC_CREATE", name: "Cetirizine", allergyTerms: Array.from({ length: 20 }, (_, i) => `term${i}x`) }));
  });
  it("dose rule changes: bounds, repeats, base version and size", () => {
    const dr = (changes, baseVersion = 1) => req({ op: "DOSE_RULES", baseVersion, changes });
    for (const o of [{ minSingle: "0" }, { minSingle: "501" }, { maxDaily: "499" }, { maxSingle: "1.0001" }, { maxSingle: "-5" }, { maxSingle: 500 }, { maxSingle: "1e3" }]) bad(formularyChangeRequest, dr([{ ...rule, ...o }]));
    expect(pathsOf(formularyChangeRequest, dr([rule, { ...rule, minSingle: "9" }, { ...rule, route: "IV", minSingle: "0" }]))).toContain("change.changes");
    expect(pathsOf(formularyChangeRequest, dr([{ ...rule, minSingle: "0" }]))).toContain("change.changes.0.minSingle");
    ok(formularyChangeRequest, dr([rule, { ...rule, route: "IV" }]));
    for (const v of [0, -1, 1.5, "1", null, 2_147_483_648]) bad(formularyChangeRequest, dr([], v));
    const many = (n) => Array.from({ length: n }, (_, i) => ({ op: "REMOVE", genericId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, route: "ORAL", doseUnit: "MG" }));
    ok(formularyChangeRequest, dr(many(100)));
    bad(formularyChangeRequest, dr(many(101)));
    bad(doseRuleChange, { op: "REMOVE", genericId: ID(1), route: "ORAL", doseUnit: "MG", minSingle: "1" });
    bad(doseRuleChange, { op: "SET", genericId: ID(1), route: "ORAL", doseUnit: "MG" });
  });
});

describe("lab setup changes", () => {
  const req = (change, extra = {}) => ({ change, ...extra });
  it("accepts a definition, an update and a range set", () => {
    const d = ok(labSetupChangeRequest, req({ ...labCreate, parameters: [{ ...param, code: " hb " }], ranges: [{ ...range, parameterCode: "hb", low: " 12 " }] }));
    expect(d.change.parameters[0].code).toBe("HB");
    expect(d.change.ranges[0].low).toBe("12");
    ok(labSetupChangeRequest, req({ ...labCreate, parameters: [{ code: "STAIN", name: "Stain", unit: null, kind: "TEXT", decimals: 0 }], ranges: [], rules: [] }));
    ok(labSetupChangeRequest, req({ op: "DEFINITION_UPDATE", definitionId: ID(3), needsPathologist: true }));
    expect(ok(labSetupChangeRequest, req({ op: "RANGE_SET", definitionId: ID(3), baseVersion: 1, ranges: [{ ...range, low: "", high: "9" }], rules: [{ parameterCode: "HB", criticalLow: "5" }] })).change.ranges[0].low).toBeNull();
  });
  it("overlap, order, critical and delta rules are refused with their field paths", () => {
    const rs = (ranges, rules = []) => req({ op: "RANGE_SET", definitionId: ID(3), baseVersion: 1, ranges, rules });
    expect(pathsOf(labSetupChangeRequest, rs([range, { ...range, ageMinDays: 100 }]))).toEqual(["change.ranges.1.ageMinDays"]);
    expect(pathsOf(labSetupChangeRequest, rs([{ ...range, low: "20" }]))).toEqual(["change.ranges.0.high"]);
    expect(pathsOf(labSetupChangeRequest, rs([range], [{ parameterCode: "HB", criticalLow: "13" }]))).toEqual(["change.rules.0.criticalLow"]);
    expect(pathsOf(labSetupChangeRequest, rs([range], [{ parameterCode: "HB", criticalHigh: "15" }]))).toEqual(["change.rules.0.criticalHigh"]);
    expect(pathsOf(labSetupChangeRequest, rs([range], [{ parameterCode: "HB", deltaKind: "PERCENT" }]))).toEqual(["change.rules.0.deltaKind"]);
    bad(labSetupChangeRequest, rs([{ ...range, low: "1e3" }]));
    bad(labSetupChangeRequest, rs([{ ...range, low: 5 }]));
    bad(labSetupChangeRequest, rs([{ ...range, ageMinDays: -1 }]));
    bad(labSetupChangeRequest, rs([{ ...range, sex: "OTHER" }]));
    bad(labSetupChangeRequest, rs([{ ...range, ageMaxDays: 0 }]));
    bad(labSetupChangeRequest, rs(Array.from({ length: 201 }, () => range)));
  });
  it("definition checks parameters against the ranges", () => {
    bad(labSetupChangeRequest, req({ ...labCreate, ranges: [{ ...range, parameterCode: "NA" }] }));
    bad(labSetupChangeRequest, req({ ...labCreate, parameters: [param, param] }));
    bad(labSetupChangeRequest, req({ ...labCreate, parameters: [] }));
    bad(labSetupChangeRequest, req({ ...labCreate, parameters: [{ ...param, kind: "TEXT", decimals: 0 }] })); // ranges on a text parameter
    bad(labSetupChangeRequest, req({ ...labCreate, parameters: [{ ...param, kind: "TEXT", decimals: 1 }], ranges: [] }));
    bad(labSetupChangeRequest, req({ ...labCreate, parameters: Array.from({ length: 41 }, (_, i) => ({ ...param, code: `P${i}` })), ranges: [] }));
    for (const p of [{ code: "1HB" }, { code: "h-b" }, { decimals: 5 }, { decimals: -1 }, { decimals: 1.5 }, { kind: "BOOL" }, { name: "x" }, { unit: NUL }]) bad(labSetupChangeRequest, req({ ...labCreate, parameters: [{ ...param, ...p }] }));
    for (const v of HOSTILE) bad(labSetupChangeRequest, req({ ...labCreate, parameters: [{ ...param, name: v }] }));
  });
  it("fixed and server-decided fields cannot be sent", () => {
    bad(labSetupChangeRequest, req({ op: "DEFINITION_UPDATE", definitionId: ID(3), needsPathologist: true, container: "EDTA" }));
    bad(labSetupChangeRequest, req({ op: "DEFINITION_UPDATE", definitionId: ID(3), needsPathologist: "yes" }));
    bad(labSetupChangeRequest, req({ op: "RANGE_SET", definitionId: ID(3), baseVersion: 1, ranges: [], rules: [], status: "APPROVED" }));
    bad(labSetupChangeRequest, req({ op: "RANGE_SET", definitionId: ID(3), baseVersion: 0, ranges: [], rules: [] }));
    bad(labSetupChangeRequest, req({ op: "RANGE_SET", definitionId: ID(3), ranges: [], rules: [] }));
    bad(labSetupChangeRequest, req({ ...labCreate, serviceId: "x" }));
    bad(labSetupChangeRequest, req({ ...labCreate, container: "TUBE" }));
    bad(labSetupChangeRequest, req({ ...labCreate, version: 1 }));
    bad(labSetupChangeRequest, req({ ...labCreate }, { requestId: ID(1) }));
  });
});

describe("radiology setup changes", () => {
  const req = (change, extra = {}) => ({ change, ...extra });
  it("accepts a definition and a version; template line breaks stay", () => {
    ok(radiologySetupChangeRequest, req({ op: "DEFINITION_CREATE", serviceId: ID(2), modality: "CT", ...study }));
    const v = ok(radiologySetupChangeRequest, req({ op: "VERSION", definitionId: ID(3), baseVersion: 2, ...study, preparation: " Fast 4 hours ", templateFindings: "Line 1\r\nLine 2" }));
    expect(v.change.templateFindings).toBe("Line 1\nLine 2");
    expect(v.change.preparation).toBe("Fast 4 hours");
    ok(radiologySetupChangeRequest, req({ op: "VERSION", definitionId: ID(3), baseVersion: 1, ...study, templateFindings: "" }));
  });
  it("modality is not part of a version; slot bounds; hostile text", () => {
    const base = { op: "VERSION", definitionId: ID(3), baseVersion: 1, ...study };
    bad(radiologySetupChangeRequest, req({ ...base, modality: "CT" }));
    for (const s of [4, 241, 20.5, "20", null]) bad(radiologySetupChangeRequest, req({ ...base, slotMinutes: s }));
    ok(radiologySetupChangeRequest, req({ ...base, slotMinutes: 5 }));
    ok(radiologySetupChangeRequest, req({ ...base, slotMinutes: 240 }));
    for (const v of [`a${NUL}b`, `a${RLM}b`]) for (const k of ["templateTechnique", "templateFindings", "templateImpression", "preparation"]) bad(radiologySetupChangeRequest, req({ ...base, [k]: v }));
    bad(radiologySetupChangeRequest, req({ ...base, templateTechnique: "x".repeat(1001) }));
    bad(radiologySetupChangeRequest, req({ ...base, templateFindings: "x".repeat(8001) }));
    bad(radiologySetupChangeRequest, req({ ...base, templateImpression: "x".repeat(2001) }));
    bad(radiologySetupChangeRequest, req({ ...base, preparation: "x".repeat(501) }));
    bad(radiologySetupChangeRequest, req({ ...base, usesContrast: "no" }));
    bad(radiologySetupChangeRequest, req({ op: "DEFINITION_CREATE", serviceId: ID(2), modality: "PET", ...study }));
    bad(radiologySetupChangeRequest, req({ op: "DEFINITION_CREATE", serviceId: ID(2), ...study }));
    bad(radiologySetupChangeRequest, req({ ...base, baseVersion: 0 }));
    bad(radiologySetupChangeRequest, req({ ...base, price: 1 }));
  });
});

describe("consumables and implants (slice 22)", () => {
  const create = { op: "STOCK_ITEM_CREATE", code: "imp-01", kind: "IMPLANT", name: "Titanium plate", unitWord: "piece" };
  it("parses a create and an update, and refuses a drug kind, a generic, a bad unit word and a short name", () => {
    expect(ok(formularyChangeRequest, { note: null, change: create }).change).toMatchObject({ kind: "IMPLANT", code: "IMP-01" });
    ok(formularyChangeRequest, { note: null, change: { op: "STOCK_ITEM_UPDATE", itemId: ID(1), name: "Titanium plate", active: false } });
    for (const change of [{ ...create, kind: "DRUG" }, { ...create, genericId: ID(1) }, { ...create, unitWord: "9" }, { ...create, name: "ab" }, { ...create, name: `a${NUL}bc` }]) bad(formularyChangeRequest, { note: null, change });
  });
});

describe("kinds", () => {
  it("lists the ops of each kind", () => {
    expect(OPS_BY_KIND["pharmacy.formulary_change"]).toHaveLength(9);
    expect(OPS_BY_KIND["lab.test_setup_change"]).toEqual(["DEFINITION_CREATE", "DEFINITION_UPDATE", "RANGE_SET"]);
    expect(OPS_BY_KIND["radiology.study_setup_change"]).toEqual(["DEFINITION_CREATE", "VERSION"]);
  });
});

describe("essential medicines (slice 29)", () => {
  it("a generic create defaults essential to false; an update leaves it unchanged when absent (a proposal already waiting still validates)", () => {
    expect(ok(formularyChangeRequest, { note: null, change: { op: "GENERIC_CREATE", name: "Cetirizine", allergyTerms: [] } }).change.essential).toBe(false);
    expect(ok(formularyChangeRequest, { note: null, change: { op: "GENERIC_CREATE", name: "Cetirizine", allergyTerms: [], essential: true } }).change.essential).toBe(true);
    const update = { op: "GENERIC_UPDATE", genericId: ID(1), allergyTerms: [], active: true };
    expect(ok(formularyChangeRequest, { note: null, change: update }).change.essential).toBeNull();
    expect(ok(formularyChangeRequest, { note: null, change: { ...update, essential: false } }).change.essential).toBe(false);
  });
  it("refuses a non-boolean essential", () => {
    for (const essential of ["yes", 1, [], {}]) {
      bad(formularyChangeRequest, { note: null, change: { op: "GENERIC_CREATE", name: "Cetirizine", allergyTerms: [], essential } });
      bad(formularyChangeRequest, { note: null, change: { op: "GENERIC_UPDATE", genericId: ID(1), allergyTerms: [], active: true, essential } });
    }
  });
});
