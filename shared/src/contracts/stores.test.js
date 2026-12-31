import { describe, expect, it } from "vitest";
import {
  STORES_APPROVAL_KINDS,
  STORES_KIND_PERMISSIONS,
  acknowledgeIssueRequest,
  adjustmentLine,
  adjustmentsQuery,
  belowReorderRow,
  cancelCountRequest,
  cancelIndentRequest,
  count,
  countsQuery,
  directReceiptsQuery,
  endRateContractRequest,
  indentIdParams,
  indentsQuery,
  issueRequest,
  issuesQuery,
  noteUnrecordedBatchRequest,
  nonFormularyQuery,
  orderActionRequest,
  proposePurchaseLimitChangeRequest,
  proposeRateContractRequest,
  purchaseOrdersQuery,
  raiseIndentRequest,
  raisePurchaseOrderRequest,
  receiveAgainstOrderRequest,
  receiveTransferRequest,
  recordCountRequest,
  requestNonFormularyRequest,
  setReorderLevelRequest,
  startCountRequest,
  storeQuery,
  submitCountRequest,
  transfersQuery,
  usualUseRequest,
  withdrawNonFormularyRequest,
  writeOffExpiredRequest,
} from "./stores.js";
import { PERMISSIONS } from "../permissions.js";

// Synthetic values only.
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const ok = (schema, v) => {
  const r = schema.safeParse(v);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
const bad = (schema, v) => expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false);
const RLM = String.fromCharCode(0x200f);
const NUL = String.fromCharCode(0);
const HOSTILE_TEXT = [`a${NUL}b`, `a${RLM}b`, "x".repeat(2000)];
const BAD_IDS = ["", "x", "1; DROP TABLE", ID(1) + "0", null, 5, {}];
const BAD_INTS = [0.5, -1, "1", null, NaN, Infinity, 2 ** 53, {}, [], true];

describe("every approval kind has a permission pair, never both on one permission", () => {
  it("uses registered permission codes", () => {
    for (const kind of Object.values(STORES_APPROVAL_KINDS)) {
      const pair = STORES_KIND_PERMISSIONS[kind];
      expect(PERMISSIONS[pair.propose], kind).toBeTypeOf("string");
      expect(PERMISSIONS[pair.approve], kind).toBeTypeOf("string");
      expect(pair.propose).not.toBe(pair.approve);
    }
  });
});

describe("params and queries are strict", () => {
  it("ids are UUIDs", () => {
    ok(indentIdParams, { id: ID(1) });
    for (const id of BAD_IDS) bad(indentIdParams, { id });
    bad(indentIdParams, { id: ID(1), extra: 1 });
  });
  it("store codes are upper-case words", () => {
    ok(storeQuery, { storeCode: "MAIN" });
    ok(storeQuery, { storeCode: "OPD_PHARMACY" });
    for (const storeCode of ["", "main", "M", "A".repeat(21), "A-B", "A B", `A${NUL}B`, null, 5, "'; DROP"]) bad(storeQuery, { storeCode });
    bad(storeQuery, {});
    bad(storeQuery, { storeCode: "MAIN", extra: 1 });
    ok(countsQuery, {});
    ok(countsQuery, { storeCode: "OT", status: "OPEN", cursor: "abc" });
    bad(countsQuery, { status: "DONE" });
    bad(countsQuery, { cursor: "x".repeat(101) });
  });
  it("list filters take only their own words", () => {
    ok(purchaseOrdersQuery, { status: "OVERDUE" });
    ok(purchaseOrdersQuery, { status: "SHORT_CLOSED", vendorId: ID(1) });
    for (const status of ["overdue", "ALL", "", 5]) bad(purchaseOrdersQuery, { status });
    bad(purchaseOrdersQuery, { vendorId: "x" });
    ok(indentsQuery, { status: "PARTLY_ISSUED", unitId: ID(1) });
    bad(indentsQuery, { status: "OPEN" });
    ok(issuesQuery, { short: "1" });
    for (const short of ["0", "true", 1, true]) bad(issuesQuery, { short });
    ok(transfersQuery, { status: "IN_TRANSIT", storeCode: "OT" });
    bad(transfersQuery, { status: "ISSUED" });
    ok(adjustmentsQuery, { source: "TRANSIT_LOSS", status: "PENDING" });
    bad(adjustmentsQuery, { source: "OTHER" });
    ok(nonFormularyQuery, { status: "APPROVED" });
    bad(nonFormularyQuery, { status: "ALL" });
    ok(directReceiptsQuery, { from: "2026-12-01", to: "2026-12-22" });
    bad(directReceiptsQuery, { from: "2026-12-23", to: "2026-12-22" });
    bad(directReceiptsQuery, { from: "2026-02-30" });
  });
});

describe("setReorderLevelRequest", () => {
  const good = { storeCode: "MAIN", itemId: ID(1), reorderLevel: 10, maxLevel: 40 };
  it("accepts levels with max at or above reorder, including 0 and 0", () => {
    ok(setReorderLevelRequest, good);
    ok(setReorderLevelRequest, { ...good, reorderLevel: 0, maxLevel: 0 });
    ok(setReorderLevelRequest, { ...good, reorderLevel: 40, maxLevel: 40 });
  });
  it("refuses max below reorder, hostile numbers and extra keys", () => {
    bad(setReorderLevelRequest, { ...good, maxLevel: 9 });
    for (const v of BAD_INTS) { bad(setReorderLevelRequest, { ...good, reorderLevel: v }); bad(setReorderLevelRequest, { ...good, maxLevel: v }); }
    bad(setReorderLevelRequest, { ...good, maxLevel: 10_000_001 });
    for (const itemId of BAD_IDS) bad(setReorderLevelRequest, { ...good, itemId });
    bad(setReorderLevelRequest, { ...good, onHand: 5 });
  });
});

describe("rate contracts", () => {
  const good = { vendorId: ID(1), itemId: ID(2), packSize: 10, ratePackPaise: 12_550, validFrom: "2026-12-22" };
  it("accepts a contract, open or ending, and a pack size of 1", () => {
    expect(ok(proposeRateContractRequest, good)).toMatchObject({ validTo: null, note: null });
    ok(proposeRateContractRequest, { ...good, packSize: 1, validTo: "2026-12-22", note: "annual" });
    ok(endRateContractRequest, { validTo: "2026-12-31" });
  });
  it("refuses a contract ending before it starts, a zero rate or pack size, hostile values and any extra key", () => {
    bad(proposeRateContractRequest, { ...good, validTo: "2026-12-21" });
    bad(proposeRateContractRequest, { ...good, ratePackPaise: 0 });
    bad(proposeRateContractRequest, { ...good, ratePackPaise: 5_000_001 });
    bad(proposeRateContractRequest, { ...good, packSize: 0 });
    bad(proposeRateContractRequest, { ...good, packSize: 10_001 });
    for (const v of BAD_INTS) { bad(proposeRateContractRequest, { ...good, ratePackPaise: v }); bad(proposeRateContractRequest, { ...good, packSize: v }); }
    for (const v of ["2026-02-30", "22/12/2026", "", null, 5]) bad(proposeRateContractRequest, { ...good, validFrom: v });
    for (const note of HOSTILE_TEXT) bad(proposeRateContractRequest, { ...good, note });
    bad(proposeRateContractRequest, { ...good, status: "CURRENT" });
    bad(endRateContractRequest, {});
    bad(endRateContractRequest, { validTo: "x" });
  });
});

describe("purchase orders carry no price", () => {
  const good = { vendorId: ID(1), expectedDate: "2026-12-30", lines: [{ itemId: ID(2), packs: 5 }] };
  it("accepts an order", () => {
    expect(ok(raisePurchaseOrderRequest, good).note).toBeNull();
  });
  it("refuses a price, a pack size or a total anywhere, a repeated item, no lines, too many lines", () => {
    bad(raisePurchaseOrderRequest, { ...good, totalPaise: 1 });
    bad(raisePurchaseOrderRequest, { ...good, lines: [{ itemId: ID(2), packs: 5, ratePackPaise: 1 }] });
    bad(raisePurchaseOrderRequest, { ...good, lines: [{ itemId: ID(2), packs: 5, packSize: 10 }] });
    bad(raisePurchaseOrderRequest, { ...good, lines: [] });
    bad(raisePurchaseOrderRequest, { ...good, lines: [{ itemId: ID(2), packs: 1 }, { itemId: ID(2), packs: 2 }] });
    bad(raisePurchaseOrderRequest, { ...good, lines: Array.from({ length: 51 }, (_, i) => ({ itemId: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`, packs: 1 })) });
    for (const v of BAD_INTS) bad(raisePurchaseOrderRequest, { ...good, lines: [{ itemId: ID(2), packs: v }] });
    bad(raisePurchaseOrderRequest, { ...good, lines: [{ itemId: ID(2), packs: 100_001 }] });
    bad(raisePurchaseOrderRequest, { ...good, expectedDate: "tomorrow" });
    for (const note of HOSTILE_TEXT) bad(raisePurchaseOrderRequest, { ...good, note });
  });
  it("cancel and short-close need a version and a reason", () => {
    ok(orderActionRequest, { version: 0, reason: "vendor withdrew" });
    bad(orderActionRequest, { version: 0 });
    bad(orderActionRequest, { reason: "vendor withdrew" });
    bad(orderActionRequest, { version: -1, reason: "vendor withdrew" });
    bad(orderActionRequest, { version: 0, reason: "ab" });
    for (const reason of HOSTILE_TEXT) bad(orderActionRequest, { version: 0, reason });
  });
});

describe("receipt against an order", () => {
  const batch = { batchNo: "b-001", expiryDate: "2028-01-31", mrpPackPaise: 15_000, packs: 5 };
  const good = { invoiceNo: "INV/26/001", invoiceDate: "2026-12-22", lines: [{ lineId: ID(1), batches: [batch] }] };
  it("accepts accepted, damaged and excess packs per batch, and normalises the batch number", () => {
    const data = ok(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, damagedPacks: 1, excessPacks: 2 }] }] });
    expect(data.lines[0].batches[0]).toMatchObject({ batchNo: "B-001", damagedPacks: 1, excessPacks: 2 });
    ok(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, packs: 0, damagedPacks: 2 }] }] });
  });
  it("never takes a cost or a pack size, and refuses an empty batch, repeats and hostile values", () => {
    bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, costPackPaise: 1 }] }] });
    bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, packSize: 10 }] }] });
    bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, packs: 0 }] }] });
    bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [] }] });
    bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [batch, batch] }] });
    bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [batch] }, { lineId: ID(1), batches: [{ ...batch, batchNo: "B2" }] }] });
    bad(receiveAgainstOrderRequest, { ...good, lines: [] });
    for (const v of BAD_INTS) bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, packs: v }] }] });
    for (const v of [-1, 0.5, "1"]) { bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, damagedPacks: v }] }] }); bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, excessPacks: v }] }] }); }
    for (const batchNo of ["", "a b", `a${NUL}`, "x".repeat(31), "../x"]) bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, batchNo }] }] });
    for (const invoiceNo of ["", "  ", `a${NUL}b`, "x".repeat(41)]) bad(receiveAgainstOrderRequest, { ...good, invoiceNo });
    bad(receiveAgainstOrderRequest, { ...good, invoiceDate: "2026-02-30" });
    bad(receiveAgainstOrderRequest, { ...good, vendorId: ID(1) });
    bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, mrpPackPaise: 0 }] }] });
    bad(receiveAgainstOrderRequest, { ...good, lines: [{ lineId: ID(1), batches: [{ ...batch, expiryDate: "x" }] }] });
  });
});

describe("indents", () => {
  const good = { unitId: ID(1), lines: [{ itemId: ID(2), units: 20 }] };
  it("accepts an indent, up to 50 lines", () => {
    expect(ok(raiseIndentRequest, good).note).toBeNull();
    ok(raiseIndentRequest, { ...good, lines: Array.from({ length: 50 }, (_, i) => ({ itemId: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`, units: 1 })) });
    ok(usualUseRequest, good);
  });
  it("refuses 51 lines, a repeat, a price, hostile units and notes", () => {
    bad(raiseIndentRequest, { ...good, lines: Array.from({ length: 51 }, (_, i) => ({ itemId: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`, units: 1 })) });
    bad(raiseIndentRequest, { ...good, lines: [...good.lines, ...good.lines] });
    bad(raiseIndentRequest, { ...good, lines: [{ itemId: ID(2), units: 20, ratePackPaise: 1 }] });
    bad(raiseIndentRequest, { ...good, lines: [] });
    bad(raiseIndentRequest, { ...good, lines: [{ itemId: ID(2), units: 1_000_001 }] });
    for (const v of BAD_INTS) bad(raiseIndentRequest, { ...good, lines: [{ itemId: ID(2), units: v }] });
    for (const unitId of BAD_IDS) bad(raiseIndentRequest, { ...good, unitId });
    for (const note of HOSTILE_TEXT) bad(raiseIndentRequest, { ...good, note });
    bad(raiseIndentRequest, { ...good, status: "CLOSED" });
    bad(usualUseRequest, { ...good, note: "x" });
  });
  it("cancel takes a version and an optional reason", () => {
    expect(ok(cancelIndentRequest, { version: 1 }).reason).toBeNull();
    ok(cancelIndentRequest, { version: 1, reason: "raised in error" });
    bad(cancelIndentRequest, {});
    bad(cancelIndentRequest, { version: 1, reason: "ab" });
  });
});

describe("issue", () => {
  const line = { lineId: ID(1), units: 5 };
  it("accepts units, a closing reason, or both", () => {
    ok(issueRequest, { version: 0, lines: [line] });
    ok(issueRequest, { version: 0, lines: [{ lineId: ID(1), close: { reason: "OUT_OF_STOCK" } }] });
    ok(issueRequest, { version: 0, lines: [{ lineId: ID(1), units: 3, close: { reason: "OTHER", note: "vendor delay" } }] });
  });
  it("refuses a line with neither, Other without a note, repeats, hostile values", () => {
    bad(issueRequest, { version: 0, lines: [{ lineId: ID(1) }] });
    bad(issueRequest, { version: 0, lines: [{ lineId: ID(1), units: 0 }] });
    bad(issueRequest, { version: 0, lines: [{ lineId: ID(1), close: { reason: "OTHER" } }] });
    bad(issueRequest, { version: 0, lines: [{ lineId: ID(1), close: { reason: "BOGUS" } }] });
    bad(issueRequest, { version: 0, lines: [line, line] });
    bad(issueRequest, { version: 0, lines: [] });
    bad(issueRequest, { lines: [line] });
    for (const v of BAD_INTS.filter((x) => x !== 0.5 || true)) if (v !== 0) bad(issueRequest, { version: 0, lines: [{ lineId: ID(1), units: v }] });
    bad(issueRequest, { version: 0, lines: [{ ...line, batchId: ID(2) }] });
    bad(issueRequest, { version: 0, lines: [{ lineId: ID(1), close: { reason: "OUT_OF_STOCK", note: `a${NUL}b` } }] });
  });
  it("acknowledging and receiving take received units, at most as validated by the server, and a reason", () => {
    ok(acknowledgeIssueRequest, { version: 0, lines: [{ lineId: ID(1), receivedUnits: 0 }], reason: "damaged in transport" });
    expect(ok(acknowledgeIssueRequest, { version: 0, lines: [{ lineId: ID(1), receivedUnits: 5 }] }).reason).toBeNull();
    ok(receiveTransferRequest, { version: 0, rows: [{ rowId: ID(1), receivedUnits: 3 }] });
    bad(acknowledgeIssueRequest, { version: 0, lines: [] });
    bad(receiveTransferRequest, { version: 0, rows: [{ rowId: ID(1), receivedUnits: 3 }, { rowId: ID(1), receivedUnits: 1 }] });
    for (const v of BAD_INTS) { bad(acknowledgeIssueRequest, { version: 0, lines: [{ lineId: ID(1), receivedUnits: v }] }); bad(receiveTransferRequest, { version: 0, rows: [{ rowId: ID(1), receivedUnits: v }] }); }
    bad(receiveTransferRequest, { version: 0, rows: [{ rowId: ID(1), receivedUnits: 3 }], reason: "ab" });
    bad(receiveTransferRequest, { version: 0, rows: [{ rowId: ID(1), receivedUnits: 3 }], storeCode: "OT" });
  });
});

describe("counts", () => {
  it("start takes a store and an item kind", () => {
    expect(ok(startCountRequest, { storeCode: "MAIN" }).itemKind).toBeNull();
    ok(startCountRequest, { storeCode: "OT", itemKind: "IMPLANT" });
    bad(startCountRequest, { storeCode: "OT", itemKind: "ALL" });
    bad(startCountRequest, { itemKind: "DRUG" });
    bad(startCountRequest, { storeCode: "OT", onHand: 4 });
  });
  it("entries are counted units from 0; never a system quantity", () => {
    ok(recordCountRequest, { entries: [{ lineId: ID(1), countedUnits: 0 }] });
    bad(recordCountRequest, { entries: [{ lineId: ID(1), countedUnits: 1, systemUnits: 5 }] });
    bad(recordCountRequest, { entries: [] });
    bad(recordCountRequest, { entries: [{ lineId: ID(1), countedUnits: 1 }, { lineId: ID(1), countedUnits: 2 }] });
    bad(recordCountRequest, { entries: Array.from({ length: 201 }, (_, i) => ({ lineId: `00000000-0000-4000-8000-0000000002${String(i).padStart(3, "0")}`.slice(0, 36), countedUnits: 1 })) });
    for (const v of BAD_INTS) bad(recordCountRequest, { entries: [{ lineId: ID(1), countedUnits: v }] });
    bad(recordCountRequest, { entries: [{ lineId: ID(1), countedUnits: 10_000_001 }] });
  });
  it("an unrecorded batch is noted, never added", () => {
    ok(noteUnrecordedBatchRequest, { itemId: ID(1), batchNo: "x9", expiryDate: "2027-05-31", units: 4 });
    bad(noteUnrecordedBatchRequest, { itemId: ID(1), batchNo: "x9", expiryDate: "2027-05-31", units: 0 });
    bad(noteUnrecordedBatchRequest, { itemId: ID(1), batchNo: "x9", expiryDate: "2027-05-31", units: 4, mrpPackPaise: 1 });
    for (const note of HOSTILE_TEXT) bad(noteUnrecordedBatchRequest, { itemId: ID(1), batchNo: "x9", expiryDate: "2027-05-31", units: 4, note });
  });
  it("submit takes reasons, Other needs a note, a line only once", () => {
    expect(ok(submitCountRequest, { version: 2 }).reasons).toEqual([]);
    ok(submitCountRequest, { version: 2, reasons: [{ lineId: ID(1), reason: "DAMAGED" }, { lineId: ID(2), reason: "OTHER", note: "wet box" }] });
    bad(submitCountRequest, { version: 2, reasons: [{ lineId: ID(1), reason: "OTHER" }] });
    bad(submitCountRequest, { version: 2, reasons: [{ lineId: ID(1), reason: "STOLEN" }] });
    bad(submitCountRequest, { version: 2, reasons: [{ lineId: ID(1), reason: "DAMAGED" }, { lineId: ID(1), reason: "EXPIRED" }] });
    bad(submitCountRequest, { reasons: [] });
    bad(submitCountRequest, { version: 2, reasons: [{ lineId: ID(1), reason: "DAMAGED", differenceUnits: 1 }] });
    ok(cancelCountRequest, { version: 0, reason: "wrong store" });
    bad(cancelCountRequest, { version: 0 });
    ok(writeOffExpiredRequest, { storeCode: "PHARMACY" });
    bad(writeOffExpiredRequest, { storeCode: "pharmacy" });
  });
});

describe("approval limits", () => {
  const good = { roleCode: "materials_manager", scope: "PURCHASE_ORDER", maxPaise: 30_000_000, validFrom: "2026-12-23", reason: "Higher volume of orders this quarter" };
  it("accepts a number or no limit", () => {
    ok(proposePurchaseLimitChangeRequest, good);
    ok(proposePurchaseLimitChangeRequest, { ...good, scope: "STOCK_ADJUSTMENT", maxPaise: null });
    ok(proposePurchaseLimitChangeRequest, { ...good, maxPaise: 1 });
  });
  it("refuses a limit of 0, billing scopes, a short reason, hostile values", () => {
    bad(proposePurchaseLimitChangeRequest, { ...good, maxPaise: 0 });
    bad(proposePurchaseLimitChangeRequest, { ...good, maxPaise: 10_000_000_001 });
    for (const v of BAD_INTS.filter((x) => x !== null)) bad(proposePurchaseLimitChangeRequest, { ...good, maxPaise: v });
    for (const scope of ["DISCOUNT", "WRITE_OFF", "", null]) bad(proposePurchaseLimitChangeRequest, { ...good, scope });
    for (const roleCode of ["", "Materials", "x", "a b", "a;b", `a${NUL}`, "r".repeat(41)]) bad(proposePurchaseLimitChangeRequest, { ...good, roleCode });
    bad(proposePurchaseLimitChangeRequest, { ...good, reason: "short" });
    for (const reason of HOSTILE_TEXT) bad(proposePurchaseLimitChangeRequest, { ...good, reason });
    bad(proposePurchaseLimitChangeRequest, { ...good, validFrom: "soon" });
    bad(proposePurchaseLimitChangeRequest, { ...good, userId: ID(1) });
  });
});

describe("non-formulary request", () => {
  const good = { itemId: ID(1), encounter: { kind: "VISIT", id: ID(2) }, reason: "Failed the formulary alternatives" };
  it("names the encounter by id, never a patient", () => {
    ok(requestNonFormularyRequest, good);
    ok(requestNonFormularyRequest, { ...good, encounter: { kind: "ADMISSION", id: ID(3) } });
    bad(requestNonFormularyRequest, { ...good, patientId: ID(4) });
    bad(requestNonFormularyRequest, { ...good, encounter: { kind: "VISIT", id: ID(2), patientId: ID(4) } });
    bad(requestNonFormularyRequest, { ...good, encounter: { kind: "WARD", id: ID(2) } });
    bad(requestNonFormularyRequest, { ...good, encounter: { kind: "VISIT", id: "x" } });
    bad(requestNonFormularyRequest, { ...good, encounter: ID(2) });
    bad(requestNonFormularyRequest, { ...good, reason: "short" });
    for (const reason of HOSTILE_TEXT) bad(requestNonFormularyRequest, { ...good, reason });
    for (const itemId of BAD_IDS) bad(requestNonFormularyRequest, { ...good, itemId });
    ok(withdrawNonFormularyRequest, { version: 1 });
    bad(withdrawNonFormularyRequest, {});
  });
});

describe("answer schemas", () => {
  const person = { staffId: ID(9), fullName: "A Person" };
  const baseCount = { id: ID(1), number: "CNT/2026-27/000001", status: "OPEN", store: { id: ID(2), code: "MAIN", name: "Main store" }, itemKind: null, startedAt: "2026-12-22T05:00:00Z", startedBy: person, lineCount: 1, countedCount: 0, adjustmentId: null, version: 0, unrecorded: [], youCan: { record: true, submit: false, cancel: true } };
  const line = { id: ID(3), item: { id: ID(4), code: "PCM500", name: "Paracetamol", kind: "DRUG" }, batchId: ID(5), batchNo: "B1", expiryDate: "2027-12-31", countedUnits: null, countedAt: null };
  it("an open count never shows the system quantity or a difference", () => {
    ok(count, { ...baseCount, lines: [line] });
    ok(count, { ...baseCount, lines: [{ ...line, systemUnits: null, differenceUnits: null }] });
    bad(count, { ...baseCount, lines: [{ ...line, systemUnits: 10 }] });
    bad(count, { ...baseCount, lines: [{ ...line, differenceUnits: -2 }] });
    bad(count, { ...baseCount, lines: [{ ...line, systemUnits: 0 }] });
  });
  it("a submitted count shows them", () => {
    ok(count, { ...baseCount, status: "SUBMITTED", lines: [{ ...line, countedUnits: 8, countedAt: "2026-12-22T05:10:00Z", systemUnits: 10, differenceUnits: -2, reason: "DAMAGED" }] });
  });
  it("an adjustment line has a non-zero difference; a below-reorder row needs whole units", () => {
    const l = { id: ID(1), item: { id: ID(2), code: "A", name: "A" }, batchId: ID(3), batchNo: "B", expiryDate: "2027-01-01", differenceUnits: -1, reason: "EXPIRED", note: null, valuePaise: 100 };
    ok(adjustmentLine, l);
    bad(adjustmentLine, { ...l, differenceUnits: 0 });
    bad(adjustmentLine, { ...l, valuePaise: -1 });
    bad(adjustmentLine, { ...l, reason: "STOLEN" });
    const row = { itemId: ID(1), itemCode: "A", itemName: "A", itemKind: "DRUG", essential: true, usableUnits: 5, reorderLevel: null, maxLevel: null, onOrderUnits: 0, inTransitUnits: 0, bounces30: 3, bouncedOften: true, suggestedUnits: 0 };
    ok(belowReorderRow, row);
    bad(belowReorderRow, { ...row, suggestedUnits: -1 });
    bad(belowReorderRow, { ...row, usableUnits: 1.5 });
  });
});
