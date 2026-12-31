// What a visit's fee is, from its rows, and the statement's lines and totals (pure).
import { describe, expect, it } from "vitest";
import { chargeDoctor, feeOf, statementTotals, toStatementLine } from "./charges.policy.js";

const charge = (amountPaise, { cash = true, receiptId = null, payablePaise = amountPaise, discount = null, refund = null, reversed = false } = {}) => ({
  kind: "CHARGE",
  id: "c1",
  amountPaise,
  cash,
  receiptId,
  reversed,
  payablePaise,
  discount,
  refund,
});
const exception = () => ({ kind: "EXCEPTION", amountPaise: null, cash: true, receiptId: null, reversed: false, payablePaise: null, discount: null, refund: null });
const approved = (amountPaise) => ({ id: "d1", status: "APPROVED", amountPaise, reasonCode: "STAFF" });

describe("feeOf", () => {
  it.each([
    ["no rows", [], null],
    ["an exception", [exception()], { status: "NO_TARIFF", amountPaise: null, receiptId: null }],
    ["a panel charge", [charge(80_000, { cash: false })], { status: "PANEL", amountPaise: 80_000, receiptId: null }],
    ["a zero cash charge", [charge(0)], { status: "FREE", amountPaise: 0, receiptId: null }],
    ["an unpaid cash charge", [charge(50_000)], { status: "DUE", amountPaise: 50_000, receiptId: null }],
    ["a paid cash charge", [charge(50_000, { receiptId: "r1" })], { status: "PAID", amountPaise: 50_000, receiptId: "r1" }],
    ["one paid and one unpaid", [charge(50_000, { receiptId: "r1" }), charge(20_000)], { status: "DUE", amountPaise: 20_000, receiptId: null }],
    ["a zero charge beside a paid one", [charge(0), charge(50_000, { receiptId: "r2" })], { status: "PAID", amountPaise: 50_000, receiptId: "r2" }],
    // Slice 10a: the amount a status speaks of is the payable, and a discount that covers it all leaves nothing to collect.
    ["an unpaid charge with a discount", [charge(50_000, { payablePaise: 30_000, discount: approved(20_000) })], { status: "DUE", amountPaise: 30_000, receiptId: null }],
    ["a charge a discount covers all of", [charge(50_000, { payablePaise: 0, discount: approved(50_000) })], { status: "FREE", amountPaise: 0, receiptId: null }],
    ["a paid discounted charge", [charge(50_000, { payablePaise: 30_000, receiptId: "r3", discount: approved(20_000) })], { status: "PAID", amountPaise: 30_000, receiptId: "r3" }],
    ["a reversed charge", [charge(50_000, { reversed: true })], { status: "REVERSED", amountPaise: 0, receiptId: null }],
    ["a refunded (reversed, paid) charge", [charge(50_000, { receiptId: "r4", reversed: true })], { status: "REVERSED", amountPaise: 0, receiptId: null }],
  ])("%s", (_, rows, fee) => {
    if (fee === null) expect(feeOf(rows)).toBeNull();
    else expect(feeOf(rows)).toMatchObject(fee);
  });

  it("names the fee charge, its payable, its discount and its refund", () => {
    const refund = { id: "f1", status: "PENDING", number: null };
    const fee = feeOf([charge(50_000, { receiptId: "r1", refund })]);
    expect(fee).toMatchObject({ chargeId: "c1", payablePaise: 50_000, discount: null, refund });
    const discounted = feeOf([charge(50_000, { payablePaise: 30_000, discount: approved(20_000) })]);
    expect(discounted.discount).toEqual(approved(20_000));
  });
});

describe("chargeDoctor", () => {
  it("names the visit's doctor only on a service priced per doctor", () => {
    expect(chargeDoctor({ doctorPricing: true }, "d1")).toBe("d1");
    expect(chargeDoctor({ doctorPricing: false }, "d1")).toBeNull();
  });
});

const row = (over) => ({
  chargeId: "c",
  sourceType: "OPD_ORDER_ITEM",
  entryType: "CHARGE",
  name: "X-ray",
  amountPaise: 100_000,
  payablePaise: 100_000,
  paidPaise: 0,
  discount: null,
  refund: null,
  serviceDate: "2026-12-16",
  cash: true,
  receiptNo: null,
  reversed: false,
  ...over,
});

describe("statementTotals", () => {
  const identity = (t) => t.chargedPaise - t.reversedPaise === t.discountPaise + t.paidPaise + t.duePaise + t.panelPaise;

  it("keeps charged - reversed = discount + paid + due + panel with discounts and refunds", () => {
    const rows = [
      row({ amountPaise: 100_000, payablePaise: 80_000, discount: approved(20_000) }), // unpaid, discounted: due 80k, discount 20k
      row({ amountPaise: 50_000, payablePaise: 40_000, paidPaise: 40_000, receiptNo: "RC-1", discount: approved(10_000) }), // paid
      row({ amountPaise: 30_000, payablePaise: 30_000, cash: false }), // panel
      row({ amountPaise: 70_000, payablePaise: 70_000, paidPaise: 70_000, receiptNo: "RC-2", reversed: true }), // refunded
      row({ entryType: "REVERSAL", amountPaise: 70_000, payablePaise: 70_000 }),
    ];
    const t = statementTotals(rows);
    expect(t).toEqual({
      chargedPaise: 250_000,
      reversedPaise: 70_000,
      discountPaise: 30_000,
      paidPaise: 40_000,
      duePaise: 80_000,
      panelPaise: 30_000,
      refundedPaise: 70_000,
    });
    expect(identity(t)).toBe(true);
  });

  it("counts a reversed discounted charge as nothing, its discount included (M6)", () => {
    const rows = [
      row({ amountPaise: 100_000, payablePaise: 60_000, discount: approved(40_000), reversed: true }),
      row({ entryType: "REVERSAL", amountPaise: 100_000, payablePaise: 100_000 }),
    ];
    const t = statementTotals(rows);
    expect(t).toMatchObject({ chargedPaise: 100_000, reversedPaise: 100_000, discountPaise: 0, duePaise: 0, paidPaise: 0 });
    expect(identity(t)).toBe(true);
  });

  it("a pending discount changes nothing in the totals", () => {
    const t = statementTotals([row({ discount: { id: "d", status: "PENDING", amountPaise: 20_000, reasonCode: "STAFF" } })]);
    expect(t).toMatchObject({ discountPaise: 0, duePaise: 100_000 });
    expect(identity(t)).toBe(true);
  });
});

describe("toStatementLine", () => {
  it("carries the payable, the discount and the refund of the line", () => {
    const refund = { id: "f", status: "PAID", number: "RF-2627-000001" };
    const line = toStatementLine(row({ payablePaise: 60_000, discount: approved(40_000), refund, receiptNo: "RC-9" }));
    expect(line).toMatchObject({ kind: "ORDER", amountPaise: 100_000, payablePaise: 60_000, discount: approved(40_000), refund, paid: { receiptNo: "RC-9" } });
  });
});
