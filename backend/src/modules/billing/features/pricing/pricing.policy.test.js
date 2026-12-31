// Price resolution, the pure rule (spec section 3.5): the list's doctor row,
// then its generic row; then, only when the list falls back to cash, the same
// two in CASH; otherwise NO_TARIFF with the reason. One table row per case of
// spec section 8.
import { describe, expect, it } from "vitest";
import { pickTariff } from "./pricing.policy.js";

const LIST = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CASH = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const E = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const row = (id, priceListId, doctorId, amountPaise) => ({ id, priceListId, doctorId, amountPaise });
const listD = row("t-list-d", LIST, D, 90_000);
const listGeneric = row("t-list", LIST, null, 80_000);
const cashD = row("t-cash-d", CASH, D, 70_000);
const cashGeneric = row("t-cash", CASH, null, 60_000);
const listE = row("t-list-e", LIST, E, 95_000);

const priced = (r, basis) => ({ status: "PRICED", amountPaise: r.amountPaise, tariffId: r.id, priceListId: r.priceListId, basis });
const noTariff = (reason) => ({ status: "NO_TARIFF", reason });

describe("pickTariff (spec section 8 table)", () => {
  it.each([
    ["list D, list generic, cash D, cash generic; fallback on; D asked", [listD, listGeneric, cashD, cashGeneric], true, D, priced(listD, "LIST_DOCTOR")],
    ["the same; fallback off", [listD, listGeneric, cashD, cashGeneric], false, D, priced(listD, "LIST_DOCTOR")],
    ["list generic, cash D; fallback on; D asked: the list wins over a cash doctor price", [listGeneric, cashD], true, D, priced(listGeneric, "LIST")],
    ["cash D, cash generic; fallback on; D asked", [cashD, cashGeneric], true, D, priced(cashD, "CASH_DOCTOR")],
    ["cash generic; fallback on; D asked", [cashGeneric], true, D, priced(cashGeneric, "CASH")],
    ["cash generic; fallback off; D asked", [cashGeneric], false, D, noTariff("NOT_IN_LIST")],
    ["nothing; fallback on; no doctor", [], true, null, noTariff("NOT_IN_LIST_OR_CASH")],
    ["nothing; fallback off; no doctor", [], false, null, noTariff("NOT_IN_LIST")],
    ["list E only; fallback off; D asked: another doctor's price is never used", [listE], false, D, noTariff("NOT_IN_LIST")],
    ["list E only; fallback on; D asked; cash has nothing", [listE], true, D, noTariff("NOT_IN_LIST_OR_CASH")],
    ["list D only; no doctor asked: a doctor's price is never used for no doctor", [listD], false, null, noTariff("NOT_IN_LIST")],
    ["cash D only; fallback on; no doctor asked", [cashD], true, null, noTariff("NOT_IN_LIST_OR_CASH")],
  ])("%s", (_, rows, fallbackToCash, doctorId, expected) => {
    let got;
    // A missing tariff never blocks care: no row is an answer, never an error.
    expect(() => {
      got = pickTariff({ rows, priceListId: LIST, cashListId: CASH, fallbackToCash, doctorId });
    }).not.toThrow();
    expect(got).toEqual(expected);
  });

  it("asking the CASH list itself gives LIST_DOCTOR or LIST, whatever the flag says", () => {
    for (const fallbackToCash of [false, true]) {
      expect(pickTariff({ rows: [cashD, cashGeneric], priceListId: CASH, cashListId: CASH, fallbackToCash, doctorId: D })).toEqual(priced(cashD, "LIST_DOCTOR"));
      expect(pickTariff({ rows: [cashD, cashGeneric], priceListId: CASH, cashListId: CASH, fallbackToCash, doctorId: null })).toEqual(priced(cashGeneric, "LIST"));
      expect(pickTariff({ rows: [], priceListId: CASH, cashListId: CASH, fallbackToCash, doctorId: null })).toEqual(noTariff("NOT_IN_LIST"));
    }
  });

  it("zero is a price", () => {
    const free = row("t-free", LIST, null, 0);
    expect(pickTariff({ rows: [free], priceListId: LIST, cashListId: CASH, fallbackToCash: false, doctorId: null })).toEqual(priced(free, "LIST"));
  });

  it("ids compare without regard to letter case", () => {
    expect(pickTariff({ rows: [listD], priceListId: LIST.toUpperCase(), cashListId: CASH, fallbackToCash: false, doctorId: D.toUpperCase() })).toEqual(priced(listD, "LIST_DOCTOR"));
  });

  it("two rows for one key on one day throw (the exclusion constraint forbids them)", () => {
    const twin = row("t-list-2", LIST, null, 81_000);
    expect(() => pickTariff({ rows: [listGeneric, twin], priceListId: LIST, cashListId: CASH, fallbackToCash: false, doctorId: null })).toThrow(/two prices/);
    expect(() => pickTariff({ rows: [listD, { ...listD, id: "t-list-d-2" }], priceListId: LIST, cashListId: CASH, fallbackToCash: false, doctorId: D })).toThrow(/two prices/);
    expect(() => pickTariff({ rows: [cashGeneric, { ...cashGeneric, id: "t-cash-2" }], priceListId: LIST, cashListId: CASH, fallbackToCash: true, doctorId: null })).toThrow(/two prices/);
  });
});
