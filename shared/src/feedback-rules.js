// Feedback and complaints (Phase 2 slice 35, Quality and governance), pure. Nothing here reads the clock: callers pass `today` (a hospital date, YYYY-MM-DD) or
// `now` (an instant). The database's SQL (the two SECURITY DEFINER functions his_feedback_open and his_feedback_submit, the state-machine trigger HIS43, the
// overdue tests, the reply due date and its limits, the report ranges) mirrors these rules exactly and a test proves both agree (a due date that is today is NOT
// overdue; the 7-day and 14-day edges in IST; the 30-day limits).
//
// FC numbers refer to the hospital decisions of docs/decisions/0039-feedback-complaints.md (kept in the handover's open decisions, section 11T).
//
// DECISIONS WHERE THE SPEC WAS SILENT:
//  - A slip may be made until the 7th day after the service date INCLUDED (service date + 7), and not on the 8th (FC1, FC2). The paper form follows the same
//    window as the slip (the visit or stay must still be eligible), and its form date is a separate limit: today back to 30 days, never in the future.
//  - A link works through its `expires_on` date INCLUDED (made on the day D it works through D + 14 in IST, the slip says "until <date>"); it is refused from D + 15 (FC4).
//  - A complaint is OVERDUE only AFTER its reply due date: on the due date itself it is not (the IST date is compared, as the incident rules do). Only an OPEN complaint
//    is overdue: a replied, closed or withdrawn one never is.
//  - "Replied on time" is the IST date of the reply on or before the due date.
//  - A complaint opened from a response gets the category OTHER (the patient chose none); a head of department reads the text. A complaint opened from the form or
//    a low score has received_via ONLINE_FORM (patient page) or PAPER_FORM (paper); the recorded ones carry the way the staff member was told (IN_PERSON, PHONE, LETTER, EMAIL).
//  - Close, reassign, change due date and withdraw each carry the row `version`; the reply, the close and the withdrawal are final steps (a REPLIED complaint is never replied twice).
//  - Reassign and change due date are allowed while the complaint is OPEN only (a replied one has nothing left to chase); withdraw while OPEN or REPLIED; a note while OPEN or REPLIED.
//  - The average and the shares are rounded to 1 decimal (shares are percentages 0 to 100); the median days to reply is rounded to 1 decimal, as percentile_cont.
//  - A doctor's score is shown from 5 answers (FC16): exactly 5 is enough, 4 is not.
import { addDays, daysBetween, hospitalDate } from "./dates.js";
import { percentileCont } from "./alert-rules.js";

const instantMs = (v) => (v instanceof Date ? v.getTime() : new Date(v).getTime());
const round1 = (x) => Math.round(x * 10) / 10;

// ---- Sources and aspects (FC7)
export const FEEDBACK_SOURCE_KINDS = Object.freeze(["OPD_VISIT", "DISCHARGE"]);
export const FEEDBACK_SOURCE_LABELS = Object.freeze({ OPD_VISIT: "Outpatient visit", DISCHARGE: "Hospital stay" });
/** The heading of the patient page and the slip, per source. */
export const FEEDBACK_QUESTION_LABELS = Object.freeze({ OPD_VISIT: "How was your visit?", DISCHARGE: "How was your stay?" });
/** The keys of the `aspects` object of an answer, with the words the patient sees. */
export const FEEDBACK_ASPECT_LABELS = Object.freeze({
  doctorCare: "Doctor's care",
  waitingTime: "Waiting time",
  frontDesk: "Front desk and billing",
  cleanliness: "Cleanliness",
  nursingCare: "Nursing care",
  food: "Food",
  billingDischarge: "Billing and discharge",
});
export const FEEDBACK_ASPECT_KEYS = Object.freeze(Object.keys(FEEDBACK_ASPECT_LABELS));
/** The aspects asked per source, in the order shown (each optional; the overall score is required). */
export const FEEDBACK_ASPECTS = Object.freeze({
  OPD_VISIT: Object.freeze(["doctorCare", "waitingTime", "frontDesk", "cleanliness"]),
  DISCHARGE: Object.freeze(["doctorCare", "nursingCare", "food", "cleanliness", "billingDischarge"]),
});
/** [{ key, label }] of the aspects of a source, for the patient page (empty for an unknown source). */
export const feedbackAspectList = (kind) => (FEEDBACK_ASPECTS[kind] ?? []).map((key) => ({ key, label: FEEDBACK_ASPECT_LABELS[key] }));

export const FEEDBACK_SCORES = Object.freeze([1, 2, 3, 4, 5]);
export const OVERALL_LABELS = Object.freeze({ 1: "Very poor", 2: "Poor", 3: "Fair", 4: "Good", 5: "Very good" });
export const isFeedbackScore = (v) => Number.isInteger(v) && v >= 1 && v <= 5;

export const FEEDBACK_LIMITS = Object.freeze({
  commentMax: 1000,
  complaintTextMin: 10,
  complaintTextMax: 2000,
  contactNumberDigits: 10,
});

export const FEEDBACK_CHANNELS = Object.freeze(["ONLINE", "PAPER"]);
export const FEEDBACK_CHANNEL_LABELS = Object.freeze({ ONLINE: "Patient page", PAPER: "Paper form" });
export const FEEDBACK_LINK_STATUSES = Object.freeze(["OPEN", "USED", "VOID"]);
export const FEEDBACK_VOID_REASONS = Object.freeze(["REPRINTED", "PAPER_ENTERED"]);
export const FEEDBACK_VOID_REASON_LABELS = Object.freeze({ REPRINTED: "Printed again", PAPER_ENTERED: "Answered on paper" });
/** The states the patient page can be shown (a void or unknown link is 404, never a state). */
export const FEEDBACK_OPEN_STATES = Object.freeze(["OPEN", "ANSWERED", "EXPIRED"]);

/** The token: 32 random bytes as base64url (43 characters, no padding). Only its SHA-256 is kept. */
export const FEEDBACK_TOKEN_BYTES = 32;
export const FEEDBACK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const isFeedbackToken = (s) => typeof s === "string" && FEEDBACK_TOKEN_PATTERN.test(s);

/**
 * The answers object, as the staff API (paper) and the patient server send it and as his_feedback_submit accepts it (jsonb, the same keys):
 * { overall: 1..5, aspects: { <aspect of the source>: 1..5 }, comment: string|null (<= 1000), wantsContact: boolean,
 *   complaint: boolean, complaintText: string|null (10..2000 when complaint is true, else null) }.
 * Unknown keys are refused; the aspects must be those of the link's source.
 */
export const ANSWER_KEYS = Object.freeze(["overall", "aspects", "comment", "wantsContact", "complaint", "complaintText"]);

// ---- Slip eligibility (FC1 to FC3)
/** A slip is made up to this many days after the service date, the date itself counting as day 0. */
export const SLIP_WINDOW_DAYS = 7;
/** A link works through this many days after the day it was made (FC4). */
export const LINK_VALID_DAYS = 14;
export const SLIP_REFUSALS = Object.freeze(["NOT_COMPLETED", "STAY_NOT_ENDED", "END_KIND_NOT_ALLOWED", "WINDOW_PASSED", "ALREADY_ANSWERED"]);
export const SLIP_REFUSAL_LABELS = Object.freeze({
  NOT_COMPLETED: "The visit is not completed yet.",
  STAY_NOT_ENDED: "The stay has not ended yet.",
  END_KIND_NOT_ALLOWED: "No feedback slip is made after a death or an absconding.",
  WINDOW_PASSED: "The slip can be made only up to 7 days after the visit or the stay ended.",
  ALREADY_ANSWERED: "This visit or stay has been answered already.",
});
/** The end kinds of a stay that get a slip: never DEATH or ABSCONDED (FC2). */
export const SLIP_END_KINDS = Object.freeze(["DISCHARGED", "LAMA", "REFERRED"]);

/**
 * Why a source gets no slip (or no paper form), or null; the first reason in the order of SLIP_REFUSALS.
 * `source`: { kind: "OPD_VISIT", status, serviceDate } or { kind: "DISCHARGE", status, endKind, endedOn } (the hospital date the stay ended);
 * `answered`: the source already has a response. `today`: the hospital date.
 */
export function slipRefusal(source, { today, answered = false }) {
  if (source.kind === "OPD_VISIT") {
    if (source.status !== "COMPLETED") return "NOT_COMPLETED";
    if (answered) return "ALREADY_ANSWERED";
    return daysBetween(source.serviceDate, today) > SLIP_WINDOW_DAYS ? "WINDOW_PASSED" : null;
  }
  if (source.status !== "ENDED") return "STAY_NOT_ENDED";
  if (!SLIP_END_KINDS.includes(source.endKind)) return "END_KIND_NOT_ALLOWED";
  if (answered) return "ALREADY_ANSWERED";
  return daysBetween(source.endedOn, today) > SLIP_WINDOW_DAYS ? "WINDOW_PASSED" : null;
}
/** The last day a slip can be made for a service date. */
export const slipLastDay = (serviceDate) => addDays(serviceDate, SLIP_WINDOW_DAYS);

/** The `expires_on` of a link made at `madeAt` (an instant): 14 days after the hospital date it was made. */
export const linkExpiresOn = (madeAt) => addDays(hospitalDate(new Date(instantMs(madeAt))), LINK_VALID_DAYS);
/** A link is expired from the day after its `expires_on` (hospital date). */
export const isLinkExpired = (expiresOn, today) => daysBetween(expiresOn, today) > 0;
/** What the patient page is shown for a link row: USED is ANSWERED, an OPEN link past its date is EXPIRED; VOID is null (404). */
export function linkState(link, today) {
  if (link.status === "VOID") return null;
  if (link.status === "USED") return "ANSWERED";
  return isLinkExpired(link.expiresOn, today) ? "EXPIRED" : "OPEN";
}

/** The paper form's date: not in the future, at most 30 days back, and never before the visit or the end of the stay it answers (FC3 and E2). */
export const PAPER_BACK_DAYS = 30;
export const PAPER_DATE_PROBLEMS = Object.freeze(["FUTURE", "TOO_OLD", "BEFORE_SERVICE"]);
export const PAPER_DATE_PROBLEM_LABELS = Object.freeze({
  FUTURE: "The date on the form cannot be in the future.",
  TOO_OLD: "The form is more than 30 days old, so it cannot be entered.",
  BEFORE_SERVICE: "The date on the form cannot be before the visit or the end of the stay.",
});
/** `serviceDate` (the visit's date, or the date the stay ended) is optional; when given the form cannot be dated before it. */
export function paperDateProblem(today, receivedOn, serviceDate = null) {
  const d = daysBetween(receivedOn, today);
  if (d < 0) return "FUTURE";
  if (serviceDate !== null && daysBetween(serviceDate, receivedOn) < 0) return "BEFORE_SERVICE";
  return d > PAPER_BACK_DAYS ? "TOO_OLD" : null;
}

// ---- Low scores and complaints from a response (FC8, FC9)
export const LOW_SCORE_MAX = 2;
export const isLowScore = (overall) => Number.isInteger(overall) && overall >= 1 && overall <= LOW_SCORE_MAX;
export const NO_COMMENT_TEXT = "No comment was given";

/**
 * The complaint a response opens, or null (one response opens at most one): the patient's own words when they ticked the box (PATIENT_FORM), else a score of 1 or 2
 * (LOW_SCORE, its text the comment or NO_COMMENT_TEXT). `answers`: { overall, comment, complaint, complaintText }. The category is OTHER and received_via follows the channel.
 */
export function complaintFromAnswers(answers, channel) {
  const receivedVia = channel === "PAPER" ? "PAPER_FORM" : "ONLINE_FORM";
  if (answers.complaint === true) return { source: "PATIENT_FORM", text: answers.complaintText, category: "OTHER", receivedVia };
  if (isLowScore(answers.overall)) return { source: "LOW_SCORE", text: answers.comment ? answers.comment : NO_COMMENT_TEXT, category: "OTHER", receivedVia };
  return null;
}

/**
 * Why an answers object is refused as a whole, beyond the shape (the contract checks types and ranges), or null:
 * UNKNOWN_ASPECT (an aspect the source does not ask), COMPLAINT_TEXT (complaint ticked without 10..2000 characters, or text without the tick).
 */
export const ANSWER_PROBLEMS = Object.freeze(["UNKNOWN_ASPECT", "COMPLAINT_TEXT"]);
export function answersProblem(kind, answers) {
  const allowed = FEEDBACK_ASPECTS[kind] ?? [];
  for (const key of Object.keys(answers.aspects ?? {})) if (!allowed.includes(key)) return "UNKNOWN_ASPECT";
  const text = answers.complaintText ?? null;
  if (answers.complaint === true) {
    if (text === null || text.length < FEEDBACK_LIMITS.complaintTextMin || text.length > FEEDBACK_LIMITS.complaintTextMax) return "COMPLAINT_TEXT";
  } else if (text !== null) return "COMPLAINT_TEXT";
  return null;
}

// ---- Complaints (E5, FC10 to FC14)
export const COMPLAINT_SOURCES = Object.freeze(["PATIENT_FORM", "LOW_SCORE", "RECORDED"]);
export const COMPLAINT_SOURCE_LABELS = Object.freeze({ PATIENT_FORM: "Patient's form", LOW_SCORE: "Low score", RECORDED: "Recorded by staff" });
export const COMPLAINT_RECEIVED_VIA = Object.freeze(["IN_PERSON", "PHONE", "LETTER", "EMAIL", "ONLINE_FORM", "PAPER_FORM"]);
export const COMPLAINT_RECEIVED_VIA_LABELS = Object.freeze({
  IN_PERSON: "In person",
  PHONE: "By phone",
  LETTER: "By letter",
  EMAIL: "By email",
  ONLINE_FORM: "Patient page",
  PAPER_FORM: "Paper form",
});
/** The ways a staff member records a complaint they were told (the form channels come from a response). */
export const RECORDABLE_RECEIVED_VIA = Object.freeze(["IN_PERSON", "PHONE", "LETTER", "EMAIL"]);
export const COMPLAINT_CATEGORIES = Object.freeze(["DOCTOR", "NURSING", "WAITING", "BILLING", "CLEANLINESS", "FOOD", "STAFF_BEHAVIOUR", "OTHER"]);
export const COMPLAINT_CATEGORY_LABELS = Object.freeze({
  DOCTOR: "Doctor",
  NURSING: "Nursing",
  WAITING: "Waiting",
  BILLING: "Billing",
  CLEANLINESS: "Cleanliness",
  FOOD: "Food",
  STAFF_BEHAVIOUR: "Staff behaviour",
  OTHER: "Other",
});
export const REPLY_METHODS = Object.freeze(["PHONE", "IN_PERSON", "LETTER", "EMAIL", "NOT_REACHED"]);
export const REPLY_METHOD_LABELS = Object.freeze({ PHONE: "By phone", IN_PERSON: "In person", LETTER: "By letter", EMAIL: "By email", NOT_REACHED: "Could not be reached" });
export const COMPLAINT_OUTCOMES = Object.freeze(["UPHELD", "PARTLY_UPHELD", "NOT_UPHELD"]);
export const COMPLAINT_OUTCOME_LABELS = Object.freeze({ UPHELD: "Upheld", PARTLY_UPHELD: "Partly upheld", NOT_UPHELD: "Not upheld" });

export const COMPLAINT_STATUSES = Object.freeze(["OPEN", "REPLIED", "CLOSED", "WITHDRAWN"]);
export const COMPLAINT_STATUS_LABELS = Object.freeze({ OPEN: "Open", REPLIED: "Replied", CLOSED: "Closed", WITHDRAWN: "Withdrawn" });
export const COMPLAINT_FINAL_STATUSES = Object.freeze(["CLOSED", "WITHDRAWN"]);
export const isComplaintFinal = (status) => COMPLAINT_FINAL_STATUSES.includes(status);
/** The arrows of the machine; the database trigger (HIS43) allows exactly these. */
export const COMPLAINT_TRANSITIONS = Object.freeze({
  OPEN: Object.freeze(["REPLIED", "CLOSED", "WITHDRAWN"]),
  REPLIED: Object.freeze(["CLOSED", "WITHDRAWN"]),
  CLOSED: Object.freeze([]),
  WITHDRAWN: Object.freeze([]),
});
/** The tabs of the Complaints page: a status, or OVERDUE (OPEN and past its due date). */
export const COMPLAINT_TABS = Object.freeze(["OPEN", "OVERDUE", "REPLIED", "CLOSED", "WITHDRAWN"]);
export const COMPLAINT_TAB_LABELS = Object.freeze({ OPEN: "Open", OVERDUE: "Overdue", REPLIED: "Replied", CLOSED: "Closed", WITHDRAWN: "Withdrawn" });
export const COMPLAINT_EVENT_KINDS = Object.freeze(["RECEIVED", "ALERT_RAISED", "REASSIGNED", "DUE_CHANGED", "REPLIED", "CLOSED", "WITHDRAWN", "NOTE_ADDED"]);
export const COMPLAINT_EVENT_LABELS = Object.freeze({
  RECEIVED: "Received",
  ALERT_RAISED: "Department head told",
  REASSIGNED: "Moved to another department",
  DUE_CHANGED: "Reply due date changed",
  REPLIED: "Replied to the patient",
  CLOSED: "Closed",
  WITHDRAWN: "Withdrawn",
  NOTE_ADDED: "Note added",
});

export const COMPLAINT_LIMITS = Object.freeze({
  textMin: 10,
  textMax: 2000,
  replyMin: 10,
  replyMax: 2000,
  noteMin: 3,
  noteMax: 1000,
  closeNoteMin: 5,
  closeNoteMax: 1000,
  reasonMin: 3,
  reasonMax: 300,
  contactDigits: 10,
  searchRangeDays: 366,
});
/** A contact number the patient gave: exactly 10 digits. */
export const CONTACT_NUMBER_PATTERN = /^\d{10}$/;

/** The reply is due this many days after the complaint was received (FC11), and never later than this many days after (FC13). */
export const REPLY_DUE_DAYS = 7;
export const REPLY_DUE_MAX_DAYS = 30;
export const replyDueOn = (receivedOn) => addDays(receivedOn, REPLY_DUE_DAYS);
export const DUE_DATE_PROBLEMS = Object.freeze(["BEFORE_RECEIVED", "TOO_LATE"]);
export const DUE_DATE_PROBLEM_LABELS = Object.freeze({
  BEFORE_RECEIVED: "The reply due date cannot be before the complaint was received.",
  TOO_LATE: "The reply due date can be at most 30 days after the complaint was received.",
});
/** Why a new reply due date is refused, or null; both limits are inclusive (received itself, and received + 30). */
export function dueDateProblem(receivedOn, dueOn) {
  const d = daysBetween(receivedOn, dueOn);
  if (d < 0) return "BEFORE_RECEIVED";
  return d > REPLY_DUE_MAX_DAYS ? "TOO_LATE" : null;
}
/** Overdue: still OPEN (not replied) and the hospital date is after the due date; the due date itself is not overdue. */
export const isComplaintOverdue = (complaint, today) => complaint.status === "OPEN" && daysBetween(complaint.replyDueOn, today) > 0;
/** The same test from an instant (the hospital date of `now`). */
export const isComplaintOverdueAt = (complaint, now) => isComplaintOverdue(complaint, hospitalDate(new Date(instantMs(now))));
/** Whole days past the due date (0 when not past it). */
export const complaintDaysOverdue = (replyDueOnDate, today) => Math.max(0, daysBetween(replyDueOnDate, today));
/** Replied on time: the IST date of the reply is on or before the due date. */
export const isRepliedOnTime = (repliedAt, replyDueOnDate) => daysBetween(hospitalDate(new Date(instantMs(repliedAt))), replyDueOnDate) >= 0;
/** Whole IST days from received to reply. */
export const daysToReply = (receivedOn, repliedAt) => daysBetween(receivedOn, hospitalDate(new Date(instantMs(repliedAt))));
/** The median of days-to-reply values, 1 decimal, or null for none (as percentile_cont). */
export const medianDaysToReply = (days) => (days.length === 0 ? null : round1(percentileCont(days, 0.5)));

// ---- Who does what (E5)
export const COMPLAINT_ACTIONS = Object.freeze(["REPLY", "CLOSE", "REASSIGN", "DUE_DATE", "WITHDRAW", "NOTE"]);
export const COMPLAINT_YOU_CAN_KEYS = Object.freeze(["reply", "close", "reassign", "changeDueDate", "withdraw", "addNote"]);
const ACTION_KEY = Object.freeze({ REPLY: "reply", CLOSE: "close", REASSIGN: "reassign", DUE_DATE: "changeDueDate", WITHDRAW: "withdraw", NOTE: "addNote" });
/** Reply, close, reassign, change due date and withdraw are for the manager or the head of the complaint's department as below; a note for any reader. */
const MANAGER_ONLY = Object.freeze(["REASSIGN", "DUE_DATE", "WITHDRAW"]);

/**
 * The status an action leads to, or null when the status does not allow it: REPLY from OPEN; CLOSE from REPLIED, or from OPEN when the patient did not
 * want contact (FC12); REASSIGN and DUE_DATE from OPEN (the status stays); WITHDRAW from OPEN or REPLIED; NOTE from OPEN or REPLIED (the status stays).
 * `complaint`: { status, wantsContact }.
 */
export function complaintNextStatus(action, complaint) {
  const { status } = complaint;
  switch (action) {
    case "REPLY":
      return status === "OPEN" ? "REPLIED" : null;
    case "CLOSE":
      return status === "REPLIED" || (status === "OPEN" && complaint.wantsContact === false) ? "CLOSED" : null;
    case "REASSIGN":
    case "DUE_DATE":
      return status === "OPEN" ? "OPEN" : null;
    case "WITHDRAW":
      return status === "OPEN" || status === "REPLIED" ? "WITHDRAWN" : null;
    case "NOTE":
      return status === "OPEN" || status === "REPLIED" ? status : null;
    default:
      return null;
  }
}

/**
 * Why an action is refused, or null. `ctx`: { status, wantsContact, isManager (quality.complaint.manage), isHead (a head of the complaint's department),
 * canRead (any reader of this complaint) }. The order (so a state never leaks to someone who may never do it): NOT_ALLOWED, then NOT_OPEN (CLOSED or WITHDRAWN: frozen),
 * then REPLY_FIRST (closing an OPEN complaint whose patient wanted contact), then WRONG_STATE (the status does not allow the step, e.g. a second reply).
 */
export const COMPLAINT_REFUSALS = Object.freeze(["NOT_ALLOWED", "NOT_OPEN", "REPLY_FIRST", "WRONG_STATE"]);
export function complaintRefusal(action, ctx) {
  const allowed = action === "NOTE" ? ctx.canRead || ctx.isManager || ctx.isHead : MANAGER_ONLY.includes(action) ? ctx.isManager : ctx.isManager || ctx.isHead;
  if (!allowed) return "NOT_ALLOWED";
  if (isComplaintFinal(ctx.status)) return "NOT_OPEN";
  if (complaintNextStatus(action, ctx) !== null) return null;
  if (action === "CLOSE" && ctx.status === "OPEN") return "REPLY_FIRST";
  return "WRONG_STATE";
}
/** The youCan flags of a viewer: { reply, close, reassign, changeDueDate, withdraw, addNote }. */
export function complaintYouCan(ctx) {
  return Object.fromEntries(COMPLAINT_ACTIONS.map((a) => [ACTION_KEY[a], complaintRefusal(a, ctx) === null]));
}

// ---- Scores (E6, FC15, FC16)
/** The smallest number of answers for a doctor's score to be shown (FC16). */
export const DOCTOR_MIN_ANSWERS = 5;
export const doctorScoreShown = (count) => Number.isInteger(count) && count >= DOCTOR_MIN_ANSWERS;
export const FEWER_THAN_MIN_TEXT = `Fewer than ${DOCTOR_MIN_ANSWERS} answers`;
/** A report or comment range: at most 366 days counting both ends (FC15). */
export const FEEDBACK_RANGE_DAYS = 366;
export const FEEDBACK_RANGE_PROBLEM_LABELS = Object.freeze({ REVERSED: "The first date is after the last date.", TOO_LONG: "Choose at most 366 days." });
export function feedbackRangeProblem(from, to) {
  const span = daysBetween(from, to);
  if (span < 0) return "REVERSED";
  return span + 1 > FEEDBACK_RANGE_DAYS ? "TOO_LONG" : null;
}

/**
 * The numbers of a set of overall scores: { count, average (1 decimal, null for none), shareHigh (percent scoring 4 or 5, 1 decimal), shareLow (percent scoring 1 or 2) }.
 */
export function scoreStats(overalls) {
  const count = overalls.length;
  if (count === 0) return { count: 0, average: null, shareHigh: null, shareLow: null };
  const sum = overalls.reduce((a, b) => a + b, 0);
  const pct = (n) => round1((n * 100) / count);
  return {
    count,
    average: round1(sum / count),
    shareHigh: pct(overalls.filter((s) => s >= 4).length),
    shareLow: pct(overalls.filter((s) => s <= LOW_SCORE_MAX).length),
  };
}
/** The average of the scores given for one aspect (each answer may leave it out): { count, average|null }. */
export function aspectStats(scores) {
  const given = scores.filter((s) => s !== null && s !== undefined);
  return { count: given.length, average: given.length === 0 ? null : round1(given.reduce((a, b) => a + b, 0) / given.length) };
}
/** Slips answered as a percentage of slips made (1 decimal), or null when none were made. */
export const responseRatePercent = (slipsMade, slipsAnswered) => (slipsMade > 0 ? round1((slipsAnswered * 100) / slipsMade) : null);
