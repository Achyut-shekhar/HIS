// Request schemas and answer shapes for the death, LAMA and referral reviews (Phase 2 slice 25, E9), shared by the API and the web app.
// Every request object is strict: an unknown key (a status, a due date, a kind, a patient, a closed-late mark, a recorder, a time) is a 422.
// Cases are created by the server in the event's own transaction (an inpatient LAMA, death or referral; an emergency disposition LAMA, DEATH or
// REFERRED_OUT), never by a request. Due dates, statuses, "closed late" and who and when are computed by the server.
// Dates are YYYY-MM-DD hospital dates; instants are ISO strings (UTC, with an offset). No patient data is ever in a URL: ids are random UUIDs,
// queries carry enums and ids only. A review carries the medico-legal FLAG only, never MLC details. Free text collapses line breaks.
// Creating POSTs (marked IK) take an Idempotency-Key. Pure rules (due dates 7 and 14 days, days left, classification lists, what blocks closing) are
// in ../stay-end-rules.js, re-exported here.
//
// ROUTES. All under /api/v1/quality; ids in the path are uuids.
// Scope: the medical superintendent and the quality team (quality.review.read / .write) see every case; the head of department sees and writes its own
// department's cases only (a case of another department is a 404). Opening a case (GET :id) writes an ACCESS row (patient data).
//   GET  /quality/reviews?tab=&filter=&departmentId=&cursor=                 the Reviews page list: reviewsQuery -> ReviewsAnswer                         [quality.review.read]
//   GET  /quality/reviews/:id                                                one case: { review: ReviewDetail }                                           [quality.review.read]
//   PUT  /quality/reviews/:id/draft                                          save the draft (replaces meeting, attendees, findings, classification, actions): saveReviewDraftRequest -> 200 { review: ReviewDetail } [quality.review.write]
//   POST /quality/reviews/:id/close                                          close the case with its findings and classification: closeReviewRequest -> 200 { review: ReviewDetail } [quality.review.write]
//   POST /quality/reviews/:id/addendum                            (IK)       add an addendum to a CLOSED review: addendumRequest -> 201 { review: ReviewDetail } [quality.review.write]
//   POST /quality/review-actions/:id/done                                    the action's owner marks it Done with a note: actionDoneRequest -> 200 { action: ActionRow } [no permission code: the signed-in staff member must be the action's owner, else 404]
//   GET  /quality/review-owners                                              serving staff an action can be given to: { staff: [{ staffId, fullName }] } (at most 500, by name; with `?q=` of 2 or more characters, the staff whose name starts with it, at most 50) [quality.review.write]
//   GET  /quality/review-actions?filter=&departmentId=&cursor=               the actions list (the Reviews page's overdue actions): actionsQuery -> ActionsAnswer [quality.review.read]
// Errors: 409 review_closed (a CLOSED review is frozen except for an addendum), 409 review_not_closable { missing: [{ code, text }] } (reviewCloseProblems, every one at once),
//   409 note_version_stale (`version` moved), 409 review_action_done, 404 outside the caller's scope. A VOID case (withdrawn or voided event) can be read, never changed (409 review_closed).
// Closing after the due date is allowed: the case is recorded as closedLate.
//
// Shared shapes. Person: { staffId, fullName }.
//   ReviewRow: { id, kind: REVIEW_KINDS, status: REVIEW_STATUSES, patient: { id, uhid, fullName }, department: { id, name }, source: REVIEW_SOURCES, eventAt: instant, dueDate: date,
//     daysLeft: number (negative when overdue; reviewDaysLeft), daysText: string (reviewDaysText), overdue: boolean (OPEN and past the due date), closedAt: instant | null, closedLate: boolean | null (null until closed),
//     medicoLegal: boolean (the flag only), broughtDead: boolean | null (an emergency death only), actions: { total, open, overdue } }
//   ReviewDetail: ReviewRow (but its `actions` is the list of ActionRow, not counts) plus { version (row version, for saving), admissionId: uuid | null, edCaseId: uuid | null (the source), meetingDate: date | null, attendees: string | null, findings: string | null,
//     classification: Classification, actions: [ActionRow] (oldest first), addenda: [{ id, text, addedBy: Person, addedAt }] (oldest first), closedBy: Person | null,
//     youCan: { saveDraft, close, addAddendum: boolean } }
//   (in a list row `actions` is the counts { total, open, overdue }; in the detail it is the array of ActionRow)
//   Classification: { deathClassification: DEATH_CLASSIFICATIONS | null, lamaMainReason: LAMA_REASONS | null, lamaPreventable: boolean | null, referralAppropriate: boolean | null, referralGap: REFERRAL_GAPS | null }
//     (only the fields of the case's kind are used; the others are null)
//   ActionRow: { id, version (row version, sent back with Done), reviewId, kind: REVIEW_KINDS, text, owner: Person, dueDate: date, status: REVIEW_ACTION_STATUSES, overdue: boolean, doneAt: instant | null, doneNote: string | null, patient: { id, uhid, fullName } | null (only on the actions list) }
//   ReviewsAnswer: { now: instant, today: date, tab, filter, departments: [{ id, name }], rows: [ReviewRow] (soonest due first; closed: latest closed first), nextCursor: string | null }
//   ActionsAnswer: { now: instant, today: date, rows: [ActionRow] (overdue first, oldest due date first), nextCursor: string | null }
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  DEATH_CLASSIFICATIONS,
  LAMA_REASONS,
  REFERRAL_GAPS,
  REVIEW_ACTION_FILTERS,
  REVIEW_ACTION_STATUSES,
  REVIEW_FILTERS,
  REVIEW_KINDS,
  REVIEW_LIMITS,
  REVIEW_SOURCES,
  REVIEW_STATUSES,
  REVIEW_TABS,
} from "../stay-end-rules.js";
import { listCursor, requiredText, rowVersion, textOrNull, uuid } from "./common.js";

export * from "../stay-end-rules.js";
export { emptyRequest, staffNameQuery } from "./common.js";

const L = REVIEW_LIMITS;

// ---- Ids in the path
export const reviewIdParams = z.object({ id: uuid("Not a valid review id") }).strict();
export const reviewActionIdParams = z.object({ id: uuid("Not a valid action id") }).strict();

const dateOnly = (message) => z.string({ error: message }).refine(isDateOnly, message);
const dateOrNull = (message) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), dateOnly(message).nullable());

// ---- Queries
/** GET /quality/reviews?tab=&filter=&departmentId=&cursor= : Death and LAMA (due in 7 days) or Referrals (14 days); Open, Overdue or Closed. */
export const reviewsQuery = z
  .object({
    tab: z.enum(REVIEW_TABS, { error: "Choose Death and LAMA or Referrals" }).default("DEATH_LAMA"),
    filter: z.enum(REVIEW_FILTERS, { error: "Choose Open, Overdue or Closed" }).default("OPEN"),
    departmentId: uuid("Not a valid department id").optional(),
    cursor: listCursor.optional(),
  })
  .strict();
/** GET /quality/review-actions?filter=&departmentId=&cursor= : Open, Overdue or Done actions. */
export const actionsQuery = z
  .object({
    filter: z.enum(REVIEW_ACTION_FILTERS, { error: "Choose Open, Overdue or Done" }).default("OVERDUE"),
    departmentId: uuid("Not a valid department id").optional(),
    cursor: listCursor.optional(),
  })
  .strict();

// ---- The review form
/** One action: a text, an owner (staff) and a due date. The id, status and who marked it done are the server's. */
export const reviewActionInput = z
  .object({
    text: requiredText(L.actionTextMax, L.actionTextMin, `Write the action (at least ${L.actionTextMin} characters)`),
    ownerId: uuid("Choose the owner"),
    dueDate: dateOnly("Enter the due date as YYYY-MM-DD"),
  })
  .strict();
const actions = z.array(reviewActionInput, { error: "Enter the actions" }).max(L.actions, `At most ${L.actions} actions`).default([]);

/**
 * The classification fields, flat: the server checks that the ones given belong to the case's kind (DEATH: deathClassification; LAMA: lamaMainReason and
 * lamaPreventable; REFERRAL: referralAppropriate and referralGap) with reviewClassificationMissing and reviewClassificationStray.
 */
const classificationFields = {
  deathClassification: z.enum(DEATH_CLASSIFICATIONS, { error: "Choose the classification" }).nullable().default(null),
  lamaMainReason: z.enum(LAMA_REASONS, { error: "Choose the main reason" }).nullable().default(null),
  lamaPreventable: z.boolean({ error: "Say whether it was preventable" }).nullable().default(null),
  referralAppropriate: z.boolean({ error: "Say whether the referral was appropriate" }).nullable().default(null),
  referralGap: z.enum(REFERRAL_GAPS, { error: "Choose the gap" }).nullable().default(null),
};
const draftFields = {
  version: rowVersion,
  meetingDate: dateOrNull("Enter the meeting date as YYYY-MM-DD").default(null),
  attendees: textOrNull(L.attendeesMax).default(null),
  findings: textOrNull(L.findingsMax).default(null),
  ...classificationFields,
  actions,
};
/** PUT /quality/reviews/:id/draft: any part may be empty; a save replaces the whole draft. The meeting date is today or earlier (checked on the server's date). */
export const saveReviewDraftRequest = z.object(draftFields).strict();
/**
 * POST /quality/reviews/:id/close: the same fields; the meeting date, the findings (at least 30 characters) and the kind's classification are needed
 * (409 review_not_closable { missing } otherwise). Closing sends the draft's content, so a close is also a save.
 */
export const closeReviewRequest = z
  .object({
    ...draftFields,
    meetingDate: dateOnly("Enter the meeting date as YYYY-MM-DD"),
    findings: requiredText(L.findingsMax, L.findingsMin, `Write the findings (at least ${L.findingsMin} characters)`),
  })
  .strict();
/** POST /quality/reviews/:id/addendum: text of at least 5 characters, appended with who and when. `version` is the review's row version. */
export const addendumRequest = z.object({ version: rowVersion, text: requiredText(L.addendumMax, L.addendumMin, `Write the addendum (at least ${L.addendumMin} characters)`) }).strict();
/** POST /quality/review-actions/:id/done: the owner's note. `version` is the action's row version. */
export const actionDoneRequest = z.object({ version: rowVersion, note: requiredText(L.actionNoteMax, L.actionNoteMin, `Write a note (at least ${L.actionNoteMin} characters)`) }).strict();

// ---- Answer shapes the screens read (non-strict: the server may add fields)
const person = z.object({ staffId: z.string(), fullName: z.string() });
const patient = z.object({ id: z.string(), uhid: z.string(), fullName: z.string() });
const idName = z.object({ id: z.string(), name: z.string() });
const instantOut = z.iso.datetime({ offset: true });
const dateOut = z.string().refine(isDateOnly);

export const reviewActionRow = z.object({
  id: z.string(),
  version: z.number().int(),
  reviewId: z.string(),
  kind: z.enum(REVIEW_KINDS),
  text: z.string(),
  owner: person,
  dueDate: dateOut,
  status: z.enum(REVIEW_ACTION_STATUSES),
  overdue: z.boolean(),
  doneAt: instantOut.nullable(),
  doneNote: z.string().nullable(),
  patient: patient.nullable(),
});
export const reviewRow = z.object({
  id: z.string(),
  kind: z.enum(REVIEW_KINDS),
  status: z.enum(REVIEW_STATUSES),
  patient,
  department: idName,
  source: z.enum(REVIEW_SOURCES),
  eventAt: instantOut,
  dueDate: dateOut,
  daysLeft: z.int(),
  daysText: z.string(),
  overdue: z.boolean(),
  closedAt: instantOut.nullable(),
  closedLate: z.boolean().nullable(),
  medicoLegal: z.boolean(),
  broughtDead: z.boolean().nullable(),
  actions: z.object({ total: z.int().min(0), open: z.int().min(0), overdue: z.int().min(0) }),
});
export const classificationView = z.object({
  deathClassification: z.enum(DEATH_CLASSIFICATIONS).nullable(),
  lamaMainReason: z.enum(LAMA_REASONS).nullable(),
  lamaPreventable: z.boolean().nullable(),
  referralAppropriate: z.boolean().nullable(),
  referralGap: z.enum(REFERRAL_GAPS).nullable(),
});
export const reviewDetail = reviewRow.extend({
  version: z.int().min(0),
  admissionId: z.string().nullable(),
  edCaseId: z.string().nullable(),
  meetingDate: dateOut.nullable(),
  attendees: z.string().nullable(),
  findings: z.string().nullable(),
  classification: classificationView,
  actions: z.array(reviewActionRow),
  addenda: z.array(z.object({ id: z.string(), text: z.string(), addedBy: person, addedAt: instantOut })),
  closedBy: person.nullable(),
  youCan: z.object({ saveDraft: z.boolean(), close: z.boolean(), addAddendum: z.boolean() }),
});
/** Every review write and GET /quality/reviews/:id. */
export const reviewAnswer = z.object({ review: reviewDetail });
/** GET /quality/reviews. */
export const reviewsAnswer = z.object({
  now: instantOut,
  today: dateOut,
  tab: z.enum(REVIEW_TABS),
  filter: z.enum(REVIEW_FILTERS),
  departments: z.array(idName),
  rows: z.array(reviewRow),
  nextCursor: z.string().nullable(),
});
/** POST /quality/review-actions/:id/done. */
export const actionAnswer = z.object({ action: reviewActionRow });
/** GET /quality/review-actions. */
export const actionsAnswer = z.object({ now: instantOut, today: dateOut, rows: z.array(reviewActionRow), nextCursor: z.string().nullable() });
