// Day close rules without the database (spec slice 10, M10 and M12): totals, differences, why a day cannot be closed,
// and the accounts CSV (formula-like cells escaped, no patient names).
import { describe, expect, it } from "vitest";
import { blockedBy, csvCell, csvLine, dayCsv, dayDifferences, dayTotals, hasDifference, CSV_HEADER } from "./day-close.policy.js";

const day = {
  receipts: { CASH: { count: 3, amountPaise: 150_000 }, CARD: { count: 1, amountPaise: 40_000 } },
  refunds: { CASH: { count: 1, amountPaise: 20_000 } },
  expectedCashPaise: 230_000,
  countedCashPaise: 230_000,
};

describe("dayTotals", () => {
  it("lists all three modes, with zero for a mode with nothing, and adds them up", () => {
    const t = dayTotals(day);
    expect(t.receipts).toEqual([
      { mode: "CASH", count: 3, amountPaise: 150_000 },
      { mode: "CARD", count: 1, amountPaise: 40_000 },
      { mode: "UPI", count: null, amountPaise: 0 },
    ]);
    expect(t.refunds.map((r) => r.mode)).toEqual(["CASH", "CARD", "UPI"]);
    expect(t).toMatchObject({ receiptCount: 4, refundCount: 1, receiptsPaise: 190_000, refundsPaise: 20_000, netPaise: 170_000 });
    expect(t.cash).toEqual({ receivedPaise: 150_000, refundedPaise: 20_000, netPaise: 130_000 });
    expect(t.card).toEqual({ receivedPaise: 40_000, refundedPaise: 0, netPaise: 40_000 });
    expect(t.upi).toEqual({ receivedPaise: 0, refundedPaise: 0, netPaise: 0 });
  });

  it("takes a stored day's counts as given, and a day with refunds above receipts nets below zero", () => {
    const t = dayTotals({ receipts: {}, refunds: { UPI: { amountPaise: 5_000 } }, expectedCashPaise: 0, countedCashPaise: 0, receiptCount: 2, refundCount: 1 });
    expect(t).toMatchObject({ receiptCount: 2, refundCount: 1, netPaise: -5_000 });
    expect(t.upi.netPaise).toBe(-5_000);
  });
});

describe("dayDifferences", () => {
  const totals = dayTotals(day);
  it("is zero everywhere when the cash is counted back and the terminals settled what the day took net of refunds", () => {
    const d = dayDifferences(totals, { cardSettledPaise: 40_000, upiSettledPaise: 0 });
    expect(d).toEqual({ cashPaise: 0, cardPaise: 0, upiPaise: 0 });
    expect(hasDifference(d)).toBe(false);
  });
  it("is signed: counted less expected, settled less received net of refunds", () => {
    const short = dayDifferences({ ...totals, countedCashPaise: 229_000 }, { cardSettledPaise: 41_000, upiSettledPaise: 500 });
    expect(short).toEqual({ cashPaise: -1_000, cardPaise: 1_000, upiPaise: 500 });
    expect(hasDifference(short)).toBe(true);
  });
  it("a single non-zero difference is enough to need a reason", () => {
    expect(hasDifference({ cashPaise: 0, cardPaise: 0, upiPaise: -1 })).toBe(true);
  });
});

describe("blockedBy", () => {
  it("a day is closed only after it ended, and only with no open session", () => {
    expect(blockedBy({ businessDate: "2026-12-16", today: "2026-12-16", openSessions: 0 })).toBe("TODAY_OR_FUTURE");
    expect(blockedBy({ businessDate: "2026-12-17", today: "2026-12-16", openSessions: 0 })).toBe("TODAY_OR_FUTURE");
    expect(blockedBy({ businessDate: "2026-12-15", today: "2026-12-16", openSessions: 2 })).toBe("OPEN_SESSIONS");
    expect(blockedBy({ businessDate: "2026-12-15", today: "2026-12-16", openSessions: 0 })).toBeNull();
  });
});

describe("csvCell: spreadsheet formula injection (M12)", () => {
  it.each(["=1+1", "+91 98", "-5", "@SUM(A1)", "\t=1", "\r=1"])("prefixes %j with an apostrophe", (text) => {
    expect(csvCell(text).replace(/^"/, "")).toMatch(/^'/);
  });
  it("leaves ordinary text and numbers alone, and writes null as empty", () => {
    expect(csvCell("RC-2627-000001")).toBe("RC-2627-000001");
    expect(csvCell(1250)).toBe("1250");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });
  it("quotes a cell with a comma, quote or line break, doubling quotes, and escapes a formula inside the quotes", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell('=HYPERLINK("x","y")')).toBe(`"'=HYPERLINK(""x"",""y"")"`);
  });
  it("a formula that follows the first character is not touched", () => {
    expect(csvCell("A=1")).toBe("A=1");
  });
  it("csvLine joins cells with commas", () => {
    expect(csvLine(["a", "=b", null])).toBe("a,'=b,");
  });
});

describe("dayCsv", () => {
  const rows = [
    { type: "RECEIPT", number: "RC-2627-000001", businessDate: "2026-12-15", timeIst: "23:59:59", counter: "Counter 1", mode: "CARD", reference: "=cmd|' /C calc'!A0", amountPaise: 125_050, receiptNo: null, reason: null, kind: "CHARGES" },
    { type: "REFUND", number: "RF-2627-000001", businessDate: "2026-12-15", timeIst: "00:00:00", counter: "Counter 1", mode: "CASH", reference: null, amountPaise: 5, receiptNo: "RC-2627-000001", reason: "Test not done", kind: "DEPOSIT" },
  ];
  it("is a header and a row per receipt and refund, CRLF lines, plain rupees, with the formula-like reference escaped", () => {
    const lines = dayCsv(rows).split("\r\n");
    expect(lines.at(-1)).toBe("");
    expect(lines[0]).toBe(CSV_HEADER.join(","));
    expect(lines[1]).toBe("RECEIPT,RC-2627-000001,2026-12-15,23:59:59,Counter 1,CARD,'=cmd|' /C calc'!A0,1250.50,,,CHARGES");
    expect(lines[2]).toBe("REFUND,RF-2627-000001,2026-12-15,00:00:00,Counter 1,CASH,,0.05,RC-2627-000001,Test not done,DEPOSIT");
    expect(lines).toHaveLength(4);
  });
  it("has no column for a patient, a name or a note", () => {
    expect(CSV_HEADER.join(",")).not.toMatch(/patient|name|uhid|note|mobile/);
  });
  it("is just the header for an empty day", () => {
    expect(dayCsv([])).toBe(`${CSV_HEADER.join(",")}\r\n`);
  });
  it("refuses an amount that is not whole paise", () => {
    expect(() => dayCsv([{ ...rows[0], amountPaise: 12.5 }])).toThrow(TypeError);
    expect(() => dayCsv([{ ...rows[0], amountPaise: -1 }])).toThrow(TypeError);
  });
});
