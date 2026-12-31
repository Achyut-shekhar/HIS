// Synthetic packages data for frontend tests: made-up packages, shaped as the header of shared/src/contracts/packages.js describes, and checked
// against its answer schemas when built (a fixture the server's contract would refuse throws). Also the guard that a test only calls routes of
// the contract headers: an unknown path fails the test.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect } from "vitest";
import {
  admissionPackage as admissionPackageSchema,
  packageAnswer,
  packageListAnswer,
  packageRow as packageRowSchema,
  payersAnswer,
  pendingPackageProposal as pendingSchema,
} from "@his/shared/contracts/packages";
import { uuid } from "../test-fixtures.js";

export { uuid };
export const PKG_ID = uuid("9a1");
export const PRICE_LIST_TPA = uuid("c3");
export const WHO = Object.freeze({ staffId: uuid("a7"), fullName: "Zqbill Desk" });

const read = (rel) => readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts", rel), "utf8");
const HEADERS = `${read("packages.js")}\n${read("discharge.js")}`.replace(/[ \t]+/g, " ");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Every call a test made must be a route of the packages or discharge contract header (an unknown path fails the test). */
export function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    let path = c.path.replace(UUID, ":id").replace(/\?status=.*/, "?status=");
    if (path === "/billing/packages") path += "?status=";
    // The headers name the id by its own word (:admissionId, :id): compare with every placeholder equal.
    const headers = HEADERS.replace(/:[A-Za-z]+/g, ":id");
    expect(headers.includes(`// ${c.method} ${path} `) || headers.includes(`${c.method} ${path} `) || headers.includes(`// ${c.method} ${path}\n`), `${c.method} ${c.path} is not in a contract header`).toBe(true);
  }
}

export const payer = (over = {}) => ({ id: uuid("c1"), code: "CASH", name: "Cash", payerType: "CASH", ...over });
export const PAYERS = Object.freeze([payer(), payer({ id: PRICE_LIST_TPA, code: "ZQ-TPA", name: "Zqtpa panel", payerType: "TPA" })]);
export const payersBody = () => payersAnswer.parse({ payers: PAYERS });

export function packageRow(over = {}) {
  return packageRowSchema.parse({ id: PKG_ID, code: "ZQ-KNEE", name: "Zq knee package", status: "ACTIVE", version: 4, latestVersionNo: 2, inForceVersionNo: 2, priceListCount: 1, ...over });
}
export const listBody = (rows = [packageRow()]) => packageListAnswer.parse({ packages: rows });

export function packageView(over = {}) {
  return packageAnswer.parse({
    package: {
      ...packageRow(),
      description: "Knee replacement stay",
      versions: [
        {
          id: uuid("9b2"),
          versionNo: 2,
          validFrom: "2026-12-01",
          bedDays: 5,
          bedClass: "PRIVATE",
          exclusionsNote: "Implants of a special make",
          inclusions: [
            { id: uuid("9c1"), kind: "BED_DAYS", serviceCode: null, serviceName: null, category: null, limit: 5 },
            { id: uuid("9c2"), kind: "SERVICE", serviceCode: "ZQ-LAB", serviceName: "Zqlab blood count", category: null, limit: 3 },
            { id: uuid("9c3"), kind: "MEDICINES", serviceCode: null, serviceName: null, category: null, limit: 1200000 },
          ],
        },
        { id: uuid("9b1"), versionNo: 1, validFrom: "2026-01-01", bedDays: 4, bedClass: "GENERAL", exclusionsNote: null, inclusions: [] },
      ],
      prices: [{ id: uuid("9d1"), priceListId: PRICE_LIST_TPA, priceListName: "Zqtpa panel", pricePaise: 8500000, validFrom: "2026-01-01", validTo: null }],
      pending: null,
      youCan: { propose: true },
      ...over,
    },
  });
}

export function attached(over = {}) {
  return admissionPackageSchema.parse({
    admissionPackageId: uuid("9e1"),
    status: "ACTIVE",
    package: { id: PKG_ID, code: "ZQ-KNEE", name: "Zq knee package" },
    packageVersionId: uuid("9b2"),
    versionNo: 2,
    priceListId: PRICE_LIST_TPA,
    priceListName: "Zqtpa panel",
    pricePaise: 8500000,
    attachedAt: "2026-12-18T05:00:00.000Z",
    bedDays: 5,
    bedClass: "PRIVATE",
    limits: [
      { inclusionId: uuid("9c1"), kind: "BED_DAYS", label: "Bed days", unit: "DAYS", used: 5, limit: 5, remaining: 0, exhausted: true },
      { inclusionId: uuid("9c2"), kind: "SERVICE", label: "Zqlab blood count", unit: "QUANTITY", used: 2, limit: 3, remaining: 1, exhausted: false },
      { inclusionId: uuid("9c3"), kind: "MEDICINES", label: "Medicines and OT items", unit: "PAISE", used: 400000, limit: 1200000, remaining: 800000, exhausted: false },
    ],
    coveredPaise: 750000,
    reason: "The family chose the package",
    ...over,
  });
}

export function pendingProposal(over = {}) {
  return pendingSchema.parse({
    approvalRequestId: uuid("a1"),
    operation: "ATTACH",
    package: { id: PKG_ID, code: "ZQ-KNEE", name: "Zq knee package" },
    proposedBy: WHO,
    proposedAt: "2026-12-18T06:00:00.000Z",
    reason: "The family chose the package",
    ...over,
  });
}

export const proposalAnswer = (over = {}) => ({ approvalRequestId: uuid("a2"), status: "PENDING", approvalRequest: { id: uuid("a2"), status: "PENDING" }, ...over });
