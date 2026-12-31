import { describe, expect, it } from "vitest";
import {
  aboveLimit, approvedConcessionsPaise, billStaleAfterConcession, concessionPosition, concessionRefusal, deciderLimit, exceptionWaitingTooLong, interimDue, limitAmountPaise,
  limitDecision, limitChangeProblem, limitText, maxConcessionPaise, monthOf, monthRange, notBilledRangeProblem, notBilledRunStatus, reportRangeProblem, scopeOfKind,
  stayDayNumber, withinLimit, isMonthText, DEFAULT_LIMITS,
} from "./billing-control-rules.js";

describe("deciderLimit and withinLimit", () => {
  it("no row means cannot approve, even for 0 paise", () => {
    const l = deciderLimit([]);
    expect(l).toEqual({ canApprove: false, unlimited: false, maxPaise: null });
    expect(withinLimit(l, 0)).toBe(false);
    expect(deciderLimit(undefined).canApprove).toBe(false);
  });
  it("a limit of exactly the amount is allowed, one paisa more is not", () => {
    const l = deciderLimit([{ maxPaise: 500_000 }]);
    expect(withinLimit(l, 500_000)).toBe(true);
    expect(withinLimit(l, 500_001)).toBe(false);
    expect(limitDecision(l, 500_001)).toEqual({ allowed: false, limitPaise: 500_000, amountPaise: 500_001 });
    expect(limitDecision(l, 1)).toEqual({ allowed: true });
  });
  it("a NULL limit is no limit and beats any number, in any order", () => {
    for (const rows of [[{ maxPaise: null }, { maxPaise: 5 }], [{ maxPaise: 5 }, { maxPaise: null }]]) {
      const l = deciderLimit(rows);
      expect(l).toEqual({ canApprove: true, unlimited: true, maxPaise: null });
      expect(withinLimit(l, 9_000_000_000)).toBe(true);
    }
  });
  it("two roles: the highest wins", () => {
    expect(deciderLimit([{ maxPaise: 100 }, { maxPaise: 700 }, { maxPaise: 300 }])).toEqual({ canApprove: true, unlimited: false, maxPaise: 700 });
  });
  it("a limit row of 0 allows only 0", () => {
    expect(withinLimit(deciderLimit([{ maxPaise: 0 }]), 1)).toBe(false);
  });
  it("refuses hostile values", () => {
    expect(() => deciderLimit([{ maxPaise: -1 }])).toThrow(RangeError);
    expect(() => deciderLimit([{ maxPaise: 1.5 }])).toThrow(RangeError);
    expect(() => deciderLimit([{ maxPaise: "5" }])).toThrow(RangeError);
    expect(() => deciderLimit([null])).toThrow(RangeError);
    expect(() => withinLimit(deciderLimit([{ maxPaise: 5 }]), -1)).toThrow(RangeError);
    expect(() => withinLimit(deciderLimit([{ maxPaise: 5 }]), NaN)).toThrow(RangeError);
  });
  it("shows the limit in words", () => {
    expect(limitText(null, String)).toBe("No limit");
    expect(limitText(undefined, String)).toBe("Cannot approve");
    expect(limitText(5, (n) => `R${n}`)).toBe("Up to R5");
  });
  it("seeded defaults (BL1)", () => {
    expect(DEFAULT_LIMITS.billing_head).toEqual({ DISCOUNT: 500_000, CONCESSION: 2_500_000, WRITE_OFF: 2_500_000 });
    expect(DEFAULT_LIMITS.medical_superintendent.CONCESSION).toBeNull();
  });
  it("a change to the same limit is refused", () => {
    expect(limitChangeProblem(5, 5)).toBe("SAME_LIMIT");
    expect(limitChangeProblem(null, null)).toBe("SAME_LIMIT");
    expect(limitChangeProblem(5, null)).toBeNull();
    expect(limitChangeProblem(undefined, null)).toBeNull();
  });
});

describe("limitAmountPaise", () => {
  it("per kind", () => {
    expect(limitAmountPaise("billing.discount", { discountPaise: 7 })).toBe(7);
    expect(limitAmountPaise("billing.ip_concession", { concessionPaise: 7, approvedOnAdmissionPaise: 3 })).toBe(10);
    expect(limitAmountPaise("billing.ip_concession", { concessionPaise: 7 })).toBe(7);
    expect(limitAmountPaise("billing.claim_close", { writeOffPaise: 7, deductionsPaise: 3 })).toBe(10);
    expect(limitAmountPaise("billing.claim_close", {})).toBe(0);
    expect(() => limitAmountPaise("billing.refund", {})).toThrow(RangeError);
    expect(() => limitAmountPaise("billing.discount", { discountPaise: -1 })).toThrow(RangeError);
    expect(scopeOfKind("billing.claim_close")).toBe("WRITE_OFF");
    expect(scopeOfKind("billing.refund")).toBeNull();
  });
});

describe("concessionPosition and concessionRefusal", () => {
  const cash = { status: "IN_WARD", gatePassIssued: false, nothingDue: false, creditLive: false, netChargesPaise: 100_000, approvedConcessionsPaise: 0, insurance: null };
  it("cash: the patient's part is the whole due, after approved concessions", () => {
    expect(concessionPosition(cash)).toEqual({ known: true, duePaise: 100_000, payerPaysPaise: 0, patientPaysPaise: 100_000 });
    expect(concessionPosition({ ...cash, approvedConcessionsPaise: 40_000 }).patientPaysPaise).toBe(60_000);
    expect(concessionPosition({ ...cash, approvedConcessionsPaise: 200_000 }).duePaise).toBe(0);
  });
  it("the patient's part at 0 when the payer covers all", () => {
    const pos = concessionPosition({ netChargesPaise: 100_000, insurance: { finalApprovalPaise: 150_000 } });
    expect(pos).toEqual({ known: true, duePaise: 100_000, payerPaysPaise: 100_000, patientPaysPaise: 0 });
    expect(maxConcessionPaise(pos)).toBe(0);
    expect(concessionRefusal({ ...cash, insurance: { finalApprovalPaise: 150_000 }, amountPaise: 1 })).toBe("MORE_THAN_PATIENT_PART");
  });
  it("insured with a final approval: only the patient's part, which a concession never lowers the payer's share of", () => {
    const a = concessionPosition({ netChargesPaise: 100_000, insurance: { finalApprovalPaise: 70_000 } });
    expect(a).toMatchObject({ payerPaysPaise: 70_000, patientPaysPaise: 30_000 });
    const b = concessionPosition({ netChargesPaise: 100_000, approvedConcessionsPaise: 30_000, insurance: { finalApprovalPaise: 70_000 } });
    expect(b).toMatchObject({ payerPaysPaise: 70_000, patientPaysPaise: 0 });
  });
  it("no final approval: not known, max 0", () => {
    const pos = concessionPosition({ netChargesPaise: 5, insurance: { finalApprovalPaise: null } });
    expect(pos.known).toBe(false);
    expect(maxConcessionPaise(pos)).toBe(0);
  });
  it("refusal order", () => {
    const f = { ...cash, amountPaise: 1 };
    expect(concessionRefusal(f)).toBeNull();
    expect(concessionRefusal({ ...f, status: "CANCELLED", creditLive: true })).toBe("ADMISSION_CANCELLED");
    expect(concessionRefusal({ ...f, status: "ENDED", gatePassIssued: true, nothingDue: true, creditLive: true })).toBe("ENDED_AND_SETTLED");
    expect(concessionRefusal({ ...f, status: "ENDED", gatePassIssued: true, nothingDue: false })).toBeNull(); // dues remain: allowed (BL14)
    expect(concessionRefusal({ ...f, status: "ENDED", gatePassIssued: false, nothingDue: true })).toBeNull();
    expect(concessionRefusal({ ...f, creditLive: true, amountPaise: 10_000_000 })).toBe("CREDIT_OR_SETTLEMENT_WAITING");
    expect(concessionRefusal({ ...f, insurance: { finalApprovalPaise: null }, amountPaise: 10_000_000 })).toBe("NO_FINAL_APPROVAL");
    expect(concessionRefusal({ ...f, netChargesPaise: 0 })).toBe("NOTHING_OWED");
    expect(concessionRefusal({ ...f, amountPaise: 100_001 })).toBe("MORE_THAN_OWED");
    expect(concessionRefusal({ ...f, amountPaise: 100_000 })).toBeNull();
    expect(concessionRefusal({ ...f, amountPaise: 30_001, insurance: { finalApprovalPaise: 70_000 } })).toBe("MORE_THAN_PATIENT_PART");
    expect(concessionRefusal({ ...f, amountPaise: 30_000, insurance: { finalApprovalPaise: 70_000 } })).toBeNull();
    expect(concessionRefusal({ ...f, amountPaise: 60_001, approvedConcessionsPaise: 40_000 })).toBe("MORE_THAN_OWED");
  });
  it("refuses hostile values", () => {
    expect(() => concessionPosition({ netChargesPaise: -1 })).toThrow(RangeError);
    expect(() => concessionPosition({ netChargesPaise: 1.5 })).toThrow(RangeError);
    expect(() => concessionRefusal({ ...cash, amountPaise: -5 })).toThrow(RangeError);
  });
  it("sums only approved concessions; a bill is stale after a later approval", () => {
    expect(approvedConcessionsPaise([{ status: "APPROVED", amountPaise: 5 }, { status: "PENDING", amountPaise: 9 }, { status: "APPROVED", amountPaise: 2 }])).toBe(7);
    expect(approvedConcessionsPaise(undefined)).toBe(0);
    expect(billStaleAfterConcession("2026-12-01T10:00:00Z", "2026-12-01T10:00:01Z")).toBe(true);
    expect(billStaleAfterConcession("2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z")).toBe(false);
    expect(billStaleAfterConcession("2026-12-01T10:00:00Z", null)).toBe(false);
  });
});

describe("months and ranges in hospital time", () => {
  it("month range, with leap and year ends", () => {
    expect(monthRange("2028-02")).toMatchObject({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange("2027-02").to).toBe("2027-02-28");
    expect(monthRange("2026-12")).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
  });
  it("month boundaries at midnight IST", () => {
    const r = monthRange("2026-12");
    expect(r.startsAt.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(r.endsBefore.toISOString()).toBe("2026-12-31T18:30:00.000Z");
    // 23:59:59 IST on 31 Dec is inside; 00:00:00 IST on 1 Jan is outside
    const inside = new Date("2026-12-31T18:29:59.999Z");
    const outside = new Date("2026-12-31T18:30:00.000Z");
    expect(inside >= r.startsAt && inside < r.endsBefore).toBe(true);
    expect(outside < r.endsBefore).toBe(false);
    expect(monthOf(inside.toISOString())).toBe("2026-12");
    expect(monthOf(outside.toISOString())).toBe("2027-01");
    expect(monthOf("2026-05-31")).toBe("2026-05");
  });
  it("refuses a bad month", () => {
    for (const m of ["2026-13", "2026-00", "2026-1", "26-12", "", "2026-12-01", null, undefined, 202612, "0000-01", "9999-12"]) {
      expect(isMonthText(m)).toBe(false);
      expect(() => monthRange(m)).toThrow(TypeError);
    }
  });
  it("report and Not billed ranges", () => {
    expect(reportRangeProblem("2026-01-01", "2026-01-01")).toBeNull();
    expect(reportRangeProblem("2026-01-02", "2026-01-01")).toBe("FROM_AFTER_TO");
    expect(reportRangeProblem("2026-02-30", "2026-03-01")).toBe("NOT_A_DATE");
    expect(reportRangeProblem("2026-01-01", "2027-01-02")).toBe("TOO_LONG");
    expect(reportRangeProblem("2026-01-01", "2026-12-31")).toBeNull();
    expect(notBilledRangeProblem("2026-01-01", "2026-04-03")).toBeNull(); // 92 days apart = 93 days
    expect(notBilledRangeProblem("2026-01-01", "2026-04-04")).toBe("TOO_LONG");
  });
  it("above limit", () => {
    expect(aboveLimit(5, 5)).toBe(false);
    expect(aboveLimit(6, 5)).toBe(true);
    expect(aboveLimit(6, null)).toBe(false);
    expect(aboveLimit(0, undefined)).toBe(true);
  });
});

describe("Not billed", () => {
  it("an exception waits too long after 2 days", () => {
    const now = "2026-12-22T10:00:00Z";
    expect(exceptionWaitingTooLong("2026-12-20T10:00:00Z", now)).toBe(false); // exactly 48 h
    expect(exceptionWaitingTooLong("2026-12-20T09:59:59Z", now)).toBe(true);
    expect(exceptionWaitingTooLong("2026-12-19T10:00:00Z", now)).toBe(true);
  });
  it("run status", () => {
    expect(notBilledRunStatus({ DONE_NO_CHARGE: 0, DONE_AFTER_REVERSAL: 0, EXCEPTION_WAITING: 0 })).toBe("SUCCEEDED");
    expect(notBilledRunStatus({ DONE_NO_CHARGE: 0, DONE_AFTER_REVERSAL: 0, EXCEPTION_WAITING: 1 })).toBe("NEEDS_REVIEW");
    expect(notBilledRunStatus({})).toBe("SUCCEEDED");
  });
});

describe("interim bill on a set day", () => {
  const base = { status: "IN_WARD", everyDays: 7, lastInterimOn: null };
  it("day number: the admission day is day 1", () => {
    expect(stayDayNumber("2026-12-01", "2026-12-01")).toBe(1);
    expect(stayDayNumber("2026-12-01", "2026-12-07")).toBe(7);
  });
  it("day 7 and day 14 are set days; others are not", () => {
    expect(interimDue({ ...base, stayStartedOn: "2026-12-01", today: "2026-12-07" })).toEqual({ due: true, dayNumber: 7, reason: null });
    expect(interimDue({ ...base, stayStartedOn: "2026-12-01", today: "2026-12-14", lastInterimOn: "2026-12-07" })).toEqual({ due: true, dayNumber: 14, reason: null });
    for (const d of ["2026-12-01", "2026-12-06", "2026-12-08", "2026-12-13"]) expect(interimDue({ ...base, stayStartedOn: "2026-12-01", today: d }).reason).toBe("NOT_SET_DAY");
  });
  it("a bill in the last N days blocks it; N days ago does not", () => {
    expect(interimDue({ ...base, stayStartedOn: "2026-12-01", today: "2026-12-14", lastInterimOn: "2026-12-08" }).reason).toBe("BILL_IN_LAST_DAYS");
    expect(interimDue({ ...base, stayStartedOn: "2026-12-01", today: "2026-12-14", lastInterimOn: "2026-12-14" }).reason).toBe("BILL_IN_LAST_DAYS");
    expect(interimDue({ ...base, stayStartedOn: "2026-12-01", today: "2026-12-14", lastInterimOn: "2026-12-07" }).due).toBe(true);
  });
  it("only an admission in the ward", () => {
    for (const status of ["ENDED", "CANCELLED", "ADMITTED"]) expect(interimDue({ ...base, status, stayStartedOn: "2026-12-01", today: "2026-12-07" }).reason).toBe("NOT_IN_WARD");
  });
  it("hospital date at 06:00 IST is the same IST day, and just before midnight UTC the day is already the next IST day", async () => {
    const { hospitalDate } = await import("./dates.js");
    const at0600 = new Date("2026-12-07T00:30:00Z"); // 06:00 IST on 7 Dec
    expect(hospitalDate(at0600)).toBe("2026-12-07");
    expect(interimDue({ ...base, stayStartedOn: "2026-12-01", today: hospitalDate(at0600) }).due).toBe(true);
    const at0600b = new Date("2026-12-14T00:30:00Z");
    expect(interimDue({ ...base, stayStartedOn: "2026-12-01", today: hospitalDate(at0600b), lastInterimOn: "2026-12-07" }).due).toBe(true);
    expect(hospitalDate(new Date("2026-12-06T18:29:59Z"))).toBe("2026-12-06");
    expect(hospitalDate(new Date("2026-12-06T18:30:00Z"))).toBe("2026-12-07");
  });
  it("another N and hostile N", () => {
    expect(interimDue({ ...base, everyDays: 2, stayStartedOn: "2026-12-01", today: "2026-12-04" }).due).toBe(true);
    for (const n of [0, 1, 31, 7.5, "7", NaN]) expect(() => interimDue({ ...base, everyDays: n, stayStartedOn: "2026-12-01", today: "2026-12-07" })).toThrow(RangeError);
    expect(() => interimDue({ ...base, stayStartedOn: "nope", today: "2026-12-07" })).toThrow(TypeError);
  });
});
