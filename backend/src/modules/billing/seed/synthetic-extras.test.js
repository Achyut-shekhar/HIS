// The extras of the demo catalogue (synthetic-services.js): the insurer and state scheme prices follow the rules the
// seed spec states, and a scheduled price always starts after today.
import { describe, expect, it } from "vitest";
import { firstOfNextMonth } from "./demo-billing.js";
import { DEMO_EXTRA_PANELS, DEMO_EXTRA_PRICES, DEMO_INSURER, DEMO_GOVT_SCHEME, DEMO_SERVICES, demoPaise } from "./synthetic-services.js";

const cashOf = (code) => DEMO_SERVICES.find((s) => s.code === code).prices.CASH;
const on = (list) => new Map(DEMO_EXTRA_PRICES.filter((p) => p.priceListCode === list).map((p) => [p.serviceCode, p.amountPaise]));

describe("the extra panels", () => {
  it("cover the two payer types the first two panels do not, neither falling back to cash", () => {
    expect(DEMO_EXTRA_PANELS.map((p) => [p.code, p.payerType, p.fallbackToCash])).toEqual([
      [DEMO_INSURER, "INSURER", false],
      [DEMO_GOVT_SCHEME, "GOVT_SCHEME", false],
    ]);
  });

  it("price the insurer's every service but the procedures at the cash price less 10%, rounded to Rs 10", () => {
    const insurer = on(DEMO_INSURER);
    for (const s of DEMO_SERVICES) {
      if (s.category === "PROCEDURE") expect(insurer.has(s.code), s.code).toBe(false);
      else expect(insurer.get(s.code), s.code).toBe(demoPaise(String(Math.round((s.prices.CASH / 100) * 0.9 / 10) * 10)));
    }
    expect(insurer.get("LAB-CBC")).toBe(demoPaise("320")); // 350 less 10% is 315, rounded to 320
  });

  it("price the state scheme's consultations, basic lab tests and general ward bed at 70% of cash, and nothing else but the free items", () => {
    const govt = on(DEMO_GOVT_SCHEME);
    expect([...govt.keys()].sort()).toEqual(
      ["BED-GENERAL", "CONS-EMERG", "CONS-FOLLOWUP", "CONS-FREE-FU", "CONS-GEN", "CONS-ORTHO", "CONS-ORTHO-FU", "CONS-SPEC", "CONS-TELE", "LAB-CBC", "LAB-ESR", "LAB-FBS", "LAB-MALARIA", "LAB-PPBS", "LAB-URINE", "PROC-DRESSING-MINOR"].sort(),
    );
    expect(govt.get("CONS-GEN")).toBe(Math.round(cashOf("CONS-GEN") * 0.7));
    expect(govt.get("CONS-FREE-FU")).toBe(0);
  });

  it("price the Orthopaedics consultations like Medicine's on cash and the first two panels", () => {
    const rows = DEMO_EXTRA_PRICES.filter((p) => p.serviceCode === "CONS-ORTHO" && ["CASH", "CORP-RAJPUR", "TPA-ALAKNANDA"].includes(p.priceListCode));
    const medicine = DEMO_SERVICES.find((s) => s.code === "CONS-GEN");
    for (const r of rows) expect(r.amountPaise, r.priceListCode).toBe(medicine.prices[r.priceListCode]);
    expect(rows).toHaveLength(3);
  });
});

describe("firstOfNextMonth", () => {
  it("is the first day of the next month, after today whatever the day", () => {
    expect(firstOfNextMonth("2026-12-17")).toBe("2027-01-01");
    expect(firstOfNextMonth("2027-01-31")).toBe("2027-02-01");
    expect(firstOfNextMonth("2026-02-01")).toBe("2026-03-01");
    for (const d of ["2026-12-31", "2027-02-28", "2028-02-29"]) expect(firstOfNextMonth(d) > d).toBe(true);
  });
});
