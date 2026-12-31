import { describe, expect, it } from "vitest";
import {
  ATTACH_OPERATIONS,
  INCLUSION_KINDS,
  PACKAGE_ATTACH_REFUSALS,
  PACKAGE_ATTACH_REFUSAL_TEXT,
  PAYER_CHANGE_REFUSALS,
  PAYER_CHANGE_REFUSAL_TEXT,
  allocateCoverage,
  attachRefusal,
  limitUsage,
  limitUsageText,
  packageCodeValid,
  packageNetChargesPaise,
  packagePriceOn,
  packageStateKey,
  payerChangeRefusal,
  pricesOverlap,
  versionInForce,
} from "./package-rules.js";

describe("package codes", () => {
  it("accepts 2 to 24 upper-case characters starting with a letter", () => {
    for (const ok of ["AB", "LAP-CHOLE", "A1_B-2", "A".repeat(24)]) expect(packageCodeValid(ok), ok).toBe(true);
    for (const bad of ["A", "a1", "1AB", "A".repeat(25), "AB C", "AB\n", "", "A\u0130", null, undefined, 5]) expect(packageCodeValid(bad), String(bad)).toBe(false);
  });
});

describe("inclusion order", () => {
  it("is service, bed days, medicines, category", () => expect(INCLUSION_KINDS).toEqual(["SERVICE", "BED_DAYS", "MEDICINES", "CATEGORY"]));
});

describe("refusals", () => {
  const base = { status: "IN_WARD", chargesPosted: false, billExists: false, samePayer: false, payerActive: true };
  it("payer change: window and order of reasons", () => {
    expect(payerChangeRefusal(base)).toBeNull();
    expect(payerChangeRefusal({ ...base, status: "ADMITTED" })).toBeNull();
    expect(payerChangeRefusal({ ...base, status: "ENDED" })).toBe("NOT_IN_WARD");
    expect(payerChangeRefusal({ ...base, chargesPosted: true })).toBe("CHARGES_POSTED");
    expect(payerChangeRefusal({ ...base, chargesPosted: true, billExists: true })).toBe("CHARGES_POSTED");
    expect(payerChangeRefusal({ ...base, billExists: true })).toBe("BILL_EXISTS");
    expect(payerChangeRefusal({ ...base, samePayer: true })).toBe("SAME_PAYER");
    expect(payerChangeRefusal({ ...base, payerActive: false })).toBe("PAYER_NOT_ACTIVE");
    expect(payerChangeRefusal({ ...base, packageAttached: true })).toBe("PACKAGE_ATTACHED");
    expect(payerChangeRefusal({ ...base, packageAttached: true, chargesPosted: true })).toBe("CHARGES_POSTED");
    for (const r of PAYER_CHANGE_REFUSALS) expect(PAYER_CHANGE_REFUSAL_TEXT[r].length).toBeGreaterThan(5);
  });
  const a = { operation: "ATTACH", stayEnded: false, gatePassIssued: false, hasPendingOrActive: false };
  it("attach and remove", () => {
    expect(attachRefusal(a)).toBeNull();
    expect(attachRefusal({ ...a, stayEnded: true })).toBe("STAY_ENDED");
    expect(attachRefusal({ ...a, gatePassIssued: true })).toBe("GATE_PASS_ISSUED");
    expect(attachRefusal({ ...a, hasPendingOrActive: true })).toBe("ALREADY_ATTACHED");
    expect(attachRefusal({ ...a, packageActive: false })).toBe("PACKAGE_NOT_ACTIVE");
    expect(attachRefusal({ ...a, versionInForce: false })).toBe("VERSION_NOT_IN_FORCE");
    expect(attachRefusal({ ...a, operation: "REMOVE" })).toBe("NOTHING_ATTACHED");
    expect(attachRefusal({ ...a, operation: "REMOVE", hasPendingOrActive: true })).toBeNull();
    expect(attachRefusal({ ...a, operation: "REMOVE", hasPendingOrActive: true, gatePassIssued: true })).toBe("GATE_PASS_ISSUED");
    for (const r of PACKAGE_ATTACH_REFUSALS) expect(PACKAGE_ATTACH_REFUSAL_TEXT[r].length).toBeGreaterThan(5);
    expect(ATTACH_OPERATIONS).toEqual(["ATTACH", "REMOVE"]);
  });
});

describe("prices and versions", () => {
  const prices = [
    { priceListId: "L1", pricePaise: 100, validFrom: "2026-01-01", validTo: "2026-06-30" },
    { priceListId: "L1", pricePaise: 120, validFrom: "2026-07-01", validTo: null },
  ];
  it("finds the price in force, with no fallback to another list", () => {
    expect(packagePriceOn(prices, "L1", "2026-06-30").pricePaise).toBe(100);
    expect(packagePriceOn(prices, "L1", "2026-07-01").pricePaise).toBe(120);
    expect(packagePriceOn(prices, "L1", "2025-12-31")).toBeNull();
    expect(packagePriceOn(prices, "L2", "2026-07-01")).toBeNull();
    expect(() => packagePriceOn(prices, "L1", "2026-02-30")).toThrow(RangeError);
  });
  it("overlap is inclusive of the end day and per list", () => {
    const a = { priceListId: "L1", validFrom: "2026-01-01", validTo: "2026-01-31" };
    expect(pricesOverlap(a, { priceListId: "L1", validFrom: "2026-01-31", validTo: null })).toBe(true);
    expect(pricesOverlap(a, { priceListId: "L1", validFrom: "2026-02-01", validTo: null })).toBe(false);
    expect(pricesOverlap(a, { priceListId: "L2", validFrom: "2026-01-15", validTo: null })).toBe(false);
    expect(pricesOverlap({ ...a, validTo: null }, { priceListId: "L1", validFrom: "2030-01-01", validTo: null })).toBe(true);
  });
  it("the version in force is the latest started", () => {
    const v = [{ versionNo: 1, validFrom: "2026-01-01" }, { versionNo: 2, validFrom: "2026-09-01" }];
    expect(versionInForce(v, "2026-08-31").versionNo).toBe(1);
    expect(versionInForce(v, "2026-09-01").versionNo).toBe(2);
    expect(versionInForce(v, "2025-12-31")).toBeNull();
  });
});

describe("limits used", () => {
  it("counts used against the limit, at 0 and at the limit", () => {
    expect(limitUsage("SERVICE", 0, 5)).toEqual({ unit: "QUANTITY", used: 0, limit: 5, remaining: 5, exhausted: false });
    expect(limitUsage("BED_DAYS", 3, 3)).toMatchObject({ unit: "DAYS", remaining: 0, exhausted: true });
    expect(limitUsage("MEDICINES", 5, 3)).toMatchObject({ remaining: 0, exhausted: true });
    expect(limitUsage("CATEGORY", 10, null)).toMatchObject({ limit: null, remaining: null, exhausted: false });
    expect(limitUsage("CATEGORY", 0, 0).exhausted).toBe(true);
  });
  it("refuses hostile values", () => {
    expect(() => limitUsage("NOPE", 0, 1)).toThrow(RangeError);
    expect(() => limitUsage("SERVICE", -1, 1)).toThrow(RangeError);
    expect(() => limitUsage("SERVICE", 1.5, 1)).toThrow(RangeError);
    expect(() => limitUsage("SERVICE", 0, -1)).toThrow(RangeError);
    expect(() => limitUsage("SERVICE", 0, undefined)).toThrow(RangeError);
  });
  it("words", () => {
    const f = (n) => `Rs ${n}`;
    expect(limitUsageText("SERVICE", 2, 5, f)).toBe("2 of 5");
    expect(limitUsageText("BED_DAYS", 2, 4, f)).toBe("2 of 4 days");
    expect(limitUsageText("MEDICINES", 10, 20, f)).toBe("Rs 10 of Rs 20");
    expect(limitUsageText("CATEGORY", 10, null, f)).toBe("Rs 10 used, no limit");
  });
});

describe("the bill with a package", () => {
  it("net = package + charges - reversals - credits - covered, exact", () => {
    expect(packageNetChargesPaise({ packagePricePaise: 5_000_000, chargesPaise: 6_000_001, reversalsPaise: 100, creditsPaise: 1, coveredPaise: 5_999_900 })).toBe(5_000_000);
    expect(packageNetChargesPaise({ chargesPaise: 0 })).toBe(0);
    expect(packageNetChargesPaise({ chargesPaise: 100, coveredPaise: 100 })).toBe(0);
  });
  it("refuses covering more than the net charges and hostile amounts", () => {
    expect(() => packageNetChargesPaise({ chargesPaise: 100, coveredPaise: 101 })).toThrow(RangeError);
    expect(() => packageNetChargesPaise({ chargesPaise: 100, reversalsPaise: 50, coveredPaise: 51 })).toThrow(RangeError);
    expect(() => packageNetChargesPaise({ chargesPaise: -1 })).toThrow(RangeError);
    expect(() => packageNetChargesPaise({ chargesPaise: 1.5 })).toThrow(RangeError);
    expect(() => packageNetChargesPaise({ chargesPaise: Number.NaN })).toThrow(RangeError);
  });
  it("the package state key changes with the attached version", () => {
    expect(packageStateKey(null)).toBe("none");
    expect(packageStateKey({ admissionPackageId: "a", packageVersionId: "v1" })).not.toBe(packageStateKey({ admissionPackageId: "a", packageVersionId: "v2" }));
  });
});

describe("reference coverage", () => {
  const ch = (id, over) => ({ id, serviceDate: "2026-03-01", createdAt: `2026-03-01T10:00:0${id.slice(-1)}Z`, serviceCode: "X", category: "OTHER", isBedDay: false, bedClass: null, isMedicine: false, quantity: 1, netPaise: 100, ...over });
  it("a service inclusion covers whole charges up to its quantity", () => {
    const r = allocateCoverage([ch("c1", { serviceCode: "LAB1" }), ch("c2", { serviceCode: "LAB1" }), ch("c3", { serviceCode: "LAB1" })], [{ id: "i1", kind: "SERVICE", serviceCode: "LAB1", limit: 2 }], "PRIVATE");
    expect(r.covered).toEqual({ c1: 100, c2: 100 });
    expect(r.used.i1).toBe(2);
    expect(r.coveredPaise).toBe(200);
  });
  it("bed days: the package class or lower, N days, day N+1 billed", () => {
    const days = ["c1", "c2", "c3"].map((id, k) => ch(id, { isBedDay: true, bedClass: "SEMI_PRIVATE", serviceDate: `2026-03-0${k + 1}`, createdAt: "2026-03-01T10:00:00Z" }));
    const r = allocateCoverage([...days, ch("c4", { isBedDay: true, bedClass: "PRIVATE", serviceDate: "2026-03-01" })], [{ id: "b", kind: "BED_DAYS", limit: 2 }], "SEMI_PRIVATE");
    expect(Object.keys(r.covered).sort()).toEqual(["c1", "c2"]);
    expect(r.used.b).toBe(2);
  });
  it("an amount cap covers part of the charge that crosses it, then nothing", () => {
    const r = allocateCoverage([ch("c1", { isMedicine: true, netPaise: 700 }), ch("c2", { isMedicine: true, netPaise: 700 }), ch("c3", { isMedicine: true, netPaise: 5 })], [{ id: "m", kind: "MEDICINES", limit: 1000 }], "GENERAL");
    expect(r.covered).toEqual({ c1: 700, c2: 300 });
    expect(r.coveredPaise).toBe(1000);
  });
  it("a fully reversed charge uses nothing and frees room", () => {
    const r = allocateCoverage([ch("c1", { serviceCode: "S", netPaise: 0 }), ch("c2", { serviceCode: "S" })], [{ id: "i", kind: "SERVICE", serviceCode: "S", limit: 1 }], "GENERAL");
    expect(r.covered).toEqual({ c2: 100 });
  });
  it("a full inclusion lets the charge fall to the next matching kind, and no limit covers everything", () => {
    const r = allocateCoverage(
      [ch("c1", { isMedicine: true, category: "PROCEDURE", netPaise: 50 }), ch("c2", { isMedicine: true, category: "PROCEDURE", netPaise: 60 })],
      [{ id: "m", kind: "MEDICINES", limit: 50 }, { id: "p", kind: "CATEGORY", category: "PROCEDURE", limit: null }],
      "GENERAL",
    );
    expect(r.covered).toEqual({ c1: 50, c2: 60 });
    expect(r.used).toEqual({ m: 50, p: 60 });
  });
  it("takes charges in service date, then created_at, then id order, and never over-covers a net amount", () => {
    const r = allocateCoverage([ch("c2", { serviceCode: "S", serviceDate: "2026-03-02" }), ch("c1", { serviceCode: "S", serviceDate: "2026-03-03" })], [{ id: "i", kind: "SERVICE", serviceCode: "S", limit: 1 }], "GENERAL");
    expect(r.covered).toEqual({ c2: 100 });
  });
});
