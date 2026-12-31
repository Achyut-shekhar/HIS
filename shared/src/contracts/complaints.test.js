import { describe, expect, it } from "vitest";
import {
  closeRequest,
  complaintsSearchRequest,
  complaintView,
  countsAnswer,
  dueDateRequest,
  noteRequest,
  reassignRequest,
  recordRequest,
  recordedAnswer,
  replyRequest,
  withdrawRequest,
} from "./complaints.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";
const bad = (schema, input) => expect(schema.safeParse(input).success, JSON.stringify(input)).toBe(false);
const ok = (schema, input) => {
  const r = schema.safeParse(input);
  expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  return r.data;
};
const HOSTILE = [null, undefined, "", " ", 0, -1, 1.5, NaN, Infinity, "\u202e", "a\u0000b", [], {}, true, "\u200b"];
const TEXT = "The doctor did not explain the medicines";
const record = { departmentId: ID, category: "DOCTOR", receivedVia: "IN_PERSON", text: TEXT, wantsContact: true };

describe("recording a complaint", () => {
  it("takes the department, category, way, words and contact choice, and fills the rest", () => {
    expect(ok(recordRequest, record)).toEqual({ ...record, uhid: null, source: null, receivedOn: null, contactNumber: null });
    const full = ok(recordRequest, { ...record, uhid: " ab1234 ", source: { kind: "DISCHARGE", admissionId: ID }, receivedOn: "2026-12-20", contactNumber: "9876543210" });
    expect(full.contactNumber).toBe("9876543210");
  });
  it("refuses unknown keys (status, number, due date, patient id, source of the complaint)", () => {
    for (const extra of [{ status: "CLOSED" }, { number: "CP-2627-000001" }, { replyDueOn: "2026-12-30" }, { patientId: ID }, { source2: 1 }, { complaintSource: "LOW_SCORE" }]) bad(recordRequest, { ...record, ...extra });
  });
  it("refuses a way that only a form has, and an unknown category", () => {
    for (const v of ["ONLINE_FORM", "PAPER_FORM", "SMS", "", ...HOSTILE]) bad(recordRequest, { ...record, receivedVia: v });
    for (const v of ["LOW", "doctor", ...HOSTILE]) bad(recordRequest, { ...record, category: v });
  });
  it("needs 10 to 2000 characters of text", () => {
    ok(recordRequest, { ...record, text: "x".repeat(10) });
    ok(recordRequest, { ...record, text: "x".repeat(2000) });
    for (const t of ["x".repeat(9), "x".repeat(2001), "\u202e".repeat(12), "a\u0000b".repeat(5), ...HOSTILE]) bad(recordRequest, { ...record, text: t });
  });
  it("takes a 10-digit number only when the person wants contact", () => {
    for (const n of ["987654321", "98765432101", "98765 43210", "+919876543210", "abcdefghij", "987654321\u0000", 9876543210, [], {}, true]) bad(recordRequest, { ...record, contactNumber: n });
    bad(recordRequest, { ...record, wantsContact: false, contactNumber: "9876543210" });
    expect(ok(recordRequest, { ...record, wantsContact: false, contactNumber: "  " }).contactNumber).toBeNull();
    for (const v of ["yes", 1, null, undefined]) bad(recordRequest, { ...record, wantsContact: v });
  });
  it("refuses a bad department, visit or date", () => {
    for (const v of ["x", ...HOSTILE]) bad(recordRequest, { ...record, departmentId: v });
    for (const s of [{ kind: "OPD_VISIT" }, { kind: "ADMISSION", id: ID }, "x"]) bad(recordRequest, { ...record, source: s });
    for (const d of ["2026-13-01", "01-12-2026", ...HOSTILE.filter((v) => v !== null && v !== undefined)]) bad(recordRequest, { ...record, receivedOn: d });
  });
  it("answers the recorder with no patient", () => {
    const answer = { complaint: { id: ID, number: "CP-2627-000001", status: "OPEN", receivedOn: "2026-12-23", replyDueOn: "2026-12-30", department: { id: ID, name: "Medicine" } } };
    ok(recordedAnswer, answer);
    expect(Object.keys(recordedAnswer.parse({ ...answer, extra: 1 }))).toEqual(["complaint"]);
  });
});

describe("searching", () => {
  it("defaults to the Open tab and takes a range of at most 366 days, both dates together", () => {
    expect(ok(complaintsSearchRequest, {}).tab).toBe("OPEN");
    ok(complaintsSearchRequest, { tab: "OVERDUE", category: "FOOD", source: "LOW_SCORE", departmentId: ID, from: "2026-01-01", to: "2027-01-01" });
    bad(complaintsSearchRequest, { from: "2026-01-01" });
    bad(complaintsSearchRequest, { from: "2026-01-01", to: "2027-01-02" });
    bad(complaintsSearchRequest, { from: "2026-02-01", to: "2026-01-01" });
    for (const v of ["open", "ALL", ...HOSTILE.filter((x) => x !== undefined)]) bad(complaintsSearchRequest, { tab: v });
    for (const extra of [{ name: "x" }, { uhid: "x" }, { patientId: ID }, { status: "OPEN" }]) bad(complaintsSearchRequest, extra);
  });
});

describe("the steps", () => {
  const v = { version: 3 };
  it("takes a reply with a method and 10 to 2000 characters", () => {
    ok(replyRequest, { ...v, method: "NOT_REACHED", text: "Called twice, no answer" });
    for (const m of ["SMS", "phone", ...HOSTILE]) bad(replyRequest, { ...v, method: m, text: TEXT });
    for (const t of ["x".repeat(9), "x".repeat(2001), ...HOSTILE]) bad(replyRequest, { ...v, method: "PHONE", text: t });
    bad(replyRequest, { method: "PHONE", text: TEXT });
    bad(replyRequest, { ...v, method: "PHONE", text: TEXT, repliedBy: ID });
  });
  it("takes a close with an outcome and a note", () => {
    ok(closeRequest, { ...v, outcome: "PARTLY_UPHELD", note: "Explained and apologised" });
    for (const o of ["CLOSED", "upheld", ...HOSTILE]) bad(closeRequest, { ...v, outcome: o, note: "Explained" });
    for (const n of ["abcd", "x".repeat(1001), ...HOSTILE]) bad(closeRequest, { ...v, outcome: "UPHELD", note: n });
    for (const ver of [-1, 1.5, "3", null, NaN, 2 ** 31]) bad(closeRequest, { version: ver, outcome: "UPHELD", note: "Explained" });
  });
  it("takes a reassignment, a due date and a withdrawal each with a reason", () => {
    ok(reassignRequest, { ...v, departmentId: ID, reason: "Wrong department" });
    ok(dueDateRequest, { ...v, replyDueOn: "2026-12-30", reason: "Patient away" });
    ok(withdrawRequest, { ...v, reason: "Raised twice" });
    for (const r of ["ab", "x".repeat(301), ...HOSTILE]) {
      bad(reassignRequest, { ...v, departmentId: ID, reason: r });
      bad(dueDateRequest, { ...v, replyDueOn: "2026-12-30", reason: r });
      bad(withdrawRequest, { ...v, reason: r });
    }
    for (const d of ["2026-02-30", "30-12-2026", ...HOSTILE]) bad(dueDateRequest, { ...v, replyDueOn: d, reason: "Patient away" });
    bad(reassignRequest, { ...v, departmentId: "x", reason: "Wrong department" });
    bad(dueDateRequest, { ...v, replyDueOn: "2026-12-30", reason: "Patient away", status: "OPEN" });
  });
  it("takes a note of 3 to 1000 characters", () => {
    ok(noteRequest, { note: "Spoke to the head" });
    for (const n of ["ab", "x".repeat(1001), ...HOSTILE]) bad(noteRequest, { note: n });
    bad(noteRequest, { note: "Spoke to the head", by: ID });
  });
});

describe("the complaint as a reader sees it", () => {
  const view = {
    id: ID,
    number: "CP-2627-000001",
    version: 2,
    status: "OPEN",
    source: "LOW_SCORE",
    receivedVia: "ONLINE_FORM",
    category: "OTHER",
    department: { id: ID, name: "Medicine" },
    receivedOn: "2026-12-23",
    replyDueOn: "2026-12-30",
    overdue: false,
    daysOverdue: 0,
    text: "No comment was given",
    wantsContact: false,
    response: { overall: 1, channel: "ONLINE", receivedOn: "2026-12-23" },
    patient: { id: ID, uhid: "A123456789B", fullName: "Test Patient" },
    visit: null,
    reply: null,
    close: null,
    withdrawnReason: null,
    timeline: [{ id: ID, kind: "RECEIVED", at: "2026-12-23T04:00:00.000Z", by: null, note: null }],
    youCan: { reply: true, close: true, reassign: false, changeDueDate: false, withdraw: false, addNote: true },
  };
  it("leaves the phone and the contact number out unless contact was wanted", () => {
    const parsed = ok(complaintView, view);
    expect("phone" in parsed.patient).toBe(false);
    expect("contactNumber" in parsed).toBe(false);
    ok(complaintView, { ...view, wantsContact: true, patient: { ...view.patient, phone: "9876543210" }, contactNumber: "9123456789" });
    ok(complaintView, { ...view, patient: null, visit: { kind: "DISCHARGE", admissionId: ID } });
  });
  it("refuses a view with a bad state or a missing youCan flag", () => {
    bad(complaintView, { ...view, status: "DONE" });
    bad(complaintView, { ...view, youCan: { reply: true } });
    bad(complaintView, { ...view, timeline: [{ id: ID, kind: "MAGIC", at: "x", by: null, note: null }] });
  });
  it("counts for a scope or null", () => {
    ok(countsAnswer, { open: 3, overdue: 1 });
    ok(countsAnswer, { open: null, overdue: null });
    bad(countsAnswer, { open: "3", overdue: 1 });
  });
});
