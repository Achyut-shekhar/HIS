import { describe, expect, it } from "vitest";
import {
  admissionIdParams,
  admissionPackageAnswer,
  attachPackageRequest,
  packageAnswer,
  packageChangeRequest,
  packageIdParams,
  packageListQuery,
  payerChangeRequest,
  payersAnswer,
  removePackageRequest,
} from "./packages.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const REASON = "Corrected after the patient chose the scheme";
const version = { validFrom: "2026-04-01", bedDays: 3, bedClass: "SEMI_PRIVATE", inclusions: [{ kind: "SERVICE", serviceCode: "ot-lap", quantityLimit: 1 }, { kind: "MEDICINES", limitPaise: 2_000_000 }, { kind: "CATEGORY", category: "INVESTIGATION" }] };

describe("every request is strict", () => {
  it("refuses an unknown key on each", () => {
    expect(payerChangeRequest.safeParse({ priceListId: ID, reason: REASON, price: 1 }).success).toBe(false);
    expect(attachPackageRequest.safeParse({ packageId: ID, reason: REASON, pricePaise: 100 }).success).toBe(false);
    expect(removePackageRequest.safeParse({ reason: REASON, packageId: ID }).success).toBe(false);
    expect(packageChangeRequest.safeParse({ op: "PACKAGE_DEACTIVATE", packageId: ID, packageVersion: 1, reason: REASON, status: "ACTIVE" }).success).toBe(false);
    expect(packageListQuery.safeParse({ status: "ACTIVE", q: "x" }).success).toBe(false);
    expect(admissionIdParams.safeParse({ admissionId: ID, x: 1 }).success).toBe(false);
  });
  it("params are uuids", () => {
    for (const bad of ["", "1", "../x", ID + "x", null, undefined, 5]) {
      expect(admissionIdParams.safeParse({ admissionId: bad }).success, String(bad)).toBe(false);
      expect(packageIdParams.safeParse({ id: bad }).success, String(bad)).toBe(false);
    }
    expect(packageIdParams.parse({ id: ID.toUpperCase() }).id).toBe(ID);
  });
});

describe("payer change and attach need a reason of 20 characters", () => {
  it("counts after collapsing spaces and refuses hidden characters", () => {
    expect(payerChangeRequest.safeParse({ priceListId: ID, reason: REASON }).success).toBe(true);
    for (const reason of ["short", " ".repeat(30), "a".repeat(19), "a".repeat(301), "x".repeat(10) + "\u200B" + "y".repeat(20), "a\u0000" + "b".repeat(30), 5, null, undefined]) {
      expect(payerChangeRequest.safeParse({ priceListId: ID, reason }).success, String(reason)).toBe(false);
      expect(removePackageRequest.safeParse({ reason }).success, String(reason)).toBe(false);
    }
    expect(removePackageRequest.parse({ reason: "a".repeat(20) }).reason).toHaveLength(20);
    expect(attachPackageRequest.safeParse({ packageId: "nope", reason: REASON }).success).toBe(false);
    expect(payerChangeRequest.safeParse({ reason: REASON }).success).toBe(false);
  });
});

describe("package change", () => {
  const create = { op: "PACKAGE_CREATE", code: "lap-chole", name: "Laparoscopic cholecystectomy", version, reason: REASON };
  it("accepts a new package and upper-cases the codes", () => {
    const r = packageChangeRequest.parse(create);
    expect(r.code).toBe("LAP-CHOLE");
    expect(r.version.inclusions[0].serviceCode).toBe("OT-LAP");
    expect(r.description).toBeNull();
    expect(r.version.inclusions[2].limitPaise).toBeNull();
  });
  it("refuses bad codes, names and an unknown operation", () => {
    for (const code of ["A", "1AB", "AB CD", "A".repeat(25), "\u0131ab", "", 5, null]) expect(packageChangeRequest.safeParse({ ...create, code }).success, String(code)).toBe(false);
    for (const name of ["ab", "", "a".repeat(81), "ab\u202Ec", null]) expect(packageChangeRequest.safeParse({ ...create, name }).success, String(name)).toBe(false);
    for (const op of ["DELETE", "", null, undefined, "package_create"]) expect(packageChangeRequest.safeParse({ ...create, op }).success, String(op)).toBe(false);
  });
  it("bed days are 1 to 60 whole days in a known class", () => {
    for (const bedDays of [0, 61, 1.5, -1, "3", null, Number.NaN]) expect(packageChangeRequest.safeParse({ ...create, version: { ...version, bedDays } }).success, String(bedDays)).toBe(false);
    for (const bedDays of [1, 60]) expect(packageChangeRequest.safeParse({ ...create, version: { ...version, bedDays } }).success).toBe(true);
    expect(packageChangeRequest.safeParse({ ...create, version: { ...version, bedClass: "SUITE" } }).success).toBe(false);
    expect(packageChangeRequest.safeParse({ ...create, version: { ...version, validFrom: "2026-02-30" } }).success).toBe(false);
  });
  it("inclusions: strict per kind, no duplicates, no BED_DAYS row, limits at the edges", () => {
    const bad = (inclusions) => packageChangeRequest.safeParse({ ...create, version: { ...version, inclusions } }).success;
    expect(bad([{ kind: "BED_DAYS" }])).toBe(false);
    expect(bad([{ kind: "SERVICE", serviceCode: "A1", quantityLimit: 0 }])).toBe(false);
    expect(bad([{ kind: "SERVICE", serviceCode: "A1", quantityLimit: 1000 }])).toBe(false);
    expect(bad([{ kind: "SERVICE", serviceCode: "A1", quantityLimit: 999 }])).toBe(true);
    expect(bad([{ kind: "SERVICE", serviceCode: "A1", quantityLimit: null }])).toBe(true);
    expect(bad([{ kind: "SERVICE", serviceCode: "A1" }, { kind: "SERVICE", serviceCode: "a1" }])).toBe(false);
    expect(bad([{ kind: "CATEGORY", category: "PROCEDURE" }, { kind: "CATEGORY", category: "PROCEDURE" }])).toBe(false);
    expect(bad([{ kind: "MEDICINES" }, { kind: "MEDICINES" }])).toBe(false);
    expect(bad([{ kind: "MEDICINES", limitPaise: 0 }])).toBe(false);
    expect(bad([{ kind: "MEDICINES", limitPaise: 1.5 }])).toBe(false);
    expect(bad([{ kind: "MEDICINES", limitPaise: 1_000_000_001 }])).toBe(false);
    expect(bad([{ kind: "MEDICINES", limitPaise: 1_000_000_000 }])).toBe(true);
    expect(bad([{ kind: "CATEGORY", category: "PHARMACY" }])).toBe(false);
    expect(bad([{ kind: "SERVICE", serviceCode: "A1", priceInPaise: 5 }])).toBe(false);
    expect(bad([{ kind: "OTHER" }])).toBe(false);
    expect(bad([])).toBe(true);
    expect(bad(Array.from({ length: 41 }, (_, i) => ({ kind: "SERVICE", serviceCode: `S${i + 10}` })))).toBe(false);
    expect(bad("x")).toBe(false);
  });
  it("a price: whole paise from 1, a real date range, the package version it was based on", () => {
    const price = { op: "PRICE_SET", packageId: ID, packageVersion: 3, priceListId: ID, pricePaise: 4_500_000, validFrom: "2026-04-01", reason: REASON };
    expect(packageChangeRequest.parse(price).validTo).toBeNull();
    for (const pricePaise of [0, -1, 1.5, "100", 1_000_000_001, null, Number.NaN, Infinity]) expect(packageChangeRequest.safeParse({ ...price, pricePaise }).success, String(pricePaise)).toBe(false);
    expect(packageChangeRequest.safeParse({ ...price, validTo: "2026-03-31" }).success).toBe(false);
    expect(packageChangeRequest.safeParse({ ...price, validTo: "2026-04-01" }).success).toBe(true);
    for (const packageVersion of [-1, 1.5, "1", 2_147_483_648, null, undefined]) expect(packageChangeRequest.safeParse({ ...price, packageVersion }).success, String(packageVersion)).toBe(false);
    expect(packageChangeRequest.safeParse({ ...price, priceListId: undefined }).success).toBe(false);
  });
  it("a new version and a deactivation", () => {
    expect(packageChangeRequest.safeParse({ op: "VERSION_ADD", packageId: ID, packageVersion: 0, version, reason: REASON }).success).toBe(true);
    expect(packageChangeRequest.safeParse({ op: "VERSION_ADD", packageId: ID, version, reason: REASON }).success).toBe(false);
    expect(packageChangeRequest.safeParse({ op: "PACKAGE_DEACTIVATE", packageId: ID, packageVersion: 2, reason: REASON }).success).toBe(true);
    expect(packageChangeRequest.safeParse({ op: "PACKAGE_DEACTIVATE", packageId: ID, packageVersion: 2, reason: "short" }).success).toBe(false);
  });
});

describe("list query and answers", () => {
  it("status is Active or Inactive", () => {
    expect(packageListQuery.safeParse({}).success).toBe(true);
    expect(packageListQuery.safeParse({ status: "INACTIVE" }).success).toBe(true);
    expect(packageListQuery.safeParse({ status: "active" }).success).toBe(false);
  });
  it("answers parse and reject a wrong shape", () => {
    expect(payersAnswer.safeParse({ payers: [{ id: ID, code: "STAR", name: "Star Health", payerType: "INSURER" }] }).success).toBe(true);
    expect(payersAnswer.safeParse({ payers: [{ id: ID }] }).success).toBe(false);
    expect(admissionPackageAnswer.safeParse({ package: null, pending: null }).success).toBe(true);
    expect(admissionPackageAnswer.safeParse({ package: { pricePaise: 1.5 }, pending: null }).success).toBe(false);
    expect(packageAnswer.safeParse({ package: { id: ID } }).success).toBe(false);
  });
});
