import { describe, expect, it } from "vitest";
import {
  ANSWER_KEYS,
  COMPLAINT_ACTIONS,
  COMPLAINT_TRANSITIONS,
  DOCTOR_MIN_ANSWERS,
  FEEDBACK_ASPECTS,
  FEEDBACK_ASPECT_KEYS,
  NO_COMMENT_TEXT,
  OVERALL_LABELS,
  aspectStats,
  answersProblem,
  complaintDaysOverdue,
  complaintFromAnswers,
  complaintNextStatus,
  complaintRefusal,
  complaintYouCan,
  daysToReply,
  doctorScoreShown,
  dueDateProblem,
  feedbackAspectList,
  feedbackRangeProblem,
  isComplaintOverdue,
  isComplaintOverdueAt,
  isFeedbackToken,
  isLinkExpired,
  isLowScore,
  isRepliedOnTime,
  linkExpiresOn,
  linkState,
  medianDaysToReply,
  paperDateProblem,
  replyDueOn,
  responseRatePercent,
  scoreStats,
  slipLastDay,
  slipRefusal,
} from "./feedback-rules.js";

describe("aspects (FC7)", () => {
  it("asks the aspects of E5 per source, every one with a label, and the overall has five labels", () => {
    expect(feedbackAspectList("OPD_VISIT").map((a) => a.label)).toEqual(["Doctor's care", "Waiting time", "Front desk and billing", "Cleanliness"]);
    expect(feedbackAspectList("DISCHARGE").map((a) => a.label)).toEqual(["Doctor's care", "Nursing care", "Food", "Cleanliness", "Billing and discharge"]);
    expect(feedbackAspectList("nope")).toEqual([]);
    for (const list of Object.values(FEEDBACK_ASPECTS)) for (const k of list) expect(FEEDBACK_ASPECT_KEYS).toContain(k);
    expect(Object.values(OVERALL_LABELS)).toEqual(["Very poor", "Poor", "Fair", "Good", "Very good"]);
    expect(ANSWER_KEYS).toContain("complaintText");
  });
  it("refuses an aspect of the other kind, and a complaint box without its text or text without the box", () => {
    const base = { overall: 3, aspects: {}, comment: null, wantsContact: false, complaint: false, complaintText: null };
    expect(answersProblem("OPD_VISIT", { ...base, aspects: { waitingTime: 4 } })).toBeNull();
    expect(answersProblem("DISCHARGE", { ...base, aspects: { waitingTime: 4 } })).toBe("UNKNOWN_ASPECT");
    expect(answersProblem("OPD_VISIT", { ...base, aspects: { food: 4 } })).toBe("UNKNOWN_ASPECT");
    expect(answersProblem("OPD_VISIT", { ...base, complaint: true })).toBe("COMPLAINT_TEXT");
    expect(answersProblem("OPD_VISIT", { ...base, complaint: true, complaintText: "too short" })).toBe("COMPLAINT_TEXT");
    expect(answersProblem("OPD_VISIT", { ...base, complaint: true, complaintText: "x".repeat(10) })).toBeNull();
    expect(answersProblem("OPD_VISIT", { ...base, complaint: true, complaintText: "x".repeat(2000) })).toBeNull();
    expect(answersProblem("OPD_VISIT", { ...base, complaint: true, complaintText: "x".repeat(2001) })).toBe("COMPLAINT_TEXT");
    expect(answersProblem("OPD_VISIT", { ...base, complaintText: "text without the box" })).toBe("COMPLAINT_TEXT");
  });
});

describe("the token and the link (FC4, FC5)", () => {
  it("accepts 43 characters of base64url and nothing else", () => {
    expect(isFeedbackToken("A".repeat(43))).toBe(true);
    expect(isFeedbackToken("a-_0".repeat(10) + "abc")).toBe(true);
    for (const bad of ["A".repeat(42), "A".repeat(44), "A".repeat(42) + "=", "A".repeat(42) + "+", "A".repeat(42) + " ", "", null, undefined, 5, {}]) expect(isFeedbackToken(bad), String(bad)).toBe(false);
  });
  it("expires 14 days after the hospital date it was made, and works through that day", () => {
    // 2026-12-22T20:00Z is already 23 December 01:30 in IST
    expect(linkExpiresOn("2026-12-22T20:00:00.000Z")).toBe("2027-01-06");
    expect(linkExpiresOn("2026-12-22T18:29:59.000Z")).toBe("2027-01-05");
    expect(isLinkExpired("2027-01-06", "2027-01-06")).toBe(false);
    expect(isLinkExpired("2027-01-06", "2027-01-07")).toBe(true);
    expect(isLinkExpired("2027-01-06", "2026-12-23")).toBe(false);
  });
  it("shows the patient page a state, and a void link nothing", () => {
    expect(linkState({ status: "VOID", expiresOn: "2030-01-01" }, "2026-12-23")).toBeNull();
    expect(linkState({ status: "USED", expiresOn: "2020-01-01" }, "2026-12-23")).toBe("ANSWERED");
    expect(linkState({ status: "OPEN", expiresOn: "2026-12-23" }, "2026-12-23")).toBe("OPEN");
    expect(linkState({ status: "OPEN", expiresOn: "2026-12-22" }, "2026-12-23")).toBe("EXPIRED");
  });
});

describe("who gets a slip (FC1 to FC3)", () => {
  const today = "2026-12-23";
  const visit = (serviceDate, status = "COMPLETED") => ({ kind: "OPD_VISIT", status, serviceDate });
  const stay = (endedOn, endKind = "DISCHARGED", status = "ENDED") => ({ kind: "DISCHARGE", status, endKind, endedOn });
  it("gives a completed visit a slip through the 7th day after, not the 8th", () => {
    expect(slipRefusal(visit("2026-12-23"), { today })).toBeNull();
    expect(slipRefusal(visit("2026-12-16"), { today })).toBeNull();
    expect(slipRefusal(visit("2026-12-15"), { today })).toBe("WINDOW_PASSED");
    expect(slipLastDay("2026-12-16")).toBe("2026-12-23");
    expect(slipRefusal(visit("2026-12-23", "WAITING"), { today })).toBe("NOT_COMPLETED");
    for (const s of ["REGISTERED", "IN_CONSULTATION", "CANCELLED", "NOT_SEEN"]) expect(slipRefusal(visit("2026-12-23", s), { today })).toBe("NOT_COMPLETED");
  });
  it("gives an ended stay a slip unless it ended in a death or absconding", () => {
    for (const k of ["DISCHARGED", "LAMA", "REFERRED"]) expect(slipRefusal(stay("2026-12-20", k), { today }), k).toBeNull();
    for (const k of ["DEATH", "ABSCONDED", null]) expect(slipRefusal(stay("2026-12-20", k), { today }), String(k)).toBe("END_KIND_NOT_ALLOWED");
    expect(slipRefusal(stay("2026-12-20", "DISCHARGED", "ADMITTED"), { today })).toBe("STAY_NOT_ENDED");
    expect(slipRefusal(stay("2026-12-16"), { today })).toBeNull();
    expect(slipRefusal(stay("2026-12-15"), { today })).toBe("WINDOW_PASSED");
  });
  it("refuses one that has an answer, after the state checks", () => {
    expect(slipRefusal(visit("2026-12-23"), { today, answered: true })).toBe("ALREADY_ANSWERED");
    expect(slipRefusal(stay("2026-12-20"), { today, answered: true })).toBe("ALREADY_ANSWERED");
    expect(slipRefusal(visit("2026-12-23", "WAITING"), { today, answered: true })).toBe("NOT_COMPLETED");
  });
  it("limits the date on a paper form to today back to 30 days", () => {
    expect(paperDateProblem(today, "2026-12-23")).toBeNull();
    expect(paperDateProblem(today, "2026-11-23")).toBeNull();
    expect(paperDateProblem(today, "2026-11-22")).toBe("TOO_OLD");
    expect(paperDateProblem(today, "2026-12-24")).toBe("FUTURE");
    // never before the visit or the end of the stay (FC-M1)
    expect(paperDateProblem(today, "2026-12-20", "2026-12-20")).toBeNull();
    expect(paperDateProblem(today, "2026-12-19", "2026-12-20")).toBe("BEFORE_SERVICE");
    expect(paperDateProblem(today, "2026-12-24", "2026-12-20")).toBe("FUTURE");
  });
});

describe("complaints from an answer (FC8, FC9)", () => {
  const a = (o) => ({ overall: 4, comment: null, complaint: false, complaintText: null, ...o });
  it("opens one from the box (the patient's words), else from a score of 1 or 2, never two", () => {
    expect(complaintFromAnswers(a({ complaint: true, complaintText: "The bill was wrong", overall: 1 }), "ONLINE")).toEqual({ source: "PATIENT_FORM", text: "The bill was wrong", category: "OTHER", receivedVia: "ONLINE_FORM" });
    expect(complaintFromAnswers(a({ overall: 2, comment: "Waited too long" }), "PAPER")).toEqual({ source: "LOW_SCORE", text: "Waited too long", category: "OTHER", receivedVia: "PAPER_FORM" });
    expect(complaintFromAnswers(a({ overall: 1 }), "ONLINE").text).toBe(NO_COMMENT_TEXT);
    expect(complaintFromAnswers(a({ overall: 3 }), "ONLINE")).toBeNull();
    expect(complaintFromAnswers(a({ overall: 5, complaint: true, complaintText: "x".repeat(10) }), "ONLINE").source).toBe("PATIENT_FORM");
  });
  it("calls 1 and 2 low and nothing else", () => {
    expect([0, 1, 2, 3, 5, 1.5, NaN, "1", null].map(isLowScore)).toEqual([false, true, true, false, false, false, false, false, false]);
  });
});

describe("reply due and overdue (FC11, FC13, in IST)", () => {
  it("is due 7 days after received", () => {
    expect(replyDueOn("2026-12-23")).toBe("2026-12-30");
    expect(replyDueOn("2026-12-28")).toBe("2027-01-04");
  });
  it("is overdue only after the due date, and only while OPEN", () => {
    const c = (status, due) => ({ status, replyDueOn: due });
    expect(isComplaintOverdue(c("OPEN", "2026-12-23"), "2026-12-23")).toBe(false);
    expect(isComplaintOverdue(c("OPEN", "2026-12-22"), "2026-12-23")).toBe(true);
    expect(isComplaintOverdue(c("REPLIED", "2026-12-01"), "2026-12-23")).toBe(false);
    expect(isComplaintOverdue(c("CLOSED", "2026-12-01"), "2026-12-23")).toBe(false);
    // 18:29:59Z is still 23:59:59 on the 22nd in IST; 18:30:00Z is the 23rd
    expect(isComplaintOverdueAt(c("OPEN", "2026-12-22"), "2026-12-22T18:29:59.000Z")).toBe(false);
    expect(isComplaintOverdueAt(c("OPEN", "2026-12-22"), "2026-12-22T18:30:00.000Z")).toBe(true);
    expect(isComplaintOverdueAt(c("OPEN", "2026-12-23"), "2026-12-23T18:29:59.000Z")).toBe(false);
    expect(isComplaintOverdueAt(c("OPEN", "2026-12-23"), "2026-12-23T18:30:00.000Z")).toBe(true);
    expect(isComplaintOverdueAt(c("OPEN", "2026-12-23"), "2026-12-23T18:29:59.000Z")).toBe(false);
    expect(complaintDaysOverdue("2026-12-20", "2026-12-23")).toBe(3);
    expect(complaintDaysOverdue("2026-12-23", "2026-12-23")).toBe(0);
    expect(complaintDaysOverdue("2026-12-25", "2026-12-23")).toBe(0);
  });
  it("limits a new due date to received through received + 30", () => {
    expect(dueDateProblem("2026-12-01", "2026-12-01")).toBeNull();
    expect(dueDateProblem("2026-12-01", "2026-11-30")).toBe("BEFORE_RECEIVED");
    expect(dueDateProblem("2026-12-01", "2026-12-31")).toBeNull();
    expect(dueDateProblem("2026-12-01", "2027-01-01")).toBe("TOO_LATE");
  });
  it("measures a reply in IST days", () => {
    expect(isRepliedOnTime("2026-12-30T18:29:00.000Z", "2026-12-30")).toBe(true);
    expect(isRepliedOnTime("2026-12-30T18:30:00.000Z", "2026-12-30")).toBe(false);
    expect(daysToReply("2026-12-23", "2026-12-25T20:00:00.000Z")).toBe(3);
    expect(medianDaysToReply([])).toBeNull();
    expect(medianDaysToReply([1, 2, 4, 8])).toBe(3);
    expect(medianDaysToReply([5])).toBe(5);
  });
});

describe("the machine and who takes each step (E5)", () => {
  const base = { wantsContact: true, isManager: false, isHead: false, canRead: false };
  it("moves along the arrows only", () => {
    expect(complaintNextStatus("REPLY", { status: "OPEN" })).toBe("REPLIED");
    expect(complaintNextStatus("REPLY", { status: "REPLIED" })).toBeNull();
    expect(complaintNextStatus("CLOSE", { status: "REPLIED", wantsContact: true })).toBe("CLOSED");
    expect(complaintNextStatus("CLOSE", { status: "OPEN", wantsContact: true })).toBeNull();
    expect(complaintNextStatus("CLOSE", { status: "OPEN", wantsContact: false })).toBe("CLOSED");
    expect(complaintNextStatus("WITHDRAW", { status: "REPLIED" })).toBe("WITHDRAWN");
    expect(complaintNextStatus("REASSIGN", { status: "REPLIED" })).toBeNull();
    expect(complaintNextStatus("DUE_DATE", { status: "OPEN" })).toBe("OPEN");
    for (const action of COMPLAINT_ACTIONS) for (const s of ["CLOSED", "WITHDRAWN"]) expect(complaintNextStatus(action, { status: s, wantsContact: false }), `${action} ${s}`).toBeNull();
    expect(complaintNextStatus("nope", { status: "OPEN" })).toBeNull();
    // every status a step leads to is an arrow of the table (or stays)
    for (const action of COMPLAINT_ACTIONS) for (const from of Object.keys(COMPLAINT_TRANSITIONS)) {
      const to = complaintNextStatus(action, { status: from, wantsContact: false });
      if (to !== null && to !== from) expect(COMPLAINT_TRANSITIONS[from]).toContain(to);
    }
  });
  it("lets the head reply and close, only the manager reassign, change the date and withdraw, any reader add a note", () => {
    const head = { ...base, status: "OPEN", isHead: true, canRead: true };
    expect(complaintYouCan(head)).toEqual({ reply: true, close: false, reassign: false, changeDueDate: false, withdraw: false, addNote: true });
    expect(complaintYouCan({ ...head, status: "REPLIED" })).toEqual({ reply: false, close: true, reassign: false, changeDueDate: false, withdraw: false, addNote: true });
    const manager = { ...base, status: "OPEN", isManager: true, canRead: true };
    expect(complaintYouCan(manager)).toEqual({ reply: true, close: false, reassign: true, changeDueDate: true, withdraw: true, addNote: true });
    expect(complaintYouCan({ ...manager, wantsContact: false }).close).toBe(true);
    const reader = { ...base, status: "OPEN", canRead: true };
    expect(complaintYouCan(reader)).toEqual({ reply: false, close: false, reassign: false, changeDueDate: false, withdraw: false, addNote: true });
    expect(complaintYouCan({ ...base, status: "OPEN" })).toEqual({ reply: false, close: false, reassign: false, changeDueDate: false, withdraw: false, addNote: false });
    expect(complaintYouCan({ ...manager, status: "CLOSED" })).toEqual({ reply: false, close: false, reassign: false, changeDueDate: false, withdraw: false, addNote: false });
  });
  it("answers in the order not allowed, not open, reply first, wrong state", () => {
    expect(complaintRefusal("REPLY", { ...base, status: "CLOSED" })).toBe("NOT_ALLOWED");
    expect(complaintRefusal("REPLY", { ...base, status: "CLOSED", isHead: true })).toBe("NOT_OPEN");
    expect(complaintRefusal("WITHDRAW", { ...base, status: "WITHDRAWN", isManager: true })).toBe("NOT_OPEN");
    expect(complaintRefusal("CLOSE", { ...base, status: "OPEN", isHead: true })).toBe("REPLY_FIRST");
    expect(complaintRefusal("REPLY", { ...base, status: "REPLIED", isHead: true })).toBe("WRONG_STATE");
    expect(complaintRefusal("REASSIGN", { ...base, status: "REPLIED", isManager: true })).toBe("WRONG_STATE");
    expect(complaintRefusal("REPLY", { ...base, status: "OPEN", isHead: true })).toBeNull();
  });
});

describe("scores (FC15, FC16)", () => {
  it("shows a doctor's score from 5 answers", () => {
    expect(DOCTOR_MIN_ANSWERS).toBe(5);
    expect([0, 4, 5, 6, 4.5, NaN, "5"].map(doctorScoreShown)).toEqual([false, false, true, true, false, false, false]);
  });
  it("limits a range to 366 days counting both ends", () => {
    expect(feedbackRangeProblem("2026-01-01", "2026-01-01")).toBeNull();
    expect(feedbackRangeProblem("2026-01-01", "2027-01-01")).toBeNull(); // 366 days
    expect(feedbackRangeProblem("2026-01-01", "2027-01-02")).toBe("TOO_LONG");
    expect(feedbackRangeProblem("2026-01-02", "2026-01-01")).toBe("REVERSED");
  });
  it("averages to one decimal with the shares", () => {
    expect(scoreStats([])).toEqual({ count: 0, average: null, shareHigh: null, shareLow: null });
    expect(scoreStats([5, 4, 3, 2, 1, 1])).toEqual({ count: 6, average: 2.7, shareHigh: 33.3, shareLow: 50 });
    expect(aspectStats([5, null, undefined, 4])).toEqual({ count: 2, average: 4.5 });
    expect(aspectStats([null])).toEqual({ count: 0, average: null });
    expect(responseRatePercent(0, 0)).toBeNull();
    expect(responseRatePercent(8, 3)).toBe(37.5);
  });
});
