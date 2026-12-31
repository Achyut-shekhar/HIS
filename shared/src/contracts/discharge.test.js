import { describe, expect, it } from "vitest";
import {
  adviceIdParams,
  adviseDischargeRequest,
  admissionIdParams,
  amendSummaryRequest,
  changeExpectedDepartureRequest,
  clearanceIdParams,
  departureRequest,
  dischargeBoardQuery,
  dischargeCreditRequest,
  gatePassIdParams,
  gatePassRequest,
  ipAccountSearchRequest,
  ipBillIdParams,
  makeFinalBillAgainRequest,
  makeFinalBillRequest,
  makeInterimBillRequest,
  nursingClearanceRequest,
  pharmacyClearanceRequest,
  readinessReasonShape,
  refundRequestRequest,
  saveSummaryDraftRequest,
  settlementRequest,
  signSummaryRequest,
  summaryDraftRequest,
  summaryDraftSections,
  summaryVersionIdParams,
  undoClearanceRequest,
  withdrawAdviceRequest,
} from "./discharge.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const ID2 = "7a2d2f1f-9b63-4e3c-8e9f-4b2e8e1b2c22";
const at = "2026-12-20T10:00:00.000Z";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
const HOSTILE = [null, undefined, "", " ", 0, -1, 1.5, NaN, Infinity, "<script>", "\u202e", "a\u0000b", [], {}, true, "' OR 1=1 --", "\u200b"];

describe("ids in the path", () => {
  for (const [name, schema] of Object.entries({ adviceIdParams, summaryVersionIdParams, clearanceIdParams, gatePassIdParams, ipBillIdParams, admissionIdParams })) {
    it(`${name} takes a uuid and nothing else`, () => {
      expect(ok(schema, { id: ID.toUpperCase() }).id).toBe(ID);
      for (const h of HOSTILE) bad(schema, { id: h });
      bad(schema, { id: ID, extra: 1 });
      bad(schema, {});
    });
  }
});

describe("adviseDischargeRequest", () => {
  it("takes an instant and an optional note", () => {
    expect(ok(adviseDischargeRequest, { expectedDepartureAt: at })).toEqual({ expectedDepartureAt: at, note: null });
    expect(ok(adviseDischargeRequest, { expectedDepartureAt: "2026-12-20T15:30:00+05:30", note: "  Fit \n today " }).note).toBe("Fit today");
  });
  it("refuses a bad instant, a server-owned key and hidden characters", () => {
    for (const h of [...HOSTILE, "2026-12-20", "2026-12-20T10:00:00", "tomorrow", "2026-13-40T10:00:00Z"]) bad(adviseDischargeRequest, { expectedDepartureAt: h });
    for (const k of ["adviceAt", "advisedAt", "advisedBy", "status", "admissionId", "version"]) bad(adviseDischargeRequest, { expectedDepartureAt: at, [k]: at });
    bad(adviseDischargeRequest, { expectedDepartureAt: at, note: "ab\u202ec" });
    bad(adviseDischargeRequest, { expectedDepartureAt: at, note: "x".repeat(301) });
    bad(adviseDischargeRequest, {});
  });
});

describe("changing and withdrawing advice", () => {
  it("change needs the version and an instant; the reason is optional", () => {
    expect(ok(changeExpectedDepartureRequest, { version: 0, expectedDepartureAt: at }).reason).toBeNull();
    bad(changeExpectedDepartureRequest, { expectedDepartureAt: at });
    bad(changeExpectedDepartureRequest, { version: -1, expectedDepartureAt: at });
    bad(changeExpectedDepartureRequest, { version: 1.5, expectedDepartureAt: at });
    bad(changeExpectedDepartureRequest, { version: 1, expectedDepartureAt: at, adviceAt: at });
  });
  it("withdraw needs a reason of at least 10 characters", () => {
    ok(withdrawAdviceRequest, { version: 1, reason: "Fever returned overnight" });
    bad(withdrawAdviceRequest, { version: 1, reason: "too short" });
    bad(withdrawAdviceRequest, { version: 1, reason: "         " });
    bad(withdrawAdviceRequest, { version: 1, reason: "x".repeat(301) });
    bad(withdrawAdviceRequest, { reason: "Fever returned overnight" });
    for (const h of HOSTILE.filter((x) => x !== "' OR 1=1 --")) bad(withdrawAdviceRequest, { version: 1, reason: h });
  });
});

describe("summary draft", () => {
  const full = {
    finalDiagnoses: ["Typhoid fever"],
    bedsideProcedures: ["Urinary catheter removal"],
    includedResults: [{ kind: "LAB", reportId: ID }, { kind: "RADIOLOGY", reportId: ID2 }],
    course: "Fever settled on treatment.",
    condition: "IMPROVED",
    conditionText: "Walking",
    medicines: [{ medicine: "Paracetamol 500 mg tablet", dose: "1 tablet", route: "Oral", frequency: "Three times a day", durationDays: 3, instructions: "After food" }],
    followUpDate: "2026-12-30",
    followUpDepartmentId: ID,
    followUpDoctorId: ID2,
    followUpInstructions: "Bring the reports",
    adviceDiet: "Soft diet",
    adviceActivity: "Rest",
    adviceWarningSigns: "Fever above 38.5",
  };
  it("accepts a full draft and an empty one (every part is optional while drafting)", () => {
    ok(summaryDraftSections, full);
    const empty = ok(summaryDraftSections, {});
    expect(empty).toMatchObject({ finalDiagnoses: [], course: null, condition: null, medicines: [], followUpDate: null });
    ok(summaryDraftRequest, { sections: {} });
    ok(saveSummaryDraftRequest, { version: 3, sections: full });
  });
  it("treats blank form fields as none", () => {
    const d = ok(summaryDraftSections, { course: "   ", followUpDate: "", followUpDepartmentId: "", followUpDoctorId: " ", conditionText: "" });
    expect(d).toMatchObject({ course: null, followUpDate: null, followUpDepartmentId: null, followUpDoctorId: null, conditionText: null });
  });
  it("refuses the server's sections, a typed result value and unknown keys", () => {
    for (const k of ["header", "allergies", "otCases", "procedures", "keyResults", "signedBy", "status", "patient", "versionNo", "followUp", "advice"]) bad(summaryDraftSections, { [k]: "x" });
    bad(summaryDraftSections, { includedResults: [{ kind: "LAB", reportId: ID, value: "Hb 4.1" }] });
    bad(summaryDraftSections, { includedResults: [{ kind: "LAB", reportId: ID }, { kind: "LAB", reportId: ID }] });
    bad(summaryDraftSections, { includedResults: [{ kind: "ECG", reportId: ID }] });
    bad(summaryDraftSections, { includedResults: [{ kind: "LAB", reportId: "r1" }] });
    bad(summaryDraftSections, { includedResults: Array.from({ length: 31 }, (_, i) => ({ kind: "LAB", reportId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` })) });
  });
  it("refuses hostile values in each typed field", () => {
    for (const h of [5, {}, [], true, "a\u0000b", "\u202e", "x".repeat(5000)]) bad(summaryDraftSections, { course: h });
    for (const h of ["GOOD", "improved", 1, {}, ""].slice(0, 4)) bad(summaryDraftSections, { condition: h });
    for (const h of ["2026-02-30", "2026-13-01", "30/12/2026", 20261230, "tomorrow", {}]) bad(summaryDraftSections, { followUpDate: h });
    bad(summaryDraftSections, { finalDiagnoses: "Typhoid" });
    bad(summaryDraftSections, { finalDiagnoses: [""] });
    bad(summaryDraftSections, { finalDiagnoses: ["a"] });
    bad(summaryDraftSections, { finalDiagnoses: Array.from({ length: 11 }, () => "Typhoid fever") });
    bad(summaryDraftSections, { finalDiagnoses: ["x".repeat(201)] });
    bad(summaryDraftSections, { followUpDoctorId: "dr" });
  });
  it("refuses bad medicine lines: durations as floats, strings, zero, a price", () => {
    const m = full.medicines[0];
    ok(summaryDraftSections, { medicines: [{ ...m, durationDays: null }] });
    for (const d of [0, -1, 1.5, "3", NaN, 366, Infinity]) bad(summaryDraftSections, { medicines: [{ ...m, durationDays: d }] });
    for (const k of ["pricePaise", "price", "itemId", "quantity", "orderId"]) bad(summaryDraftSections, { medicines: [{ ...m, [k]: 1 }] });
    for (const k of ["medicine", "dose", "route", "frequency"]) bad(summaryDraftSections, { medicines: [{ ...m, [k]: "" }] });
    bad(summaryDraftSections, { medicines: Array.from({ length: 31 }, () => m) });
  });
  it("requires the version to save and to sign", () => {
    bad(saveSummaryDraftRequest, { sections: {} });
    bad(saveSummaryDraftRequest, { version: "1", sections: {} });
    ok(signSummaryRequest, { version: 0 });
    for (const h of HOSTILE.filter((x) => x !== 0)) bad(signSummaryRequest, { version: h });
    bad(signSummaryRequest, { version: 1, signedBy: ID });
    bad(signSummaryRequest, { version: 1, signedAt: at });
  });
  it("amend needs the signed version number and a reason of at least 10 characters", () => {
    ok(amendSummaryRequest, { basedOnVersionNo: 1, reason: "Corrected the discharge medicines" });
    bad(amendSummaryRequest, { basedOnVersionNo: 0, reason: "Corrected the discharge medicines" });
    bad(amendSummaryRequest, { basedOnVersionNo: 1.5, reason: "Corrected the discharge medicines" });
    bad(amendSummaryRequest, { basedOnVersionNo: 1, reason: "short" });
    bad(amendSummaryRequest, { reason: "Corrected the discharge medicines" });
  });
});

describe("clearances", () => {
  const all = { linesAndDevicesRemoved: true, belongingsHandedOver: true, medicinesSentBack: true };
  it("the nursing clearance needs all three ticks, exactly true", () => {
    ok(nursingClearanceRequest, all);
    for (const k of Object.keys(all)) {
      bad(nursingClearanceRequest, { ...all, [k]: false });
      bad(nursingClearanceRequest, { ...all, [k]: "true" });
      bad(nursingClearanceRequest, { ...all, [k]: 1 });
      bad(nursingClearanceRequest, Object.fromEntries(Object.entries(all).filter(([x]) => x !== k)));
    }
    bad(nursingClearanceRequest, { ...all, wristbandRemoved: true });
    bad(nursingClearanceRequest, { ...all, recordedBy: ID });
  });
  it("the pharmacy clearance takes no fields", () => {
    ok(pharmacyClearanceRequest, {});
    bad(pharmacyClearanceRequest, { returnsChecked: true });
  });
  it("undo needs the version and a reason of at least 10 characters", () => {
    ok(undoClearanceRequest, { version: 1, reason: "A new line was put in" });
    bad(undoClearanceRequest, { version: 1, reason: "short" });
    bad(undoClearanceRequest, { reason: "A new line was put in" });
  });
});

describe("bills", () => {
  it("the interim and final bill take no fields: no price, number or date", () => {
    ok(makeInterimBillRequest, {});
    ok(makeFinalBillRequest, {});
    for (const k of ["totalPaise", "number", "billedThrough", "lines", "amountPaise", "kind", "status"]) {
      bad(makeInterimBillRequest, { [k]: 1 });
      bad(makeFinalBillRequest, { [k]: 1 });
    }
  });
  it("make again needs the live bill's id and a reason of at least 10 characters", () => {
    ok(makeFinalBillAgainRequest, { billId: ID, reason: "A medicine was dispensed late" });
    bad(makeFinalBillAgainRequest, { billId: ID, reason: "late" });
    bad(makeFinalBillAgainRequest, { reason: "A medicine was dispensed late" });
    bad(makeFinalBillAgainRequest, { billId: "FB-2627-000001", reason: "A medicine was dispensed late" });
    bad(makeFinalBillAgainRequest, { billId: ID, reason: "A medicine was dispensed late", billedThrough: "2026-12-20" });
  });
  it("the bill search is a POST body of text, a status and a cursor", () => {
    expect(ok(ipAccountSearchRequest, {})).toEqual({ status: "IN_WARD" });
    ok(ipAccountSearchRequest, { text: "IP-2627-000012", status: "ALL", cursor: "abc" });
    bad(ipAccountSearchRequest, { text: "a" });
    bad(ipAccountSearchRequest, { text: "x".repeat(61) });
    bad(ipAccountSearchRequest, { text: "ab\u202ecd" });
    bad(ipAccountSearchRequest, { status: "CANCELLED" });
    bad(ipAccountSearchRequest, { cursor: "x".repeat(101) });
    bad(ipAccountSearchRequest, { uhid: "x" });
  });
});

describe("settlementRequest: the one amount a person types, in whole paise", () => {
  const base = { finalBillId: ID, amountPaise: 125050, mode: "CASH" };
  it("accepts cash without a reference and card or UPI with one", () => {
    ok(settlementRequest, base);
    ok(settlementRequest, { ...base, mode: "CARD", reference: "TXN4521" });
    ok(settlementRequest, { ...base, mode: "UPI", reference: "UPI-9981" });
  });
  it("never accepts a float, a string, zero, a negative or a huge amount", () => {
    for (const a of [0, -1, 1.5, 0.1 + 0.2, "100", "1,250.50", NaN, Infinity, null, undefined, 10_000_000_001, 1e21, Number.MAX_SAFE_INTEGER + 1]) bad(settlementRequest, { ...base, amountPaise: a });
    ok(settlementRequest, { ...base, amountPaise: 10_000_000_000 });
    ok(settlementRequest, { ...base, amountPaise: 1 });
  });
  it("needs the reference by mode, and the bill it is bound to", () => {
    bad(settlementRequest, { ...base, mode: "CARD" });
    bad(settlementRequest, { ...base, mode: "UPI", reference: "" });
    bad(settlementRequest, { ...base, reference: "TXN1" });
    bad(settlementRequest, { ...base, mode: "CHEQUE", reference: "1" });
    bad(settlementRequest, { amountPaise: 100, mode: "CASH" });
    bad(settlementRequest, { ...base, finalBillId: "x" });
  });
  it("refuses a receipt number, kind, session or receiver", () => {
    for (const k of ["number", "receiptNo", "kind", "sessionId", "receivedBy", "admissionId", "balancePaise"]) bad(settlementRequest, { ...base, [k]: "x" });
  });
});

describe("refund request and discharge credit", () => {
  it("the refund request never carries an amount", () => {
    ok(refundRequestRequest, { finalBillId: ID });
    ok(refundRequestRequest, { finalBillId: ID, note: "Patient will collect later" });
    for (const k of ["amountPaise", "depositReceiptId", "refundPaise", "creditPaise"]) bad(refundRequestRequest, { finalBillId: ID, [k]: 100 });
    bad(refundRequestRequest, {});
  });
  it("payer will pay needs the payer's approval reference", () => {
    ok(dischargeCreditRequest, { finalBillId: ID, reason: "PAYER_WILL_PAY", payerReference: "TPA/2026/4411" });
    ok(dischargeCreditRequest, { finalBillId: ID, reason: "PAYER_WILL_PAY", payerReference: "TPA/2026/4411", note: "Final approval awaited from the insurer" });
    bad(dischargeCreditRequest, { finalBillId: ID, reason: "PAYER_WILL_PAY" });
    bad(dischargeCreditRequest, { finalBillId: ID, reason: "PAYER_WILL_PAY", payerReference: " " });
    bad(dischargeCreditRequest, { finalBillId: ID, reason: "PAYER_WILL_PAY", payerReference: "x".repeat(41) });
  });
  it("dues accepted needs a note of at least 20 characters and no reference", () => {
    ok(dischargeCreditRequest, { finalBillId: ID, reason: "DUES_ACCEPTED", note: "Family will pay on the 5th; accepted by the head." });
    bad(dischargeCreditRequest, { finalBillId: ID, reason: "DUES_ACCEPTED" });
    bad(dischargeCreditRequest, { finalBillId: ID, reason: "DUES_ACCEPTED", note: "nineteen chars long" });
    bad(dischargeCreditRequest, { finalBillId: ID, reason: "DUES_ACCEPTED", note: "Family will pay on the 5th; accepted by the head.", payerReference: "REF1" });
    bad(dischargeCreditRequest, { finalBillId: ID, reason: "DUES_ACCEPTED", note: "x".repeat(501) });
  });
  it("never accepts the amount, the status or an unknown reason", () => {
    for (const k of ["amountPaise", "duePaise", "status", "approvedBy"]) bad(dischargeCreditRequest, { finalBillId: ID, reason: "PAYER_WILL_PAY", payerReference: "R1", [k]: 1 });
    for (const r of ["OTHER", "payer will pay", "", null, undefined]) bad(dischargeCreditRequest, { finalBillId: ID, reason: r, payerReference: "R1", note: "x".repeat(25) });
    bad(dischargeCreditRequest, { reason: "PAYER_WILL_PAY", payerReference: "R1" });
  });
});

describe("gate pass and departure", () => {
  it("the gate pass is bound to the final bill and takes nothing else", () => {
    ok(gatePassRequest, { finalBillId: ID });
    bad(gatePassRequest, {});
    bad(gatePassRequest, { finalBillId: ID, number: "GP-2627-000001" });
    bad(gatePassRequest, { finalBillId: ID, issuedBy: ID });
  });
  it("departure takes the number as scanned, trimmed and in upper case", () => {
    expect(ok(departureRequest, { gatePassNumber: " gp-2627-000123 \n" }).gatePassNumber).toBe("GP-2627-000123");
    for (const h of [...HOSTILE, "GP-2627-12345", "GP-2627-0001234", "FB-2627-000123", "GP2627000123", "GP-26-000123", "GP-2627-00012a", "GP-2627-000123 GP-2627-000124", "GP-2627-000123\u202e"]) bad(departureRequest, { gatePassNumber: h });
    bad(departureRequest, { gatePassNumber: "GP-2627-000123", recordedAt: at });
    bad(departureRequest, { gatePassNumber: "GP-2627-000123", departedAt: at });
    bad(departureRequest, {});
  });
});

describe("the Discharges board query", () => {
  it("defaults to the advised view and takes enums and ids only", () => {
    expect(ok(dischargeBoardQuery, {})).toEqual({ view: "ADVISED" });
    ok(dischargeBoardQuery, { view: "LEFT_TODAY", unitId: ID, departmentId: ID2 });
    for (const v of ["advised", "ALL ", "PENDING", "", 1]) bad(dischargeBoardQuery, { view: v });
    for (const h of ["Ward 1", "x", "1"]) {
      bad(dischargeBoardQuery, { unitId: h });
      bad(dischargeBoardQuery, { departmentId: h });
    }
    bad(dischargeBoardQuery, { text: "Ram" });
    bad(dischargeBoardQuery, { patientId: ID });
  });
});

describe("reasons carried by the blocked problems", () => {
  it("are code, text and optionally a count or dates", () => {
    ok(readinessReasonShape, { code: "PENDING_LAB_ORDER", text: "2 lab tests are still waiting for a result", count: 2 });
    ok(readinessReasonShape, { code: "CENSUS_NOT_RUN", text: "Last night's census (2026-12-19) has not run yet", dates: ["2026-12-19"] });
    bad(readinessReasonShape, { code: "lower", text: "x" });
    bad(readinessReasonShape, { code: "X", text: "" });
    bad(readinessReasonShape, { code: "X", text: "x", count: -1 });
    bad(readinessReasonShape, { code: "X", text: "x", dates: ["soon"] });
    bad(readinessReasonShape, { code: "X", text: "x", patientName: "A" });
  });
});
