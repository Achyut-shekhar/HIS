import { describe, expect, it } from "vitest";
import {
  answersFor,
  commentsRequest,
  complaintsReportRequest,
  feedbackAnswers,
  linkAnswer,
  linkRequest,
  paperRequest,
  scoresAnswer,
  scoresRequest,
  sourceRequest,
  sourceStatusAnswer,
} from "./feedback.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
const HOSTILE = [null, undefined, "", " ", 0, -1, 1.5, NaN, Infinity, "\u202e", "a\u0000b", [], {}, true, "\u200b", "<script>", "' OR 1=1 --"];
const visit = { kind: "OPD_VISIT", encounterId: ID };
const stay = { kind: "DISCHARGE", admissionId: ID };

describe("the answers", () => {
  it("takes the overall alone and fills the rest", () => {
    expect(ok(feedbackAnswers, { overall: 4 })).toEqual({ overall: 4, aspects: {}, comment: null, wantsContact: false, complaint: false, complaintText: null });
  });
  it("refuses unknown keys, at every level", () => {
    for (const extra of [{ patientId: ID }, { score: 3 }, { token: "x" }, { __proto__x: 1 }, { Overall: 3 }]) bad(feedbackAnswers, { overall: 4, ...extra });
    bad(feedbackAnswers, { overall: 4, aspects: { speed: 3 } });
    bad(feedbackAnswers, { overall: 4, aspects: { doctorCare: 3, extra: 1 } });
    bad(feedbackAnswers, { overall: 4, aspects: [] });
  });
  it("refuses an overall or aspect score out of 1 to 5, not a whole number, or not a number", () => {
    for (const v of [0, 6, -1, 2.5, NaN, Infinity, "3", null, undefined, true, [], {}, 1e21]) {
      bad(feedbackAnswers, { overall: v });
      if (v !== undefined) bad(feedbackAnswers, { overall: 3, aspects: { food: v } });
    }
    for (const v of [1, 5]) ok(feedbackAnswers, { overall: v, aspects: { food: v } });
  });
  it("limits the comment to 1000 characters, no hidden characters, blank is none", () => {
    expect(ok(feedbackAnswers, { overall: 3, comment: "x".repeat(1000) }).comment).toHaveLength(1000);
    bad(feedbackAnswers, { overall: 3, comment: "x".repeat(1001) });
    bad(feedbackAnswers, { overall: 3, comment: "\u202e" });
    bad(feedbackAnswers, { overall: 3, comment: "a\u0000b" });
    bad(feedbackAnswers, { overall: 3, comment: 5 });
    expect(ok(feedbackAnswers, { overall: 3, comment: "   " }).comment).toBeNull();
  });
  it("needs 10 to 2000 characters of text with the complaint box, and no text without it", () => {
    ok(feedbackAnswers, { overall: 3, complaint: true, complaintText: "x".repeat(10) });
    ok(feedbackAnswers, { overall: 3, complaint: true, complaintText: "x".repeat(2000) });
    bad(feedbackAnswers, { overall: 3, complaint: true });
    bad(feedbackAnswers, { overall: 3, complaint: true, complaintText: "x".repeat(9) });
    bad(feedbackAnswers, { overall: 3, complaint: true, complaintText: "x".repeat(2001) });
    bad(feedbackAnswers, { overall: 3, complaint: false, complaintText: "x".repeat(10) });
    bad(feedbackAnswers, { overall: 3, complaintText: "x".repeat(10) });
  });
  it("takes only booleans for the two ticks", () => {
    for (const v of ["true", 1, 0, null, "yes", [], {}]) {
      bad(feedbackAnswers, { overall: 3, wantsContact: v });
      bad(feedbackAnswers, { overall: 3, complaint: v });
    }
  });
  it("refuses an aspect of the other kind once the kind is known", () => {
    ok(answersFor("OPD_VISIT"), { overall: 3, aspects: { waitingTime: 3 } });
    bad(answersFor("OPD_VISIT"), { overall: 3, aspects: { food: 3 } });
    ok(answersFor("DISCHARGE"), { overall: 3, aspects: { food: 3, billingDischarge: 2 } });
    bad(answersFor("DISCHARGE"), { overall: 3, aspects: { waitingTime: 3 } });
    bad(answersFor("DISCHARGE"), { overall: 3, aspects: { frontDesk: 3 } });
  });
  it("never echoes the typed value in a message", () => {
    const r = feedbackAnswers.safeParse({ overall: 3, comment: "SECRET-" + "x".repeat(1100), complaintText: "SECRET-short" });
    expect(JSON.stringify(r.error.issues)).not.toContain("SECRET");
  });
});

describe("the requests", () => {
  it("takes a visit or a stay as a source, strictly", () => {
    ok(linkRequest, { source: visit });
    ok(linkRequest, { source: stay });
    ok(sourceRequest, { source: stay });
    for (const s of [{ kind: "OPD_VISIT" }, { kind: "OPD_VISIT", admissionId: ID }, { kind: "DISCHARGE", encounterId: ID }, { kind: "OTHER", encounterId: ID }, { ...visit, patientId: ID }, { kind: "OPD_VISIT", encounterId: "nope" }, ...HOSTILE]) {
      bad(linkRequest, { source: s });
      bad(sourceRequest, { source: s });
    }
    bad(linkRequest, { source: visit, departmentId: ID });
    bad(linkRequest, { source: visit, token: "x" });
    bad(linkRequest, {});
  });
  it("takes a paper form with a date and the answers of the source's kind", () => {
    const base = { source: visit, answers: { overall: 2 }, receivedOn: "2026-12-20" };
    ok(paperRequest, base);
    ok(paperRequest, { ...base, source: stay, answers: { overall: 2, aspects: { food: 1 } } });
    bad(paperRequest, { ...base, answers: { overall: 2, aspects: { food: 1 } } });
    bad(paperRequest, { ...base, source: stay, answers: { overall: 2, aspects: { waitingTime: 1 } } });
    for (const d of ["2026-02-30", "20-12-2026", "2026-12-20T00:00:00Z", ...HOSTILE]) bad(paperRequest, { ...base, receivedOn: d });
    bad(paperRequest, { source: visit, answers: { overall: 2 } });
    bad(paperRequest, { ...base, channel: "ONLINE" });
    bad(paperRequest, { ...base, answers: { overall: 7 } });
  });
  it("takes a date range of at most 366 days, the two together, no unknown key", () => {
    ok(scoresRequest, { from: "2026-01-01", to: "2027-01-01" });
    ok(scoresRequest, { from: "2026-01-01", to: "2026-01-01", departmentId: ID });
    bad(scoresRequest, { from: "2026-01-01", to: "2027-01-02" });
    bad(scoresRequest, { from: "2026-01-02", to: "2026-01-01" });
    bad(scoresRequest, { from: "2026-01-01" });
    bad(scoresRequest, { from: "2026-01-01", to: "2026-01-02", doctorId: ID });
    for (const v of HOSTILE) {
      bad(scoresRequest, { from: v, to: "2026-01-02" });
      bad(scoresRequest, { from: "2026-01-01", to: "2026-01-02", departmentId: v === undefined ? "x" : v });
    }
    ok(commentsRequest, { from: "2026-01-01", to: "2026-01-31", maxOverall: 2 });
    for (const v of [0, 6, 2.5, "2", null]) bad(commentsRequest, { from: "2026-01-01", to: "2026-01-31", maxOverall: v });
    bad(commentsRequest, { from: "2026-01-01", to: "2026-01-31", patientId: ID });
    ok(complaintsReportRequest, { from: "2026-01-01", to: "2026-01-31" });
    bad(complaintsReportRequest, { from: "2026-01-01", to: "2026-01-31", departmentId: ID });
    bad(complaintsReportRequest, { from: "2026-01-01", to: "2027-06-01" });
  });
});

describe("the answers the screens read", () => {
  it("allows url null on a replay", () => {
    ok(linkAnswer, { linkId: ID, url: null, expiresOn: "2027-01-06", departmentName: "General Medicine", serviceDate: "2026-12-23", kind: "OPD_VISIT" });
    bad(linkAnswer, { linkId: ID, expiresOn: "2027-01-06", departmentName: "x", serviceDate: "2026-12-23", kind: "OPD_VISIT" });
  });
  it("describes the four states of a source", () => {
    const base = { kind: "OPD_VISIT", canPrint: true, canEnterPaper: true, openLinkExpiresOn: null, response: null, refusal: null, lastSlipDay: "2026-12-30" };
    for (const state of ["ANSWERED", "OPEN_LINK", "ELIGIBLE", "NOT_ELIGIBLE"]) ok(sourceStatusAnswer, { ...base, state });
    bad(sourceStatusAnswer, { ...base, state: "MAYBE" });
    bad(sourceStatusAnswer, { ...base, state: "ELIGIBLE", refusal: "NOPE" });
  });
  it("marks a doctor with too few answers with no numbers", () => {
    const stats = { count: 12, average: 4.2, shareHigh: 80, shareLow: 8.3 };
    const dept = { departmentId: ID, departmentName: "Medicine", stats, online: 10, paper: 2, aspects: [], slipsMade: 20, slipsAnswered: 10, responseRatePercent: 50, doctors: [{ staffId: ID, fullName: "Dr A", count: 3, enough: false, stats: null, aspects: null }] };
    ok(scoresAnswer, { from: "2026-12-01", to: "2026-12-23", minCount: 5, departments: [dept], totals: { ...stats, slipsMade: 20, slipsAnswered: 10, responseRatePercent: 50 } });
    bad(scoresAnswer, { from: "2026-12-01", to: "2026-12-23", minCount: 4, departments: [dept], totals: { ...stats, slipsMade: 1, slipsAnswered: 1, responseRatePercent: 100 } });
  });
});
