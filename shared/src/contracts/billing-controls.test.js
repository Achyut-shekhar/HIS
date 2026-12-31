import { describe, expect, it } from "vitest";
import {
  approvalLimitsAnswer, concessionsAnswer, discountReportAnswer, discountReportQuery, notBilledAnswer, notBilledQuery, proposeConcessionRequest, proposeLimitChangeRequest,
  updateSettingsRequest, withdrawProposalRequest, admissionIdParams, concessionIdParams, settingsAnswer,
} from "./billing-controls.js";
import { ipAccountSearchRequest, IP_BILL_LINE_CATEGORIES, IP_BILL_LINE_CATEGORY_LABELS } from "./discharge.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const ok = (s, v) => s.safeParse(v).success;
const REASON = "Patient's family cannot pay the rest";

describe("proposeLimitChangeRequest", () => {
  const good = { roleCode: "billing_head", scope: "CONCESSION", maxPaise: 3_000_000, reason: REASON };
  it("accepts a number and null (no limit)", () => {
    expect(ok(proposeLimitChangeRequest, good)).toBe(true);
    expect(ok(proposeLimitChangeRequest, { ...good, maxPaise: null })).toBe(true);
    expect(ok(proposeLimitChangeRequest, { ...good, maxPaise: 1 })).toBe(true);
  });
  it("refuses hostile values", () => {
    for (const maxPaise of [0, -1, 1.5, "5", NaN, Infinity, 10_000_000_001, undefined, {}, [], true]) expect(ok(proposeLimitChangeRequest, { ...good, maxPaise }), String(maxPaise)).toBe(false);
    for (const roleCode of ["", "Billing Head", "billing-head", "a", "x".repeat(41), "../x", null, 5]) expect(ok(proposeLimitChangeRequest, { ...good, roleCode })).toBe(false);
    for (const scope of ["discount", "OTHER", "", null]) expect(ok(proposeLimitChangeRequest, { ...good, scope })).toBe(false);
    for (const reason of ["short", "", "x".repeat(301), "a long enough reason\u202e here", null]) expect(ok(proposeLimitChangeRequest, { ...good, reason })).toBe(false);
    expect(ok(proposeLimitChangeRequest, { ...good, since: "2026-01-01" })).toBe(false);
    expect(ok(proposeLimitChangeRequest, { ...good, proposedBy: ID })).toBe(false);
    expect(ok(proposeLimitChangeRequest, null)).toBe(false);
  });
});

describe("updateSettingsRequest", () => {
  it("bounds the set day", () => {
    expect(ok(updateSettingsRequest, { interimEveryDays: 7, version: 0 })).toBe(true);
    expect(ok(updateSettingsRequest, { interimEveryDays: 2, version: 1 })).toBe(true);
    expect(ok(updateSettingsRequest, { interimEveryDays: 30, version: 1 })).toBe(true);
    for (const n of [0, 1, 31, 7.5, "7", -7, null, NaN]) expect(ok(updateSettingsRequest, { interimEveryDays: n, version: 0 })).toBe(false);
    expect(ok(updateSettingsRequest, { interimEveryDays: 7 })).toBe(false);
    expect(ok(updateSettingsRequest, { interimEveryDays: 7, version: -1 })).toBe(false);
    expect(ok(updateSettingsRequest, { interimEveryDays: 7, version: 0, changedBy: ID })).toBe(false);
  });
});

describe("proposeConcessionRequest", () => {
  const good = { amountPaise: 1_200_000, reasonCode: "financial_hardship" };
  it("accepts and upper-cases the reason; the note defaults to null", () => {
    expect(proposeConcessionRequest.parse(good)).toEqual({ amountPaise: 1_200_000, reasonCode: "FINANCIAL_HARDSHIP", note: null });
    expect(ok(proposeConcessionRequest, { amountPaise: 1, reasonCode: "OTHER", note: "Family request on admission" })).toBe(true);
  });
  it("refuses hostile values", () => {
    for (const amountPaise of [0, -1, 1.5, "100", NaN, Infinity, 10_000_000_001, null, undefined]) expect(ok(proposeConcessionRequest, { ...good, amountPaise }), String(amountPaise)).toBe(false);
    for (const reasonCode of ["", "1ABC", "bad code", "x".repeat(25), null, "A;DROP"]) expect(ok(proposeConcessionRequest, { ...good, reasonCode })).toBe(false);
    expect(ok(proposeConcessionRequest, { ...good, reasonCode: "OTHER" })).toBe(false);
    expect(ok(proposeConcessionRequest, { ...good, note: "ab" })).toBe(false);
    expect(ok(proposeConcessionRequest, { ...good, note: "x".repeat(301) })).toBe(false);
    expect(ok(proposeConcessionRequest, { ...good, note: "note\u0000here" })).toBe(false);
    for (const extra of [{ status: "APPROVED" }, { admissionId: ID }, { patientId: ID }, { pricePaise: 5 }, { patientPaysPaise: 0 }]) expect(ok(proposeConcessionRequest, { ...good, ...extra })).toBe(false);
  });
});

describe("withdraw and params", () => {
  it("version only", () => {
    expect(ok(withdrawProposalRequest, { version: 1 })).toBe(true);
    expect(ok(withdrawProposalRequest, { version: "1" })).toBe(false);
    expect(ok(withdrawProposalRequest, { version: 1, status: "WITHDRAWN" })).toBe(false);
    expect(ok(admissionIdParams, { admissionId: ID })).toBe(true);
    expect(ok(admissionIdParams, { admissionId: "1; drop" })).toBe(false);
    expect(ok(concessionIdParams, { id: ID })).toBe(true);
    expect(ok(concessionIdParams, { id: ID, extra: 1 })).toBe(false);
  });
});

describe("discountReportQuery", () => {
  it("a month, or both dates, never both or neither", () => {
    expect(ok(discountReportQuery, { month: "2026-12" })).toBe(true);
    expect(ok(discountReportQuery, { from: "2026-12-01", to: "2026-12-31" })).toBe(true);
    expect(ok(discountReportQuery, { from: "2026-12-01", to: "2026-12-01" })).toBe(true);
    expect(ok(discountReportQuery, {})).toBe(false);
    expect(ok(discountReportQuery, { month: "2026-12", from: "2026-12-01", to: "2026-12-31" })).toBe(false);
    expect(ok(discountReportQuery, { month: "2026-12", to: "2026-12-31" })).toBe(false);
    expect(ok(discountReportQuery, { from: "2026-12-01" })).toBe(false);
    expect(ok(discountReportQuery, { to: "2026-12-01" })).toBe(false);
  });
  it("refuses hostile values", () => {
    for (const month of ["2026-13", "2026-00", "2026-1", "", "2026-12-01", "x", 202612, null]) expect(ok(discountReportQuery, { month }), String(month)).toBe(false);
    expect(ok(discountReportQuery, { from: "2026-12-02", to: "2026-12-01" })).toBe(false);
    expect(ok(discountReportQuery, { from: "2026-02-30", to: "2026-03-01" })).toBe(false);
    expect(ok(discountReportQuery, { from: "2025-11-30", to: "2026-12-01" })).toBe(false); // 365 days apart is 366 days: still the limit
    expect(ok(discountReportQuery, { from: "2026-01-01", to: "2026-12-31" })).toBe(true); // 365 days
    expect(ok(discountReportQuery, { month: "2026-12", cursor: "x" })).toBe(false);
  });
});

describe("notBilledQuery", () => {
  it("dates only, at most 93 days", () => {
    expect(ok(notBilledQuery, { from: "2026-12-01", to: "2026-12-01" })).toBe(true);
    expect(ok(notBilledQuery, { from: "2026-01-01", to: "2026-04-03" })).toBe(true);
    expect(ok(notBilledQuery, { from: "2026-01-01", to: "2026-04-04" })).toBe(false);
    expect(ok(notBilledQuery, { from: "2026-12-02", to: "2026-12-01" })).toBe(false);
    for (const bad of [{}, { from: "2026-12-01" }, { to: "2026-12-01" }, { from: "x", to: "y" }, { from: "2026-12-01", to: "2026-12-02", q: "name" }, { from: 20261201, to: "2026-12-02" }, { from: "2026-12-01T00:00:00Z", to: "2026-12-02" }]) expect(ok(notBilledQuery, bad)).toBe(false);
  });
});

describe("answers", () => {
  const person = { staffId: ID, fullName: "A B" };
  it("limits answer", () => {
    const a = {
      limits: [{ roleCode: "billing_head", roleName: "Billing head", scope: "DISCOUNT", maxPaise: 500_000, since: "2026-12-01" }, { roleCode: "medical_superintendent", roleName: "MS", scope: "DISCOUNT", maxPaise: null, since: "2026-12-01" }],
      pendingChanges: [{ approvalRequestId: ID, roleCode: "billing_head", roleName: "Billing head", scope: "DISCOUNT", currentExists: true, currentMaxPaise: 500_000, proposedMaxPaise: null, reason: REASON, proposedBy: person, proposedAt: "2026-12-01T10:00:00Z" }],
      youCan: { propose: true, changeSettings: false },
    };
    expect(ok(approvalLimitsAnswer, a)).toBe(true);
    expect(ok(approvalLimitsAnswer, { ...a, limits: [{ ...a.limits[0], maxPaise: -1 }] })).toBe(false);
    expect(ok(approvalLimitsAnswer, { ...a, limits: [{ ...a.limits[0], scope: "X" }] })).toBe(false);
    expect(ok(approvalLimitsAnswer, { limits: [] })).toBe(false);
  });
  it("settings answer", () => {
    expect(ok(settingsAnswer, { settings: { interimEveryDays: 7, version: 0, changedAt: null, changedBy: null } })).toBe(true);
    expect(ok(settingsAnswer, { settings: { interimEveryDays: 0, version: 0, changedAt: null, changedBy: null } })).toBe(false);
  });
  it("concessions answer", () => {
    const c = { id: ID, admissionId: ID, amountPaise: 1, reasonCode: "STAFF", reasonName: "Staff", note: null, status: "PENDING", version: 0, proposedBy: person, proposedAt: "x", decidedBy: null, decidedAt: null, approvalRequestId: ID, blockedBy: "above_your_limit" };
    const a = { admissionId: ID, concessions: [c], position: { known: true, insured: false, netChargesPaise: 5, approvedConcessionsPaise: 0, duePaise: 5, payerPaysPaise: 0, patientPaysPaise: 5, maxConcessionPaise: 5, refusal: null }, youCan: { propose: true, withdrawIds: [ID] } };
    expect(ok(concessionsAnswer, a)).toBe(true);
    expect(ok(concessionsAnswer, { ...a, concessions: [{ ...c, status: "DONE" }] })).toBe(false);
    expect(ok(concessionsAnswer, { ...a, concessions: [{ ...c, blockedBy: "other" }] })).toBe(false);
    expect(ok(concessionsAnswer, { ...a, position: { ...a.position, maxConcessionPaise: -1 } })).toBe(false);
  });
  it("report and Not billed answers", () => {
    const report = { from: "2026-12-01", to: "2026-12-31", month: "2026-12", rows: [], totals: { count: 0, amountPaise: 0, byReason: [], byKind: [], byApproverRole: [], byDepartment: [] }, aboveLimitCount: 0 };
    expect(ok(discountReportAnswer, report)).toBe(true);
    expect(ok(discountReportAnswer, { ...report, aboveLimitCount: -1 })).toBe(false);
    const counts = { DONE_NO_CHARGE: 0, DONE_AFTER_REVERSAL: 1, EXCEPTION_WAITING: 2 };
    const nb = { from: "2026-12-01", to: "2026-12-01", counts, tabs: { DONE_NO_CHARGE: [], DONE_AFTER_REVERSAL: [], EXCEPTION_WAITING: [] }, truncated: { DONE_NO_CHARGE: false, DONE_AFTER_REVERSAL: false, EXCEPTION_WAITING: false }, lastCheck: { runDate: "2026-12-21", status: "NEEDS_REVIEW", ranAt: "x", counts } };
    expect(ok(notBilledAnswer, nb)).toBe(true);
    expect(ok(notBilledAnswer, { ...nb, lastCheck: null })).toBe(true);
    expect(ok(notBilledAnswer, { ...nb, lastCheck: { ...nb.lastCheck, status: "ODD" } })).toBe(false);
  });
});

describe("slice 28 changes to existing shared values", () => {
  it("PACKAGE is a bill line category with a label", () => {
    expect(IP_BILL_LINE_CATEGORIES).toContain("PACKAGE");
    expect(IP_BILL_LINE_CATEGORY_LABELS.PACKAGE).toBe("Package");
    expect(new Set(IP_BILL_LINE_CATEGORIES).size).toBe(IP_BILL_LINE_CATEGORIES.length);
  });
  it("the Inpatient bills list takes interimToday", () => {
    expect(ipAccountSearchRequest.parse({ interimToday: true })).toEqual({ status: "IN_WARD", interimToday: true });
    expect(ok(ipAccountSearchRequest, { interimToday: "yes" })).toBe(false);
  });
});
