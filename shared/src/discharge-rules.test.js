import { describe, expect, it } from "vitest";
import {
  ADMISSION_END_KINDS,
  ADMISSION_END_KINDS_ALLOWED_NOW,
  CLEARANCE_BLOCK_CODES,
  DISCHARGE_STEPS,
  FINAL_BILL_REASON_CODES,
  GATE_PASS_NUMBER_PATTERN,
  GATE_PASS_REASON_CODES,
  adviceClock,
  adviceClockText,
  bedDaySkipped,
  censusDatesNeeded,
  clearanceBlockText,
  dischargeNumber,
  earliestFollowUpDate,
  expectedDepartureProblem,
  finalBillIsCurrent,
  finalBillReasons,
  followUpDateProblem,
  gatePassReasons,
  inpatientBalancePaise,
  mayProposeSign,
  missingCensusDates,
  nursingTicksComplete,
  readinessReasonText,
  refundableCreditPaise,
  settlementPosition,
  settlementProblem,
  splitRefundAcrossReceipts,
  summaryPrintable,
  summarySignProblems,
} from "./discharge-rules.js";

const NOW = "2026-12-20T06:00:00.000Z";
const plus = (t, min) => new Date(Date.parse(t) + min * 60_000).toISOString();

describe("expected departure window", () => {
  it("allows 5 minutes back and 7 days ahead exactly, refuses a second more", () => {
    expect(expectedDepartureProblem(plus(NOW, -5), NOW)).toBeNull();
    expect(expectedDepartureProblem(new Date(Date.parse(NOW) - 5 * 60_000 - 1000), NOW)).toBe("PAST");
    expect(expectedDepartureProblem(plus(NOW, 7 * 24 * 60), NOW)).toBeNull();
    expect(expectedDepartureProblem(new Date(Date.parse(NOW) + 7 * 86_400_000 + 1000), NOW)).toBe("TOO_FAR");
  });
  it("throws on an unreal instant instead of passing", () => {
    expect(() => expectedDepartureProblem("not a time", NOW)).toThrow(TypeError);
    expect(() => expectedDepartureProblem(NOW, null)).toThrow(TypeError);
    expect(() => expectedDepartureProblem(NaN, NOW)).toThrow(TypeError);
  });
});

describe("the advice clock", () => {
  it("counts whole minutes and never goes negative", () => {
    expect(adviceClock(NOW, plus(NOW, 75)).minutes).toBe(75);
    expect(adviceClock(NOW, new Date(Date.parse(NOW) + 59_999)).minutes).toBe(0);
    expect(adviceClock(NOW, plus(NOW, -30)).minutes).toBe(0);
  });
  it("reads across hospital midnight (18:30 UTC) with the hospital dates", () => {
    const c = adviceClock("2026-12-20T18:29:59.000Z", "2026-12-20T18:30:00.000Z");
    expect(c.minutes).toBe(0);
    expect(c.adviceDate).toBe("2026-12-20");
    expect(c.endDate).toBe("2026-12-21");
    const d = adviceClock("2026-12-20T18:29:59.000Z", "2026-12-20T18:29:59.000Z");
    expect(d.adviceDate).toBe("2026-12-20");
    expect(d.endDate).toBe("2026-12-20");
    expect(adviceClock("2026-12-20T17:00:00.000Z", "2026-12-20T19:00:00.000Z")).toMatchObject({ minutes: 120, adviceDate: "2026-12-20", endDate: "2026-12-21" });
  });
  it("writes the time in words", () => {
    expect(adviceClockText(0)).toBe("0 min");
    expect(adviceClockText(59)).toBe("59 min");
    expect(adviceClockText(60)).toBe("1 h 0 min");
    expect(adviceClockText(75)).toBe("1 h 15 min");
    expect(adviceClockText(1500)).toBe("1 d 1 h");
    for (const bad of [-1, 1.5, NaN, "5", null]) expect(() => adviceClockText(bad)).toThrow(TypeError);
  });
});

describe("summary rules", () => {
  const good = { finalDiagnoses: ["Typhoid fever"], course: "Settled on treatment.", condition: "IMPROVED", hasLiveAdvice: true, isDraft: true };
  it("signs with advice, a diagnosis, the course and the condition", () => {
    expect(summarySignProblems(good)).toEqual([]);
  });
  it("lists every missing part at once in a fixed order", () => {
    expect(summarySignProblems({}).map((r) => r.code)).toEqual(["NO_LIVE_ADVICE", "NO_FINAL_DIAGNOSIS", "NO_COURSE", "NO_CONDITION"]);
    expect(summarySignProblems({ ...good, isDraft: false, hasLiveAdvice: false }).map((r) => r.code)).toEqual(["NOT_A_DRAFT", "NO_LIVE_ADVICE"]);
  });
  it("treats blank, spaces and wrong types as missing", () => {
    expect(summarySignProblems({ ...good, finalDiagnoses: ["  ", ""] }).map((r) => r.code)).toEqual(["NO_FINAL_DIAGNOSIS"]);
    expect(summarySignProblems({ ...good, finalDiagnoses: "Typhoid" }).map((r) => r.code)).toEqual(["NO_FINAL_DIAGNOSIS"]);
    expect(summarySignProblems({ ...good, course: "   " }).map((r) => r.code)).toEqual(["NO_COURSE"]);
    expect(summarySignProblems({ ...good, course: 5 }).map((r) => r.code)).toEqual(["NO_COURSE"]);
    expect(summarySignProblems({ ...good, condition: "GOOD" }).map((r) => r.code)).toEqual(["NO_CONDITION"]);
    expect(summarySignProblems({ ...good, condition: "toString" }).map((r) => r.code)).toEqual(["NO_CONDITION"]);
  });
  it("lets only the consultant or the head who holds the sign permission propose to sign (DC1)", () => {
    expect(mayProposeSign({ holdsSign: true, isConsultant: true, isHeadOfDepartment: false })).toBe(true);
    expect(mayProposeSign({ holdsSign: true, isConsultant: false, isHeadOfDepartment: true })).toBe(true);
    expect(mayProposeSign({ holdsSign: true, isConsultant: false, isHeadOfDepartment: false })).toBe(false);
    expect(mayProposeSign({ holdsSign: false, isConsultant: true, isHeadOfDepartment: true })).toBe(false);
    expect(mayProposeSign({ holdsSign: true, isConsultant: "yes" })).toBe(false);
  });
  it("prints only a signed version", () => {
    expect(summaryPrintable("SIGNED")).toBe(true);
    for (const s of ["DRAFT", "", undefined, null, "signed"]) expect(summaryPrintable(s)).toBe(false);
  });
  it("needs a follow-up date after today", () => {
    expect(earliestFollowUpDate("2026-12-31")).toBe("2027-01-01");
    expect(followUpDateProblem("2026-12-20", "2026-12-20")).toBe("NOT_AFTER_TODAY");
    expect(followUpDateProblem("2026-12-21", "2026-12-20")).toBeNull();
    expect(followUpDateProblem("2027-12-21", "2026-12-20")).toBeNull();
    expect(followUpDateProblem("2027-12-22", "2026-12-20")).toBe("TOO_FAR");
    for (const d of ["2026-02-30", "2026-13-01", "21/12/2026", "", null, 20261221]) expect(followUpDateProblem(d, "2026-12-20")).toBe("NOT_A_DATE");
  });
});

describe("clearances", () => {
  it("needs every nursing tick to be exactly true", () => {
    const all = { linesAndDevicesRemoved: true, belongingsHandedOver: true, medicinesSentBack: true };
    expect(nursingTicksComplete(all)).toBe(true);
    for (const k of Object.keys(all)) {
      expect(nursingTicksComplete({ ...all, [k]: false })).toBe(false);
      expect(nursingTicksComplete({ ...all, [k]: "true" })).toBe(false);
      expect(nursingTicksComplete({ ...all, [k]: 1 })).toBe(false);
    }
    expect(nursingTicksComplete(null)).toBe(false);
    expect(nursingTicksComplete({})).toBe(false);
  });
  it("words the refusals, naming the device", () => {
    expect(clearanceBlockText("DEVICE_ACTIVE", { device: "urinary catheter" })).toBe("Remove the urinary catheter on the Devices tab first");
    expect(clearanceBlockText("DEVICE_ACTIVE")).toContain("Devices tab");
    for (const c of CLEARANCE_BLOCK_CODES) expect(clearanceBlockText(c).length).toBeGreaterThan(5);
    expect(() => clearanceBlockText("OTHER")).toThrow(TypeError);
  });
});

describe("census dates needed before the final bill", () => {
  it("is empty for a stay that started today", () => {
    expect(censusDatesNeeded("2026-12-20T05:00:00.000Z", NOW)).toEqual([]);
  });
  it("lists every night from the first through yesterday, oldest first", () => {
    expect(censusDatesNeeded("2026-12-17T05:00:00.000Z", NOW)).toEqual(["2026-12-17", "2026-12-18", "2026-12-19"]);
  });
  it("flips at hospital midnight, 18:29:59 and 18:30:00 UTC", () => {
    const start = "2026-12-19T05:00:00.000Z";
    expect(censusDatesNeeded(start, "2026-12-19T18:29:59.000Z")).toEqual([]);
    expect(censusDatesNeeded(start, "2026-12-19T18:30:00.000Z")).toEqual(["2026-12-19"]);
    // a stay that starts at 18:29:59 UTC began on the 19th; at 18:30:00 UTC it began on the 20th
    expect(censusDatesNeeded("2026-12-19T18:29:59.000Z", "2026-12-20T18:30:00.000Z")).toEqual(["2026-12-19", "2026-12-20"]);
    expect(censusDatesNeeded("2026-12-19T18:30:00.000Z", "2026-12-20T18:29:59.000Z")).toEqual([]);
  });
  it("finds the dates whose census has not run", () => {
    expect(missingCensusDates(["2026-12-18", "2026-12-19"], ["2026-12-18"])).toEqual(["2026-12-19"]);
    expect(missingCensusDates(["2026-12-18"], [])).toEqual(["2026-12-18"]);
    expect(missingCensusDates([], ["2026-12-18"])).toEqual([]);
  });
});

const READY_FINAL = { hasLiveAdvice: true, pharmacyCleared: true, pendingLabOrders: 0, pendingRadiologyOrders: 0, pendingOtBookings: 0, pendingReturns: 0, openChargeExceptions: 0, missingCensusDates: [] };
describe("final bill readiness (check 1)", () => {
  it("is empty when everything is in order", () => {
    expect(finalBillReasons(READY_FINAL)).toEqual([]);
  });
  it("raises each reason alone", () => {
    const single = {
      NO_LIVE_ADVICE: { hasLiveAdvice: false },
      PHARMACY_CLEARANCE_MISSING: { pharmacyCleared: false },
      PENDING_LAB_ORDER: { pendingLabOrders: 2 },
      PENDING_RADIOLOGY_ORDER: { pendingRadiologyOrders: 1 },
      PENDING_OT_BOOKING: { pendingOtBookings: 1 },
      RETURN_PENDING: { pendingReturns: 3 },
      CHARGE_EXCEPTION_OPEN: { openChargeExceptions: 1 },
      CENSUS_NOT_RUN: { missingCensusDates: ["2026-12-19"] },
    };
    expect(Object.keys(single)).toEqual(FINAL_BILL_REASON_CODES);
    for (const [code, patch] of Object.entries(single)) {
      const r = finalBillReasons({ ...READY_FINAL, ...patch });
      expect(r.map((x) => x.code)).toEqual([code]);
      expect(r[0].text.length).toBeGreaterThan(10);
    }
  });
  it("lists every reason at once in the fixed order", () => {
    const r = finalBillReasons({ hasLiveAdvice: false, pharmacyCleared: false, pendingLabOrders: 1, pendingRadiologyOrders: 1, pendingOtBookings: 1, pendingReturns: 1, openChargeExceptions: 1, missingCensusDates: ["2026-12-19"] });
    expect(r.map((x) => x.code)).toEqual(FINAL_BILL_REASON_CODES);
  });
  it("carries the count and the dates, and words the census as last night's", () => {
    const r = finalBillReasons({ ...READY_FINAL, pendingLabOrders: 2, missingCensusDates: ["2026-12-19"] });
    expect(r[0]).toMatchObject({ code: "PENDING_LAB_ORDER", count: 2, text: "2 lab tests are still waiting for a result" });
    expect(r[1]).toMatchObject({ code: "CENSUS_NOT_RUN", dates: ["2026-12-19"], text: "Last night's census (2026-12-19) has not run yet" });
    expect(readinessReasonText("PENDING_LAB_ORDER", { count: 1 })).toBe("1 lab test is still waiting for a result");
    expect(readinessReasonText("CENSUS_NOT_RUN", { dates: ["2026-12-18", "2026-12-19"] })).toBe("The census of 2 nights has not run yet (from 2026-12-18)");
  });
  it("throws, never silently passes, on facts that are not booleans, counts or lists", () => {
    expect(finalBillReasons({ ...READY_FINAL, hasLiveAdvice: "yes" })[0].code).toBe("NO_LIVE_ADVICE");
    expect(finalBillReasons({ ...READY_FINAL, pharmacyCleared: 1 })[0].code).toBe("PHARMACY_CLEARANCE_MISSING");
    for (const bad of [-1, 1.5, "1", NaN, null, undefined]) expect(() => finalBillReasons({ ...READY_FINAL, pendingLabOrders: bad })).toThrow(TypeError);
    expect(() => finalBillReasons({ ...READY_FINAL, missingCensusDates: null })).toThrow(TypeError);
    expect(() => finalBillReasons({ ...READY_FINAL, missingCensusDates: ["soon"] })).toThrow(TypeError);
    expect(() => readinessReasonText("CENSUS_NOT_RUN", { dates: ["soon"] })).toThrow(TypeError);
    expect(() => readinessReasonText("CENSUS_NOT_RUN")).toThrow(TypeError);
    expect(() => readinessReasonText("NOPE")).toThrow(TypeError);
    expect(() => finalBillReasons(undefined)).toThrow(TypeError);
  });
});

const READY_GATE = { hasLiveAdvice: true, summarySigned: true, nursingCleared: true, pharmacyCleared: true, currentFinalBill: true, balancePaise: 0, creditApproved: false, refundRequested: false };
describe("gate pass readiness (check 2)", () => {
  it("is empty when settled with nothing to refund", () => {
    expect(gatePassReasons(READY_GATE)).toEqual([]);
    expect(gatePassReasons({ ...READY_GATE, balancePaise: 5000, refundRequested: true })).toEqual([]);
    expect(gatePassReasons({ ...READY_GATE, balancePaise: -5000, creditApproved: true })).toEqual([]);
  });
  it("raises each reason alone", () => {
    const single = {
      NO_LIVE_ADVICE: { hasLiveAdvice: false },
      SUMMARY_NOT_SIGNED: { summarySigned: false },
      NURSING_CLEARANCE_MISSING: { nursingCleared: false },
      PHARMACY_CLEARANCE_MISSING: { pharmacyCleared: false },
      NO_CURRENT_FINAL_BILL: { currentFinalBill: false },
      NOT_SETTLED: { balancePaise: -1 },
      REFUND_NOT_REQUESTED: { balancePaise: 1 },
    };
    expect(Object.keys(single)).toEqual(GATE_PASS_REASON_CODES);
    for (const [code, patch] of Object.entries(single)) expect(gatePassReasons({ ...READY_GATE, ...patch }).map((x) => x.code), code).toEqual([code]);
  });
  it("lists every reason at once", () => {
    const all = gatePassReasons({ hasLiveAdvice: false, summarySigned: false, nursingCleared: false, pharmacyCleared: false, currentFinalBill: false, balancePaise: -100, creditApproved: false, refundRequested: false });
    // without a current bill the balance is not judged
    expect(all.map((x) => x.code)).toEqual(GATE_PASS_REASON_CODES.filter((c) => !["NOT_SETTLED", "REFUND_NOT_REQUESTED"].includes(c)));
    const withBill = gatePassReasons({ ...READY_GATE, hasLiveAdvice: false, summarySigned: false, nursingCleared: false, pharmacyCleared: false, balancePaise: -100 });
    expect(withBill.map((x) => x.code)).toEqual(["NO_LIVE_ADVICE", "SUMMARY_NOT_SIGNED", "NURSING_CLEARANCE_MISSING", "PHARMACY_CLEARANCE_MISSING", "NOT_SETTLED"]);
  });
  it("is not fooled by a credit on a deposit, or a refund request on an amount due", () => {
    expect(gatePassReasons({ ...READY_GATE, balancePaise: 100, creditApproved: true }).map((x) => x.code)).toEqual(["REFUND_NOT_REQUESTED"]);
    expect(gatePassReasons({ ...READY_GATE, balancePaise: -100, refundRequested: true }).map((x) => x.code)).toEqual(["NOT_SETTLED"]);
  });
  it("refuses a float, a string or a missing balance, and truthy look-alikes of the flags", () => {
    for (const bad of [1.5, "0", NaN, null, undefined, Infinity]) expect(() => gatePassReasons({ ...READY_GATE, balancePaise: bad })).toThrow(TypeError);
    expect(gatePassReasons({ ...READY_GATE, currentFinalBill: "true" })[0].code).toBe("NO_CURRENT_FINAL_BILL");
    expect(gatePassReasons({ ...READY_GATE, summarySigned: 1 })[0].code).toBe("SUMMARY_NOT_SIGNED");
  });
});

describe("money on the inpatient bill: integer paise, never a float", () => {
  it("adds deposits and settlements and subtracts refunds paid and net charges", () => {
    expect(inpatientBalancePaise({ depositsPaise: 1_000_000, settlementsPaise: 250_050, depositRefundsPaidPaise: 100, netChargesPaise: 1_300_000 })).toBe(-50_050);
    expect(inpatientBalancePaise({ depositsPaise: 5, depositRefundsPaidPaise: 0, netChargesPaise: 5 })).toBe(0);
  });
  it("refuses floats, negatives and non-numbers", () => {
    for (const bad of [0.5, -1, "10", NaN, null, 1e21]) {
      expect(() => inpatientBalancePaise({ depositsPaise: bad, depositRefundsPaidPaise: 0, netChargesPaise: 0 })).toThrow(TypeError);
      expect(() => inpatientBalancePaise({ depositsPaise: 0, depositRefundsPaidPaise: bad, netChargesPaise: 0 })).toThrow(TypeError);
      expect(() => inpatientBalancePaise({ depositsPaise: 0, depositRefundsPaidPaise: 0, netChargesPaise: bad })).toThrow(TypeError);
    }
    expect(() => inpatientBalancePaise({ depositsPaise: 0, settlementsPaise: 0.1, depositRefundsPaidPaise: 0, netChargesPaise: 0 })).toThrow(TypeError);
  });
  it("splits a balance into due and credit", () => {
    expect(settlementPosition(-12345)).toEqual({ duePaise: 12345, creditPaise: 0 });
    expect(settlementPosition(777)).toEqual({ duePaise: 0, creditPaise: 777 });
    expect(settlementPosition(0)).toEqual({ duePaise: 0, creditPaise: 0 });
    for (const bad of [0.1, "5", NaN, null]) expect(() => settlementPosition(bad)).toThrow(TypeError);
  });
  it("limits a settlement to the amount due", () => {
    expect(settlementProblem(100, 100)).toBeNull();
    expect(settlementProblem(101, 100)).toBe("EXCEEDS_DUE");
    expect(settlementProblem(0, 100)).toBe("NOT_POSITIVE");
    expect(settlementProblem(-5, 100)).toBe("NOT_POSITIVE");
    expect(settlementProblem(1.5, 100)).toBe("NOT_POSITIVE");
    expect(settlementProblem("5", 100)).toBe("NOT_POSITIVE");
    expect(() => settlementProblem(5, 1.5)).toThrow(TypeError);
  });
  it("computes the credit still to refund, never negative", () => {
    expect(refundableCreditPaise(1000, 0)).toBe(1000);
    expect(refundableCreditPaise(1000, 400)).toBe(600);
    expect(refundableCreditPaise(1000, 1000)).toBe(0);
    expect(refundableCreditPaise(-500, 0)).toBe(0);
    expect(() => refundableCreditPaise(10, -1)).toThrow(TypeError);
  });
  it("splits a refund across the receipts, newest first, each within its unrefunded amount", () => {
    const receipts = [{ id: "r3", unrefundedPaise: 30_000 }, { id: "r2", unrefundedPaise: 0 }, { id: "r1", unrefundedPaise: 50_000 }];
    expect(splitRefundAcrossReceipts(receipts, 45_000)).toEqual([{ receiptId: "r3", amountPaise: 30_000 }, { receiptId: "r1", amountPaise: 15_000 }]);
    expect(splitRefundAcrossReceipts(receipts, 0)).toEqual([]);
    expect(splitRefundAcrossReceipts(receipts, 80_000).reduce((n, x) => n + x.amountPaise, 0)).toBe(80_000);
    expect(() => splitRefundAcrossReceipts(receipts, 80_001)).toThrow(RangeError);
    expect(() => splitRefundAcrossReceipts(receipts, 10.5)).toThrow(TypeError);
    expect(() => splitRefundAcrossReceipts([{ id: "x", unrefundedPaise: 1.5 }], 1)).toThrow(TypeError);
  });
});

describe("bill and gate pass numbers", () => {
  it("are prefix, financial year and six digits", () => {
    expect(dischargeNumber("FINAL_BILL", "2026-12-20", 123)).toBe("FB-2627-000123");
    expect(dischargeNumber("INTERIM_BILL", "2027-03-31", 1)).toBe("IB-2627-000001");
    expect(dischargeNumber("GATE_PASS", "2027-04-01", 999_999)).toBe("GP-2728-999999");
    expect(GATE_PASS_NUMBER_PATTERN.test(dischargeNumber("GATE_PASS", "2026-12-20", 7))).toBe(true);
  });
  it("refuses a bad kind, sequence or date", () => {
    for (const k of ["toString", "OTHER", "", undefined]) expect(() => dischargeNumber(k, "2026-12-20", 1)).toThrow(TypeError);
    for (const n of [0, -1, 1.5, 1_000_000, "1", NaN]) expect(() => dischargeNumber("FINAL_BILL", "2026-12-20", n)).toThrow(RangeError);
    expect(() => dischargeNumber("FINAL_BILL", "2026-02-30", 1)).toThrow();
  });
});

describe("billed through, current bills, the end record", () => {
  it("skips the bed-day on or before billed through", () => {
    expect(bedDaySkipped("2026-12-19", "2026-12-20")).toBe(true);
    expect(bedDaySkipped("2026-12-20", "2026-12-20")).toBe(true);
    expect(bedDaySkipped("2026-12-21", "2026-12-20")).toBe(false);
    expect(bedDaySkipped("2026-12-21", null)).toBe(false);
    expect(() => bedDaySkipped("2026-12-21", "tomorrow")).toThrow(TypeError);
    expect(() => bedDaySkipped("x", null)).toThrow(TypeError);
  });
  it("keeps a final bill current until something is posted after it", () => {
    expect(finalBillIsCurrent(NOW, null)).toBe(true);
    expect(finalBillIsCurrent(NOW, NOW)).toBe(true);
    expect(finalBillIsCurrent(NOW, plus(NOW, -1))).toBe(true);
    expect(finalBillIsCurrent(NOW, new Date(Date.parse(NOW) + 1))).toBe(false);
    expect(() => finalBillIsCurrent("x", null)).toThrow(TypeError);
  });
  it("allows only DISCHARGED as an end kind in this slice", () => {
    expect(ADMISSION_END_KINDS).toEqual(["DISCHARGED", "LAMA", "DEATH", "REFERRED", "ABSCONDED"]);
    expect(ADMISSION_END_KINDS_ALLOWED_NOW).toEqual(["DISCHARGED"]);
  });
  it("lists the board steps in the spec's order", () => {
    expect(DISCHARGE_STEPS).toEqual(["SUMMARY_SIGNED", "NURSING_CLEARANCE", "PHARMACY_CLEARANCE", "FINAL_BILL", "SETTLED", "GATE_PASS", "LEFT"]);
  });
});
