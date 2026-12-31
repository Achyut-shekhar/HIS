import { describe, expect, it } from "vitest";
import { paymentOf, patientOf, registerOf } from "./dispensing.policy.js";

const cash = (amountPaise, receiptId = null, reversed = false) => ({ amountPaise, cash: true, receiptId, reversed });

describe("paymentOf", () => {
  it("is DUE for unpaid cash charges, with only the unpaid amount", () => {
    expect(paymentOf([cash(500), cash(300, "r1")], "PREPARED")).toEqual({ status: "DUE", amountPaise: 500, receiptId: null });
  });
  it("is PAID once every cash charge above zero has a receipt, with the latest receipt", () => {
    expect(paymentOf([cash(500, "r1"), cash(300, "r2"), cash(0)], "PREPARED")).toEqual({ status: "PAID", amountPaise: 800, receiptId: "r2" });
  });
  it("is PANEL when a charge is a panel's, and FREE when nothing is owed, nothing was dispensed or it was cancelled", () => {
    expect(paymentOf([{ amountPaise: 900, cash: false, receiptId: null, reversed: false }], "PREPARED")).toEqual({ status: "PANEL", amountPaise: 900, receiptId: null });
    expect(paymentOf([cash(0)], "PREPARED").status).toBe("FREE");
    expect(paymentOf([], "PREPARED").status).toBe("FREE");
    expect(paymentOf([cash(500)], "CANCELLED")).toEqual({ status: "FREE", amountPaise: 0, receiptId: null });
  });
  it("never counts a reversed charge as due", () => {
    expect(paymentOf([cash(500, null, true)], "PREPARED").status).toBe("FREE");
  });
});

describe("registerOf", () => {
  it("sends H1 to the H1 register and narcotics to the narcotic register, nothing else", () => {
    expect(registerOf("H1")).toBe("h1");
    expect(registerOf("X")).toBe("narcotic");
    expect(registerOf("H")).toBeNull();
    expect(registerOf("NONE")).toBeNull();
  });
});

describe("patientOf", () => {
  it("shows the id, UHID, name, age text and sex", () => {
    const p = patientOf({ patientId: "p", uhid: "U1", patientName: "Test Person", birthDate: new Date(Date.UTC(1986, 4, 17)), birthDateEstimated: false, sex: "FEMALE" }, "2026-12-16");
    expect(p).toMatchObject({ id: "p", uhid: "U1", fullName: "Test Person", sex: "FEMALE" });
    expect(p.ageText).toEqual(expect.any(String));
  });
});
