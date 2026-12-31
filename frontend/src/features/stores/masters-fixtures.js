// Synthetic data for the slice 29 masters screens: made-up names and amounts, shaped as shared/src/contracts/stores.js says. Every fixture is parsed with
// the shared response schema, so a fixture the API would never send fails the test.
import { formularyReviewAnswer, nonFormularyUse, purchaseLimitsAnswer, rateContractsAnswer, storeItemsAnswer, storeVendorsAnswer } from "@his/shared/contracts/stores";

export const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const WHO = Object.freeze({ staffId: uuid(0xa7), fullName: "Zqhead Stores" });
export const AT = "2026-12-20T05:00:00.000Z";

export const limitsAnswer = (over = {}) =>
  purchaseLimitsAnswer.parse({
    limits: [
      { roleCode: "materials_manager", roleName: "Materials manager", scope: "PURCHASE_ORDER", maxPaise: 20000000, since: "2026-12-01", validTo: null },
      { roleCode: "materials_manager", roleName: "Materials manager", scope: "STOCK_ADJUSTMENT", maxPaise: 2500000, since: "2026-12-01", validTo: null },
      { roleCode: "medical_superintendent", roleName: "Medical superintendent", scope: "PURCHASE_ORDER", maxPaise: null, since: "2026-12-01", validTo: null },
    ],
    pendingChanges: [],
    youCan: { propose: true },
    ...over,
  });

export const contract = (over = {}) => ({
  id: uuid(0xc1),
  vendor: { id: uuid(0xd1), name: "Zq Vendor One" },
  item: { id: uuid(0xe1), code: "ZQ-PARA", name: "Zq Paracetamol 500", essential: true },
  packSize: 10,
  ratePackPaise: 12550,
  validFrom: "2026-11-01",
  validTo: null,
  status: "CURRENT",
  ...over,
});

export const contractsAnswer = (over = {}) => rateContractsAnswer.parse({ contracts: [contract()], pending: [], youCan: { propose: true }, ...over });

export const itemsAnswer = (items) => storeItemsAnswer.parse({ items });
export const vendorsAnswer = (vendors) => storeVendorsAnswer.parse({ vendors });

export const reviewAnswer = (over = {}) =>
  formularyReviewAnswer.parse({
    from: "2026-09-23",
    to: "2026-12-22",
    notInFormulary: [{ itemId: uuid(1), itemCode: "ZQ-NF1", itemName: "Zq Notinformulary", count: 4, lastAt: AT }],
    outOfStock: [{ itemId: uuid(2), itemCode: "ZQ-OOS", itemName: "Zq Outofstock", essential: true, count: 7, lastAt: AT }],
    nonFormularyUses: [{ itemId: uuid(3), itemCode: "ZQ-USE", itemName: "Zq Approveduse", count: 2, reasons: ["Allergic to every formulary alternative"] }],
    noUse180: [{ itemId: uuid(4), itemCode: "ZQ-OLD", itemName: "Zq Neverused", essential: false, lastUsedOn: null }],
    ...over,
  });

export const use = (over = {}) =>
  nonFormularyUse.parse({
    id: uuid(0xf1),
    status: "PENDING",
    version: 1,
    item: { id: uuid(0xe2), code: "ZQ-NF1", name: "Zq Notinformulary" },
    reason: "Allergic to every formulary alternative",
    encounter: { kind: "VISIT", id: uuid(0xb1) },
    patient: { uhid: "2601000001", fullName: "Qwertyu Asdfghj" },
    requestedBy: WHO,
    requestedAt: AT,
    decidedBy: null,
    decidedAt: null,
    validThrough: null,
    approvalRequestId: uuid(0xa1),
    ...over,
  });
