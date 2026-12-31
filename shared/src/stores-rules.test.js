import { describe, expect, it } from "vitest";
import * as billing from "./billing-control-rules.js";
import * as limits from "./approval-limit-rules.js";
import {
  ADJUSTMENT_TRANSITIONS,
  COUNT_TRANSITIONS,
  DEFAULT_PURCHASE_LIMITS,
  INDENT_TRANSITIONS,
  ISSUE_TRANSITIONS,
  ORDER_TRANSITIONS,
  adjustmentValuePaise,
  belowReorder,
  canMove,
  classifyReceiptBatch,
  countDifference,
  countLineProblem,
  deciderLimit,
  differenceValuePaise,
  expectedDateProblem,
  highlightReason,
  indentStatusFromLines,
  initialIssueStatus,
  isHighlighted,
  isOverdue,
  issueCeiling,
  limitDecision,
  mayCancelIndent,
  mayCancelOrder,
  mayShortClose,
  nonFormularyValidAt,
  nonFormularyValidThrough,
  onOrderUnits,
  orderStatusAfterReceipt,
  orderTotalPaise,
  packsDue,
  packsToCover,
  packsToUnits,
  planIssue,
  rateContractStatus,
  receiptLineSummary,
  reorderLevelProblem,
  reorderSuggestion,
  shortfall,
  suggestedPacks,
  systemQuantityAt,
  unitsToPacks,
  usableUnits,
  usualMonthlyUse,
  withinLimit,
} from "./stores-rules.js";

// Synthetic values only. Dates are fixed strings; nothing compares with the real clock.
const TODAY = "2026-12-22";

describe("the limit rules moved to approval-limit-rules.js", () => {
  it("billing re-exports the same functions", () => {
    for (const name of ["deciderLimit", "withinLimit", "limitDecision", "limitText", "limitChangeProblem"]) expect(billing[name]).toBe(limits[name]);
  });
  it("a limit of exactly the amount is allowed, one paisa more is refused", () => {
    const limit = deciderLimit([{ maxPaise: 2_500_000 }]);
    expect(limitDecision(limit, 2_500_000)).toEqual({ allowed: true });
    expect(limitDecision(limit, 2_500_001)).toEqual({ allowed: false, limitPaise: 2_500_000, amountPaise: 2_500_001 });
    expect(withinLimit(limit, 0)).toBe(true);
  });
  it("two roles: the higher wins and no limit beats a number; no row cannot approve", () => {
    expect(deciderLimit([{ maxPaise: 100 }, { maxPaise: 500 }]).maxPaise).toBe(500);
    expect(deciderLimit([{ maxPaise: 100 }, { maxPaise: null }]).unlimited).toBe(true);
    expect(limitDecision(deciderLimit([]), 1)).toEqual({ allowed: false, limitPaise: 0, amountPaise: 1 });
    expect(() => deciderLimit([{ maxPaise: -1 }])).toThrow(RangeError);
  });
  it("the seeded defaults are Rs 2,00,000 and Rs 25,000 for the materials manager, none for the superintendent", () => {
    expect(DEFAULT_PURCHASE_LIMITS.materials_manager).toEqual({ PURCHASE_ORDER: 20_000_000, STOCK_ADJUSTMENT: 2_500_000 });
    expect(DEFAULT_PURCHASE_LIMITS.medical_superintendent).toEqual({ PURCHASE_ORDER: null, STOCK_ADJUSTMENT: null });
  });
});

describe("units and packs", () => {
  it("converts at the pack size, including a pack size of 1", () => {
    expect(packsToUnits(3, 10)).toBe(30);
    expect(packsToUnits(7, 1)).toBe(7);
    expect(packsToUnits(0, 10)).toBe(0);
    expect(unitsToPacks(25, 10)).toEqual({ packs: 2, looseUnits: 5 });
    expect(unitsToPacks(5, 1)).toEqual({ packs: 5, looseUnits: 0 });
    expect(packsToCover(25, 10)).toBe(3);
    expect(packsToCover(20, 10)).toBe(2);
    expect(packsToCover(0, 10)).toBe(0);
  });
  it("refuses hostile numbers", () => {
    for (const bad of [0, -1, 1.5, NaN, Infinity, 10001, "10", null]) expect(() => packsToUnits(1, bad), String(bad)).toThrow(RangeError);
    for (const bad of [-1, 1.5, NaN, "1", undefined]) expect(() => packsToUnits(bad, 10), String(bad)).toThrow(RangeError);
  });
});

describe("reorder levels and the suggestion", () => {
  it("max must not be below reorder, both whole from 0", () => {
    expect(reorderLevelProblem(0, 0)).toBeNull();
    expect(reorderLevelProblem(10, 9)).toBe("MAX_BELOW_REORDER");
    expect(reorderLevelProblem(-1, 5)).toBe("NOT_WHOLE");
    expect(reorderLevelProblem(1.5, 5)).toBe("NOT_WHOLE");
  });
  it("at or below the level is below; a level of 0 lists out of stock; no level lists only bounced often", () => {
    expect(belowReorder({ usable: 10, reorderLevel: 10, bounces30: 0 })).toEqual({ below: true, bouncedOften: false });
    expect(belowReorder({ usable: 11, reorderLevel: 10, bounces30: 0 }).below).toBe(false);
    expect(belowReorder({ usable: 0, reorderLevel: 0, bounces30: 0 }).below).toBe(true);
    expect(belowReorder({ usable: 500, reorderLevel: null, bounces30: 2 }).below).toBe(false);
    expect(belowReorder({ usable: 500, reorderLevel: null, bounces30: 3 })).toEqual({ below: true, bouncedOften: true });
    expect(belowReorder({ usable: 500, reorderLevel: 10, bounces30: 3 }).bouncedOften).toBe(true);
  });
  it("the suggestion is max - usable - on order - in transit, never below 0", () => {
    expect(reorderSuggestion({ maxLevel: 100, usable: 20, onOrder: 30, inTransit: 10 })).toBe(40);
    expect(reorderSuggestion({ maxLevel: 100, usable: 0 })).toBe(100);
    expect(reorderSuggestion({ maxLevel: 100, usable: 100 })).toBe(0);
    expect(reorderSuggestion({ maxLevel: 100, usable: 60, onOrder: 60 })).toBe(0);
    expect(reorderSuggestion({ maxLevel: null, usable: 0 })).toBe(0);
    expect(suggestedPacks(0, 10)).toBe(0);
    expect(suggestedPacks(41, 10)).toBe(5);
    expect(() => reorderSuggestion({ maxLevel: 1, usable: -1 })).toThrow(RangeError);
  });
});

describe("usual use and the highlight", () => {
  it("the monthly use is a third of 90 days", () => {
    expect(usualMonthlyUse(90)).toBe(30);
    expect(usualMonthlyUse(100)).toBe(33.3);
    expect(usualMonthlyUse(0)).toBe(0);
  });
  it("above 1.5 x the usual monthly use is highlighted; exactly 1.5 x is not", () => {
    // 90 units in 90 days: usual 30 a month, so 45 is exactly 1.5 x.
    expect(isHighlighted(45, 90)).toBe(false);
    expect(isHighlighted(46, 90)).toBe(true);
    expect(isHighlighted(1, 90)).toBe(false);
    expect(highlightReason(46, 90)).toBe("ABOVE_USUAL");
    expect(highlightReason(30, 90)).toBeNull();
  });
  it("no history at all highlights any quantity", () => {
    expect(isHighlighted(1, 0)).toBe(true);
    expect(highlightReason(1, 0)).toBe("NO_USE");
  });
  it("refuses a requested quantity below 1", () => {
    expect(() => isHighlighted(0, 10)).toThrow(RangeError);
  });
});

describe("issue picking", () => {
  const b = (batchId, batchNo, expiryDate, onHand) => ({ batchId, batchNo, expiryDate, onHand });
  it("takes the earliest expiry first and skips an expired batch", () => {
    const batches = [b("c", "C", "2027-06-01", 50), b("a", "A", "2026-12-21", 40), b("d", "D", "2027-01-31", 10)];
    expect(planIssue(batches, 30, TODAY)).toEqual({ ok: true, picks: [{ batchId: "d", quantity: 10 }, { batchId: "c", quantity: 20 }] });
    expect(usableUnits(batches, TODAY)).toBe(60);
  });
  it("a batch expiring today is still usable", () => {
    expect(planIssue([b("a", "A", TODAY, 5)], 5, TODAY)).toEqual({ ok: true, picks: [{ batchId: "a", quantity: 5 }] });
  });
  it("two batches with the same expiry: the lower batch number, then the id, every time", () => {
    const x = [b("2", "B2", "2027-01-31", 5), b("1", "B1", "2027-01-31", 5)];
    expect(planIssue(x, 7, TODAY).picks).toEqual([{ batchId: "1", quantity: 5 }, { batchId: "2", quantity: 2 }]);
    expect(planIssue([...x].reverse(), 7, TODAY).picks).toEqual([{ batchId: "1", quantity: 5 }, { batchId: "2", quantity: 2 }]);
    const sameNo = [b("z", "B", "2027-01-31", 3), b("y", "B", "2027-01-31", 3)];
    expect(planIssue(sameNo, 4, TODAY).picks[0].batchId).toBe("y");
  });
  it("more than is usable is refused with what is available; the ceiling is the smaller of what is requested and in stock", () => {
    expect(planIssue([b("a", "A", "2026-01-01", 99)], 1, TODAY)).toEqual({ ok: false, available: 0 });
    expect(issueCeiling({ requested: 100, issuedSoFar: 30, usableStock: 50 })).toBe(50);
    expect(issueCeiling({ requested: 100, issuedSoFar: 30, usableStock: 500 })).toBe(70);
    expect(issueCeiling({ requested: 100, issuedSoFar: 100, usableStock: 500 })).toBe(0);
    expect(issueCeiling({ requested: 100, issuedSoFar: 0, usableStock: 500, closed: true })).toBe(0);
    expect(() => planIssue([], 0, TODAY)).toThrow(RangeError);
  });
});

describe("counts and adjustments", () => {
  const at = (iso) => new Date(iso);
  const rows = [
    { quantity: 100, createdAt: "2026-12-20T05:00:00.000Z" }, // receipt before the count
    { quantity: -10, createdAt: "2026-12-22T04:00:00.000Z" }, // dispense before this line was counted
    { quantity: -5, createdAt: "2026-12-22T06:00:00.000Z" }, // dispense after this line was counted
  ];
  it("the system quantity is the ledger total at the moment the line was counted", () => {
    const countedAt = "2026-12-22T05:00:00.000Z";
    expect(systemQuantityAt(rows, countedAt)).toBe(90);
    // counted 90 with a dispense after the counting: no difference.
    expect(countDifference(90, systemQuantityAt(rows, countedAt))).toBe(0);
    // had the line been counted after the later dispense, 85 would be the system quantity.
    expect(systemQuantityAt(rows, at("2026-12-22T06:30:00.000Z"))).toBe(85);
    expect(systemQuantityAt(rows, "2026-12-19T00:00:00.000Z")).toBe(0);
  });
  it("a movement at the very instant of counting is counted in", () => {
    expect(systemQuantityAt([{ quantity: 7, createdAt: "2026-12-22T05:00:00.000Z" }], "2026-12-22T05:00:00.000Z")).toBe(7);
  });
  it("refuses a counted time that is not an instant", () => {
    expect(() => systemQuantityAt(rows, "not a time")).toThrow(RangeError);
  });
  it("the difference is counted minus system", () => {
    expect(countDifference(8, 10)).toBe(-2);
    expect(countDifference(12, 10)).toBe(2);
    expect(() => countDifference(-1, 10)).toThrow(RangeError);
  });
  it("the value is |difference| x cost per unit, rounded up to a paisa; the sign does not matter", () => {
    expect(differenceValuePaise(-3, 1000, 10)).toBe(300);
    expect(differenceValuePaise(3, 1000, 10)).toBe(300);
    expect(differenceValuePaise(1, 1001, 10)).toBe(101); // 100.1 rounds up
    expect(differenceValuePaise(0, 1000, 10)).toBe(0);
    expect(differenceValuePaise(5, 7, 1)).toBe(35);
    expect(adjustmentValuePaise([{ difference: -3, costPackPaise: 1000, packSize: 10 }, { difference: 2, costPackPaise: 500, packSize: 1 }])).toBe(1300);
    expect(adjustmentValuePaise([])).toBe(0);
    expect(() => differenceValuePaise(1.5, 1, 1)).toThrow(RangeError);
    expect(() => differenceValuePaise(1, -1, 1)).toThrow(RangeError);
    expect(() => differenceValuePaise(1, 1, 0)).toThrow(RangeError);
  });
  it("a count line needs a count, and a reason when it differs (Other also a note)", () => {
    expect(countLineProblem({ counted: null, difference: null })).toBe("NOT_COUNTED");
    expect(countLineProblem({ counted: 5, difference: 0 })).toBeNull();
    expect(countLineProblem({ counted: 4, difference: -1 })).toBe("NEEDS_REASON");
    expect(countLineProblem({ counted: 4, difference: -1, reason: "GUESS" })).toBe("NEEDS_REASON");
    expect(countLineProblem({ counted: 4, difference: -1, reason: "OTHER", note: " " })).toBe("NEEDS_NOTE");
    expect(countLineProblem({ counted: 4, difference: -1, reason: "OTHER", note: "box wet" })).toBeNull();
    expect(countLineProblem({ counted: 4, difference: -1, reason: "DAMAGED" })).toBeNull();
  });
});

describe("purchase orders, receipts and their states", () => {
  it("totals are packs x rate, and a hostile line throws", () => {
    expect(orderTotalPaise([{ packs: 10, ratePackPaise: 12_550 }, { packs: 1, ratePackPaise: 0 }])).toBe(125_500);
    expect(orderTotalPaise([])).toBe(0);
    expect(() => orderTotalPaise([{ packs: 0, ratePackPaise: 1 }])).toThrow(RangeError);
    expect(() => orderTotalPaise([{ packs: 1.5, ratePackPaise: 1 }])).toThrow(RangeError);
    expect(() => orderTotalPaise([{ packs: 100_000, ratePackPaise: 5_000_000 }, { packs: 100_000, ratePackPaise: 5_000_000 }, { packs: 100_000, ratePackPaise: 5_000_000 }, { packs: 100_000, ratePackPaise: 5_000_000 }])).toThrow(RangeError);
  });
  it("what is due, on order and overdue", () => {
    expect(packsDue(10, 4)).toBe(6);
    expect(packsDue(10, 10)).toBe(0);
    expect(packsDue(10, 12)).toBe(0);
    expect(
      onOrderUnits([
        { status: "APPROVED", orderedPacks: 10, acceptedPacks: 4, packSize: 10 },
        { status: "WAITING", orderedPacks: 10, acceptedPacks: 0, packSize: 10 },
        { status: "SHORT_CLOSED", orderedPacks: 10, acceptedPacks: 2, packSize: 10 },
        { status: "PARTLY_RECEIVED", orderedPacks: 2, acceptedPacks: 1, packSize: 1 },
      ]),
    ).toBe(61);
    expect(isOverdue({ status: "APPROVED", expectedDate: "2026-12-21" }, TODAY)).toBe(true);
    expect(isOverdue({ status: "APPROVED", expectedDate: TODAY }, TODAY)).toBe(false);
    expect(isOverdue({ status: "RECEIVED", expectedDate: "2026-01-01" }, TODAY)).toBe(false);
    expect(isOverdue({ status: "WAITING", expectedDate: "2026-01-01" }, TODAY)).toBe(false);
  });
  it("a batch within 90 days of expiry is rejected, the 91st day is accepted; damaged and excess are never stocked", () => {
    // 2026-12-22 + 90 days = 2027-03-22.
    expect(classifyReceiptBatch({ packs: 5, expiryDate: "2027-03-22" }, TODAY)).toEqual({ acceptedPacks: 0, rejectedPacks: 5, damagedPacks: 0, excessPacks: 0 });
    expect(classifyReceiptBatch({ packs: 5, damagedPacks: 1, excessPacks: 2, expiryDate: "2027-03-23" }, TODAY)).toEqual({ acceptedPacks: 5, rejectedPacks: 0, damagedPacks: 1, excessPacks: 2 });
    expect(() => classifyReceiptBatch({ packs: -1, expiryDate: "2028-01-01" }, TODAY)).toThrow(RangeError);
  });
  it("the receipt view per line and what is still due; over-due is flagged", () => {
    const view = receiptLineSummary({
      orderedPacks: 10,
      receivedBeforePacks: 4,
      receiptDate: TODAY,
      batches: [
        { packs: 3, expiryDate: "2028-01-01", damagedPacks: 1 },
        { packs: 2, expiryDate: "2026-12-30" },
      ],
    });
    expect(view).toMatchObject({ orderedPacks: 10, receivedBeforePacks: 4, acceptedPacks: 3, rejectedPacks: 2, damagedPacks: 1, excessPacks: 0, duePacks: 6, stillDuePacks: 3, over: false });
    expect(receiptLineSummary({ orderedPacks: 10, receivedBeforePacks: 8, receiptDate: TODAY, batches: [{ packs: 3, expiryDate: "2028-01-01" }] }).over).toBe(true);
  });
  it("the order becomes RECEIVED only when nothing is still due", () => {
    expect(orderStatusAfterReceipt([{ orderedPacks: 5, acceptedPacks: 5 }, { orderedPacks: 2, acceptedPacks: 2 }])).toBe("RECEIVED");
    expect(orderStatusAfterReceipt([{ orderedPacks: 5, acceptedPacks: 5 }, { orderedPacks: 2, acceptedPacks: 1 }])).toBe("PARTLY_RECEIVED");
  });
  it("order transitions: cancel before any receipt, short-close after a part receipt, finished states go nowhere", () => {
    expect(mayCancelOrder("WAITING")).toBe(true);
    expect(mayCancelOrder("APPROVED")).toBe(true);
    expect(mayCancelOrder("PARTLY_RECEIVED")).toBe(false);
    expect(mayShortClose("PARTLY_RECEIVED")).toBe(true);
    expect(mayShortClose("APPROVED")).toBe(false);
    for (const done of ["RECEIVED", "REJECTED", "CANCELLED", "SHORT_CLOSED"]) expect(ORDER_TRANSITIONS[done]).toEqual([]);
    expect(canMove(ORDER_TRANSITIONS, "WAITING", "RECEIVED")).toBe(false);
    expect(canMove(ORDER_TRANSITIONS, "BOGUS", "APPROVED")).toBe(false);
    expect(canMove(ORDER_TRANSITIONS, "__proto__", "x")).toBe(false);
  });
});

describe("indents, issues, counts, adjustments", () => {
  it("an indent closes when every line is issued in full or closed with a reason", () => {
    expect(indentStatusFromLines([{ requested: 5, issued: 0, closed: false }])).toBe("SUBMITTED");
    expect(indentStatusFromLines([{ requested: 5, issued: 2, closed: false }, { requested: 1, issued: 1, closed: false }])).toBe("PARTLY_ISSUED");
    expect(indentStatusFromLines([{ requested: 5, issued: 2, closed: true }, { requested: 1, issued: 1, closed: false }])).toBe("CLOSED");
    expect(indentStatusFromLines([{ requested: 5, issued: 0, closed: true }])).toBe("CLOSED");
    expect(indentStatusFromLines([])).toBe("SUBMITTED");
  });
  it("cancelling is for the requester before any issue", () => {
    expect(mayCancelIndent({ status: "SUBMITTED", issuedUnits: 0 })).toBe(true);
    expect(mayCancelIndent({ status: "SUBMITTED", issuedUnits: 1 })).toBe(false);
    expect(mayCancelIndent({ status: "PARTLY_ISSUED", issuedUnits: 0 })).toBe(false);
    expect(INDENT_TRANSITIONS.CLOSED).toEqual([]);
    expect(canMove(INDENT_TRANSITIONS, "PARTLY_ISSUED", "CANCELLED")).toBe(false);
  });
  it("an issue to a store is in transit, to a unit it waits for the acknowledgement", () => {
    expect(initialIssueStatus(true)).toBe("IN_TRANSIT");
    expect(initialIssueStatus(false)).toBe("ISSUED");
    expect(canMove(ISSUE_TRANSITIONS, "IN_TRANSIT", "RECEIVED")).toBe(true);
    expect(canMove(ISSUE_TRANSITIONS, "IN_TRANSIT", "ACKNOWLEDGED")).toBe(false);
    expect(canMove(ISSUE_TRANSITIONS, "ISSUED", "ACKNOWLEDGED")).toBe(true);
  });
  it("a shortfall is the units not received; receiving more than issued is refused", () => {
    expect(shortfall([{ issued: 10, received: 10 }])).toEqual({ short: false, shortUnits: 0 });
    expect(shortfall([{ issued: 10, received: 7 }, { issued: 5, received: 0 }])).toEqual({ short: true, shortUnits: 8 });
    expect(() => shortfall([{ issued: 10, received: 11 }])).toThrow(RangeError);
    expect(() => shortfall([{ issued: 10, received: -1 }])).toThrow(RangeError);
  });
  it("counts and adjustments move only forward", () => {
    expect(canMove(COUNT_TRANSITIONS, "OPEN", "SUBMITTED")).toBe(true);
    expect(canMove(COUNT_TRANSITIONS, "OPEN", "CLOSED")).toBe(true);
    expect(canMove(COUNT_TRANSITIONS, "CLOSED", "OPEN")).toBe(false);
    expect(canMove(COUNT_TRANSITIONS, "SUBMITTED", "OPEN")).toBe(false);
    expect(canMove(ADJUSTMENT_TRANSITIONS, "PENDING", "APPROVED")).toBe(true);
    expect(canMove(ADJUSTMENT_TRANSITIONS, "APPROVED", "REJECTED")).toBe(false);
  });
  it("a rate contract's status on a day: the last day is valid", () => {
    expect(rateContractStatus({ validFrom: TODAY, validTo: null }, TODAY)).toBe("CURRENT");
    expect(rateContractStatus({ validFrom: "2026-12-23", validTo: null }, TODAY)).toBe("UPCOMING");
    expect(rateContractStatus({ validFrom: "2026-01-01", validTo: TODAY }, TODAY)).toBe("CURRENT");
    expect(rateContractStatus({ validFrom: "2026-01-01", validTo: "2026-12-21" }, TODAY)).toBe("ENDED");
  });
  it("an expected date is today or later, within a year", () => {
    expect(expectedDateProblem(TODAY, TODAY)).toBeNull();
    expect(expectedDateProblem("2026-12-21", TODAY)).toBe("IN_THE_PAST");
    expect(expectedDateProblem("2027-12-22", TODAY)).toBeNull();
    expect(expectedDateProblem("2027-12-23", TODAY)).toBe("TOO_FAR");
    expect(expectedDateProblem("2026-02-30", TODAY)).toBe("NOT_A_DATE");
  });
});

describe("non-formulary validity", () => {
  // Approved on 2027-01-01 hospital time. The 30th day after is 2027-01-31, valid to midnight IST.
  const approvedAt = "2027-01-01T10:00:00+05:30";
  it("is valid through day 30 and not from the start of day 31, at midnight IST", () => {
    expect(nonFormularyValidAt({ approvedAt }, "2027-01-31T23:59:59+05:30")).toBe(true);
    expect(nonFormularyValidAt({ approvedAt }, "2027-02-01T00:00:00+05:30")).toBe(false);
    expect(nonFormularyValidAt({ approvedAt }, "2027-01-31T18:29:59Z")).toBe(true); // 23:59:59 IST
    expect(nonFormularyValidAt({ approvedAt }, "2027-01-31T18:30:00Z")).toBe(false); // 00:00:00 IST on 1 Feb
    expect(nonFormularyValidThrough({ approvedAt })).toBe("2027-01-31");
  });
  it("approved late in the evening UTC counts by the hospital day", () => {
    // 2027-01-01T20:00Z is 2027-01-02 01:30 IST: day 30 after is 2027-02-01.
    expect(nonFormularyValidThrough({ approvedAt: "2027-01-01T20:00:00Z" })).toBe("2027-02-01");
  });
  it("an encounter that ends first ends the validity that day", () => {
    const endedAt = "2027-01-10T15:00:00+05:30";
    expect(nonFormularyValidAt({ approvedAt, endedAt }, "2027-01-10T23:59:59+05:30")).toBe(true);
    expect(nonFormularyValidAt({ approvedAt, endedAt }, "2027-01-11T00:00:00+05:30")).toBe(false);
    expect(nonFormularyValidThrough({ approvedAt, endedAt })).toBe("2027-01-10");
    // an encounter that ends after 30 days does not extend it.
    expect(nonFormularyValidThrough({ approvedAt, endedAt: "2027-03-01T00:00:00+05:30" })).toBe("2027-01-31");
  });
  it("is not valid before it was approved is not a case: the day of approval is valid", () => {
    expect(nonFormularyValidAt({ approvedAt }, "2027-01-01T10:00:00+05:30")).toBe(true);
  });
});
