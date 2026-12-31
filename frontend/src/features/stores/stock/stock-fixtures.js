// Test helpers of the stock screens (slice 29, stock builder): synthetic data shaped as shared/src/contracts/stores.js says, every fixture parsed with the
// shared response schema (so a fixture the API would never send fails), and the list of the header's routes so a test fails on any call the header does
// not list. Names and numbers are made up.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  adjustment as adjustmentSchema,
  adjustmentSummary,
  count as countSchema,
  countSummary,
  expiredAnswer,
  indent as indentSchema,
  indentSummary,
  issue as issueSchema,
  issuePlanAnswer,
  issueSummary,
  store as storeSchema,
} from "@his/shared/contracts/stores";
import { uuid } from "../../billing/test-fixtures.js";

export { uuid };
export const AT = "2026-12-20T05:00:00.000Z";
export const WHO = Object.freeze({ staffId: uuid("a7"), fullName: "Zqkeeper Stores" });
export const WARD = Object.freeze({ id: uuid("e1"), code: "WARD-ZQ", name: "Zq ward" });
export const PHARM_UNIT = Object.freeze({ id: uuid("e2"), code: "PHARM-ZQ", name: "Zq pharmacy" });
export const ITEM_A = Object.freeze({ id: uuid("b1"), code: "ZQ-GLOVE", name: "Zq gloves", essential: true });
export const ITEM_B = Object.freeze({ id: uuid("b2"), code: "ZQ-SYR", name: "Zq syringe", essential: false });
export const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];

export const stores = [
  storeSchema.parse({ id: uuid("51"), code: "MAIN", name: "Main store", kind: "MAIN", unit: null, active: true }),
  storeSchema.parse({ id: uuid("52"), code: "OPD_PHARMACY", name: "OPD pharmacy", kind: "PHARMACY", unit: PHARM_UNIT, active: true }),
  storeSchema.parse({ id: uuid("53"), code: "TRANSIT", name: "In transit", kind: "TRANSIT", unit: null, active: true }),
];

export const indentLine = (over = {}) => ({ id: uuid("c1"), item: ITEM_A, requested: 100, issued: 0, closedReason: null, units90: 90, usualMonthlyUse: 30, highlight: null, ...over });
export const indentOf = (over = {}) =>
  indentSchema.parse({
    id: uuid("d1"), number: "IND/2026-27/000001", status: "SUBMITTED", unit: WARD, raisedAt: AT, raisedBy: WHO, lineCount: 1, highlightedCount: 0,
    version: 1, note: null, lines: [indentLine()], youCan: { cancel: false, issue: false }, ...over,
  });
export const indentRow = (over = {}) => indentSummary.parse({ id: uuid("d1"), number: "IND/2026-27/000001", status: "SUBMITTED", unit: WARD, raisedAt: AT, raisedBy: WHO, lineCount: 1, highlightedCount: 0, ...over });

export const planOf = (over = {}) =>
  issuePlanAnswer.parse({
    indent: indentOf({ lines: [indentLine(), indentLine({ id: uuid("c2"), item: ITEM_B, requested: 50, highlight: "ABOVE_USUAL" })], lineCount: 2, youCan: { cancel: false, issue: true } }),
    toStore: false,
    lines: [
      {
        lineId: uuid("c1"), item: ITEM_A, requested: 100, issued: 0, remaining: 100, usableStock: 80, maxIssue: 80, closedReason: null, highlight: null,
        batches: [
          { batchId: uuid("f1"), batchNo: "OLD-1", expiryDate: "2026-06-30", onHand: 10, expired: true },
          { batchId: uuid("f2"), batchNo: "B-SOON", expiryDate: "2027-03-31", onHand: 30, expired: false },
          { batchId: uuid("f3"), batchNo: "B-LATE", expiryDate: "2027-09-30", onHand: 50, expired: false },
        ],
        suggestedPicks: [{ batchId: uuid("f2"), units: 30 }, { batchId: uuid("f3"), units: 50 }],
      },
      { lineId: uuid("c2"), item: ITEM_B, requested: 50, issued: 0, remaining: 50, usableStock: 0, maxIssue: 0, closedReason: null, highlight: "ABOVE_USUAL", batches: [], suggestedPicks: [] },
    ],
    ...over,
  });

export const issueRowOf = (over = {}) => ({ id: uuid("a1"), lineId: uuid("c1"), item: { id: ITEM_A.id, code: ITEM_A.code, name: ITEM_A.name }, batchId: uuid("f2"), batchNo: "B-SOON", expiryDate: "2027-03-31", units: 30, receivedUnits: null, ...over });
export const issueOf = (over = {}) =>
  issueSchema.parse({
    id: uuid("1a"), number: "ISS/2026-27/000001", status: "ISSUED", indentId: uuid("d1"), indentNumber: "IND/2026-27/000001", toUnit: WARD, toStore: null, issuedAt: AT, issuedBy: WHO,
    totalUnits: 30, short: false, shortUnits: 0, version: 1, rows: [issueRowOf()], shortReason: null, receivedAt: null, receivedBy: null, youCan: { acknowledge: true, receive: false }, ...over,
  });
export const issueRow = (over = {}) => issueSummary.parse({ id: uuid("1a"), number: "ISS/2026-27/000001", status: "ISSUED", indentId: uuid("d1"), indentNumber: "IND/2026-27/000001", toUnit: WARD, toStore: null, issuedAt: AT, issuedBy: WHO, totalUnits: 30, short: false, shortUnits: 0, ...over });
export const transferOf = (over = {}) =>
  issueOf({
    id: uuid("1b"), number: "ISS/2026-27/000002", status: "IN_TRANSIT", toUnit: PHARM_UNIT, toStore: { id: uuid("52"), code: "OPD_PHARMACY" }, youCan: { acknowledge: false, receive: true },
    rows: [issueRowOf({ id: uuid("a2") }), issueRowOf({ id: uuid("a3"), batchId: uuid("f3"), batchNo: "B-LATE", expiryDate: "2027-09-30", units: 50 })], totalUnits: 80, ...over,
  });

export const countLine = (over = {}) => ({ id: uuid("71"), item: { id: ITEM_A.id, code: ITEM_A.code, name: ITEM_A.name, kind: "CONSUMABLE" }, batchId: uuid("f2"), batchNo: "B-SOON", expiryDate: "2027-03-31", countedUnits: null, countedAt: null, ...over });
export const countOf = (over = {}) =>
  countSchema.parse({
    id: uuid("c9"), number: "CNT/2026-27/000001", status: "OPEN", store: { id: uuid("51"), code: "MAIN", name: "Main store" }, itemKind: null, startedAt: AT, startedBy: WHO, lineCount: 2, countedCount: 0, adjustmentId: null,
    version: 1, lines: [countLine(), countLine({ id: uuid("72"), batchId: uuid("f3"), batchNo: "B-LATE" })], unrecorded: [], youCan: { record: true, submit: true, cancel: true }, ...over,
  });
export const countRow = (over = {}) => countSummary.parse({ id: uuid("c9"), number: "CNT/2026-27/000001", status: "OPEN", store: { id: uuid("51"), code: "MAIN", name: "Main store" }, itemKind: null, startedAt: AT, startedBy: WHO, lineCount: 2, countedCount: 0, adjustmentId: null, ...over });

export const adjustmentLine = (over = {}) => ({ id: uuid("81"), item: { id: ITEM_A.id, code: ITEM_A.code, name: ITEM_A.name }, batchId: uuid("f2"), batchNo: "B-SOON", expiryDate: "2027-03-31", differenceUnits: -4, reason: "DAMAGED", note: null, valuePaise: 4000, ...over });
export const adjustmentRow = (over = {}) =>
  adjustmentSummary.parse({
    id: uuid("ad"), number: "ADJ/2026-27/000001", source: "COUNT", status: "PENDING", store: { id: uuid("51"), code: "MAIN", name: "Main store" }, valuePaise: 4000, lineCount: 1, proposedBy: WHO, proposedAt: AT,
    decidedBy: null, decidedAt: null, approvalRequestId: uuid("a9"), countId: uuid("c9"), blockedBy: null, ...over,
  });
export const adjustmentOf = (over = {}) => adjustmentSchema.parse({ ...adjustmentRow(), lines: [adjustmentLine()], ...over });
export const expired = (over = {}) =>
  expiredAnswer.parse({
    rows: [{ store: { id: uuid("51"), code: "MAIN", name: "Main store" }, item: ITEM_A, batchId: uuid("f1"), batchNo: "OLD-1", expiryDate: "2026-06-30", onHand: 10, valuePaise: 10000 }],
    totalValuePaise: 10000, writeOffWaiting: [], ...over,
  });

// ---- The header's routes: a test fails on any call the header does not list.
const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/stores.js"), "utf8");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ROUTES = HEADER.split("\n")
  .map((l) => /^\/\/\s{1,4}(GET|POST|PUT)\s+(\/pharmacy\/\S+)/.exec(l))
  .filter(Boolean)
  .map(([, method, path]) => ({ method, path: path.split("?")[0].replace(/,$/, "") }));
export const inHeader = (call) => {
  const path = call.path.replace(UUID, ":id").split("?")[0];
  return ROUTES.some((r) => r.method === call.method && r.path.replace(/:[A-Za-z]+/g, ":id") === path);
};
/** Fails for any recorded call the header does not list (CSRF and /auth/me left out). `extra`: other allowed "METHOD path" calls. */
export function noStrangeCalls(api, expect, extra = []) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    if (extra.some((e) => `${c.method} ${c.path.replace(UUID, ":id")}` === e)) continue;
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/stores.js`).toBe(true);
  }
}
