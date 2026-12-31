// Request schemas and answer shapes for planned discharge and the inpatient bill (Phase 2 slice 24, workflows Discharge 1 to 7 and
// Billing 4 and 6), shared by the API and the web app. Every object is strict: an unknown key (a price, an amount to refund, a bill
// number, a status, a recorder, a time of advice, a clearance time, a billed-through date, a signer, ...) is a 422. Amounts, numbers,
// statuses, times of recording and the people who recorded are computed by the server and never typed in; the one amount a person
// types is a settlement receipt (at most the amount due) and the deposit left over is refunded by an amount the server computes.
// Instants (UTC, with an offset) are ISO strings; dates are YYYY-MM-DD hospital dates. Money is integer paise named ...Paise.
// No patient data is ever in a URL: ids are random UUIDs, queries carry ids and enums only, searches are POSTs. Free text collapses
// line breaks into single spaces. Creating POSTs (marked IK) take an Idempotency-Key. Pure rules (readiness reasons and their words,
// the advice clock, the summary sections, clearance items, number formats, the settlement and refund maths) are in
// ../discharge-rules.js, re-exported here.
//
// ROUTES. Clinical routes are under /api/v1/inpatient, billing routes under /api/v1/billing; ids in the path are uuids.
// Reads (GET) of the summary, a bill and a gate pass write an ACCESS row as the chart does (once per session, patient and 15 minutes).
// Scope: inpatient.discharge.advise and .summary.write are a doctor's or head of department's for the admission's department (ipd_doctor_may)
// and the ICU doctor's per ICU unit; .summary.sign is held by doctors and heads but works only for the admission's consultant or the head of the
// admission's department (403 summary_signer_only); .clearance.nursing and inpatient.departure.record are a ward nurse's per unit of the
// patient's current bed; .clearance.pharmacy, billing.* and inpatient.gate_pass.issue are hospital-wide. Anything outside the caller's scope is a 404.
// Every write below needs the admission IN_WARD (409 admission_not_in_ward) unless it says otherwise, and answers 201 (IK) or 200 with the
// part it changed in the same shape the matching GET gives.
//
// Inpatient (permission in brackets)
//   GET  /inpatient/admissions/:id/discharge                              the Discharge tab                                       [inpatient.discharge.read]
//   POST /inpatient/admissions/:id/discharge-advice               (IK)    advise discharge: body adviseDischargeRequest            [inpatient.discharge.advise]
//   POST /inpatient/discharge-advice/:id/change                           change the expected departure: changeExpectedDepartureRequest [inpatient.discharge.advise]
//   POST /inpatient/discharge-advice/:id/withdraw                         withdraw the advice: withdrawAdviceRequest              [inpatient.discharge.advise]
//   POST /inpatient/admissions/:id/discharge-summary              (IK)    start the summary: body summaryDraftRequest (first draft) [inpatient.discharge.summary.write]
//   GET  /inpatient/admissions/:id/discharge-summary/suggestions          the server-listed parts and "Fill from current orders"   [inpatient.discharge.summary.write]
//   PUT  /inpatient/discharge-summary-versions/:id                        save the draft: body summaryDraftRequest with version    [inpatient.discharge.summary.write]
//   POST /inpatient/discharge-summary-versions/:id/sign                   sign a draft: signSummaryRequest                          [inpatient.discharge.summary.sign]
//   POST /inpatient/admissions/:id/discharge-summary/amend        (IK)    start an amendment of the latest signed version: amendSummaryRequest [inpatient.discharge.summary.write]
//   GET  /inpatient/discharge-summary-versions/:id                        one version (drafts and signed ones, newest or old)      [inpatient.discharge.read]
//   GET  /inpatient/discharge-summary-versions/:id/print                  print data of a SIGNED version (409 summary_not_signed)  [inpatient.discharge.read]
//   POST /inpatient/admissions/:id/discharge-clearances/nursing   (IK)    record the nursing clearance: nursingClearanceRequest    [inpatient.discharge.clearance.nursing]
//   POST /inpatient/admissions/:id/discharge-clearances/pharmacy  (IK)    record the pharmacy clearance: emptyRequest              [inpatient.discharge.clearance.pharmacy]
//   POST /inpatient/discharge-clearances/:id/undo                         undo a clearance with a reason: undoClearanceRequest     [the permission that recorded it]
//   POST /inpatient/admissions/:id/gate-pass                      (IK)    issue the gate pass: gatePassRequest                     [inpatient.gate_pass.issue]
//   GET  /inpatient/gate-passes/:id/print                                 print data of a gate pass                                [inpatient.gate_pass.issue or inpatient.discharge.read]
//   POST /inpatient/admissions/:id/departure                              Patient left: departureRequest                           [inpatient.departure.record]
//   GET  /inpatient/discharges?view=&unitId=&departmentId=               the Discharges board: dischargeBoardQuery                 [inpatient.discharge.read]
// Billing
//   POST /billing/ip-accounts/search                                      find an admission's bill account: ipAccountSearchRequest [billing.ip_bill.read]
//   GET  /billing/admissions/:id/bill                                     the inpatient bill account, live from the ledger         [billing.ip_bill.read]
//   POST /billing/admissions/:id/bill/interim                     (IK)    make an interim bill (IN_WARD only): emptyRequest        [billing.ip_bill.make]
//   POST /billing/admissions/:id/bill/final                       (IK)    make the final bill: emptyRequest                        [billing.ip_bill.make]
//   POST /billing/admissions/:id/bill/final/again                 (IK)    make the final bill again: makeFinalBillAgainRequest      [billing.ip_bill.make]
//   GET  /billing/ip-bills/:id                                            one frozen bill snapshot                                  [billing.ip_bill.read]
//   GET  /billing/ip-bills/:id/print                                      print data of a bill: { bill, printedAt: instant, printedBy: Person } [billing.ip_bill.read]
//   POST /billing/admissions/:id/settlement                       (IK)    collect the settlement in the caller's own open session: settlementRequest [billing.settlement.collect]
//   POST /billing/admissions/:id/bill/refund-request              (IK)    request the refund of the credit left over: refundRequestRequest (slice 25: with payeeName and payeeRelation; see stay-ends.js) [billing.refund.propose]
//   POST /billing/admissions/:id/bill/discharge-credit            (IK)    propose a discharge credit: dischargeCreditRequest       [billing.discharge_credit.propose]
//   The refund and the discharge credit are decided, withdrawn and listed through the approvals routes (/api/v1/approvals/:id/approve, /reject,
//   /withdraw; kinds `billing.refund` and `billing.discharge_credit`) and the refunds routes (to pay, pay); an approval needs billing.refund.approve
//   or billing.discharge_credit.approve, recent re-authentication, and never the maker.
//
// Shared shapes. Person: { staffId, fullName }. Patient: { id, uhid, fullName, sex, ageText, ageYears }. Reason: { code, text, count?: number, dates?: [date] }
//   (the words are built by discharge-rules.js: readinessReasonText, summarySignProblems, clearanceBlockText).
//   Advice: { id, version, admissionId, status: ADVICE_STATUSES, adviceAt: instant (server time; the first advice of an unbroken chain, so a changed
//     expected time keeps it; DC12), expectedDepartureAt: instant, note: string | null, advisedBy: Person, withdrawal: { at, by: Person, reason } | null,
//     changes: [{ at, by: Person, previousExpectedDepartureAt: instant, reason: string | null }] (oldest first) }
//   SummaryVersionHead: { id, versionNo (1, 2, ...), status: SUMMARY_VERSION_STATUSES, version (row version, for saving), draftedBy: Person, draftedAt: instant,
//     signedBy: Person | null, signedAt: instant | null, amendmentReason: string | null (null for version 1) }
//   Summary (the sections; header, procedures' OT cases, the offered results and allergies are filled by the server at every read of a DRAFT and frozen into
//     the version when it is signed, so a signed version reads the same later):
//     { header: { patient: Patient, ipNo, admittedAt: instant, department: { id, name }, consultant: Person, ward: { id, name } | null, bed: { id, code } | null,
//         dischargeDate: date (the expected departure's hospital date until the patient left, then the departure's) },
//       diagnoses: { provisional: string | null (the admission request's reason, read-only), finalDiagnoses: [string] },
//       procedures: { otCases: [{ caseId, procedure, date, surgeon: Person }] (closed OT cases of the admission, server listed), bedside: [string] },
//       keyResults: { available: [{ kind: RESULT_KINDS, reportId, test, date, flags: [string] }] (released reports; DRAFT only), included: [{ kind, reportId, test, date, flags }] },
//       course: string | null, condition: CONDITIONS | null, conditionText: string | null,
//       medicines: [DischargeMedicine] (advice printed on the summary, not a prescription; DC5),
//       allergies: { reviewed: boolean, noKnownAllergies: boolean, items: [{ substance, reaction | null, severity | null }] } (read-only, from the patient record),
//       followUp: { date: date | null, department: { id, name } | null, doctor: Person | null, instructions: string | null },
//       advice: { diet: string | null, activity: string | null, warningSigns: string | null } }
//   DischargeMedicine: { medicine, dose, route, frequency, durationDays: number | null, instructions: string | null }
//   Clearance: { id, version, kind: CLEARANCE_KINDS, admissionId, recordedBy: Person, recordedAt, ticks: { linesAndDevicesRemoved, belongingsHandedOver, medicinesSentBack } | null
//     (nursing only), undone: { at, by: Person, reason } | null }
//   Readiness: { finalBill: { ready: boolean, reasons: [Reason] } (check 1), gatePass: { ready: boolean, reasons: [Reason] } (check 2) } (read-only ticks for the clinical team)
//   GatePass: { id, number ("GP-2627-000123"), admissionId, status: GATE_PASS_STATUSES (VALID, VOID when its final bill stopped being current, USED once the patient left),
//     issuedBy: Person, issuedAt, finalBill: { id, number, billedThrough: date }, patient: Patient, ipNo, ward: { id, name } | null, bed: { id, code } | null, usedAt: instant | null }
//   AdmissionEnd: { kind: ADMISSION_END_KINDS (DISCHARGED only in slice 24), endedAt: instant, recordedBy: Person }
//
// GET /inpatient/admissions/:id/discharge ->
//   { admissionId, ipNo, status: INPATIENT_ADMISSION_STATUSES, patient: Patient, department: { id, name }, consultant: Person, bed, ward (as the chart),
//     advice: Advice | null (the live one), adviceHistory: [Advice] (withdrawn and replaced, newest first),
//     clock: { minutes, text, adviceDate, endDate } | null (adviceClock(): advice to now, or to the departure once left; null without a live advice),
//     summary: { latestVersion: SummaryVersionHead | null (the newest version), latestSigned: SummaryVersionHead | null, versions: [SummaryVersionHead] (newest first),
//       draft: Summary | null (the open draft, sections filled), signed: Summary | null (the latest signed version) } | null (no summary yet),
//     clearances: { nursing: Clearance | null, pharmacy: Clearance | null } (the live ones; undone rows come in `clearanceHistory`), clearanceHistory: [Clearance],
//     devicesActive: [{ id, label }] (why the nursing clearance would be refused), returnsPending: number (pharmacy returns waiting for their check),
//     openLabels: number (ward-dispensed medicine still with the patient, DC6),
//     readiness: Readiness, gatePass: GatePass | null (the live one), end: AdmissionEnd | null,
//     youCan: { advise, change, withdraw (no gate pass), writeSummary, signSummary (permission and the consultant or head rule), amend, print (a signed version exists),
//       recordNursingClearance, recordPharmacyClearance, undoNursingClearance, undoPharmacyClearance, issueGatePass: boolean, recordDeparture: boolean (a valid gate pass exists) } }
//   Opening it writes an ACCESS row. No money: the bill state is only the readiness ticks.
// POST discharge-advice -> 201 { advice: Advice }. 409 advice_already_live { adviceId }, 422 validation_failed with errors [{ field: "expectedDepartureAt", message }] (the words of EXPECTED_DEPARTURE_PROBLEM_TEXT: not before now minus
//   EXPECTED_DEPARTURE_PAST_MINUTES minutes, not more than EXPECTED_DEPARTURE_AHEAD_DAYS days ahead; checked on the server clock). The same 422 answers a change of the expected time.
// POST discharge-advice/:id/change -> 200 { advice: Advice } (the same live advice; the old time is kept in `changes`; adviceAt does not move). 409 gate_pass_exists is NOT raised for
//   a change (only a withdrawal); 409 note_version_stale when `version` moved.
// POST discharge-advice/:id/withdraw -> 200 { advice: Advice } status WITHDRAWN. 409 gate_pass_exists while a live gate pass exists. Nothing else is cancelled.
// GET suggestions -> { admissionId, provisionalDiagnosis: string | null, otCases: [...as in Summary.procedures], availableResults: [...as in Summary.keyResults.available],
//     medicineLines: [DischargeMedicine] (the admission's VERIFIED, not stopped medicine orders, pre-filled: the doctor edits, adds or removes),
//     allergies: (as Summary.allergies) }
// POST discharge-summary -> 201 { summary: { head: SummaryVersionHead, sections: Summary } } (version 1, a DRAFT). 409 summary_draft_open when a summary exists already.
// PUT  discharge-summary-versions/:id -> 200 { summary: { head, sections } }. 409 record_signed (a signed version is frozen), 409 note_version_stale.
// POST discharge-summary-versions/:id/sign -> 200 { summary: { head, sections } } (the version is SIGNED and frozen by the database, HIS32). 409 summary_not_signable { reasons: [Reason] }
//   (summarySignProblems: no live advice, no final diagnosis, no course, no condition), 403 summary_signer_only, 409 discharge_not_advised.
// POST discharge-summary/amend -> 201 { summary: { head, sections } } (a new DRAFT version copied from the latest signed one; the older signed versions stay readable; only the latest
//   signed version counts for the gate pass, so a draft amendment leaves the old one in force until the new one is signed). 409 summary_draft_open, 409 note_version_stale
//   (`basedOnVersionNo` is not the latest signed version any more).
// GET discharge-summary-versions/:id -> { summary: { head, sections } } (writes an ACCESS row). GET .../print -> { summary: { head, sections }, printedAt: instant, printedBy: Person,
//   layout: "A4" } (writes an ACCESS row; signed versions only).
// POST discharge-clearances/nursing | pharmacy -> 201 { clearance: Clearance }. 409 clearance_blocked { reasons: [Reason] } (DEVICE_ACTIVE: "Remove the (device) on the Devices tab first";
//   RETURN_PENDING for pharmacy), 409 clearance_exists, 409 discharge_not_advised, 409 gate_pass_exists. POST discharge-clearances/:id/undo -> 200 { clearance: Clearance } (not after the gate pass:
//   409 gate_pass_exists; the row stays on record).
// POST gate-pass -> 201 { gatePass: GatePass }. 409 gate_pass_blocked { reasons: [Reason] } (GATE_PASS_REASON_CODES, all at once). One live gate pass per admission (409 conflict otherwise). GET gate-passes/:id/print
//   -> { gatePass: GatePass, printedAt, printedBy: Person, layout: "A4_HALF" } (writes an ACCESS row; a VOID pass prints nothing: 409 bill_not_current).
// POST departure -> 200 { end: AdmissionEnd, admission: { id, status: "ENDED" }, bed: { id, code, state: "VACANT_DIRTY" }, gatePass: GatePass (USED) }. In one transaction: the bed stay ends, the bed goes to
//   vacant to clean with a housekeeping task, the admission becomes ENDED with one admission_end row (DISCHARGED), the IPD encounter is completed, active medicine orders are stopped with the reason
//   DEPARTURE_STOP_REASON and the diet order ends. 409 gate_pass_mismatch { reason: GATE_PASS_REFUSALS } (not this admission's, void, used or unknown number), 409 admission_not_in_ward.
// GET /inpatient/discharges -> { now: instant, refreshSeconds: DISCHARGE_BOARD_REFRESH_SECONDS, view, units: [{ id, name }] (the units the caller may see; [] when hospital-wide readers need no filter),
//     departments: [{ id, name }], rows: [BoardRow] (advised first by expected departure, then left today by departure time) }
//   BoardRow: { admissionId, ipNo, patient: Patient, ward: { id, name } | null, bed: { id, code } | null, consultant: Person, department: { id, name },
//     adviceAt: instant, expectedDepartureAt: instant, clock: { minutes, text, adviceDate, endDate } (to now, or to the departure for LEFT), left: { at: instant, adviceToDepartureMinutes: number } | null,
//     steps: { SUMMARY_SIGNED: boolean, NURSING_CLEARANCE: boolean, PHARMACY_CLEARANCE: boolean, FINAL_BILL: "NONE" | "CURRENT" | "NOT_CURRENT", SETTLED: boolean (balance zero or more, or an approved
//       credit), GATE_PASS: "NONE" | "VALID" | "VOID" | "USED", LEFT: boolean } (DISCHARGE_STEPS),
//     insurance: { caseId, waitingFinalApproval: boolean (the final bill is current and the case is at FINAL_SENT) } | null (null: no live insurance case),
//     youCan: { openChart: boolean, openDischarge: boolean, openBill: boolean (billing.ip_bill.read), recordDeparture: boolean (a valid gate pass and the nurse's unit) } }
//   Opening it writes ACCESS rows for the patients shown (once per session, patient and 15 minutes). No money: the amounts are on the bill page.
//
// POST /billing/ip-accounts/search -> { entries: [{ admissionId, ipNo, status, patient: { id, uhid, fullName }, ward, bed, department, payerKind: "CASH" | "PANEL", balancePaise,
//     finalBill: { id, number, current: boolean } | null }], nextCursor: string | null }
// GET /billing/admissions/:id/bill -> { account: BillAccount }
//   BillAccount: { admissionId, ipNo, status: INPATIENT_ADMISSION_STATUSES, patient: Patient, department, ward, bed, payer: { kind: "CASH" | "PANEL", priceList: { id, name } },
//     lines: [BillLine] (grouped by the screen on `category`; oldest first), categories: [{ category: IP_BILL_LINE_CATEGORIES, totalPaise }],
//     totals: { chargesPaise, reversalsPaise, creditsPaise (medicine return credits), discountsPaise, netChargesPaise },
//     money: { depositsPaise, settlementsPaise, depositRefundsPaidPaise, depositRefundsRequestedUnpaidPaise, balancePaise (signed; inpatientBalancePaise()), duePaise, creditPaise (settlementPosition()) },
//     receipts: [{ id, number, kind: "DEPOSIT" | "SETTLEMENT", amountPaise, mode, receivedAt, receivedBy: Person }], refunds: [{ id, status, amountPaise, number | null }],
//     exceptions: { unresolved: number } (charges whose amount is unknown; link to the Charge exceptions page),
//     interimBills: [BillHead] (newest first), finalBill: BillHead | null (the live one), finalBillHistory: [BillHead] (superseded),
//     finalBillCurrent: boolean | null (null without a final bill; false: CHARGES_AFTER_BILL_TEXT), readiness: { finalBill: { ready, reasons: [Reason] }, gatePass: { ready, reasons: [Reason] } },
//     dischargeCredit: { approvalRequestId, status: DISCHARGE_CREDIT_STATUSES, amountPaise, reason: DISCHARGE_CREDIT_REASONS, payerReference | null, note | null, proposedBy: Person, decidedBy: Person | null } | null
//       (the one bound to the live final bill), refundRequested: boolean, gatePass: GatePass | null,
//       end: { kind: "LAMA" | "REFERRED" | "DEATH" | "ABSCONDED" } | null (the live end record, recorded or ended; the refund payee is required after a death),
//     youCan: { makeInterim, makeFinal, makeFinalAgain, collectSettlement (caller's own open session today), requestRefund, proposeCredit, issueGatePass, print: boolean } }
//   BillLine: { id, chargeId | null, date: date, category, kind: BILL_LINE_KINDS, description, quantity: number, unitPricePaise | null, amountPaise (signed for reversals: reversal and credit lines are negative) }
//   BillHead: { id, kind: IP_BILL_KINDS, number, status: IP_BILL_STATUSES, madeAt, madeBy: Person, billedThrough: date | null (final only), totalPaise, depositsPaise, settlementsPaise, balancePaise,
//     current: boolean | null (final only: nothing posted after it), supersededBy: { id, number } | null, reason: string | null (make again) }
// Opening the bill account writes an ACCESS row (once per session, patient and 15 minutes), as reading or printing a bill does; the settlement answer re-reads it unlogged.
// GET /billing/ip-bills/:id -> { bill: Bill } = BillHead plus { admissionId, ipNo, patient: Patient, payer: { kind, priceList: { id, name } }, lines: [BillLine], categories, totals, receipts (as of the bill),
//     deposits: [...], packagesText: PACKAGES_NOT_SET_UP_TEXT (interim bills), amountDuePaise, depositToRefundPaise }. A snapshot: never recomputed.
// POST bill/interim -> 201 { bill: Bill } (IB-2627-000123). POST bill/final -> 201 { bill: Bill } (FB-2627-000123, billedThrough = the hospital date it is made). 409 final_bill_blocked { reasons: [Reason] }
//   (FINAL_BILL_REASON_CODES, every reason at once), 409 final_bill_exists { billId } when a live final bill is current (use "again" only when it is not), 409 admission_not_in_ward.
// POST bill/final/again -> 201 { bill: Bill } (the old one becomes SUPERSEDED and its approved credit stops counting); the same readiness check; 409 bill_not_current is NOT raised here: "again" is
//   what a not-current bill needs; 409 conflict when `billId` is not the live final bill any more.
// POST settlement -> 201 { receipt: Receipt (the existing receipt answer, kind "SETTLEMENT", admissionId, finalBill: { id, number }), account: BillAccount }. 409 settlement_not_allowed (no current final bill, nothing due,
//   or the gate pass is issued), 409 settlement_exceeds_due { duePaise }, 409 bill_not_current, 409 no open session (the existing cashier-session problem).
// POST bill/refund-request -> 201 { refunds: [Refund] (one per receipt used, deposit receipts first then settlement receipts, oldest first (slice 25, SE20); newest first as listed; the existing refund answer with kind "DEPOSIT"), approvalRequests: [ApprovalSummary] } (the amount is the credit at the
//   time, computed by the server and split by splitRefundAcrossReceipts()). 409 no_credit_to_refund, 409 bill_not_current.
// POST bill/discharge-credit -> 201 { credit: { approvalRequestId, status: "PENDING", amountPaise (the amount due, computed), reason, payerReference | null, note | null, finalBill: { id, number } }, approvalRequest: ApprovalSummary }.
//   409 nothing_due, 409 discharge_credit_exists { approvalRequestId }, 409 bill_not_current. Decided through /approvals; approving needs a second person with billing.discharge_credit.approve and recent re-authentication.
import { z } from "zod";
import { MAX_CASH_PAISE } from "../billing-limits.js";
import { isDateOnly } from "../dates.js";
import {
  ADVICE_NOTE_MAX,
  ADVICE_REASON_MAX,
  ADVICE_REASON_MIN,
  BILL_REASON_MAX,
  BILL_REASON_MIN,
  CLEARANCE_UNDO_REASON_MAX,
  CLEARANCE_UNDO_REASON_MIN,
  CONDITIONS,
  DISCHARGE_BOARD_VIEWS,
  DISCHARGE_CREDIT_NOTE_MAX,
  DISCHARGE_CREDIT_NOTE_MIN,
  DISCHARGE_CREDIT_REASONS,
  GATE_PASS_NUMBER_PATTERN,
  PAYER_REFERENCE_MAX,
  SUMMARY_LIMITS,
} from "../discharge-rules.js";
import { REFUND_PAYEE_NAME_MAX, REFUND_PAYEE_RELATION_MAX } from "../stay-end-rules.js";
import { PAYMENT_MODES, paymentReference } from "./billing.js";
import { hold, listCursor, noteText, orNull, requiredText, rowVersion, searchText, textOrNull, uuid } from "./common.js";

export * from "../discharge-rules.js";
export { admissionIdParams } from "./inpatient.js";
export { emptyRequest } from "./common.js";

// ---- Ids in the path
export const adviceIdParams = z.object({ id: uuid("Not a valid advice id") }).strict();
export const summaryVersionIdParams = z.object({ id: uuid("Not a valid summary id") }).strict();
export const clearanceIdParams = z.object({ id: uuid("Not a valid clearance id") }).strict();
export const gatePassIdParams = z.object({ id: uuid("Not a valid gate pass id") }).strict();
export const ipBillIdParams = z.object({ id: uuid("Not a valid bill id") }).strict();

const instant = (message) => z.iso.datetime({ offset: true, error: message });
const dateOnly = (message) => z.string({ error: message }).refine(isDateOnly, message);
const emptyBody = z.object({}).strict();

/** Where a reason list travels: the `reasons` extension of final_bill_blocked, gate_pass_blocked, summary_not_signable and clearance_blocked. */
export const readinessReasonShape = z
  .object({ code: z.string().regex(/^[A-Z_]+$/), text: z.string().min(1), count: z.int().min(0).optional(), dates: z.array(z.string().refine(isDateOnly)).optional() })
  .strict();

// ---- Advice (D2)
/** POST /inpatient/admissions/:id/discharge-advice. The server stamps the advice time; the expected departure is checked on the server's clock (expectedDepartureProblem). */
export const adviseDischargeRequest = z
  .object({
    expectedDepartureAt: instant("Enter the expected departure date and time"),
    note: noteText(ADVICE_NOTE_MAX).default(null),
  })
  .strict();
/** POST /inpatient/discharge-advice/:id/change: `version` is the advice row version the change is based on. */
export const changeExpectedDepartureRequest = z
  .object({
    version: rowVersion,
    expectedDepartureAt: instant("Enter the expected departure date and time"),
    reason: noteText(ADVICE_NOTE_MAX).default(null),
  })
  .strict();
/** POST /inpatient/discharge-advice/:id/withdraw: at least 10 characters. */
export const withdrawAdviceRequest = z
  .object({
    version: rowVersion,
    reason: requiredText(ADVICE_REASON_MAX, ADVICE_REASON_MIN, `Say why the patient is not fit to leave (at least ${ADVICE_REASON_MIN} characters)`),
  })
  .strict();

// ---- Summary (D3). Only the typed parts are sent; the header, OT cases, offered results and allergies are the server's.
const L = SUMMARY_LIMITS;
const line = (max, message) => requiredText(max, 2, message);
const medicineLine = z
  .object({
    medicine: requiredText(L.medicineNameMax, 2, "Enter the medicine"),
    dose: requiredText(L.doseMax, 1, "Enter the dose"),
    route: requiredText(L.routeMax, 1, "Enter the route"),
    frequency: requiredText(L.frequencyMax, 1, "Enter how often"),
    durationDays: z
      .int({ error: "Enter the days as a whole number" })
      .min(1, "Enter at least 1 day")
      .max(L.durationDaysMax, `Enter at most ${L.durationDaysMax} days`)
      .nullable()
      .default(null),
    instructions: textOrNull(L.medicineInstructionsMax).default(null),
  })
  .strict();
export const RESULT_KINDS = Object.freeze(["LAB", "RADIOLOGY"]);
const includedResult = z.object({ kind: z.enum(RESULT_KINDS, { error: "Choose lab or imaging" }), reportId: uuid("Choose a report") }).strict();

/** The typed sections of a draft. Absent means empty (null or []); a save replaces the whole draft. The follow-up date being after today is checked with followUpDateProblem on the server's date. */
export const summaryDraftSections = z
  .object({
    finalDiagnoses: z.array(line(L.diagnosisChars, "Enter the diagnosis"), { error: "Enter the diagnoses" }).max(L.finalDiagnoses, `At most ${L.finalDiagnoses} diagnoses`).default([]),
    bedsideProcedures: z.array(line(L.procedureChars, "Enter the procedure"), { error: "Enter the procedures" }).max(L.bedsideProcedures, `At most ${L.bedsideProcedures} lines`).default([]),
    includedResults: z.array(includedResult, { error: "Choose the results" }).max(L.keyResults, `At most ${L.keyResults} results`).default([]),
    course: textOrNull(L.courseMax, 3).default(null),
    condition: z.enum(CONDITIONS, { error: "Choose Improved, Stable, Unchanged or Deteriorated" }).nullable().default(null),
    conditionText: textOrNull(L.conditionTextMax).default(null),
    medicines: z.array(medicineLine, { error: "Enter the medicines" }).max(L.medicineLines, `At most ${L.medicineLines} medicines`).default([]),
    followUpDate: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), dateOnly("Enter the follow-up date as YYYY-MM-DD").nullable()).default(null),
    followUpDepartmentId: orNull(uuid("Choose a department")).default(null),
    followUpDoctorId: orNull(uuid("Choose a doctor")).default(null),
    followUpInstructions: textOrNull(L.followUpInstructionsMax).default(null),
    adviceDiet: textOrNull(L.adviceMax).default(null),
    adviceActivity: textOrNull(L.adviceMax).default(null),
    adviceWarningSigns: textOrNull(L.adviceMax).default(null),
  })
  .strict()
  .refine((s) => new Set(s.includedResults.map((r) => `${r.kind}:${r.reportId}`)).size === s.includedResults.length, { error: "A result is ticked twice", path: ["includedResults"] });

/** POST /inpatient/admissions/:id/discharge-summary (the first draft; all sections may still be empty). */
export const summaryDraftRequest = z.object({ sections: summaryDraftSections }).strict();
/** PUT /inpatient/discharge-summary-versions/:id: `version` is the version row's `version`. */
export const saveSummaryDraftRequest = z.object({ version: rowVersion, sections: summaryDraftSections }).strict();
/** POST /inpatient/discharge-summary-versions/:id/sign. */
export const signSummaryRequest = z.object({ version: rowVersion }).strict();
/** POST /inpatient/admissions/:id/discharge-summary/amend: `basedOnVersionNo` is the latest signed version number the amendment starts from; the reason is at least 10 characters. */
export const amendSummaryRequest = z
  .object({
    basedOnVersionNo: z.int({ error: "Reload the summary: its version is missing" }).min(1, "Reload the summary: its version is missing").max(1000, "Reload the summary: its version is missing"),
    reason: requiredText(L.amendReasonMax, L.amendReasonMin, `Say why the summary is amended (at least ${L.amendReasonMin} characters)`),
  })
  .strict();

// ---- Clearances (D4)
const tick = (message) => z.literal(true, { error: message });
/** POST .../discharge-clearances/nursing: every tick must be true to record the clearance. */
export const nursingClearanceRequest = z
  .object({
    linesAndDevicesRemoved: tick("Tick that lines and devices are removed"),
    belongingsHandedOver: tick("Tick that belongings are handed over"),
    medicinesSentBack: tick("Tick that medicines are sent back to the pharmacy"),
  })
  .strict();
/** POST .../discharge-clearances/pharmacy: no fields. */
export const pharmacyClearanceRequest = emptyBody;
/** POST /inpatient/discharge-clearances/:id/undo. */
export const undoClearanceRequest = z
  .object({
    version: rowVersion,
    reason: requiredText(CLEARANCE_UNDO_REASON_MAX, CLEARANCE_UNDO_REASON_MIN, `Say why (at least ${CLEARANCE_UNDO_REASON_MIN} characters)`),
  })
  .strict();

// ---- Bills (D5, D6)
/** POST /billing/admissions/:id/bill/interim and /bill/final: no fields (the server reads the ledger and the clock). */
export const makeInterimBillRequest = emptyBody;
export const makeFinalBillRequest = emptyBody;
/** POST /billing/admissions/:id/bill/final/again: `billId` is the live final bill being replaced. */
export const makeFinalBillAgainRequest = z
  .object({
    billId: uuid("Choose the final bill"),
    reason: requiredText(BILL_REASON_MAX, BILL_REASON_MIN, `Say why (at least ${BILL_REASON_MIN} characters)`),
  })
  .strict();
/** POST /billing/ip-accounts/search: `text` is an IP number, a UHID or a name; `status` narrows by the stay. */
export const IP_ACCOUNT_STATUS_FILTERS = Object.freeze(["IN_WARD", "ENDED", "ALL"]);
export const ipAccountSearchRequest = z
  .object({
    text: searchText.optional(),
    status: z.enum(IP_ACCOUNT_STATUS_FILTERS, { error: "Choose in ward, ended or all" }).default("IN_WARD"),
    /** Slice 28: only admissions with an interim bill made today (the "Interim bills made today" filter). */
    interimToday: z.boolean({ error: "Choose yes or no" }).optional(),
    cursor: listCursor.optional(),
  })
  .strict();

// ---- Settlement, refund and discharge credit (D7)
const SETTLEMENT_AMOUNT = "Enter the amount as a whole number of paise from 1";
/** POST /billing/admissions/:id/settlement: bound to the current final bill; the amount is at most the amount due (checked by the server). */
export const settlementRequest = z
  .object({
    finalBillId: uuid("Choose the final bill"),
    amountPaise: z.int(SETTLEMENT_AMOUNT).min(1, SETTLEMENT_AMOUNT).max(MAX_CASH_PAISE, "Enter a smaller amount"),
    mode: z.enum(PAYMENT_MODES, { error: "Choose Cash, Card or UPI" }),
    reference: orNull(paymentReference).default(null),
  })
  .strict()
  .refine((p) => p.mode === "CASH" || p.reference !== null, { error: "Enter the reference number", path: ["reference"] })
  .refine((p) => p.mode !== "CASH" || p.reference === null, { error: "A cash settlement has no reference number", path: ["reference"] });
/** POST /billing/admissions/:id/bill/refund-request: the amount is never typed (slice 25: the credit is split across the deposit receipts, then the settlement receipts, oldest first). */
export const refundRequestRequest = z
  .object({
    finalBillId: uuid("Choose the final bill"),
    note: noteText(ADVICE_NOTE_MAX).default(null),
    // Slice 25: who the refund is paid to (after a death a named relative, 422 refund_payee_required, checked by the server with refundPayeeRequired); both or neither.
    payeeName: textOrNull(REFUND_PAYEE_NAME_MAX, 2).default(null),
    payeeRelation: textOrNull(REFUND_PAYEE_RELATION_MAX, 2).default(null),
  })
  .strict()
  .refine((r) => (r.payeeName === null) === (r.payeeRelation === null), { error: "Enter both the payee's name and the relation, or neither", path: ["payeeName"] });
/**
 * POST /billing/admissions/:id/bill/discharge-credit: the amount is the amount due, computed and bound to `finalBillId`. Payer will pay needs the payer's
 * approval reference; Dues accepted needs a note of at least 20 characters and no reference.
 */
export const dischargeCreditRequest = z
  .object({
    finalBillId: uuid("Choose the final bill"),
    reason: z.enum(DISCHARGE_CREDIT_REASONS, { error: "Choose Payer will pay or Dues accepted" }),
    payerReference: orNull(requiredText(PAYER_REFERENCE_MAX, 1, "Enter the payer's approval reference")).default(null),
    note: textOrNull(DISCHARGE_CREDIT_NOTE_MAX, DISCHARGE_CREDIT_NOTE_MIN).default(null),
  })
  .strict()
  .refine((c) => c.reason !== "PAYER_WILL_PAY" || c.payerReference !== null, { error: "Enter the payer's approval reference", path: ["payerReference"] })
  .refine((c) => c.reason !== "DUES_ACCEPTED" || c.note !== null, { error: `Write a note of at least ${DISCHARGE_CREDIT_NOTE_MIN} characters`, path: ["note"] })
  .refine((c) => c.reason !== "DUES_ACCEPTED" || c.payerReference === null, { error: "Dues accepted has no payer reference", path: ["payerReference"] });

// ---- Gate pass and departure (D8, D9)
/** POST /inpatient/admissions/:id/gate-pass: bound to the current final bill the cashier saw. */
export const gatePassRequest = z.object({ finalBillId: uuid("Choose the final bill") }).strict();
/** POST /inpatient/admissions/:id/departure: the number as scanned or typed (spaces trimmed, upper case): GP-2627-000123. */
export const departureRequest = z
  .object({
    gatePassNumber: z
      .string({ error: "Scan or type the gate pass number" })
      .overwrite((s) => s.trim().toUpperCase())
      .refine((s) => GATE_PASS_NUMBER_PATTERN.test(s), hold("Enter the gate pass number as printed, like GP-2627-000123")),
  })
  .strict();

// ---- The Discharges board (D11)
/** GET /inpatient/discharges?view=&unitId=&departmentId= : enums and ids only. */
export const dischargeBoardQuery = z
  .object({
    view: z.enum(DISCHARGE_BOARD_VIEWS, { error: "Choose advised, left today or all" }).default("ADVISED"),
    unitId: uuid("Not a valid unit id").optional(),
    departmentId: uuid("Not a valid department id").optional(),
  })
  .strict();
