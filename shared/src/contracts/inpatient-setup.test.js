import { describe, expect, it } from "vitest";
import { bedSetupChange, bedSetupPayload, bedSetupRequest, moneySetupChange, moneySetupPayload, moneySetupRequest, setupMoneyQuery, setupWardsQuery } from "./inpatient-setup.js";
import { MAX_CASH_PAISE } from "../billing-limits.js";

const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const RLM = String.fromCharCode(0x200f);
const ok = (schema, v) => schema.safeParse(v).success;
const strictAgainst = (schema, base, keys) => {
  for (const k of keys) expect(ok(schema, { ...base, [k]: 1 }), k).toBe(false);
};
const EXTRA = ["status", "state", "pricePaise", "approverId", "active_", "createdById", "version"];

describe("bedSetupChange", () => {
  const ward = { op: "WARD_CREATE", code: " ort-2 ", name: "  Orthopaedic   Ward 2 ", kind: "WARD", departmentId: ID(1) };
  it("WARD_CREATE trims, collapses and upper-cases the code", () => {
    expect(bedSetupChange.parse(ward)).toEqual({ ...ward, code: "ORT-2", name: "Orthopaedic Ward 2" });
    expect(ok(bedSetupChange, { ...ward, kind: "ICU" })).toBe(true);
  });
  it("WARD_CREATE refuses a bad kind (HDU is not a unit kind), code, name or department", () => {
    for (const kind of ["HDU", "OPD", "ward", "", null]) expect(ok(bedSetupChange, { ...ward, kind }), String(kind)).toBe(false);
    for (const code of ["", "A", "-X1", "A B", "A_B", "É1", "a".repeat(33), `AB${RLM}`, null]) expect(ok(bedSetupChange, { ...ward, code }), String(code)).toBe(false);
    for (const name of ["", "A", "-Ward", " ", `Ward${RLM}`, "x".repeat(201), null]) expect(ok(bedSetupChange, { ...ward, name }), String(name)).toBe(false);
    expect(ok(bedSetupChange, { ...ward, departmentId: "x" })).toBe(false);
    strictAgainst(bedSetupChange, ward, EXTRA);
  });
  it("WARD_RENAME and WARD_SET_ACTIVE need the unit and its version", () => {
    const rename = { op: "WARD_RENAME", unitId: ID(2), name: "Medical Ward", baseVersion: 3 };
    expect(ok(bedSetupChange, rename)).toBe(true);
    expect(ok(bedSetupChange, { ...rename, baseVersion: -1 })).toBe(false);
    expect(ok(bedSetupChange, { ...rename, baseVersion: 1.5 })).toBe(false);
    expect(ok(bedSetupChange, { ...rename, baseVersion: 2_147_483_648 })).toBe(false);
    expect(ok(bedSetupChange, { op: "WARD_RENAME", unitId: ID(2), name: "Medical Ward" })).toBe(false);
    const act = { op: "WARD_SET_ACTIVE", unitId: ID(2), active: false, baseVersion: 0 };
    expect(ok(bedSetupChange, act)).toBe(true);
    expect(ok(bedSetupChange, { ...act, active: "false" })).toBe(false);
    expect(ok(bedSetupChange, { ...act, active: undefined })).toBe(false);
    strictAgainst(bedSetupChange, rename, EXTRA.filter((k) => k !== "version"));
    strictAgainst(bedSetupChange, act, ["code", "name"]);
  });
  it("BEDS_ADD takes 1 to 50 unique codes, upper-cased", () => {
    const add = { op: "BEDS_ADD", unitId: ID(2), bedClass: "PRIVATE", codes: ["o-201", " O-202"] };
    expect(bedSetupChange.parse(add).codes).toEqual(["O-201", "O-202"]);
    expect(ok(bedSetupChange, { ...add, codes: Array.from({ length: 50 }, (_, i) => `B${i}`) })).toBe(true);
    expect(ok(bedSetupChange, { ...add, codes: Array.from({ length: 51 }, (_, i) => `B${i}`) })).toBe(false);
    expect(ok(bedSetupChange, { ...add, codes: [] })).toBe(false);
    expect(ok(bedSetupChange, { ...add, codes: ["A1", "a1"] })).toBe(false);
    expect(ok(bedSetupChange, { ...add, codes: ["A1", ""] })).toBe(false);
    expect(ok(bedSetupChange, { ...add, codes: ["A".repeat(21)] })).toBe(false);
    expect(ok(bedSetupChange, { ...add, codes: "A1" })).toBe(false);
    expect(ok(bedSetupChange, { ...add, bedClass: "VIP" })).toBe(false);
    expect(ok(bedSetupChange, { ...add, bedClass: undefined })).toBe(false);
    strictAgainst(bedSetupChange, add, EXTRA);
  });
  it("BED_CLASS_CHANGE and BED_SET_ACTIVE need the bed and its version", () => {
    const cc = { op: "BED_CLASS_CHANGE", bedId: ID(3), bedClass: "ICU", baseVersion: 1 };
    expect(ok(bedSetupChange, cc)).toBe(true);
    expect(ok(bedSetupChange, { ...cc, bedId: "nope" })).toBe(false);
    expect(ok(bedSetupChange, { ...cc, state: "VACANT_CLEAN" })).toBe(false);
    expect(ok(bedSetupChange, { op: "BED_SET_ACTIVE", bedId: ID(3), active: true, baseVersion: 1 })).toBe(true);
    expect(ok(bedSetupChange, { op: "BED_SET_ACTIVE", bedId: ID(3), baseVersion: 1 })).toBe(false);
  });
  it("refuses an unknown or missing op", () => {
    for (const op of ["BED_DELETE", "", null, undefined, "__proto__"]) expect(ok(bedSetupChange, { op, bedId: ID(3) }), String(op)).toBe(false);
    expect(ok(bedSetupChange, null)).toBe(false);
  });
});

describe("bedSetupRequest", () => {
  const change = { op: "BED_SET_ACTIVE", bedId: ID(3), active: false, baseVersion: 1 };
  it("has an optional note (3 to 300) and exactly one change", () => {
    expect(bedSetupRequest.parse({ change }).note).toBeNull();
    expect(bedSetupRequest.parse({ note: "  Broken   frame ", change }).note).toBe("Broken frame");
    expect(ok(bedSetupRequest, { note: "ab", change })).toBe(false);
    expect(ok(bedSetupRequest, { note: "x".repeat(301), change })).toBe(false);
    expect(ok(bedSetupRequest, { note: `Broken${RLM} frame`, change })).toBe(false);
    expect(ok(bedSetupRequest, { changes: [change] })).toBe(false);
    expect(ok(bedSetupRequest, { change: [change] })).toBe(false);
    expect(ok(bedSetupRequest, {})).toBe(false);
    strictAgainst(bedSetupRequest, { change }, ["approvalId", "makerId", "payload"]);
  });
  it("the payload is the request", () => {
    expect(bedSetupPayload).toBe(bedSetupRequest);
  });
});

describe("moneySetupChange", () => {
  const cls = { op: "CLASS_UPDATE", bedClass: "ICU", name: " Intensive   Care ", serviceId: ID(4), baseVersion: 0 };
  const rule = { op: "DEPOSIT_RULE", bedClass: "ICU", minimumPaise: 5_000_000, lowBalancePaise: 1_000_000, baseVersion: 2 };
  it("CLASS_UPDATE takes a name and a service id; no price", () => {
    expect(moneySetupChange.parse(cls).name).toBe("Intensive Care");
    expect(ok(moneySetupChange, { ...cls, name: "x" })).toBe(false);
    expect(ok(moneySetupChange, { ...cls, name: "x".repeat(61) })).toBe(false);
    expect(ok(moneySetupChange, { ...cls, serviceId: "x" })).toBe(false);
    expect(ok(moneySetupChange, { ...cls, bedClass: "VIP" })).toBe(false);
    strictAgainst(moneySetupChange, cls, ["pricePaise", "active", "code", "minimumPaise"]);
  });
  it("DEPOSIT_RULE bounds: both from 0, at most the cash limit, low below minimum", () => {
    expect(ok(moneySetupChange, rule)).toBe(true);
    expect(ok(moneySetupChange, { ...rule, minimumPaise: 1, lowBalancePaise: 0 })).toBe(true);
    expect(ok(moneySetupChange, { ...rule, minimumPaise: MAX_CASH_PAISE, lowBalancePaise: MAX_CASH_PAISE - 1 })).toBe(true);
    expect(ok(moneySetupChange, { ...rule, lowBalancePaise: rule.minimumPaise })).toBe(false);
    expect(ok(moneySetupChange, { ...rule, lowBalancePaise: rule.minimumPaise + 1 })).toBe(false);
    expect(ok(moneySetupChange, { ...rule, minimumPaise: 0, lowBalancePaise: 0 })).toBe(false);
    expect(ok(moneySetupChange, { ...rule, minimumPaise: MAX_CASH_PAISE + 1 })).toBe(false);
    const hostile = [-1, 1.5, NaN, Infinity, "5000", null, undefined, 1e21, Number.MAX_SAFE_INTEGER + 2];
    for (const v of hostile) {
      expect(ok(moneySetupChange, { ...rule, minimumPaise: v }), `min ${String(v)}`).toBe(false);
      expect(ok(moneySetupChange, { ...rule, lowBalancePaise: v }), `low ${String(v)}`).toBe(false);
    }
    expect(ok(moneySetupChange, { ...rule, baseVersion: -1 })).toBe(false);
    expect(ok(moneySetupChange, { ...rule, baseVersion: undefined })).toBe(false);
    strictAgainst(moneySetupChange, rule, ["name", "serviceId", "status", "version", "rupees"]);
  });
  it("the bound message points at the low-balance line", () => {
    const r = moneySetupChange.safeParse({ ...rule, lowBalancePaise: rule.minimumPaise });
    expect(r.error.issues[0].path).toEqual(["lowBalancePaise"]);
    expect(r.error.issues[0].message).toMatch(/below the minimum/);
  });
  it("refuses an unknown op", () => {
    for (const op of ["WAIVER", "", null, undefined]) expect(ok(moneySetupChange, { op, bedClass: "ICU" })).toBe(false);
  });
});

describe("moneySetupRequest and queries", () => {
  const change = { op: "DEPOSIT_RULE", bedClass: "GENERAL", minimumPaise: 100, lowBalancePaise: 50, baseVersion: 0 };
  it("is { note, change } and strict; the payload is the request", () => {
    expect(moneySetupRequest.parse({ change }).note).toBeNull();
    expect(ok(moneySetupRequest, { change, approver: ID(1) })).toBe(false);
    expect(ok(moneySetupRequest, {})).toBe(false);
    expect(moneySetupPayload).toBe(moneySetupRequest);
  });
  it("the list queries take nothing", () => {
    expect(ok(setupWardsQuery, {})).toBe(true);
    expect(ok(setupWardsQuery, { text: "x" })).toBe(false);
    expect(ok(setupMoneyQuery, {})).toBe(true);
    expect(ok(setupMoneyQuery, { unitId: ID(1) })).toBe(false);
  });
});
