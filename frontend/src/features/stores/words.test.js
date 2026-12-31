import { describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { STORES_PROBLEM_WORDS, storesRefusalText, orderStatusWords } from "./words.js";
import { storesKeys } from "./stores.keys.js";
import { storesRoutes } from "./routes.jsx";

describe("stores feature skeleton", () => {
  it("has words for every code of the slice, never a raw code", () => {
    for (const code of ["no_rate_contract", "rate_contract_changed", "stock_changed", "not_receivable", "receipt_over_due", "order_not_changeable", "indent_not_open", "issue_state_changed", "issue_over_request", "count_open", "count_not_open", "count_lines_missing", "count_line_frozen", "store_not_countable", "non_formulary_not_approved", "non_formulary_pending", "non_formulary_not_needed", "no_adjustment_needed", "approval_pending_for_store"]) {
      expect(Object.values(PROBLEM)).toContain(code);
      expect(STORES_PROBLEM_WORDS[code], code).toMatch(/\w/);
      expect(STORES_PROBLEM_WORDS[code]).not.toContain(code);
    }
  });
  it("falls back to the generic message and says Unknown for an unknown state", () => {
    expect(storesRefusalText({ name: "ApiError", code: "nope", message: "Plain", status: 409 })).toBe("Plain");
    expect(orderStatusWords("PARTLY_RECEIVED")).toBe("Partly received");
    expect(orderStatusWords("x")).toBe("Unknown");
  });
  it("keys sit under one root, and no route exists until the builders add them", () => {
    expect(storesKeys.order("a")[0]).toBe("stores");
    expect(storesKeys.stores[0]).toBe("stores");
    expect(Array.isArray(storesRoutes)).toBe(true);
  });
});
