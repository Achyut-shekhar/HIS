import { describe, expect, it } from "vitest";
import { duplicateTestWords } from "../../opd/orders/orders-form.js";
import { fromUhidText } from "./from-uhid.js";
import { clashDetailText, mergeRefusalText } from "./merge-words.js";

describe("from UHID tags and merge words", () => {
  it("tags only rows from another record", () => {
    expect(fromUhidText(null)).toBe("");
    expect(fromUhidText("48219937010", "48219937010")).toBe("");
    expect(fromUhidText("48219937010")).toBe("from UHID 4821 9937 010");
  });
  it("the duplicate-test warning names the merged record's UHID only when there is one", () => {
    const day = (d) => d;
    expect(duplicateTestWords({ orderedOn: "2026-12-12", daysAgo: 5 }, day)).not.toContain("UHID");
    expect(duplicateTestWords({ orderedOn: "2026-12-12", daysAgo: 5, fromUhid: "48219937010" }, day)).toContain("from UHID 4821 9937 010");
  });
  it("every merge problem code has plain words, and clash details are only dates and counts", () => {
    for (const code of ["patient_merged", "merge_blocked", "merge_stale", "merge_pending_exists", "merge_same_record", "merge_survivor_unknown", "merge_already_reversed", "merge_warnings_not_acknowledged"]) {
      expect(mergeRefusalText({ code, message: "raw server text" })).not.toBe("raw server text");
    }
    expect(clashDetailText({ detail: { serviceDate: "2026-12-17", visitCount: 2 } }, (d) => d)).toBe("on 2026-12-17, 2 visits");
  });
});
