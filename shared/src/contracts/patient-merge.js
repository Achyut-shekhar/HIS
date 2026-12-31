// Request schemas and answer shapes of patient merge (Phase 2 slice 15, docs/specs PM9), shared by the API and the
// web app. Every object is strict: an unknown key (a status, a survivor's demographics, an approver, a moved-row
// list, a price) is a 422. Instants are UTC ISO strings; dates YYYY-MM-DD. No patient data is ever in a URL:
// searches are POSTs and ids are random UUIDs. A clash detail carries ids and counts only, never clinical text.
//
// Terms: the SURVIVOR keeps its UHID and demographics; the MERGED record is kept, read-only, with status MERGED and
// mergedInto = the survivor. A merge and a reversal are approval requests (platform/approvals), approved by a
// second person with `patients.merge.approve` after re-authentication.
//
// Shared shapes of the answers:
//   Person: { staffId, fullName }.
//   MergeSummary (one side of the side-by-side preview):
//     { id, uhid, fullName, sex: PATIENT_SEX_STORED, ageText: string | null, mobile: string | null,
//       isUnknown, status: PATIENT_RECORD_STATUSES, version (the patient row's, to send back as survivorVersion /
//       mergedVersion), registeredAt: instant,
//       identifiers: [{ kind: string, value: string }] (active ones),
//       counts: { visits, emergencyCases, allergies (ACTIVE) } }
//   Clash: { code: CLASH_CODES value, blocking: boolean (true exactly for BLOCKING_CLASH_CODES), detail: ClashDetail }
//     ClashDetail: an object of short values (ids, counts, dates, kinds): { [key]: string | number | boolean | null | string[] }.
//     Keys the API builds: SAME_DOCTOR_SAME_DAY_VISIT { serviceDate, visitCount }; SAME_DOCTOR_SAME_DAY_APPOINTMENT { date, dayCount }; BOTH_OPEN_ED_CASE { survivorCases, mergedCases };
//     IDENTIFIER_CONFLICT { kinds: string[] }; MERGE_PENDING { requestIds: string[] }; RECENT_VISIT_ON_KNOWN_RECORD { visits };
//     the others {}. Plain words for a code: CLASH_TEXT in patient-merge-rules.js.
//   Preview: { survivor: MergeSummary, merged: MergeSummary, clashes: [Clash] } (blocking first, then in CLASH_CODE_LIST order).
//     The screen picks the default survivor itself: defaultSurvivor(a, b) in patient-merge-rules.js, from { id, isUnknown, registeredAt }.
//
// POST /patients/merge-preview (mergePreviewRequest) -> { preview: Preview }
//   Rejections: 404 an id the caller cannot find; 409 merge_same_record. Blocking clashes are returned in the list
//   (the answer is 200); only the proposal below is refused.
// POST /patients/merges (201, Idempotency-Key) (proposeMergeRequest) -> { requestId, status: "PENDING" } (a replay of the same key answers the request's current status: PENDING, APPROVED, REJECTED or WITHDRAWN)
//   Rejections: 409 merge_blocked { clashes: [Clash] } (blocking ones), merge_pending_exists, merge_survivor_unknown,
//   merge_same_record, patient_merged, merge_stale (a version no longer current); 422 merge_warnings_not_acknowledged
//   { warnings: [CLASH_CODES value] } (a warning shown but not in acknowledgedWarnings).
// POST /patients/merges/search (mergeSearchRequest) -> { merges: [MergeRow], nextCursor: string | null }
//   MergeRow: { id, status: MERGE_STATUSES, mergedAt: instant, reversedAt: instant | null,
//     survivor: { id, uhid, fullName }, merged: { id, uhid, fullName }, reason,
//     proposedBy: Person, approvedBy: Person, reversalPending: boolean }
//   Newest merge first. Needs patients.merge.read.
// GET /patients/merges/:id -> { merge: MergeDetail } (404 for a guessed id)
//   MergeDetail: MergeRow fields plus { mergeRequestId, reversal: { requestId, reason, proposedBy: Person,
//     approvedBy: Person, reversedAt: instant } | null,
//     moved: { identifiers, allergies, flattened (records re-pointed to the survivor), allergyStateChanged: boolean },
//     warningsAcknowledged: [CLASH_CODES value],
//     canReverse: boolean (status MERGED, no reversal pending and the caller holds patients.merge.propose) }
//   `moved` holds counts from patient_merge_moved_row, never row contents.
// POST /patients/merges/:id/reversal (201, Idempotency-Key) (proposeReversalRequest) -> { requestId, status: "PENDING" }
//   Rejections: 404; 409 merge_already_reversed, merge_pending_exists.
//
// Approval payloads, as GET /approvals/:id carries them for the Review screens:
//   patients.merge   (MERGE_KIND): payload { survivorId, mergedId, survivorVersion, mergedVersion, reason,
//       acknowledgedWarnings: [CLASH_CODES value] } (mergeApprovalPayload); annotation { preview: Preview } as of now
//       (mergeApprovalAnnotation): the clashes are re-run each time the request is read.
//   patients.unmerge (UNMERGE_KIND): payload { mergeId, reason } (unmergeApprovalPayload); annotation
//       { merge: MergeDetail, clashes: [Clash] (blocking: the merged record can no longer be un-merged cleanly) }.
//   Apply refuses with merge_blocked or merge_stale (409) when the world changed since the proposal.
//
// Additions to GET /patients/:id (patientMergeFields, merged into the existing patient answer):
//   status: PATIENT_RECORD_STATUSES,
//   mergedInto: { id, uhid, mergedAt } | null (set on a MERGED record: show "This record was merged into UHID X on DATE"),
//   mergedRecords: [{ mergeId, id, uhid, mergedAt, reason }] (on a survivor: the Merged records card; reversed merges are absent),
//   mergePending: boolean (a merge or reversal involving this record waits for approval).
//   The caller sees mergedRecords' reason only with patients.merge.read; otherwise it is null.
// POST /patients/search hits gain foundByMergedUhid: string | null (searchHitMergeFields): the UHID that was typed when
//   it belongs to a merged record and the hit is its survivor ("Found by merged UHID X"); null otherwise.
//   A MERGED record is never itself a hit and is never offered by the duplicate warning.
import { z } from "zod";
import {
  BLOCKING_CLASH_CODES,
  CLASH_CODE_LIST,
  MERGE_REASON_MAX,
  MERGE_STATUSES,
  PATIENT_RECORD_STATUSES,
  WARNING_CLASH_CODES,
} from "../patient-merge-rules.js";
import { hold, listCursor, requiredText, rowVersion, uuid } from "./common.js";
import { PATIENT_SEX_STORED } from "./patients.js";

export * from "../patient-merge-rules.js";

/** The approval kinds of this slice (the platform engine's kind names). */
export const MERGE_KIND = "patients.merge";
export const UNMERGE_KIND = "patients.unmerge";

const reason = requiredText(MERGE_REASON_MAX, 3, "Say why these are the same person");
const reversalReason = requiredText(MERGE_REASON_MAX, 3, "Say why the merge is being reversed");
const patientRef = (error) => uuid(error);

// ---- Params
export const mergeIdParams = z.object({ id: uuid("Not a valid merge id") }).strict();

// ---- Requests
export const mergePreviewRequest = z
  .object({ survivorId: patientRef("Choose the record that stays"), mergedId: patientRef("Choose the record to merge") })
  .strict();

const warningCode = z.enum(WARNING_CLASH_CODES, { error: "Not a warning that can be acknowledged" });
const acknowledged = z
  .array(warningCode, { error: "Send the warnings you checked" })
  .max(WARNING_CLASH_CODES.length, hold("Too many warnings"))
  .refine((a) => new Set(a).size === a.length, hold("Each warning is acknowledged once"));

/** The proposal: both versions as the preview showed them, so a change in between is merge_stale. */
const mergeFields = z
  .object({
    survivorId: patientRef("Choose the record that stays"),
    mergedId: patientRef("Choose the record to merge"),
    survivorVersion: rowVersion,
    mergedVersion: rowVersion,
    reason,
    acknowledgedWarnings: acknowledged.default([]),
  })
  .strict();
export const proposeMergeRequest = mergeFields.refine((r) => r.survivorId !== r.mergedId, { error: "A record cannot be merged into itself", path: ["mergedId"] });

export const mergeSearchRequest = z
  .object({
    status: z.enum(MERGE_STATUSES, { error: "Choose Merged or Reversed" }).optional(),
    cursor: listCursor.optional(),
  })
  .strict();

export const proposeReversalRequest = z.object({ reason: reversalReason }).strict();

// ---- Approval payloads (what the kinds store and the Review screens read)
export const mergeApprovalPayload = proposeMergeRequest;
export const unmergeApprovalPayload = z.object({ mergeId: uuid("Not a valid merge id"), reason: reversalReason }).strict();

// ---- Answers (strict, so a fake that drifts from the API fails its component test)
const instant = z.iso.datetime({ offset: true });
const person = z.object({ staffId: z.uuid(), fullName: z.string() }).strict();
const patientLine = z.object({ id: z.uuid(), uhid: z.string(), fullName: z.string() }).strict();

export const mergeSummary = z
  .object({
    id: z.uuid(),
    uhid: z.string(),
    fullName: z.string(),
    sex: z.enum(PATIENT_SEX_STORED),
    ageText: z.string().nullable(),
    mobile: z.string().nullable(),
    isUnknown: z.boolean(),
    status: z.enum(PATIENT_RECORD_STATUSES),
    version: z.int().min(0),
    registeredAt: instant,
    identifiers: z.array(z.object({ kind: z.string(), value: z.string() }).strict()),
    counts: z.object({ visits: z.int().min(0), emergencyCases: z.int().min(0), allergies: z.int().min(0) }).strict(),
  })
  .strict();

const detailValue = z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())]);
export const clash = z
  .object({
    code: z.enum(CLASH_CODE_LIST),
    blocking: z.boolean(),
    detail: z.record(z.string(), detailValue),
  })
  .strict()
  .refine((c) => c.blocking === BLOCKING_CLASH_CODES.includes(c.code), { error: "blocking must match the clash code", path: ["blocking"] });

export const mergePreview = z.object({ survivor: mergeSummary, merged: mergeSummary, clashes: z.array(clash) }).strict();
export const mergePreviewAnswer = z.object({ preview: mergePreview }).strict();

export const mergeRequestAnswer = z.object({ requestId: z.uuid(), status: z.enum(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"]) }).strict();

export const mergeRow = z
  .object({
    id: z.uuid(),
    status: z.enum(MERGE_STATUSES),
    mergedAt: instant,
    reversedAt: instant.nullable(),
    survivor: patientLine,
    merged: patientLine,
    reason: z.string(),
    proposedBy: person,
    approvedBy: person,
    reversalPending: z.boolean(),
  })
  .strict();

const movedCounts = z
  .object({
    identifiers: z.int().min(0),
    allergies: z.int().min(0),
    flattened: z.int().min(0),
    allergyStateChanged: z.boolean(),
  })
  .strict();

export const mergeDetail = mergeRow
  .extend({
    mergeRequestId: z.uuid(),
    reversal: z
      .object({ requestId: z.uuid(), reason: z.string(), proposedBy: person, approvedBy: person, reversedAt: instant })
      .strict()
      .nullable(),
    moved: movedCounts,
    warningsAcknowledged: z.array(z.enum(WARNING_CLASH_CODES)),
    canReverse: z.boolean(),
  })
  .strict();

export const mergeSearchAnswer = z.object({ merges: z.array(mergeRow), nextCursor: z.string().nullable() }).strict();
export const mergeDetailAnswer = z.object({ merge: mergeDetail }).strict();

export const mergeApprovalAnnotation = z.object({ preview: mergePreview }).strict();
export const unmergeApprovalAnnotation = z.object({ merge: mergeDetail, clashes: z.array(clash) }).strict();

/** Fields the patient answer gains (merge them into the existing patient shape). */
export const patientMergeFields = z
  .object({
    status: z.enum(PATIENT_RECORD_STATUSES),
    mergedInto: z.object({ id: z.uuid(), uhid: z.string(), mergedAt: instant }).strict().nullable(),
    mergedRecords: z
      .array(z.object({ mergeId: z.uuid(), id: z.uuid(), uhid: z.string(), mergedAt: instant, reason: z.string().nullable() }).strict())
      .default([]),
    mergePending: z.boolean(),
  })
  .strict();

/** The field a search hit gains. */
export const searchHitMergeFields = z.object({ foundByMergedUhid: z.string().nullable() }).strict();
