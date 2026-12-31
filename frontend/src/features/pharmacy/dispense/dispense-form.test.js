import { describe, expect, it } from "vitest";
import { buildRequest, initialRows } from "./dispense-form.js";

const LINES = [
  { prescriptionLineId: "l1", suggestedQuantity: 9 },
  { prescriptionLineId: "l2", suggestedQuantity: null },
];

describe("dispense form", () => {
  it("pre-fills the suggestion and leaves the rest empty", () => {
    expect(initialRows(LINES)).toEqual({
      l1: { quantity: "9", bounce: false, reason: "", note: "" },
      l2: { quantity: "", bounce: false, reason: "", note: "" },
    });
  });

  it("builds quantity and bounce lines to the API's shape, with no price", () => {
    const rows = { ...initialRows(LINES), l2: { quantity: "", bounce: true, reason: "OUT_OF_STOCK", note: "  none   left " } };
    expect(buildRequest(LINES, rows)).toEqual({
      body: { lines: [{ prescriptionLineId: "l1", quantity: 9 }, { prescriptionLineId: "l2", bounce: { reason: "OUT_OF_STOCK", note: "none left" } }] },
    });
    rows.l2.note = "";
    expect(buildRequest(LINES, rows).body.lines[1]).toEqual({ prescriptionLineId: "l2", bounce: { reason: "OUT_OF_STOCK" } });
  });

  it.each(["", "0", "-1", "1.5", "1e3", "abc", "1234567", " "])("refuses the quantity %j", (quantity) => {
    const rows = { ...initialRows(LINES), l1: { quantity, bounce: false, reason: "", note: "" }, l2: { quantity: "2", bounce: false, reason: "", note: "" } };
    expect(Object.keys(buildRequest(LINES, rows).errors)).toEqual(["l1"]);
  });

  it("refuses a bounce without a known reason", () => {
    const rows = { ...initialRows(LINES), l2: { quantity: "", bounce: true, reason: "BECAUSE", note: "" } };
    expect(buildRequest(LINES, rows).errors.l2).toMatch(/why/);
  });
});
