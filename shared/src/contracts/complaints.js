// Request schemas and answer shapes for complaints (Phase 2 slice 35, Quality and governance), shared by the API and the web app. The pure rules (sources, ways
// received, categories, states and arrows, who may take each step, the reply due date and its limits, overdue in IST) are ../feedback-rules.js, re-exported here.
// Every request object is strict: an unknown key (a status, a number, a due date on a record, a patient id, a department on a reply) is a 422. Dates are
// YYYY-MM-DD hospital dates; instants are ISO strings (UTC, with an offset); ids are random UUIDs. No patient data is in a URL or a log, and a search is a POST.
//
// ROUTES. All under /api/v1/quality/complaints. (IK) = the creating POST takes an Idempotency-Key header. A step carries the row `version` it was based on; a
// moved version is 409 conflict (reload). A complaint the caller may not see (not a reader, not a head of its department), or an unknown id, is 404 not_found
// (never 403). Routes with a fixed word (search, counts, lookups) are matched BEFORE /:id.
//
//   POST /quality/complaints                (IK) record a complaint received in person, by phone, by letter or by email: recordRequest -> 201 recordedAnswer
//                                                 [quality.complaint.record]. source RECORDED. 422 validation for an unknown UHID (the same message for a mistyped one) and for a department
//                                                 or visit that does not exist. The answer never carries the patient: the recorder need not hold any patient read.
//   POST /quality/complaints/search         complaintsSearchRequest -> { rows: [ComplaintRow], nextCursor }  [quality.complaint.read (every complaint) or quality.complaint.handle (own department only)]
//   GET  /quality/complaints/counts         countsAnswer: the menu numbers for the caller's scope (null when the caller reads none)       [any login: null for no scope]
//   GET  /quality/complaints/lookups        lookupsAnswer                                                                                 [quality.complaint.record, .read, .manage or .handle]
//   GET  /quality/complaints/:id            { complaint: ComplaintView }                                                                  [quality.complaint.read, or .handle of the complaint's department; else 404]
//   POST /quality/complaints/:id/reply      OPEN -> REPLIED: replyRequest -> { complaint }                                                 [a head of the department, or quality.complaint.manage]
//   POST /quality/complaints/:id/close      REPLIED -> CLOSED, or OPEN -> CLOSED when the patient did not want contact (FC12): closeRequest -> { complaint }   [a head of the department, or manage]
//   POST /quality/complaints/:id/reassign   OPEN: move to another department (the head alert is cancelled and raised again for the new one): reassignRequest -> { complaint }   [quality.complaint.manage]
//                                                 The answer is for the caller (a manager reads every complaint).
//   POST /quality/complaints/:id/due-date   OPEN: change the reply due date (not before it was received, at most 30 days after; FC13): dueDateRequest -> { complaint }       [quality.complaint.manage]
//   POST /quality/complaints/:id/withdraw   OPEN or REPLIED -> WITHDRAWN, with a reason: withdrawRequest -> { complaint }                  [quality.complaint.manage]
//   POST /quality/complaints/:id/notes      (IK) add a note (OPEN or REPLIED): noteRequest -> 201 { complaint }                           [anyone who may read the complaint]
// Errors: 409 complaint_not_open (closed or withdrawn: frozen), 409 complaint_wrong_state (another person moved it first, or replied already), 409
//   complaint_reply_first (close from OPEN when the patient wanted contact), 403 forbidden (the permission is held but the step is not for the role: a head asking to
//   reassign), 422 complaint_due_not_allowed { reason: DUE_DATE_PROBLEMS }, 409 conflict (stale version), 404 not_found. The order of refusal is complaintRefusal (feedback-rules.js).
//
// Shared shapes. Person: { staffId, fullName }. Department: { id, name }.
//   recordedAnswer: { complaint: { id, number, status, receivedOn, replyDueOn, department: Department } }
//   ComplaintRow: { id, number, status, source, receivedVia, category, department, receivedOn, replyDueOn, overdue: boolean, daysOverdue: number, wantsContact: boolean,
//     patient: { uhid, fullName }|null }
//   ComplaintView (readers and handlers): { id, number, version, status, source, receivedVia, category, department, receivedOn, replyDueOn, overdue, daysOverdue,
//     text, wantsContact, response: { overall: 1..5, channel, receivedOn }|null (the response it came from),
//     patient: { id, uhid, fullName, phone?: string|null }|null  (`phone` is ABSENT unless wantsContact is true; null when the patient has no phone),
//     contactNumber?: string (ABSENT unless wantsContact is true and a number other than the patient's was given),
//     visit: { kind: "OPD_VISIT", encounterId } | { kind: "DISCHARGE", admissionId } | null,
//     reply: { method, text, repliedAt, repliedBy: Person }|null, close: { outcome, note, closedAt, closedBy: Person }|null, withdrawnReason: string|null,
//     timeline: [{ id, kind: COMPLAINT_EVENT_KINDS, at, by: Person|null (null for the patient's page and the system), note: string|null }] (oldest first),
//     youCan: { reply, close, reassign, changeDueDate, withdraw, addNote: boolean } (COMPLAINT_YOU_CAN_KEYS) }
//   countsAnswer: { open: number|null, overdue: number|null } (the caller's scope: every complaint for a reader, their department for a head; null for neither)
//   lookupsAnswer: { categories, sources, receivedVia (recordable ones), replyMethods, outcomes: [{ value, label }], departments: [Department], limits, replyDueDays: 7, replyDueMaxDays: 30 }
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_EVENT_KINDS,
  COMPLAINT_LIMITS,
  COMPLAINT_OUTCOMES,
  COMPLAINT_RECEIVED_VIA,
  COMPLAINT_SOURCES,
  COMPLAINT_STATUSES,
  COMPLAINT_TABS,
  CONTACT_NUMBER_PATTERN,
  FEEDBACK_CHANNELS,
  RECORDABLE_RECEIVED_VIA,
  REPLY_METHODS,
  feedbackRangeProblem,
} from "../feedback-rules.js";
import { feedbackSource } from "./feedback.js";
import { hold, optionalText, orNull, requiredText, rowVersion, uuid } from "./common.js";

export * from "../feedback-rules.js";
export { emptyRequest } from "./common.js";
export { feedbackSource };

const L = COMPLAINT_LIMITS;

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const category = z.enum(COMPLAINT_CATEGORIES, { error: "Choose the kind of complaint" });
const departmentId = uuid("Choose the department");
const reason = requiredText(L.reasonMax, L.reasonMin, `Write the reason (at least ${L.reasonMin} characters)`);
const cursor = z.string({ error: "Not a valid page" }).max(400, "Not a valid page").optional();
const contactNumber = orNull(
  z
    .string({ error: "Enter a 10-digit number" })
    .trim()
    .refine((s) => CONTACT_NUMBER_PATTERN.test(s), hold("Enter a 10-digit number")),
).default(null);

export const complaintIdParams = z.object({ id: uuid("Not a valid complaint id") }).strict();

// ---- Requests
/**
 * POST /quality/complaints (Idempotency-Key). The department is whose complaint it is. `uhid` is optional (an unknown one is a plain validation error);
 * `source` is the visit or stay it is about, optional. `receivedOn` defaults to today (a letter received earlier: not in the future, at most 30 days back, as a
 * paper form). The number, status, due date and recorder are the server's. `contactNumber` (10 digits) only with wantsContact true.
 */
export const recordRequest = z
  .object({
    departmentId,
    uhid: optionalText(20),
    source: feedbackSource.nullable().default(null),
    category,
    receivedVia: z.enum(RECORDABLE_RECEIVED_VIA, { error: "Choose how it was received" }),
    receivedOn: date.nullable().default(null),
    text: requiredText(L.textMax, L.textMin, `Write what the complaint is (at least ${L.textMin} characters)`),
    wantsContact: z.boolean({ error: "Choose yes or no" }),
    contactNumber,
  })
  .strict()
  .refine((v) => v.contactNumber === null || v.wantsContact, { error: "Give a number only when the person wants to be contacted", path: ["contactNumber"] });

/** POST /quality/complaints/search: a tab (default OPEN) and filters. `from` and `to` (the day received) come together and cover at most 366 days. */
export const complaintsSearchRequest = z
  .object({
    tab: z.enum(COMPLAINT_TABS, { error: "Choose Open, Overdue, Replied, Closed or Withdrawn" }).default("OPEN"),
    departmentId: departmentId.optional(),
    category: category.optional(),
    source: z.enum(COMPLAINT_SOURCES, { error: "Choose a source" }).optional(),
    from: date.optional(),
    to: date.optional(),
    cursor,
  })
  .strict()
  .refine((v) => (v.from === undefined) === (v.to === undefined), { error: "Give both the first and the last date, or neither", path: ["from"] })
  .refine((v) => v.from === undefined || v.to === undefined || feedbackRangeProblem(v.from, v.to) === null, {
    error: "Choose the first date before the last, and at most 366 days",
    path: ["to"],
  });

/** POST /quality/complaints/:id/reply: how the patient was told (or NOT_REACHED) and what was said. */
export const replyRequest = z
  .object({
    version: rowVersion,
    method: z.enum(REPLY_METHODS, { error: "Choose how you replied" }),
    text: requiredText(L.replyMax, L.replyMin, `Write the reply (at least ${L.replyMin} characters)`),
  })
  .strict();
/** POST /quality/complaints/:id/close */
export const closeRequest = z
  .object({
    version: rowVersion,
    outcome: z.enum(COMPLAINT_OUTCOMES, { error: "Choose Upheld, Partly upheld or Not upheld" }),
    note: requiredText(L.closeNoteMax, L.closeNoteMin, `Write the closing note (at least ${L.closeNoteMin} characters)`),
  })
  .strict();
/** POST /quality/complaints/:id/reassign */
export const reassignRequest = z.object({ version: rowVersion, departmentId, reason }).strict();
/** POST /quality/complaints/:id/due-date: the new reply due date (the server checks it against the received date: 422 complaint_due_not_allowed). */
export const dueDateRequest = z.object({ version: rowVersion, replyDueOn: date, reason }).strict();
/** POST /quality/complaints/:id/withdraw */
export const withdrawRequest = z.object({ version: rowVersion, reason }).strict();
/** POST /quality/complaints/:id/notes (Idempotency-Key) */
export const noteRequest = z.object({ note: requiredText(L.noteMax, L.noteMin, `Write a note (at least ${L.noteMin} characters)`) }).strict();

// ---- Answers (what the screens read)
const instantOut = z.string();
const dateOut = z.string();
const nextCursor = z.string().nullable();
const person = z.object({ staffId: z.string(), fullName: z.string() });
const department = z.object({ id: z.string(), name: z.string() });
const status = z.enum(COMPLAINT_STATUSES);
const baseFields = {
  id: z.string(),
  number: z.string(),
  status,
  source: z.enum(COMPLAINT_SOURCES),
  receivedVia: z.enum(COMPLAINT_RECEIVED_VIA),
  category,
  department,
  receivedOn: dateOut,
  replyDueOn: dateOut,
  overdue: z.boolean(),
  daysOverdue: z.number(),
};

export const recordedAnswer = z.object({
  complaint: z.object({ id: z.string(), number: z.string(), status, receivedOn: dateOut, replyDueOn: dateOut, department }),
});

export const complaintRow = z.object({
  ...baseFields,
  wantsContact: z.boolean(),
  patient: z.object({ uhid: z.string(), fullName: z.string() }).nullable(),
});
export const complaintsAnswer = z.object({ rows: z.array(complaintRow), nextCursor });

const youCan = z.object(Object.fromEntries(["reply", "close", "reassign", "changeDueDate", "withdraw", "addNote"].map((k) => [k, z.boolean()])));
const timelineEvent = z.object({ id: z.string(), kind: z.enum(COMPLAINT_EVENT_KINDS), at: instantOut, by: person.nullable(), note: z.string().nullable() });
export const complaintView = z.object({
  ...baseFields,
  version: z.number(),
  text: z.string(),
  wantsContact: z.boolean(),
  response: z.object({ overall: z.number(), channel: z.enum(FEEDBACK_CHANNELS), receivedOn: dateOut }).nullable(),
  // the phone is absent unless the patient wanted contact
  patient: z.object({ id: z.string(), uhid: z.string(), fullName: z.string(), phone: z.string().nullable().optional() }).nullable(),
  contactNumber: z.string().optional(),
  visit: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("OPD_VISIT"), encounterId: z.string() }),
      z.object({ kind: z.literal("DISCHARGE"), admissionId: z.string() }),
    ])
    .nullable(),
  reply: z.object({ method: z.enum(REPLY_METHODS), text: z.string(), repliedAt: instantOut, repliedBy: person }).nullable(),
  close: z.object({ outcome: z.enum(COMPLAINT_OUTCOMES), note: z.string(), closedAt: instantOut, closedBy: person }).nullable(),
  withdrawnReason: z.string().nullable(),
  timeline: z.array(timelineEvent),
  youCan,
});
export const complaintAnswer = z.object({ complaint: complaintView });

export const countsAnswer = z.object({ open: z.number().nullable(), overdue: z.number().nullable() });

const pick = (values) => z.object({ value: z.string(), label: z.string() }).array().refine((a) => a.every((x) => values.includes(x.value)));
export const lookupsAnswer = z.object({
  categories: pick(COMPLAINT_CATEGORIES),
  sources: pick(COMPLAINT_SOURCES),
  receivedVia: pick(RECORDABLE_RECEIVED_VIA),
  replyMethods: pick(REPLY_METHODS),
  outcomes: pick(COMPLAINT_OUTCOMES),
  departments: z.array(department),
  limits: z.object({ textMin: z.number(), textMax: z.number(), replyMin: z.number(), replyMax: z.number(), noteMin: z.number(), noteMax: z.number(), closeNoteMin: z.number(), closeNoteMax: z.number() }),
  replyDueDays: z.number(),
  replyDueMaxDays: z.number(),
});
