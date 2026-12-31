// Request schemas and answer shapes for the insurance desk (Phase 2 slice 27, workflows Cashless insurance and government schemes 1 to 6; a manual
// tracker, BI1: the desk works in each payer's portal and records what it did and when), shared by the API and the web app. Every request object is
// strict: an unknown key (a status, an outstanding amount, a recorder, a time of recording, a bill number, ...) is a 422. Statuses, outstanding amounts,
// next steps, flags and the people who recorded are computed by the server. Amounts are integer paise named ...Paise; dates are YYYY-MM-DD hospital
// dates; instants are ISO strings with an offset. No patient data, policy number or ID is ever in a URL or a log: ids are random UUIDs, searches are
// POSTs. A policy number is stored in full but shown only to billing.insurance.read; an ID proof is its kind and its last 4 characters only (BI21).
// Creating POSTs (marked IK) take an Idempotency-Key. Pure rules (statuses, the event order, next step, flags, outstanding, ageing, reasons, step
// times) are in ../insurance-rules.js.
//
// ROUTES. All under /api/v1/billing; ids in the path are uuids. Permission in brackets. A case outside the caller's reach, or an unknown id, is a 404.
// Every write to a case needs `version` (the case's row version the screen showed); a stale one is 409 conflict. Reading a case writes an ACCESS row as the bill does.
//   POST /billing/insurance/cases/search                          find cases: caseSearchRequest -> CaseListAnswer                                  [billing.insurance.read]
//   GET  /billing/insurance/cases/:id                              the case page: { case: CaseView }                                               [billing.insurance.read]
//   GET  /billing/admissions/:admissionId/insurance                the admission's case for the bill page and admission page: { insurance: InsuranceBillBlock | null } [billing.insurance.read]
//   PUT  /billing/insurance/cases/:id/eligibility                  save eligibility (a new event each time, until the claim is submitted): eligibilityRequest -> { case: CaseView } [billing.insurance.write]
//   POST /billing/insurance/cases/:id/events              (IK)    record one step: caseEventRequest (discriminated on `kind`, one body per STEP_KINDS) -> 201 { case: CaseView }  [billing.insurance.write]
//        409 case_step_not_allowed { status, allowed }, 409 case_closed, 422 case_step_time_invalid { reason }, 409 consent_missing, 409 medico_legal_release_required,
//        403 release_needs_ms, 409 payment_above_credit { outstandingPaise }, 409 bill_not_current (FINAL_SENT needs a current final bill), 422 unknown ICD-10 code
//   POST /billing/insurance/cases/:id/close               (IK)    close the claim: closeClaimRequest. Outstanding 0 and writeOff null: 200 { case } (CLOSED). Outstanding above 0 with a writeOff:
//        201 ProposalAnswer (kind billing.claim_close, needs the billing head). 409 claim_not_closable { outstandingPaise } (writeOff null with outstanding above 0, or a writeOff that
//        is not the outstanding amount), 409 claim_close_pending { approvalRequestId }                                                         [billing.insurance.write for a direct close; billing.claim.close.propose for a proposal]
//   POST /billing/insurance/cases/:id/payer-credit        (IK)    propose Payer will pay from the case: payerCreditFromCaseRequest -> 201 { credit, approvalRequest } as POST bill/discharge-credit
//        (discharge.js), the credit carrying the case and the final approval reference. 409 credit_not_matching_case { payerPartPaise, duePaise } unless it equals both the payer's part
//        and the amount still due; 409 bill_not_current, 409 discharge_credit_exists                                                           [billing.discharge_credit.propose]
//        (A PAYER_WILL_PAY credit through POST bill/discharge-credit for an admission with an open case is refused with credit_not_matching_case: it goes through here.)
//   GET  /billing/insurance/cases/:id/preauth-form                 print data of the pre-authorisation form for the doctor to sign: { form: PreauthForm }   [billing.insurance.read]
//   GET  /billing/insurance/outstanding                            outstanding claims by payer with ageing: OutstandingAnswer                       [billing.insurance.read]
//   GET  /billing/insurance/deductions?month=YYYY-MM               deductions by reason and payer for a month: deductionsQuery -> DeductionsAnswer  [billing.insurance.read]
//   GET  /billing/insurance/deduction-reasons                      the seeded reasons: { reasons: [{ code: DEDUCTION_REASONS, label }] }            [billing.insurance.read]
//   GET  /billing/insurance/payer-rules                            claim upload days of every panel payer, with history: PayerRulesAnswer           [billing.insurance.read]
//   PUT  /billing/insurance/payer-rules/:priceListId               set a payer's claim upload days: payerRuleRequest -> { rule: PayerRule } (a new history row) [billing.insurance.rules]
// Cases are opened and cancelled by the server (admission with a payer of type INSURER, TPA or GOVT_SCHEME; a payer change back before any step), never by a request.
// Each step that sends documents (DOCUMENT_STEPS) also writes a record_release row (requester INSURER, basis PATIENT_CONSENT, origin INSURANCE, released by the caller).
//
// Shared shapes (answers are not strict: the server may add fields; every named field is required unless nullable).
//   Person: { staffId, fullName }. Patient: { id, uhid, fullName, sex, ageText, ageYears }. Case amounts are positive integer paise.
//   Eligibility: { payer: { id, name, payerType }, policyNumber (only with billing.insurance.read), memberName, relationship: POLICY_RELATIONSHIPS, policyValidUntil: date,
//     policyWarningAcknowledged: boolean, idProof: { type: ID_PROOF_TYPES, last4 }, sumInsuredPaise | null, coPayPercent | null, eligibleBedClass | null, eligibleRoomRentPaise | null,
//     consentSignedOn: date | null, recordedAt: instant, recordedBy: Person, checks: { payerMatches, policyValid, bedClass: "UNKNOWN" | "WITHIN" | "HIGHER", patientMayPayDifference } }
//   CaseEvent: { id, kind: EVENT_KINDS, occurredAt: instant (the step time as entered), recordedAt: instant (server time), recordedBy: Person, reference: string | null, amountPaise: number | null,
//     howSent: HOW_SENT | null, note: string | null (question, answer, reason, ...), documents: [SENT_DOCUMENT_KINDS], releaseNumber: string | null (the release slip number, "RL-..."),
//     deductionReason: DEDUCTION_REASONS | null, receivedOn: date | null, details: object (the step's other fields as recorded: diagnosis, plannedTreatment, expectedDays, coPayPaise, nonPayablePaise, claimNumber, paymentReference) }
//   CaseAmounts: { requestedPaise | null, approvedPaise | null (latest approval), runningBillPaise (the bill so far, live), finalApprovedPaise | null, coPayPaise | null, nonPayablePaise | null,
//     finalBillPaise | null, patientPartPaise | null, payerPartPaise | null (min(approved, due)), creditPaise | null (the approved Payer will pay credit), paymentsPaise, deductionsPaise, writtenOffPaise, outstandingPaise }
//   CaseRow: { id, admissionId, ipNo, patient: { id, uhid, fullName }, payer: { id, name, payerType }, status: CASE_STATUSES, statusText, nextStep: { code, text, kind: STEP_KINDS | "ELIGIBILITY" | "CLOSED" | null },
//     flags: [CASE_FLAGS], tab: CASE_TABS | null, waitedDays: number (hospital days since the case last changed status), waitedText, outstandingPaise | null, ageingDays: number | null, version }
//   CaseView: CaseRow plus { admission: { admittedAt: instant, status, department: { id, name }, ward, bed, bedClass, endedAt: instant | null, gatePassDate: date | null, gatePassAt: instant | null },
//     eligibility: Eligibility | null, events: [CaseEvent] (oldest first), amounts: CaseAmounts, uploadDays: number, uploadDeadline: date | null, uploadOverdue: boolean,
//     finalBill: { id, number, current: boolean, totalPaise, duePaise } | null, credit: { approvalRequestId, status, amountPaise, payerReference } | null,
//     closePending: { approvalRequestId, writeOffPaise, proposedBy: Person, proposedAt: instant, reason } | null, medicoLegal: boolean (documents need an MS-approved release),
//     allowedSteps: [STEP_KINDS], package: AdmissionPackage | null (packages.js), youCan: { write: boolean, viewPolicy: boolean, close: "DIRECT" | "PROPOSE" | null, proposeCredit: boolean, setRules: boolean } }
//   InsuranceBillBlock: { caseId, status, statusText, payer: { id, name, payerType }, approvedPaise | null, finalApprovedPaise | null, payerPaysPaise | null, patientPaysPaise | null,
//     finalApprovalReference | null, flags: [CASE_FLAGS], nextStep: { code, text } } (the bill page's Payer pays / Patient pays and the link to the case)
//   CaseListAnswer: { now: instant, today: date, counts: { TO_ACT, WAITING, CLAIMS, OUTSTANDING: number }, payers: [{ id, name }], rows: [CaseRow] (longest waited first), nextCursor: string | null }
//   OutstandingAnswer: { today: date, buckets: [{ code: AGEING_BUCKET_CODES, label }], payers: [{ priceListId, payerName, byBucket: { [code]: { count, amountPaise } }, count, amountPaise }],
//     totals: { byBucket: { [code]: { count, amountPaise } }, count, amountPaise }, claims: [{ caseId, ipNo, patientName, payerName, creditPaise, outstandingPaise, gatePassDate: date, ageingDays, bucket }] }
//   DeductionsAnswer: { month: "YYYY-MM", rows: [{ reason: DEDUCTION_REASONS, label, priceListId, payerName, count, amountPaise }], byReason: [{ reason, label, count, amountPaise }], totals: { count, amountPaise } }
//   PayerRule: { priceListId, payerName, payerType, claimUploadDays: number, isDefault: boolean (no row yet: the default), effectiveFrom: instant | null, setBy: Person | null }
//   PayerRulesAnswer: { defaultUploadDays: number, rules: [PayerRule & { history: [{ claimUploadDays, setBy: Person, setAt: instant, note }] }], youCan: { set: boolean } }
//   PreauthForm: { case: { id, ipNo }, patient: Patient, admission: { admittedAt, department, consultant: Person, ward, bed, bedClass }, payer, policyNumber, memberName, relationship, policyValidUntil,
//     requestedPaise, provisionalDiagnosis, diagnosisCode, plannedTreatment, expectedDays, estimate: { totalPaise } | null, printedAt: instant, printedBy: Person }
import { z } from "zod";
import { MAX_TARIFF_PAISE } from "../money.js";
import { isDateOnly } from "../dates.js";
import { BED_CLASSES } from "../inpatient-rules.js";
import {
  AGEING_BUCKET_CODES,
  CASE_STATUSES,
  CASE_TABS,
  CLAIM_UPLOAD_DAYS_MAX,
  CLAIM_UPLOAD_DAYS_MIN,
  CLOSE_REASON_MAX,
  CLOSE_REASON_MIN,
  DEDUCTION_REASONS,
  DEDUCTION_OTHER_NEEDS_NOTE,
  DOCUMENTS_REQUIRED_STEPS,
  EVENT_KINDS,
  HOW_SENT,
  ID_PROOF_TYPES,
  POLICY_NUMBER_MAX,
  POLICY_NUMBER_MIN,
  POLICY_NUMBER_PATTERN,
  POLICY_RELATIONSHIPS,
  REFERENCE_MAX,
  SENT_DOCUMENT_KINDS,
  STEP_KINDS,
} from "../insurance-rules.js";
import { collapse, hold, listCursor, requiredText, rowVersion, searchText, textOrNull, uuid } from "./common.js";
import { icd10Code } from "./clinical.js";
import { idProofInput } from "./records.js";

const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const dateOnly = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const instant = (message) => z.iso.datetime({ offset: true, error: message });
const paiseAbove0 = (message) => z.int({ error: message }).min(1, message).max(MAX_TARIFF_PAISE, "At most \u20B91,00,00,000");
const paiseFrom0 = (message) => z.int({ error: message }).min(0, message).max(MAX_TARIFF_PAISE, "At most \u20B91,00,00,000");
const reference = (message) => requiredText(REFERENCE_MAX, 1, message);
const optionalReference = textOrNull(REFERENCE_MAX).default(null);
const text = (max, what) => requiredText(max, 3, `Write ${what}`);
const IK_NOTE = "Choose the documents sent";

// ---- Params and the case list
export const caseIdParams = z.object({ id: uuid("Not a valid case id") }).strict();
export const admissionIdParams = z.object({ admissionId: uuid("Not a valid admission id") }).strict();
export const priceListIdParams = z.object({ priceListId: uuid("Not a valid payer id") }).strict();

/** POST /billing/insurance/cases/search: free text (patient name, UHID or IP number; never in a URL), a tab, a payer. Longest waited first, paged by cursor. */
export const caseSearchRequest = z
  .object({
    text: searchText.optional(),
    tab: z.enum(CASE_TABS, { error: "Choose a tab" }).default("TO_ACT"),
    payerId: uuid("Choose the payer").optional(),
    cursor: listCursor.optional(),
  })
  .strict();

// ---- Step 1: eligibility (PUT)
const policyNumber = z
  .string({ error: "Enter the policy or card number" })
  .overwrite(collapse)
  .min(POLICY_NUMBER_MIN, hold(`The policy number has at least ${POLICY_NUMBER_MIN} characters`))
  .max(POLICY_NUMBER_MAX, hold(`The policy number has at most ${POLICY_NUMBER_MAX} characters`))
  .refine((s) => POLICY_NUMBER_PATTERN.test(s), hold("Use letters, digits, spaces and / . _ - only"));

/** PUT /billing/insurance/cases/:id/eligibility. The payer must be the admission's price list (checked by the server); the eligible class and the room rent are alternatives. */
export const eligibilityRequest = z
  .object({
    version: rowVersion,
    payerId: uuid("Choose the payer"),
    policyNumber,
    memberName: requiredText(80, 2, "Enter the member's name"),
    relationship: z.enum(POLICY_RELATIONSHIPS, { error: "Choose the relationship to the policy holder" }),
    policyValidUntil: dateOnly,
    policyWarningAcknowledged: z.boolean({ error: "Tick or leave the warning" }).default(false),
    idProof: idProofInput,
    sumInsuredPaise: paiseAbove0("Enter the sum insured as whole paise").nullable().default(null),
    coPayPercent: z.int({ error: "Enter the co-pay as a whole percent" }).min(0, "From 0 to 100").max(100, "From 0 to 100").nullable().default(null),
    eligibleBedClass: z.enum(BED_CLASSES, { error: "Choose the bed class" }).nullable().default(null),
    eligibleRoomRentPaise: paiseAbove0("Enter the room rent as whole paise").nullable().default(null),
    consentSignedOn: dateOnly.nullable().default(null),
  })
  .strict()
  .refine((e) => !(e.eligibleBedClass !== null && e.eligibleRoomRentPaise !== null), { error: "Give the eligible bed class or the room rent, not both", path: ["eligibleRoomRentPaise"] });

// ---- Steps 2 to 6 (POST events): one strict body per kind, on `kind`
const stepBase = { version: rowVersion };
const occurredAt = { occurredAt: instant("Enter the date and time the step happened") };
const howSent = z.enum(HOW_SENT, { error: "Choose how it was sent" });
const docs = (required) => {
  const list = z
    .array(z.enum(SENT_DOCUMENT_KINDS, { error: "Choose a document" }), { error: IK_NOTE })
    .max(SENT_DOCUMENT_KINDS.length)
    .refine((d) => new Set(d).size === d.length, "A document is listed twice");
  return required ? list.min(1, "Choose at least one document") : list.default([]);
};
// medicoLegalReleaseId: optional (null). A medico-legal stay with none named: the server uses the newest approved release for the insurer that covers the pack (409 medico_legal_release_required when there is none).
const documentFields = (kind) => ({ documents: docs(DOCUMENTS_REQUIRED_STEPS.includes(kind)), medicoLegalReleaseId: uuid("Choose the release").nullable().default(null) });

const preauthSent = z
  .object({
    kind: z.literal("PREAUTH_SENT"),
    ...stepBase,
    ...occurredAt,
    requestedPaise: paiseAbove0("Enter the requested amount as whole paise from 1"),
    provisionalDiagnosis: text(300, "the provisional diagnosis"),
    diagnosisCode: icd10Code.nullable().default(null),
    plannedTreatment: text(500, "the planned treatment"),
    expectedDays: z.int({ error: "Enter the expected days" }).min(1, "At least 1 day").max(365, "At most 365 days"),
    reference: reference("Enter the payer's reference"),
    howSent,
    ...documentFields("PREAUTH_SENT"),
  })
  .strict();
const queryReceived = z.object({ kind: z.literal("QUERY_RECEIVED"), ...stepBase, ...occurredAt, question: text(1000, "the payer's question"), reference: optionalReference }).strict();
const queryAnswered = z
  .object({ kind: z.literal("QUERY_ANSWERED"), ...stepBase, ...occurredAt, answer: text(1000, "the answer"), howSent: howSent.nullable().default(null), ...documentFields("QUERY_ANSWERED") })
  .strict();
const approved = z.object({ kind: z.literal("APPROVED"), ...stepBase, ...occurredAt, approvedPaise: paiseAbove0("Enter the approved amount as whole paise from 1"), reference: reference("Enter the payer's approval reference") }).strict();
const denied = z.object({ kind: z.literal("DENIED"), ...stepBase, ...occurredAt, reason: text(500, "the reason the payer gave"), reference: optionalReference }).strict();
const enhancementSent = z
  .object({
    kind: z.literal("ENHANCEMENT_SENT"),
    ...stepBase,
    ...occurredAt,
    requestedPaise: paiseAbove0("Enter the new requested total as whole paise from 1"),
    reason: text(500, "why more is needed"),
    reference: optionalReference,
    howSent,
    ...documentFields("ENHANCEMENT_SENT"),
  })
  .strict();
const finalSent = z.object({ kind: z.literal("FINAL_SENT"), ...stepBase, ...occurredAt, reference: optionalReference, howSent, ...documentFields("FINAL_SENT") }).strict();
const finalReceived = z
  .object({
    kind: z.literal("FINAL_RECEIVED"),
    ...stepBase,
    ...occurredAt,
    approvedPaise: paiseAbove0("Enter the approved amount as whole paise from 1"),
    reference: reference("Enter the payer's final approval reference"),
    coPayPaise: paiseFrom0("Enter the co-pay as whole paise").default(0),
    nonPayablePaise: paiseFrom0("Enter the non-payable items as whole paise").default(0),
    note: textOrNull(500, 3).default(null),
  })
  .strict();
const claimSubmitted = z
  .object({ kind: z.literal("CLAIM_SUBMITTED"), ...stepBase, ...occurredAt, claimNumber: reference("Enter the payer's claim number"), howSent, ...documentFields("CLAIM_SUBMITTED") })
  .strict();
/** A payment is dated by the day received (today or up to 7 days back, insurance-rules stepDateProblem); the server stamps the time. */
const paymentReceived = z
  .object({
    kind: z.literal("PAYMENT_RECEIVED"),
    ...stepBase,
    amountPaise: paiseAbove0("Enter the amount received as whole paise from 1"),
    receivedOn: dateOnly,
    paymentReference: reference("Enter the payer's payment reference (such as the UTR)"),
  })
  .strict();
const deduction = z
  .object({
    kind: z.literal("DEDUCTION"),
    ...stepBase,
    ...occurredAt,
    amountPaise: paiseAbove0("Enter the deducted amount as whole paise from 1"),
    reasonCode: z.enum(DEDUCTION_REASONS, { error: "Choose the reason" }),
    note: textOrNull(300, 3).default(null),
  })
  .strict()
  .refine((d) => d.reasonCode !== "OTHER" || d.note !== null, { error: DEDUCTION_OTHER_NEEDS_NOTE, path: ["note"] });
const claimRejected = z.object({ kind: z.literal("CLAIM_REJECTED"), ...stepBase, ...occurredAt, reason: text(500, "the reason the payer gave"), reference: optionalReference }).strict();

export const caseEventRequest = z.discriminatedUnion(
  "kind",
  [preauthSent, queryReceived, queryAnswered, approved, denied, enhancementSent, finalSent, finalReceived, claimSubmitted, paymentReceived, deduction, claimRejected],
  { error: "Choose the step" },
);
export const caseEventKinds = STEP_KINDS;

// ---- Close and the credit from the case
/**
 * POST /billing/insurance/cases/:id/close. writeOff is null to close at outstanding 0; otherwise { amountPaise (the outstanding amount the screen showed),
 * reason } proposes a write-off for the billing head (BI18; amountPaise 0 when the deductions were the whole shortfall, slice 28); the server refuses an amount that is not the outstanding one (claim_not_closable).
 */
export const closeClaimRequest = z
  .object({
    version: rowVersion,
    writeOff: z
      .object({
        amountPaise: paiseFrom0("Enter the amount to write off as whole paise, 0 when only the deductions are left"), // slice 28: 0 closes a claim whose deductions were the whole shortfall
        reason: requiredText(CLOSE_REASON_MAX, CLOSE_REASON_MIN, `Write why, in at least ${CLOSE_REASON_MIN} characters`),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();

/** POST /billing/insurance/cases/:id/payer-credit: Payer will pay from the case. The amount, the reason code and the payer's reference are the server's (from the final approval). */
export const payerCreditFromCaseRequest = z.object({ finalBillId: uuid("Choose the final bill"), note: textOrNull(300, 3).default(null) }).strict();

// ---- Reports and rules
export const monthText = z.string({ error: "Choose a month" }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month as YYYY-MM");
/** GET /billing/insurance/deductions?month=YYYY-MM. */
export const deductionsQuery = z.object({ month: monthText }).strict();
/** PUT /billing/insurance/payer-rules/:priceListId. */
export const payerRuleRequest = z
  .object({
    claimUploadDays: z
      .int({ error: "Enter the days as a whole number" })
      .min(CLAIM_UPLOAD_DAYS_MIN, `At least ${CLAIM_UPLOAD_DAYS_MIN} day`)
      .max(CLAIM_UPLOAD_DAYS_MAX, `At most ${CLAIM_UPLOAD_DAYS_MAX} days`),
    note: textOrNull(300, 3).default(null),
  })
  .strict();

// ---- Answer shapes the screens read (non-strict)
const instantOut = z.iso.datetime({ offset: true });
const dateOut = z.string().refine(isDateOnly);
const paise = z.int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const person = z.object({ staffId: z.string(), fullName: z.string() });
const payerRef = z.object({ id: z.string(), name: z.string(), payerType: z.string() });
const nextStepShape = z.object({ code: z.string(), text: z.string(), kind: z.string().nullable() });

export const caseRow = z.object({
  id: z.string(),
  admissionId: z.string(),
  ipNo: z.string(),
  patient: z.object({ id: z.string(), uhid: z.string(), fullName: z.string() }),
  payer: payerRef,
  status: z.enum(CASE_STATUSES),
  statusText: z.string(),
  nextStep: nextStepShape,
  flags: z.array(z.string()),
  tab: z.enum(CASE_TABS).nullable(),
  waitedDays: z.int().min(0),
  waitedText: z.string(),
  outstandingPaise: paise.nullable(),
  ageingDays: z.int().min(0).nullable(),
  version: z.int(),
});
export const caseListAnswer = z.object({
  now: instantOut,
  today: dateOut,
  counts: z.object({ TO_ACT: z.int(), WAITING: z.int(), CLAIMS: z.int(), OUTSTANDING: z.int() }),
  payers: z.array(z.object({ id: z.string(), name: z.string() })),
  rows: z.array(caseRow),
  nextCursor: z.string().nullable(),
});

export const eligibilityView = z.object({
  payer: payerRef,
  policyNumber: z.string().nullable(),
  memberName: z.string(),
  relationship: z.enum(POLICY_RELATIONSHIPS),
  policyValidUntil: dateOut,
  policyWarningAcknowledged: z.boolean(),
  idProof: z.object({ type: z.enum(ID_PROOF_TYPES), last4: z.string().length(4) }),
  sumInsuredPaise: paise.nullable(),
  coPayPercent: z.int().nullable(),
  eligibleBedClass: z.string().nullable(),
  eligibleRoomRentPaise: paise.nullable(),
  consentSignedOn: dateOut.nullable(),
  recordedAt: instantOut,
  recordedBy: person,
  checks: z.object({ payerMatches: z.boolean(), policyValid: z.boolean(), bedClass: z.enum(["UNKNOWN", "WITHIN", "HIGHER"]), patientMayPayDifference: z.boolean() }),
});
export const caseEventView = z.object({
  id: z.string(),
  kind: z.enum(EVENT_KINDS),
  occurredAt: instantOut,
  recordedAt: instantOut,
  recordedBy: person,
  reference: z.string().nullable(),
  amountPaise: paise.nullable(),
  howSent: z.enum(HOW_SENT).nullable(),
  note: z.string().nullable(),
  documents: z.array(z.string()),
  releaseNumber: z.string().nullable(),
  deductionReason: z.enum(DEDUCTION_REASONS).nullable(),
  receivedOn: dateOut.nullable(),
  details: z.record(z.string(), z.unknown()),
});
export const caseAmounts = z.object({
  requestedPaise: paise.nullable(),
  approvedPaise: paise.nullable(),
  runningBillPaise: paise,
  finalApprovedPaise: paise.nullable(),
  coPayPaise: paise.nullable(),
  nonPayablePaise: paise.nullable(),
  finalBillPaise: paise.nullable(),
  patientPartPaise: paise.nullable(),
  payerPartPaise: paise.nullable(),
  creditPaise: paise.nullable(),
  paymentsPaise: paise,
  deductionsPaise: paise,
  writtenOffPaise: paise,
  outstandingPaise: paise,
});
export const caseView = caseRow.extend({
  admission: z.object({
    admittedAt: instantOut,
    status: z.string(),
    department: z.object({ id: z.string(), name: z.string() }),
    ward: z.object({ id: z.string(), name: z.string() }).nullable(),
    bed: z.object({ id: z.string(), code: z.string() }).nullable(),
    bedClass: z.string().nullable(),
    endedAt: instantOut.nullable(),
    gatePassDate: dateOut.nullable(),
    gatePassAt: instantOut.nullable(),
  }),
  eligibility: eligibilityView.nullable(),
  events: z.array(caseEventView),
  amounts: caseAmounts,
  uploadDays: z.int(),
  uploadDeadline: dateOut.nullable(),
  uploadOverdue: z.boolean(),
  finalBill: z.object({ id: z.string(), number: z.string(), current: z.boolean(), totalPaise: paise, duePaise: paise }).nullable(),
  credit: z.object({ approvalRequestId: z.string(), status: z.string(), amountPaise: paise, payerReference: z.string().nullable() }).nullable(),
  closePending: z.object({ approvalRequestId: z.string(), writeOffPaise: paise, proposedBy: person, proposedAt: instantOut, reason: z.string() }).nullable(),
  medicoLegal: z.boolean(),
  allowedSteps: z.array(z.enum(STEP_KINDS)),
  package: z.object({}).passthrough().nullable(),
  youCan: z.object({ write: z.boolean(), viewPolicy: z.boolean(), close: z.enum(["DIRECT", "PROPOSE"]).nullable(), proposeCredit: z.boolean(), setRules: z.boolean() }),
});
export const caseAnswer = z.object({ case: caseView });

export const insuranceBillBlock = z.object({
  caseId: z.string(),
  status: z.enum(CASE_STATUSES),
  statusText: z.string(),
  payer: payerRef,
  approvedPaise: paise.nullable(),
  finalApprovedPaise: paise.nullable(),
  payerPaysPaise: paise.nullable(),
  patientPaysPaise: paise.nullable(),
  finalApprovalReference: z.string().nullable(),
  flags: z.array(z.string()),
  nextStep: z.object({ code: z.string(), text: z.string() }),
});
export const admissionInsuranceAnswer = z.object({ insurance: insuranceBillBlock.nullable() });

const bucketCell = z.object({ count: z.int().min(0), amountPaise: paise });
const byBucket = z.object(Object.fromEntries(AGEING_BUCKET_CODES.map((c) => [c, bucketCell])));
export const outstandingAnswer = z.object({
  today: dateOut,
  buckets: z.array(z.object({ code: z.enum(AGEING_BUCKET_CODES), label: z.string() })),
  payers: z.array(z.object({ priceListId: z.string(), payerName: z.string(), byBucket, count: z.int().min(0), amountPaise: paise })),
  totals: z.object({ byBucket, count: z.int().min(0), amountPaise: paise }),
  claims: z.array(
    z.object({
      caseId: z.string(),
      ipNo: z.string(),
      patientName: z.string(),
      payerName: z.string(),
      creditPaise: paise,
      outstandingPaise: paise,
      gatePassDate: dateOut,
      ageingDays: z.int().min(0),
      bucket: z.enum(AGEING_BUCKET_CODES),
    }),
  ),
});
export const deductionsAnswer = z.object({
  month: monthText,
  rows: z.array(z.object({ reason: z.enum(DEDUCTION_REASONS), label: z.string(), priceListId: z.string(), payerName: z.string(), count: z.int().min(0), amountPaise: paise })),
  byReason: z.array(z.object({ reason: z.enum(DEDUCTION_REASONS), label: z.string(), count: z.int().min(0), amountPaise: paise })),
  totals: z.object({ count: z.int().min(0), amountPaise: paise }),
});
export const deductionReasonsAnswer = z.object({ reasons: z.array(z.object({ code: z.enum(DEDUCTION_REASONS), label: z.string() })) });
export const payerRule = z.object({
  priceListId: z.string(),
  payerName: z.string(),
  payerType: z.string(),
  claimUploadDays: z.int(),
  isDefault: z.boolean(),
  effectiveFrom: instantOut.nullable(),
  setBy: person.nullable(),
});
export const payerRulesAnswer = z.object({
  defaultUploadDays: z.int(),
  rules: z.array(payerRule.extend({ history: z.array(z.object({ claimUploadDays: z.int(), setBy: person, setAt: instantOut, note: z.string().nullable() })) })),
  youCan: z.object({ set: z.boolean() }),
});
export const payerRuleAnswer = z.object({ rule: payerRule });
export const preauthForm = z.object({
  case: z.object({ id: z.string(), ipNo: z.string() }),
  patient: z.object({ id: z.string(), uhid: z.string(), fullName: z.string() }).passthrough(),
  admission: z.object({}).passthrough(),
  payer: payerRef,
  policyNumber: z.string(),
  memberName: z.string(),
  relationship: z.enum(POLICY_RELATIONSHIPS),
  policyValidUntil: dateOut,
  requestedPaise: paise,
  provisionalDiagnosis: z.string(),
  diagnosisCode: z.string().nullable(),
  plannedTreatment: z.string(),
  expectedDays: z.int(),
  estimate: z.object({ totalPaise: paise }).nullable(),
  printedAt: instantOut,
  printedBy: person,
});
export const preauthFormAnswer = z.object({ form: preauthForm });
