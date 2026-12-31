// Synthetic complaint and report data for frontend tests: made-up names, shaped as the headers of shared/src/contracts/complaints.js and feedback.js describe
// and checked against the shared answer schemas. Dates are relative to the hospital's today, never fixed.
import { complaintAnswer, complaintRow, complaintsAnswer, countsAnswer, lookupsAnswer } from "@his/shared/contracts/complaints";
import { commentsAnswer, complaintsReportAnswer, lookupsAnswer as feedbackLookupsAnswer, scoresAnswer } from "@his/shared/contracts/feedback";
import { addDays, hospitalDate } from "@his/shared/dates";
import { uuid } from "../../opd/test-fixtures.js";

export { uuid };
export const TODAY = hospitalDate();
export const ME_STAFF = uuid("a1");
export const COMPLAINT_ID = uuid("c1");
export const MEDICINE = Object.freeze({ id: uuid("d1"), name: "Medicine" });
export const SURGERY = Object.freeze({ id: uuid("d2"), name: "Surgery" });
export const NUMBER = "CP-2627-000001";
export const READ = Object.freeze(["quality.complaint.read", "quality.complaint.manage", "quality.feedback.read"]);
export const HEAD = Object.freeze(["quality.complaint.handle"]);
export const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

export const NO_CAN = Object.freeze({ reply: false, close: false, reassign: false, changeDueDate: false, withdraw: false, addNote: false });
export const ALL_CAN = Object.freeze({ reply: true, close: true, reassign: true, changeDueDate: true, withdraw: true, addNote: true });

export const row = (over = {}) =>
  complaintRow.parse({
    id: COMPLAINT_ID,
    number: NUMBER,
    status: "OPEN",
    source: "RECORDED",
    receivedVia: "PHONE",
    category: "WAITING",
    department: MEDICINE,
    receivedOn: addDays(TODAY, -3),
    replyDueOn: addDays(TODAY, 4),
    overdue: false,
    daysOverdue: 0,
    wantsContact: true,
    patient: { uhid: "A234567892", fullName: "Meena Patient" },
    ...over,
  });
export const rowsBody = (rows, nextCursor = null) => complaintsAnswer.parse({ rows, nextCursor });

export const view = (over = {}) =>
  complaintAnswer.parse({
    complaint: {
      id: COMPLAINT_ID,
      number: NUMBER,
      version: 3,
      status: "OPEN",
      source: "RECORDED",
      receivedVia: "PHONE",
      category: "WAITING",
      department: MEDICINE,
      receivedOn: addDays(TODAY, -3),
      replyDueOn: addDays(TODAY, 4),
      overdue: false,
      daysOverdue: 0,
      text: "Waited three hours with no explanation.",
      wantsContact: true,
      response: null,
      patient: { id: uuid("f1"), uhid: "A234567892", fullName: "Meena Patient", phone: "9876543210" },
      visit: null,
      reply: null,
      close: null,
      withdrawnReason: null,
      timeline: [{ id: uuid("e1"), kind: "RECEIVED", at: hoursAgo(72), by: { staffId: uuid("a9"), fullName: "Rita Recorder" }, note: null }],
      youCan: { ...ALL_CAN },
      ...over,
    },
  });

export const LOOKUPS = lookupsAnswer.parse({
  categories: [{ value: "WAITING", label: "Waiting time" }, { value: "OTHER", label: "Other" }],
  sources: [{ value: "RECORDED", label: "Recorded" }],
  receivedVia: [{ value: "PHONE", label: "Phone" }],
  replyMethods: [{ value: "PHONE", label: "By phone" }, { value: "NOT_REACHED", label: "Could not be reached" }],
  outcomes: [{ value: "UPHELD", label: "Upheld" }],
  departments: [MEDICINE, SURGERY],
  limits: { textMin: 10, textMax: 2000, replyMin: 10, replyMax: 2000, noteMin: 3, noteMax: 1000, closeNoteMin: 5, closeNoteMax: 1000 },
  replyDueDays: 7,
  replyDueMaxDays: 30,
});
export const counts = (open, overdue = null) => countsAnswer.parse({ open, overdue });

export const FEEDBACK_LOOKUPS = (departments = [MEDICINE, SURGERY]) =>
  feedbackLookupsAnswer.parse({ departments, aspects: { OPD_VISIT: [{ key: "doctorCare", label: "Doctor's care" }], DISCHARGE: [{ key: "food", label: "Food" }] }, minCount: 5, rangeDays: 366 });
const stats = { count: 12, average: 4.2, shareHigh: 83.3, shareLow: 8.3 };
export const scores = () =>
  scoresAnswer.parse({
    from: addDays(TODAY, -29),
    to: TODAY,
    minCount: 5,
    totals: { ...stats, slipsMade: 20, slipsAnswered: 12, responseRatePercent: 60 },
    departments: [
      {
        departmentId: MEDICINE.id,
        departmentName: "Medicine",
        stats,
        online: 9,
        paper: 3,
        aspects: [{ aspect: "doctorCare", label: "Doctor's care", count: 12, average: 4.5 }],
        slipsMade: 20,
        slipsAnswered: 12,
        responseRatePercent: 60,
        doctors: [
          { staffId: uuid("b1"), fullName: "Dr Anil Joshi", count: 9, enough: true, stats: { count: 9, average: 4.4, shareHigh: 88.9, shareLow: 0 }, aspects: [] },
          { staffId: uuid("b2"), fullName: "Dr Priya Semwal", count: 3, enough: false, stats: null, aspects: null },
        ],
      },
    ],
  });
export const comments = (nextCursor = null) =>
  commentsAnswer.parse({ rows: [{ id: uuid("g1"), departmentId: MEDICINE.id, departmentName: "Medicine", receivedOn: addDays(TODAY, -2), overall: 2, channel: "ONLINE", kind: "OPD_VISIT", comment: "Long wait at the front desk." }], nextCursor });
export const times = () =>
  complaintsReportAnswer.parse({
    from: addDays(TODAY, -29),
    to: TODAY,
    departments: [{ departmentId: MEDICINE.id, departmentName: "Medicine", received: 5, open: 2, overdue: 1, repliedOnTime: 3, medianDaysToReply: 2.5 }],
    totals: { received: 5, open: 2, overdue: 1, repliedOnTime: 3, medianDaysToReply: 2.5 },
  });
