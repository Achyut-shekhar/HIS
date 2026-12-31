// Synthetic data for the purchasing screens: made-up vendors, items and amounts, shaped as shared/src/contracts/stores.js says. Every fixture is parsed with
// the shared response schema, so a fixture the API would never send fails the test.
import { belowReorderAnswer, directReceiptsAnswer, purchaseOrder, purchaseOrdersAnswer, receipt, receiptsAnswer, reorderLevelsAnswer, storeItemsAnswer, storesAnswer, storeVendorsAnswer } from "@his/shared/contracts/stores";
/** A fixed-format v4 UUID ending in `tail` (hex digits). */
export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;

export const WHO = Object.freeze({ staffId: uuid("a7"), fullName: "Zqbuyer Officer" });
export const AT = "2026-12-20T05:00:00.000Z";
export const VENDOR = Object.freeze({ id: uuid("ee1"), name: "Zqvendor Pharma" });
export const ITEM_A = Object.freeze({ id: uuid("1a"), code: "ZQ-PARA", name: "Zqparacetamol 500", essential: true });
export const ITEM_B = Object.freeze({ id: uuid("1b"), code: "ZQ-GAUZE", name: "Zqgauze roll", essential: false });
export const ORDER_ID = uuid("0d1");
export const LINE_A = uuid("1e1");
export const LINE_B = uuid("1e2");

export const vendorsAnswer = () => storeVendorsAnswer.parse({ vendors: [VENDOR, { id: uuid("ee2"), name: "Zqother Traders" }] });
export const itemsAnswer = (items = [{ ...ITEM_A, kind: "DRUG", inFormulary: true, unitWord: "tablet" }, { ...ITEM_B, kind: "CONSUMABLE", inFormulary: false, unitWord: "roll" }]) => storeItemsAnswer.parse({ items });

export const orderLine = (over = {}) => ({ id: LINE_A, item: ITEM_A, packs: 20, packSize: 10, ratePackPaise: 5000, lineTotalPaise: 100000, acceptedPacks: 0, duePacks: 20, nonFormulary: false, ...over });
export const order = (over = {}) =>
  purchaseOrder.parse({
    id: ORDER_ID,
    number: "PO/2026-27/000001",
    status: "APPROVED",
    vendor: VENDOR,
    orderDate: "2026-12-20",
    expectedDate: "2026-12-30",
    overdue: false,
    lineCount: 1,
    totalPaise: 100000,
    raisedBy: WHO,
    approvalRequestId: uuid("a1"),
    blockedBy: null,
    version: 2,
    note: null,
    lines: [orderLine()],
    decidedBy: { staffId: uuid("a8"), fullName: "Zqmaterials Manager" },
    decidedAt: AT,
    closedReason: null,
    youCan: { cancel: true, shortClose: false, receive: true, print: true },
    ...over,
  });
export const summaryOf = (o) => {
  const { version, note, lines, decidedBy, decidedAt, closedReason, youCan, ...summary } = o; // eslint-disable-line no-unused-vars
  return summary;
};
export const ordersAnswer = (orders, nextCursor = null) => purchaseOrdersAnswer.parse({ orders: orders.map(summaryOf), nextCursor });
export const orderAnswer = (over) => ({ order: order(over) });

export const receiptOf = (over = {}) =>
  receipt.parse({
    id: uuid("5c1"),
    orderId: ORDER_ID,
    orderNumber: "PO/2026-27/000001",
    invoiceNo: "ZQ-INV-1",
    invoiceDate: "2026-12-21",
    receivedAt: AT,
    receivedBy: WHO,
    lines: [
      { lineId: LINE_A, item: ITEM_A, batchNo: "ZQB1", expiryDate: "2028-06-30", mrpPackPaise: 6000, costPackPaise: 5000, packSize: 10, orderedPacks: 20, receivedBeforePacks: 0, acceptedPacks: 12, damagedPacks: 1, excessPacks: 0, rejectedPacks: 2, stillDuePacks: 8 },
    ],
    ...over,
  });
export const receiptsOf = (receipts) => receiptsAnswer.parse({ receipts });
export const directAnswer = () =>
  directReceiptsAnswer.parse({ receipts: [{ id: uuid("5d1"), storeCode: "OT", vendorName: "Zqvendor Pharma", invoiceNo: "ZQ-DIR-9", invoiceDate: "2026-12-19", receivedAt: AT, lineCount: 3, receivedBy: WHO }] });

export const MAIN = { id: uuid("5a1"), code: "MAIN", name: "Main store", kind: "MAIN", unit: { id: uuid("0a1"), code: "MAIN-STORE", name: "Main store unit" }, active: true };
export const OPD = { id: uuid("5a2"), code: "OPD_PHARMACY", name: "OPD pharmacy", kind: "PHARMACY", unit: { id: uuid("0a2"), code: "PHARMACY", name: "Pharmacy" }, active: true };
export const TRANSIT = { id: uuid("5a3"), code: "TRANSIT", name: "In transit", kind: "TRANSIT", unit: null, active: true };
export const directory = () => storesAnswer.parse({ stores: [MAIN, OPD, TRANSIT] });

export const belowRow = (over = {}) => ({ itemId: ITEM_A.id, itemCode: ITEM_A.code, itemName: ITEM_A.name, itemKind: "DRUG", essential: true, usableUnits: 40, reorderLevel: 100, maxLevel: 400, onOrderUnits: 0, inTransitUnits: 0, bounces30: 0, bouncedOften: false, suggestedUnits: 360, ...over });
export const belowAnswer = (rows, storeCode = "MAIN", storeKind = "MAIN") => belowReorderAnswer.parse({ storeCode, storeKind, rows, asOf: AT });
export const levelsAnswer = (levels = [], youCan = { set: true }, storeCode = "MAIN") =>
  reorderLevelsAnswer.parse({ storeCode, levels: levels.map((l) => ({ itemId: ITEM_A.id, itemCode: ITEM_A.code, itemName: ITEM_A.name, essential: true, reorderLevel: 100, maxLevel: 400, setAt: AT, setBy: WHO, ...l })), youCan });
