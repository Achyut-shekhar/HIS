// Synthetic review data for frontend tests: made-up names, shaped as the header of shared/src/contracts/reviews.js describes and checked against the
// shared answer schemas. Dates are relative to today, never fixed, so a test does not break when the real date passes.
import { actionsAnswer, reviewAnswer, reviewsAnswer } from "@his/shared/contracts/reviews";
import { addDays, hospitalDate } from "@his/shared/dates";
import { uuid } from "../../opd/test-fixtures.js";

export { uuid };
export const TODAY = hospitalDate();
export const NOW = new Date().toISOString();
export const ME_STAFF = uuid("a1");
export const OTHER_STAFF = uuid("a2");
export const REVIEW_ID = uuid("e1");
export const ACTION_ID = uuid("f1");
export const PATIENT = Object.freeze({ id: uuid("90"), uhid: "H26270000001", fullName: "Qwertyu Asdfghj" });
export const DEPT = Object.freeze({ id: uuid("d1"), name: "Medicine" });
export const READ = ["quality.review.read"];
export const WRITE = ["quality.review.read", "quality.review.write"];

export const counts = (over = {}) => ({ total: 0, open: 0, overdue: 0, ...over });
export const reviewRow = (over = {}) => ({
  id: REVIEW_ID,
  kind: "DEATH",
  status: "OPEN",
  patient: PATIENT,
  department: DEPT,
  source: "INPATIENT",
  eventAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  dueDate: addDays(TODAY, 4),
  daysLeft: 4,
  daysText: "4 days left",
  overdue: false,
  closedAt: null,
  closedLate: null,
  medicoLegal: false,
  broughtDead: null,
  actions: counts(),
  ...over,
});
export const actionRow = (over = {}) => ({
  id: ACTION_ID,
  reviewId: REVIEW_ID,
  kind: "DEATH",
  text: "Retrain the ward on sepsis bundles",
  owner: { staffId: ME_STAFF, fullName: "Dr Zqone Kxw" },
  dueDate: addDays(TODAY, 10),
  status: "OPEN",
  overdue: false,
  doneAt: null,
  doneNote: null,
  version: 1,
  patient: null,
  ...over,
});
export const noClass = { deathClassification: null, lamaMainReason: null, lamaPreventable: null, referralAppropriate: null, referralGap: null };
export const detail = (over = {}) => ({
  ...reviewRow(),
  actions: [],
  version: 3,
  admissionId: uuid("c1"),
  edCaseId: null,
  meetingDate: null,
  attendees: null,
  findings: null,
  classification: noClass,
  addenda: [],
  closedBy: null,
  youCan: { saveDraft: true, close: true, addAddendum: false },
  ...over,
});

/** Answers checked against the shared schemas, so a fake cannot drift from the contract. */
export const listAnswer = (rows, over = {}) => reviewsAnswer.parse({ now: NOW, today: TODAY, tab: "DEATH_LAMA", filter: "OPEN", departments: [DEPT], rows, nextCursor: null, ...over });
export const reviewBody = (over = {}) => reviewAnswer.parse({ review: detail(over) });
export const actionsBody = (rows) => actionsAnswer.parse({ now: NOW, today: TODAY, rows, nextCursor: null });
