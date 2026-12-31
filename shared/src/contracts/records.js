// Request schemas and answer shapes for the medical records department (Phase 2 slice 26, docs/decisions/0030-medical-records.md,
// workflows "Medical records"), shared by the API and the web app. Every request object is strict: an unknown key (a status, a closure
// number, a retention date, a recorder, a time of release, an approver, a request number, ...) is a 422. Statuses, numbers, retention dates,
// the people who acted and the times of action are computed by the server and never typed in. Instants (UTC, with an offset) are ISO strings;
// dates are YYYY-MM-DD hospital dates. No patient data is ever in a URL: ids are random UUIDs, queries carry ids, enums and dates only,
// patient searches are POSTs. Free text collapses line breaks. Creating POSTs (marked IK) take an Idempotency-Key. Pure rules (statuses and
// words, completeness items, code ranges, requesters and legal bases, retention dates, the 7-day rule) are in ../records-rules.js, re-exported here.
//
// ROUTES. All under /api/v1/records; ids in the path are uuids; `:admissionId` is an admission id, `:id` of /releases a release id.
// A stay that is not ENDED is a 404 (the officer never sees one); an admission of the caller's department is the only scope of /deficiencies.
// The restricted medico-legal record is never in an answer: only `medicoLegal: true`. A closed record refuses locked writes: 409 record_closed.
// A stale `version` is 409 conflict. Chart reads (GET /charts/:admissionId) write an ACCESS row as the chart does (once per session, patient and
// 15 minutes); the list, the deficiencies and the release log are work lists and write none. Writes answer 200 (201 for IK creations) with the
// part they changed in the shape the matching GET gives: a chart write answers { chart: RecordView }, a release write { release: ReleaseView }.
//
// Charts (permission in brackets)
//   GET  /records/charts?tab=&departmentId=&endKind=&endedFrom=&endedTo=&overdue=&cursor=   the work list: chartListQuery -> ChartListAnswer      [records.chart.read]
//   GET  /records/charts/:admissionId                                      the record: { chart: RecordView }                                      [records.chart.read]
//   POST /records/charts/:admissionId/receive                              the physical file received: receiveFileRequest                          [records.chart.code]
//   PUT  /records/charts/:admissionId/manual-items                         tick "Paper pages filed": manualItemsRequest                           [records.chart.code]
//   POST /records/charts/:admissionId/exceptions                  (IK)     accept an item as missing: acceptMissingRequest                         [records.chart.code]
//   PUT  /records/charts/:admissionId/coding                               save the coding as a draft (replaces it): codingRequest                [records.chart.code]
//   POST /records/charts/:admissionId/close                                close the record: closeChartRequest (409 record_incomplete { blockers }, coding_invalid { problems }) [records.chart.close]
//   POST /records/charts/:admissionId/reopen                      (IK)     propose reopening a closed record: reopenProposalRequest. 201 { approvalRequest: ApprovalSummary } (kind `records.chart_reopen`;
//                                                                          decided at /approvals/:id/approve and /reject by records.chart.reopen.approve, recent re-authentication, never the maker) [records.chart.reopen.propose]
//   GET  /records/icd10-codes?q=                                           search the ICD-10 master (active codes): { codes: [CodeRow] } (at most 30)       [records.chart.code]
//   GET  /records/procedure-codes?q=                                       search the procedure master (active): { codes: [ProcedureCodeRow] } (at most 30)   [records.chart.code]
//   GET  /records/deficiencies?cursor=                                     Records to complete: deficienciesQuery -> DeficienciesAnswer            [records.deficiency.read]
//   (Not a records route: GET /inpatient/admissions/:id/chart gains `recordClosedAt: instant | null`, set only for an ENDED stay whose record is CLOSED; the chart banner reads it.)
// Releases
//   POST /records/releases/patients/search                                 find a patient with ended stays: releasePatientSearchRequest -> { rows: [ReleasePatientRow], nextCursor } [records.release.request]
//   POST /records/releases                                        (IK)     a release request: createReleaseRequest. 201 { release: ReleaseView }, with `approvalRequestId` (kind `records.release`)
//                                                                          [records.release.request]
//   POST /records/releases/search                                          the release log: releaseSearchRequest -> ReleaseListAnswer             [records.release.read]
//   GET  /records/releases/:id                                             one request: { release: ReleaseView }                                   [records.release.read]
//   POST /records/releases/:id/cancel                                      cancel a request before the decision: cancelReleaseRequest              [records.release.request]
//   POST /records/releases/:id/release                                     record the release of an APPROVED request: recordReleaseRequest. Writes ACCESS rows per stay [records.release.record]
//   GET  /records/releases/:id/slip                                        print data of the release slip (RELEASED only): ReleaseSlip             [records.release.read]
//   (A release is approved or refused at /approvals/:id/approve and /reject; kind `records.release`; needs records.release.approve, recent
//   re-authentication, never the maker, and the medical superintendent when releaseNeedsMs. A refusal sets the release REFUSED.)
// Retention
//   GET  /records/retention-rules                                          the rules in force and their history: { rules: [RetentionRule], inForce: [RetentionRule] } [records.retention.read]
//   POST /records/retention-rules/proposals                       (IK)     propose a change: retentionProposalRequest. 201 { approvalRequest: ApprovalSummary }
//                                                                          (kind `records.retention_change`; decided by records.retention.approve) [records.retention.propose]
//
// Shared shapes. Person: { staffId, fullName }. Patient: { id, uhid, fullName, sex, ageText, ageYears } (as discharge.js). IdName: { id, name }.
//   CodeRow: { code, title }. ProcedureCodeRow: { code, title, system }.
//   ChartRow: { admissionId, ipNo, patient: { id, uhid, fullName }, department: IdName, consultant: Person, endKind: END_KINDS, endedAt: instant, daysSinceEnd: number,
//       overdue: boolean, status: CHART_STATUSES | "NOT_STARTED", completeness: { resolved: number, total: number }, coded: boolean (a principal diagnosis is saved),
//       medicoLegal: boolean, closedAt: instant | null, retainUntil: date | null, retentionHold: boolean, changedAfterClosure: boolean }
//   ChartListAnswer: { now: instant, today: date, refreshSeconds: CHARTS_REFRESH_SECONDS, tab, counts: { TO_DO, READY, CLOSED, CHANGED, DUE_REVIEW: number }, departments: [IdName],
//       rows: [ChartRow] (longest since the end first), nextCursor: string | null }
//   CompletenessItem: { id: COMPLETENESS_ITEM_IDS, label, status: "ok" | "missing", owner: ITEM_OWNERS, detail: string | null (for example "2 of 3 OT cases"), manual: boolean,
//       fixAt: string | null (where it can still be fixed, in words; null when it can no longer be fixed), accepted: { reason, by: Person, at: instant } | null }
//   Coding: { principal: CodeRow | null, secondary: [CodeRow], externalCause: CodeRow | null, underlyingCause: CodeRow | null,
//       procedures: [{ code, title, system, doneOn: date, otCaseId: uuid | null }] }
//   Suggestions (never saved by themselves): { provisional: CodeRow | null (the admission request's ICD-10 code), finalDiagnoses: [string] (the discharge summary's),
//       deathCause: { immediate, antecedentB: string | null, antecedentC: string | null, otherConditions: string | null } | null (the certificate's text),
//       procedures: [{ otCaseId, procedure: string, date: date, service: string | null }] }
//   HistoryEvent: { kind: "CLOSED" | "REOPENED", closureNo: number, at: instant, by: Person, reason: string | null, approvalRequestId: uuid | null }
//   ChangedAfterClosure: { kind: "LAB_REPORT" | "RADIOLOGY_REPORT", reportId, test: string, versionNo: number, changedAt: instant, by: Person }
//   RecordView: { admissionId, ipNo, patient: Patient, department: IdName, consultant: Person, ward: IdName | null, bed: { id, code } | null, admittedAt: instant, endKind, endedAt: instant,
//       daysSinceEnd, overdue, medicoLegal: boolean,
//       chart: { id: uuid | null, status: CHART_STATUSES | "NOT_STARTED", version: number (0 before the first save), fileReceivedOn: date | null, fileReceivedBy: Person | null,
//         closureNo: number, closedAt: instant | null, closedBy: Person | null, retentionClass: RETENTION_CLASSES | null, retainUntil: date | null, retentionHold: boolean,
//         retentionRuleId: uuid | null },
//       completeness: { items: [CompletenessItem] (COMPLETENESS_ITEM_IDS order, only those that apply), resolved: number, total: number },
//       coding: Coding, suggestions: Suggestions, history: [HistoryEvent] (oldest first), changedAfterClosure: [ChangedAfterClosure],
//       reopenPending: { approvalRequestId, requestedBy: Person, requestedAt: instant, reason } | null,
//       blockers: [{ code: "ITEMS_OPEN" | "NOT_ENDED" | "ALREADY_CLOSED" | CODING_PROBLEM_TEXT keys, text }] (what stops Close now; empty when it can close),
//       youCan: { receive, tickManual, acceptMissing, saveCoding, close, proposeReopen, openChart: boolean } }
//   DeficiencyRow: { admissionId, ipNo, patient: { id, uhid, fullName }, department: IdName, endedAt: instant, daysSinceEnd: number, overdue: boolean,
//       items: [{ id: COMPLETENESS_ITEM_IDS, label, owner, fixAt: string | null (null: "Only medical records can accept this as missing") }] }
//   DeficienciesAnswer: { now: instant, rows: [DeficiencyRow] (longest since the end first), nextCursor: string | null }
//   ReleasePatientRow: { patient: Patient, deceased: boolean, stays: [{ admissionId, ipNo, endKind: string | null, endedAt: instant | null (both null: a stay still in the ward under an insurance case, listed so an insurer's release can name it), department: IdName, medicoLegal: boolean (only the flag),
//       documents: [DOCUMENT_KINDS] (what exists for this stay) }] }
//   ReleaseView: { id, version, number ("RL-2627-000123"), status: RELEASE_STATUSES, patient: Patient, requesterKind, requesterName, relation: string | null,
//       idProof: { type: ID_PROOF_TYPES, last4 } | null, purpose, legalBasis, evidence: { reference, date, authority, officer } (null where the basis has none),
//       items: [{ admissionId, ipNo, endKind, endedAt, medicoLegal: boolean, documents: [DOCUMENT_KINDS] }], needsMs: boolean (the medical superintendent must decide),
//       requestedBy: Person, requestedAt: instant, approvalRequestId: uuid | null, decision: { status: "APPROVED" | "REFUSED", by: Person, at: instant, note: string | null } | null,
//       cancelled: { by: Person, at: instant, reason } | null,
//       released: { at: instant, mode: RELEASE_MODES, copies: number, receivedBy: string, receivedIdProof: { type, last4 } | null, by: Person } | null,
//       youCan: { cancel, record, printSlip: boolean } }
//   ReleaseListAnswer: { now, rows: [ReleaseView] (newest first), nextCursor: string | null }
//   ReleaseSlip: { release: ReleaseView, printedAt: instant, printedBy: Person } (RELEASED only; 409 release_not_released otherwise)
//   RetentionRule: { id, class: RETENTION_CLASSES, years: number | null, minorUntilAge: number | null, hold: boolean, effectiveFrom: date, approvedAt: instant, approvedBy: Person | null }
import { z } from "zod";
import { PAYER_DOCUMENT_KINDS } from "../insurance-rules.js";
import { isDateOnly } from "../dates.js";
import {
  ACCEPT_REASON_MAX,
  ACCEPT_REASON_MIN,
  ACCEPTABLE_ITEM_IDS,
  ADMISSION_END_KINDS,
  CANCEL_REASON_MIN,
  CHART_EVENT_KINDS,
  CHART_NOT_STARTED,
  CHART_STATUSES,
  CHART_TABS,
  CHARTS_REFRESH_SECONDS,
  COMPLETENESS_ITEM_IDS,
  DOCUMENT_KINDS,
  EVIDENCE_TEXT_MAX,
  ID_PROOF_TYPES,
  ITEM_OWNERS,
  ITEM_STATUSES,
  LEGAL_BASES,
  MAX_PROCEDURES,
  MAX_SECONDARY_DIAGNOSES,
  RELEASE_MAX_COPIES,
  RELEASE_MAX_STAYS,
  RELEASE_MODES,
  RELEASE_STATUSES,
  REQUESTER_KINDS,
  RETENTION_CLASSES,
  codingProblems,
  releaseBasisProblems,
  retentionRuleProblems,
} from "../records-rules.js";
import { icd10Code } from "./clinical.js";
import { hold, listCursor, requiredText, rowVersion, searchText, textOrNull, uuid } from "./common.js";

export * from "../records-rules.js";

const DATE_MESSAGE = "Enter the date as YYYY-MM-DD";
const dateOnly = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const id = uuid("Not a valid id");

export const admissionIdParams = z.object({ admissionId: id }).strict();
export const releaseIdParams = z.object({ id }).strict();

// ---- Requests (every one strict)

/** GET /records/charts. Booleans travel as "true" / "false" in the query string. */
export const chartListQuery = z
  .object({
    tab: z.enum(CHART_TABS, { error: "Choose a tab" }).default("TO_DO"),
    departmentId: id.optional(),
    endKind: z.enum(ADMISSION_END_KINDS, { error: "Choose how the stay ended" }).optional(),
    endedFrom: dateOnly.optional(),
    endedTo: dateOnly.optional(),
    overdue: z.enum(["true", "false"], { error: "Choose yes or no" }).optional(),
    cursor: listCursor.optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.endedFrom && q.endedTo && q.endedFrom > q.endedTo) ctx.addIssue({ code: "custom", path: ["endedTo"], message: "The end date is before the start date" });
  });

/** POST /records/charts/:admissionId/receive: the date the physical file arrived (the server refuses a future date); version is 0 before the chart exists. */
export const receiveFileRequest = z.object({ receivedOn: dateOnly, version: rowVersion }).strict();

/** PUT /records/charts/:admissionId/manual-items: the manual tick other than the file (the file is received through its own route). */
export const manualItemsRequest = z.object({ paperPagesFiled: z.boolean({ error: "Tick or untick Paper pages filed" }), version: rowVersion }).strict();

/** POST /records/charts/:admissionId/exceptions: accept an item as missing with a reason of 20 characters or more. */
export const acceptMissingRequest = z
  .object({
    itemId: z.enum(ACCEPTABLE_ITEM_IDS, { error: "Choose the item" }),
    reason: requiredText(ACCEPT_REASON_MAX, ACCEPT_REASON_MIN, `Write at least ${ACCEPT_REASON_MIN} characters`),
    version: rowVersion,
  })
  .strict();

const procedureCode = z
  .string({ error: "Choose a procedure" })
  .overwrite((s) => s.trim().toUpperCase())
  .regex(/^[A-Z0-9][A-Z0-9.-]{1,15}$/, "Choose a procedure from the list");

export const codedProcedure = z.object({ code: procedureCode, doneOn: dateOnly, otCaseId: id.nullable().default(null) }).strict();

/**
 * PUT /records/charts/:admissionId/coding: the whole draft coding (replaces it) and the chart's version. The principal diagnosis may be null in a
 * draft (it is required to close). The server checks each code exists in the master and is active, and the death and external cause rules at close.
 */
export const codingRequest = z
  .object({
    principal: icd10Code.nullable().default(null),
    secondary: z.array(icd10Code, { error: "Send the secondary diagnoses as a list" }).max(MAX_SECONDARY_DIAGNOSES, `At most ${MAX_SECONDARY_DIAGNOSES} secondary diagnoses`).default([]),
    externalCause: icd10Code.nullable().default(null),
    underlyingCause: icd10Code.nullable().default(null),
    procedures: z.array(codedProcedure, { error: "Send the procedures as a list" }).max(MAX_PROCEDURES, `At most ${MAX_PROCEDURES} procedures`).default([]),
    version: rowVersion,
  })
  .strict()
  .superRefine((c, ctx) => {
    for (const p of codingProblems(c, { forClose: false })) {
      const path = p.code.startsWith("PROCEDURE") ? "procedures" : p.code.startsWith("EXTERNAL") ? "externalCause" : p.code.startsWith("UNDERLYING") ? "underlyingCause" : p.code === "PRINCIPAL_REPEATED" ? "principal" : "secondary";
      ctx.addIssue({ code: "custom", path: [path], message: p.text });
    }
  });

/** POST /records/charts/:admissionId/close: the version the officer saw. */
export const closeChartRequest = z.object({ version: rowVersion }).strict();

/** POST /records/charts/:admissionId/reopen: a reason of 20 characters or more (the same minimum as accept-as-missing). */
export const reopenProposalRequest = z
  .object({ reason: requiredText(ACCEPT_REASON_MAX, ACCEPT_REASON_MIN, `Write at least ${ACCEPT_REASON_MIN} characters`), version: rowVersion })
  .strict();

/** GET /records/deficiencies. */
export const deficienciesQuery = z.object({ cursor: listCursor.optional() }).strict();

/** GET /records/icd10-codes and /records/procedure-codes. */
export const codeSearchQuery = z.object({ q: searchText }).strict();

/** POST /records/releases/patients/search. */
export const releasePatientSearchRequest = z.object({ text: searchText, cursor: listCursor.optional() }).strict();

const last4 = z
  .string({ error: "Enter the last 4 characters of the ID" })
  .trim()
  .regex(/^[A-Za-z0-9]{4}$/, "Enter exactly the last 4 letters or digits of the ID");

/** The ID proof: its kind and only the last 4 characters (MR15), never the full number. An Aadhaar's last 4 are digits. */
export const idProofInput = z
  .object({ type: z.enum(ID_PROOF_TYPES, { error: "Choose the ID kind" }), last4 })
  .strict()
  .refine((p) => p.type !== "AADHAAR" || /^[0-9]{4}$/.test(p.last4), { message: "An Aadhaar's last 4 characters are digits", path: ["last4"] });

const evidenceText = textOrNull(EVIDENCE_TEXT_MAX, 2).default(null);
const evidenceDate = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), dateOnly.nullable()).default(null);
export const evidenceInput = z.object({ reference: evidenceText, date: evidenceDate, authority: evidenceText, officer: evidenceText }).strict();

/** One stay of a release request and the documents asked for from it. */
export const releaseItemInput = z
  .object({
    admissionId: id,
    documents: z
      .array(z.enum(DOCUMENT_KINDS, { error: "Choose a document" }), { error: "Choose the documents" })
      .min(1, "Choose at least one document")
      .max(DOCUMENT_KINDS.length)
      .refine((d) => new Set(d).size === d.length, "A document is listed twice"),
  })
  .strict();

/**
 * POST /records/releases: the patient, the ended stays and documents, who asks, on what basis. The shape rules of requester, relation, ID proof and
 * evidence are checked here (the same function the server uses); whether the patient has died, a future date and the medico-legal rule are the server's.
 */
export const createReleaseRequest = z
  .object({
    patientId: id,
    items: z.array(releaseItemInput, { error: "Choose the stays" }).min(1, "Choose at least one stay").max(RELEASE_MAX_STAYS, `At most ${RELEASE_MAX_STAYS} stays in one request`),
    requesterKind: z.enum(REQUESTER_KINDS, { error: "Choose who is asking" }),
    requesterName: requiredText(100, 2, "Enter the name of the person asking"),
    relation: textOrNull(60, 2).default(null),
    idProof: idProofInput.nullable().default(null),
    purpose: requiredText(300, 3, "Write what the copies are for"),
    legalBasis: z.enum(LEGAL_BASES, { error: "Choose the basis" }),
    evidence: evidenceInput.default({ reference: null, date: null, authority: null, officer: null }),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (new Set(r.items.map((i) => i.admissionId)).size !== r.items.length) ctx.addIssue({ code: "custom", path: ["items"], message: "A stay is listed twice" });
    // LEGAL_HEIR (deceased) and PATIENT_CONSENT (living) are told apart by the server, which knows the patient; here either is allowed for its requesters.
    for (const p of releaseBasisProblems(r, { patientDeceased: r.legalBasis === "LEGAL_HEIR" })) {
      const path = p.code.startsWith("EVIDENCE") ? "evidence" : p.code.startsWith("ID_") ? "idProof" : p.code.startsWith("RELATION") ? "relation" : "legalBasis";
      ctx.addIssue({ code: "custom", path: [path], message: p.text });
    }
  });

/** POST /records/releases/search. `statuses` picks the tab (Requested: REQUESTED; To release: APPROVED; Released: RELEASED; Refused or cancelled: REFUSED and CANCELLED). */
export const releaseSearchRequest = z
  .object({
    statuses: z.array(z.enum(RELEASE_STATUSES, { error: "Choose a status" })).min(1).max(RELEASE_STATUSES.length).optional(),
    patientText: searchText.optional(),
    requesterKind: z.enum(REQUESTER_KINDS, { error: "Choose who asked" }).optional(),
    requestedFrom: dateOnly.optional(),
    requestedTo: dateOnly.optional(),
    cursor: listCursor.optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.requestedFrom && q.requestedTo && q.requestedFrom > q.requestedTo) ctx.addIssue({ code: "custom", path: ["requestedTo"], message: "The end date is before the start date" });
  });

/** POST /records/releases/:id/cancel (before the decision). */
export const cancelReleaseRequest = z.object({ reason: requiredText(300, CANCEL_REASON_MIN, `Write at least ${CANCEL_REASON_MIN} characters`), version: rowVersion }).strict();

/**
 * POST /records/releases/:id/release: how and to whom. The time of release is the server's. For IN_PERSON the receiver's ID kind and last 4 characters
 * are required and the server checks them against the request's ID proof when it has one.
 */
export const recordReleaseRequest = z
  .object({
    mode: z.enum(RELEASE_MODES, { error: "Choose how the copies were given" }),
    copies: z.int({ error: "Enter the number of pages or copies" }).min(1, "Enter at least 1").max(RELEASE_MAX_COPIES, `At most ${RELEASE_MAX_COPIES}`),
    receivedBy: requiredText(100, 2, "Enter the name of the person who received the copies"),
    receivedIdProof: idProofInput.nullable().default(null),
    version: rowVersion,
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.mode === "IN_PERSON" && !r.receivedIdProof) ctx.addIssue({ code: "custom", path: ["receivedIdProof"], message: "Enter the ID kind and its last 4 characters" });
    if (r.mode !== "IN_PERSON" && r.receivedIdProof) ctx.addIssue({ code: "custom", path: ["receivedIdProof"], message: "An ID proof is only for a release in person" });
  });

/** POST /records/retention-rules/proposals: a new rule for a class from a date (today or later; the server checks). Never a past closure's date. */
export const retentionProposalRequest = z
  .object({
    class: z.enum(RETENTION_CLASSES, { error: "Choose a class" }),
    hold: z.boolean({ error: "Say whether the record is held with no end date" }),
    years: z.int({ error: "Enter the years" }).min(1, "Enter at least 1 year").max(100, "At most 100 years").nullable().default(null),
    minorUntilAge: z.int({ error: "Enter the age" }).min(18, "At least 18").max(30, "At most 30").nullable().default(null),
    effectiveFrom: dateOnly,
    reason: requiredText(300, 3, "Write the reason"),
  })
  .strict()
  .superRefine((r, ctx) => {
    for (const p of retentionRuleProblems(r)) {
      const path = p.code.startsWith("MINOR") ? "minorUntilAge" : p.code.startsWith("YEARS") ? "years" : "hold";
      ctx.addIssue({ code: "custom", path: [path], message: p.text });
    }
  });

// ---- Answer shapes the screens read (non-strict: the server may add fields; every named field is required unless nullable)
const person = z.object({ staffId: z.string(), fullName: z.string() });
const patient = z.object({ id: z.string(), uhid: z.string(), fullName: z.string(), sex: z.string(), ageText: z.string(), ageYears: z.int().nullable() });
const patientBrief = z.object({ id: z.string(), uhid: z.string(), fullName: z.string() });
const idName = z.object({ id: z.string(), name: z.string() });
const instantOut = z.iso.datetime({ offset: true });
const dateOut = z.string().refine(isDateOnly);
const count = z.int().min(0);
const chartStatusOut = z.enum([CHART_NOT_STARTED, ...CHART_STATUSES]);
const endKindOut = z.enum(ADMISSION_END_KINDS);

export const codeRow = z.object({ code: z.string(), title: z.string() });
export const procedureCodeRow = z.object({ code: z.string(), title: z.string(), system: z.string() });
export const codeSearchAnswer = z.object({ codes: z.array(codeRow) });
export const procedureSearchAnswer = z.object({ codes: z.array(procedureCodeRow) });

export const chartRow = z.object({
  admissionId: z.string(),
  ipNo: z.string(),
  patient: patientBrief,
  department: idName,
  consultant: person,
  endKind: endKindOut,
  endedAt: instantOut,
  daysSinceEnd: count,
  overdue: z.boolean(),
  status: chartStatusOut,
  completeness: z.object({ resolved: count, total: count }),
  coded: z.boolean(),
  medicoLegal: z.boolean(),
  closedAt: instantOut.nullable(),
  retainUntil: dateOut.nullable(),
  retentionHold: z.boolean(),
  changedAfterClosure: z.boolean(),
});

export const chartListAnswer = z.object({
  now: instantOut,
  today: dateOut,
  refreshSeconds: z.literal(CHARTS_REFRESH_SECONDS),
  tab: z.enum(CHART_TABS),
  counts: z.object({ TO_DO: count, READY: count, CLOSED: count, CHANGED: count, DUE_REVIEW: count }),
  departments: z.array(idName),
  rows: z.array(chartRow),
  nextCursor: z.string().nullable(),
});

export const completenessItem = z.object({
  id: z.enum(COMPLETENESS_ITEM_IDS),
  label: z.string(),
  status: z.enum(ITEM_STATUSES),
  owner: z.enum(ITEM_OWNERS),
  detail: z.string().nullable(),
  manual: z.boolean(),
  fixAt: z.string().nullable(),
  accepted: z.object({ reason: z.string(), by: person, at: instantOut }).nullable(),
});

export const codingView = z.object({
  principal: codeRow.nullable(),
  secondary: z.array(codeRow),
  externalCause: codeRow.nullable(),
  underlyingCause: codeRow.nullable(),
  procedures: z.array(z.object({ code: z.string(), title: z.string(), system: z.string(), doneOn: dateOut, otCaseId: z.string().nullable() })),
});

export const suggestionsView = z.object({
  provisional: codeRow.nullable(),
  finalDiagnoses: z.array(z.string()),
  deathCause: z.object({ immediate: z.string(), antecedentB: z.string().nullable(), antecedentC: z.string().nullable(), otherConditions: z.string().nullable() }).nullable(),
  procedures: z.array(z.object({ otCaseId: z.string(), procedure: z.string(), date: dateOut, service: z.string().nullable() })),
});

export const historyEvent = z.object({
  kind: z.enum(CHART_EVENT_KINDS),
  closureNo: z.int().min(1),
  at: instantOut,
  by: person,
  reason: z.string().nullable(),
  approvalRequestId: z.string().nullable(),
});

// The person who released a later version may be unknown (an account without a staff record): staffId is then null and the name "Unknown".
export const changedAfterClosure = z.object({
  kind: z.enum(["LAB_REPORT", "RADIOLOGY_REPORT"]),
  reportId: z.string(),
  test: z.string(),
  versionNo: z.int().min(1),
  changedAt: instantOut,
  by: z.object({ staffId: z.string().nullable(), fullName: z.string() }),
});

export const recordYouCan = z.object({
  receive: z.boolean(),
  tickManual: z.boolean(),
  acceptMissing: z.boolean(),
  saveCoding: z.boolean(),
  close: z.boolean(),
  proposeReopen: z.boolean(),
  openChart: z.boolean(),
});

export const recordView = z.object({
  admissionId: z.string(),
  ipNo: z.string(),
  patient,
  department: idName,
  consultant: person,
  ward: idName.nullable(),
  bed: z.object({ id: z.string(), code: z.string() }).nullable(),
  admittedAt: instantOut,
  endKind: endKindOut,
  endedAt: instantOut,
  daysSinceEnd: count,
  overdue: z.boolean(),
  medicoLegal: z.boolean(),
  chart: z.object({
    id: z.string().nullable(),
    status: chartStatusOut,
    version: count,
    fileReceivedOn: dateOut.nullable(),
    fileReceivedBy: person.nullable(),
    closureNo: count,
    closedAt: instantOut.nullable(),
    closedBy: person.nullable(),
    retentionClass: z.enum(RETENTION_CLASSES).nullable(),
    retainUntil: dateOut.nullable(),
    retentionHold: z.boolean(),
    retentionRuleId: z.string().nullable(),
  }),
  completeness: z.object({ items: z.array(completenessItem), resolved: count, total: count }),
  coding: codingView,
  suggestions: suggestionsView,
  history: z.array(historyEvent),
  changedAfterClosure: z.array(changedAfterClosure),
  reopenPending: z.object({ approvalRequestId: z.string(), requestedBy: person, requestedAt: instantOut, reason: z.string() }).nullable(),
  blockers: z.array(z.object({ code: z.string(), text: z.string() })),
  youCan: recordYouCan,
});
export const recordAnswer = z.object({ chart: recordView });

export const deficiencyRow = z.object({
  admissionId: z.string(),
  ipNo: z.string(),
  patient: patientBrief,
  department: idName,
  endedAt: instantOut,
  daysSinceEnd: count,
  overdue: z.boolean(),
  items: z.array(z.object({ id: z.enum(COMPLETENESS_ITEM_IDS), label: z.string(), owner: z.enum(ITEM_OWNERS), fixAt: z.string().nullable() })),
});
export const deficienciesAnswer = z.object({ now: instantOut, rows: z.array(deficiencyRow), nextCursor: z.string().nullable() });

const stayRef = z.object({ admissionId: z.string(), ipNo: z.string(), endKind: endKindOut, endedAt: instantOut, medicoLegal: z.boolean() });
// A release an insurance step logged (origin INSURANCE) can name a stay still in the ward: it has no end yet.
const RELEASED_DOCUMENT_KINDS = [...DOCUMENT_KINDS, ...PAYER_DOCUMENT_KINDS];
const releasedStayRef = stayRef.extend({ endKind: endKindOut.nullable(), endedAt: instantOut.nullable() });
export const releasePatientRow = z.object({
  patient,
  deceased: z.boolean(),
  stays: z.array(releasedStayRef.extend({ department: idName, documents: z.array(z.enum(DOCUMENT_KINDS)) })),
});
export const releasePatientSearchAnswer = z.object({ rows: z.array(releasePatientRow), nextCursor: z.string().nullable() });

const idProofOut = z.object({ type: z.enum(ID_PROOF_TYPES), last4: z.string() });
export const releaseView = z.object({
  id: z.string(),
  version: count,
  number: z.string(),
  status: z.enum(RELEASE_STATUSES),
  origin: z.enum(["RECORDS", "INSURANCE"]),
  patient,
  requesterKind: z.enum(REQUESTER_KINDS),
  requesterName: z.string(),
  relation: z.string().nullable(),
  idProof: idProofOut.nullable(),
  purpose: z.string(),
  legalBasis: z.enum(LEGAL_BASES),
  evidence: z.object({ reference: z.string().nullable(), date: dateOut.nullable(), authority: z.string().nullable(), officer: z.string().nullable() }),
  items: z.array(releasedStayRef.extend({ documents: z.array(z.enum(RELEASED_DOCUMENT_KINDS)) })),
  needsMs: z.boolean(),
  requestedBy: person,
  requestedAt: instantOut,
  approvalRequestId: z.string().nullable(),
  decision: z.object({ status: z.enum(["APPROVED", "REFUSED"]), by: person, at: instantOut, note: z.string().nullable() }).nullable(),
  cancelled: z.object({ by: person, at: instantOut, reason: z.string() }).nullable(),
  released: z
    .object({ at: instantOut, mode: z.enum(RELEASE_MODES), copies: z.int().min(1), receivedBy: z.string(), receivedIdProof: idProofOut.nullable(), by: person })
    .nullable(),
  youCan: z.object({ cancel: z.boolean(), record: z.boolean(), printSlip: z.boolean() }),
});
export const releaseAnswer = z.object({ release: releaseView });
export const releaseListAnswer = z.object({ now: instantOut, rows: z.array(releaseView), nextCursor: z.string().nullable() });
export const releaseSlip = z.object({ release: releaseView, printedAt: instantOut, printedBy: person });

export const retentionRule = z.object({
  id: z.string(),
  class: z.enum(RETENTION_CLASSES),
  years: z.int().nullable(),
  minorUntilAge: z.int().nullable(),
  hold: z.boolean(),
  effectiveFrom: dateOut,
  approvedAt: instantOut,
  approvedBy: person.nullable(),
});
export const retentionRulesAnswer = z.object({ rules: z.array(retentionRule), inForce: z.array(retentionRule) });
