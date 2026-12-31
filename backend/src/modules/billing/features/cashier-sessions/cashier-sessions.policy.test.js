// Closing a cashier session (pure).
import { describe, expect, it } from "vitest";
import { closingProblem, expectedCash } from "./cashier-sessions.policy.js";

const totals = (cash, card = 0, upi = 0) => [
  { mode: "CASH", count: 1, amountPaise: cash },
  { mode: "CARD", count: 1, amountPaise: card },
  { mode: "UPI", count: 1, amountPaise: upi },
];

describe("expectedCash", () => {
  it("is the opening float plus the cash receipts; card and UPI are not in the drawer", () => {
    expect(expectedCash(100_000, totals(50_000, 70_000, 9_000))).toBe(150_000);
    expect(expectedCash(0, [])).toBe(0);
  });
});

describe("closingProblem", () => {
  it("a count that differs from the expected cash needs a reason; an exact count does not", () => {
    expect(closingProblem({ countedCashPaise: 100, differenceReason: null }, 100)).toBeNull();
    expect(closingProblem({ countedCashPaise: 99, differenceReason: "Short by one" }, 100)).toBeNull();
    expect(closingProblem({ countedCashPaise: 101, differenceReason: null }, 100)).toEqual({ field: "differenceReason", message: expect.any(String) });
  });
});
