// classifyTariff (spec section 4.2): a row's state on a hospital date.
import { describe, expect, it } from "vitest";
import { classifyTariff, TARIFF_STATE } from "./tariffs.policy.js";

const TODAY = "2027-01-10";
const state = (validFrom, validTo) => classifyTariff({ validFrom, validTo }, TODAY);

describe("classifyTariff", () => {
  it("CANCELLED when validTo = validFrom, whatever the date", () => {
    expect(state("2027-01-20", "2027-01-20")).toBe(TARIFF_STATE.CANCELLED);
    expect(state(TODAY, TODAY)).toBe(TARIFF_STATE.CANCELLED);
    expect(state("2026-12-01", "2026-12-01")).toBe(TARIFF_STATE.CANCELLED);
  });

  it("FUTURE when it starts after today (ended or not)", () => {
    expect(state("2027-01-11", null)).toBe(TARIFF_STATE.FUTURE);
    expect(state("2027-01-11", "2027-02-01")).toBe(TARIFF_STATE.FUTURE);
  });

  it("ENDED when it ended on or before today: the end day itself is not covered", () => {
    expect(state("2027-01-01", TODAY)).toBe(TARIFF_STATE.ENDED);
    expect(state("2026-01-01", "2026-06-01")).toBe(TARIFF_STATE.ENDED);
  });

  it("CURRENT when it started on or before today and has not ended", () => {
    expect(state(TODAY, null)).toBe(TARIFF_STATE.CURRENT);
    expect(state("2027-01-01", null)).toBe(TARIFF_STATE.CURRENT);
    expect(state("2027-01-01", "2027-01-11")).toBe(TARIFF_STATE.CURRENT);
  });
});
