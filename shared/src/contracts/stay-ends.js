// Request schemas and answer shapes for the other ways a stay ends (Phase 2 slice 25, docs/decisions/0029-stay-ends.md: workflows "Other ways a stay ends"):
// LAMA, referral out, absconding and death, the death steps (certificate, relatives informed, body left the ward, body handover,
// registrar report, a death recorded in error), the Stay ends page, the Dues page and the refund payee. Shared by the API and the web app.
// Every request object is strict: an unknown key (a price, a balance, a dues status, a recorder, a status, an age, the underlying cause,
// a medico-legal flag taken from the emergency case, a stop reason, a time of recording, ...) is a 422. The server computes the balance and
// dues status, the stored age, the underlying cause, the due dates, the statuses and who recorded; nothing money is ever typed.
// Instants (UTC, with an offset) are ISO strings; dates are YYYY-MM-DD hospital dates. Money is integer paise named ...Paise.
// No patient data is ever in a URL: ids are random UUIDs, queries carry ids and enums only. Free text collapses line breaks.
// Creating POSTs (marked IK) take an Idempotency-Key. Pure rules (kinds, statuses and words, reasons, due dates, the 72-hour window,
// the age rule, the clock check, steps) are in ../stay-end-rules.js, re-exported here. Reviews are in ./reviews.js.
//
// ROUTES. All under /api/v1; ids in the path are uuids. `:id` of /inpatient/admissions is an admission id, of /inpatient/end-records an end record id.
// A record or admission outside the caller's scope is a 404 (doctor: department; ICU doctor: ICU unit; ward nurse: unit of the patient's current
// or last bed; hospital-wide readers see all). Writes need the admission IN_WARD (409 admission_not_in_ward) unless the line says otherwise, and
// the record in the state the step needs (409 end_record_state_changed, also when `version` moved). Every write answers 201 (IK) or 200 with
// the whole record in the shape GET /inpatient/end-records/:id gives, as { endRecord: EndRecordView }, unless the line says otherwise.
// A clinical time outside the allowed range is 422 stay_end_time_invalid { reason: STAY_END_TIME_PROBLEMS } (clinicalTimeProblem).
// Reads of an end record, a print and the Stay ends page write ACCESS rows (once per session, patient and 15 minutes).
//
// Inpatient (permission in brackets)
//   GET  /inpatient/admissions/:id/end-record                               the record of how the stay ended (or null) with the buttons the caller may use: { endRecord: EndRecordView | null, youCan: RecordYouCan }
//                                                                           [inpatient.discharge.read or inpatient.stay_end.read]
//   GET  /inpatient/end-records/:id                                         one end record: { endRecord: EndRecordView }                    [inpatient.discharge.read or inpatient.stay_end.read]
//   POST /inpatient/admissions/:id/lama                           (IK)      record LAMA: recordLamaRequest                                   [inpatient.lama.record]
//   POST /inpatient/admissions/:id/referral-out                   (IK)      refer out: recordReferralRequest                                 [inpatient.referral_out.record]
//   POST /inpatient/admissions/:id/absconding                     (IK)      record absconding: recordAbscondingRequest                       [inpatient.abscond.record]
//   POST /inpatient/admissions/:id/death                          (IK)      record death: recordDeathRequest                                 [inpatient.death.record]
//   POST /inpatient/end-records/:id/withdraw                                withdraw a LAMA or a referral before the departure: withdrawEndRequest [inpatient.lama.record or inpatient.referral_out.record, by the record's kind]
//   POST /inpatient/end-records/:id/departure                               Patient left after a LAMA or a referral (no gate pass): endDepartureRequest. 200 { end, admission, bed, endRecord } [inpatient.departure.record]
//   POST /inpatient/end-records/:id/ms-acknowledge                          the medical superintendent acknowledges an absconding: acknowledgeAbscondingRequest [inpatient.abscond.acknowledge]
//   POST /inpatient/end-records/:id/certificate/sign              (IK)      sign the death certificate (version 1, from the recorded cause): signCertificateRequest [inpatient.death.certify]
//   POST /inpatient/end-records/:id/certificate/amend             (IK)      amend a signed certificate as a new signed version: amendCertificateRequest [inpatient.death.certify]
//   GET  /inpatient/end-records/:id/certificate/print                       print data of the latest signed certificate (409 certificate_not_signed): { endRecord, certificate: CertificateVersion, printedAt, printedBy: Person, layout: "A4" } [inpatient.death.certify or inpatient.stay_end.read]
//   GET  /inpatient/end-records/:id/lama-form/print                         print data of the LAMA form: { endRecord, printedAt, printedBy: Person, layout: "A4" } [inpatient.lama.record or inpatient.stay_end.read]
//   GET  /inpatient/end-records/:id/referral-letter/print                   print data of the referral letter: { endRecord, summary: { head, sections } | null (the latest signed referral summary, as in discharge.js), printedAt, printedBy: Person, layout: "A4" } [inpatient.referral_out.record or inpatient.stay_end.read]
//   POST /inpatient/end-records/:id/relatives-informed            (IK)      relatives informed, or no relative known: relativesInformedRequest [inpatient.body.release or inpatient.death.record]
//   POST /inpatient/end-records/:id/body-left                     (IK)      the body left the ward: bodyLeftRequest. Ends the stay. The admission is NOT IN_WARD afterwards, so the answer is { endRecord, end, admission, bed } [inpatient.body.release]
//   POST /inpatient/end-records/:id/body-handover                 (IK)      the body handed over, from the mortuary or later: bodyHandoverRequest. Allowed after the body left the ward (the stay is ENDED) [inpatient.body.release]
//   POST /inpatient/end-records/:id/registrar-report              (IK)      the registrar report: registrarReportRequest. Allowed on an ENDED or RECORDED death [inpatient.death.registrar]
//   POST /inpatient/end-records/:id/death-void                    (IK)      propose that a death was recorded in error: deathVoidProposalRequest. 201 { approvalRequest: ApprovalSummary } (kind `inpatient.death_void`; decided through /api/v1/approvals) [inpatient.death.void.propose]
//   GET  /inpatient/stay-end-staff                                          serving staff for the witness and counselled-by fields: { staff: [{ staffId, fullName }] } (at most 500, by name; with `?q=` of 2 or more characters, the staff whose name starts with it, at most 50) [inpatient.lama.record or inpatient.body.release or inpatient.abscond.record]
//   GET  /inpatient/stay-ends?view=&kind=&unitId=&departmentId=             the Stay ends page: stayEndsQuery -> StayEndsAnswer                [inpatient.stay_end.read]
//   The discharge summary of an end (title "LAMA summary", "Referral summary", "Death summary") is the slice 24 summary on its own routes (discharge.js);
//   the title comes from SUMMARY_TITLE_BY_END[endKind]. The death void is decided at /approvals/:id/approve and /reject (needs inpatient.death.void.approve, recent
//   re-authentication, never the maker).
//   Medicine returns after an end use the existing pharmacy-return routes (slice 20); the server allows them for RETURN_WINDOW_HOURS (returnWindowOpen).
//   Departures of a LAMA or a referral use the route above, not POST /inpatient/admissions/:id/departure (which still needs a gate pass).
// Discharges board (slice 24, GET /inpatient/discharges) additions, read from each BoardRow: `endKind: "DISCHARGED" | "LAMA" | "REFERRED"` (DISCHARGED unless a LAMA or a referral
//   is recorded and not yet left), `endRecordId: uuid | null`, and in `youCan` `recordLeft: boolean` (a LAMA or referral recorded, the caller a nurse of the unit: calls
//   POST /inpatient/end-records/:id/departure). For a LAMA or referral row `steps` keeps its keys; `steps.SUMMARY_SIGNED` is the summary of the end.
// Billing
//   GET  /billing/dues?endKind=&state=&cursor=                              the Dues page: duesQuery -> DuesAnswer                            [billing.dues.read]
//   POST /billing/admissions/:id/bill/refund-request              (IK)      slice 24's request, now with the payee: refundRequestRequest in discharge.js gains payeeName and payeeRelation (both or neither;
//                                                                           422 refund_payee_required after a death). The credit is split across the deposit and then the settlement receipts, oldest first (SE20):
//                                                                           the answer's refunds[] has one entry per receipt used, each carrying receiptId and receiptKind: "DEPOSIT" | "SETTLEMENT"; `kind` stays "DEPOSIT". Refund answers
//                                                                           also carry payee: { name, relation } | null. [billing.refund.propose]
//   Settlement, refund and discharge credit work on an ENDED admission of these kinds, which has no gate pass (slice 24 routes, unchanged paths).
// Patients: every patient answer a banner or a search result reads gains `deceased: DeceasedMark | null` (deceasedMark below). New visits, appointments, admission requests and emergency
//   registrations of a deceased patient are 409 patient_deceased.
//
// Shared shapes. Person: { staffId, fullName }. Patient: { id, uhid, fullName, sex, ageText, ageYears } (as discharge.js).
//   Step: { code: END_STEPS values, label, done: boolean, at: instant | null, by: Person | null, dueDate: date | null, overdue: boolean } (dueDate and overdue only for REGISTRAR_REPORTED, else null and false)
//   Dues: { status: DUES_STATUSES, balancePaise: signed whole paise (the admission's balance when recorded; negative means dues) }
//   EndRecordView: { id, version, admissionId, ipNo, kind: END_RECORD_KINDS, status: END_RECORD_STATUSES, patient: Patient, department: { id, name }, ward: { id, name } | null, bed: { id, code } | null,
//       recordedBy: Person, recordedAt: instant (server time), eventAt: instant (the clinical time: death, form signed, noticed), endedAt: instant | null,
//       dues: Dues, withdrawal: { at, by: Person, reason } | null, voided: { at, by: Person, reason, approvalRequestId } | null,
//       lama: LamaDetail | null, referral: ReferralDetail | null, abscond: AbscondDetail | null, death: DeathDetail | null (only the one of its kind),
//       steps: [Step] (END_STEPS order), openSteps: [END_STEPS codes], reviewId: uuid | null (the review case; the id only), youCan: RecordYouCan }
//   RecordYouCan: { recordLama, referOut, recordDeath, recordAbsconding (only on GET .../end-record when no live record exists), withdraw, patientLeft, acknowledge, signCertificate,
//       amendCertificate, recordRelativesInformed, recordBodyLeft, recordBodyHandover, recordRegistrarReport, proposeVoid, printLamaForm, printReferralLetter, printCertificate,
//       printDeathSummary (a signed summary exists): boolean }  (every button follows these flags; false when the permission, the scope or the state is missing)
//   LamaDetail: { counsellingDone: true, counselledBy: Person, risksExplained, reasonCategory: LAMA_REASONS, reasonText, formSignedBy: LAMA_SIGNERS, patientUnableToSign: boolean,
//       signerName: string | null, signerRelation: string | null, patientAgeYears: number (stored at the event), witness: Person, formSignedAt: instant, paperFormNo: string | null }
//   ReferralDetail: { reasonCategory: REFERRAL_REASONS, reasonText, receivingHospital, acceptedBy: { name, department, phone: string | null }, acceptanceConfirmed: boolean, acceptanceConfirmedAt: instant | null,
//       summarySentVia: SUMMARY_SENT_VIA, transport: REFERRAL_TRANSPORTS, escort: REFERRAL_ESCORTS, condition: REFERRAL_CONDITIONS, summarySigned: boolean }
//   AbscondDetail: { noticedAt, lastSeenAt, searchDone, msInformedAt, relatives: { informed: boolean, name, relation, at } | null, securityInformed: boolean,
//       police: { informed: true, station, reference } | { informed: false, reason }, acknowledgement: { at: instant, by: Person, note: string | null } | null }
//   CauseOfDeath: { immediate: CauseLine, antecedentB: CauseLine | null, antecedentC: CauseLine | null, underlying: { line: "A" | "B" | "C", text } (server-derived), otherConditions: string | null, mannerOfDeath: MANNERS_OF_DEATH }
//   CauseLine: { text, interval: string | null }
//   CertificateVersion: { id, versionNo (1, 2, ...), signedBy: Person, signedAt, amendmentReason: string | null (null for version 1), cause: CauseOfDeath }
//   DeathDetail: { timeOfDeath: instant, resuscitationAttempted: boolean, resuscitationNote: string | null, cause: CauseOfDeath, medicoLegal: boolean, medicoLegalAuto: boolean (set from the emergency case), medicoLegalNote: string | null,
//       certificate: { latestVersionNo: number | null, versions: [CertificateVersion] (newest first) },
//       relativesInformed: { noRelativeKnown: boolean, name: string | null, relation: string | null, phone: string | null, informedAt: instant | null, note: string | null, informedBy: Person, recordedAt } | null,
//       bodyLeft: { at: instant, destination: BODY_DESTINATIONS, by: Person } | null, handover: BodyHandover | null,
//       registrar: { reportedOn: date, reference, certificateCopySent: boolean, recordedBy: Person, recordedAt } | null, registrarDueDate: date, registrarState: REGISTRAR_STATES,
//       summaryVersionId: uuid | null (the signed death summary), summarySigned: boolean, voidProposal: { approvalRequestId, status } | null }
//   BodyHandover: { handedTo: HANDOVER_TO, handedAt, handedBy: Person, witness: Person,
//       relatives: { name, relation, idProofType: ID_PROOF_TYPES, idProofLast4, phone } | null, police: { officerName, rank, badgeNo, station, reference } | null }
//   DeceasedMark: { at: instant, date: date (the hospital date of the death), source: "INPATIENT_DEATH" | "ED_DEATH" }
//   StayEndsAnswer: { now: instant, refreshSeconds: STAY_END_REFRESH_SECONDS, view, units: [{ id, name }], departments: [{ id, name }], rows: [StayEndRow] (newest event first) }
//   StayEndRow: { endRecordId, admissionId, ipNo, kind, status, patient: Patient, department, ward, bed, eventAt, recordedAt, endedAt, medicoLegal: boolean (deaths), steps: [Step], openSteps: [code],
//       acknowledged: boolean | null (absconding only), registrarDueDate: date | null, registrarState: REGISTRAR_STATES | null, youCan: { openChart: boolean, openRecord: boolean, acknowledge: boolean } }
//   DuesAnswer: { now: instant, rows: [DuesRow] (longest since the end first), nextCursor: string | null }
//   DuesRow: { admissionId, ipNo, patient: { id, uhid, fullName }, endKind: ADMISSION_END_KINDS, endedAt: instant, daysSinceEnd: number, state: DUES_STATES, payerKind: "CASH" | "PANEL",
//       finalBill: { id, number, current: boolean } | null, amountDuePaise: whole paise | null (null while the final bill is not made), credit: { status: DISCHARGE_CREDIT_STATUSES } | null, youCan: { openBill: boolean } }
//   (the link to the inpatient bill is built from admissionId: GET /billing/admissions/:id/bill)
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import { ADMISSION_END_KINDS } from "../discharge-rules.js";
import {
  BODY_DESTINATIONS,
  CAUSE_LINES,
  DUES_FILTERS,
  DUES_STATES,
  DUES_STATUSES,
  END_RECORD_KINDS,
  END_RECORD_STATUSES,
  END_STEPS,
  HANDOVER_TO,
  ID_LAST4_PATTERN,
  ID_PROOF_TYPES,
  LAMA_REASONS,
  LAMA_SIGNERS,
  MANNERS_OF_DEATH,
  PHONE_PATTERN,
  REFERRAL_CONDITIONS,
  REFERRAL_ESCORTS,
  REFERRAL_REASONS,
  REFERRAL_TRANSPORTS,
  REGISTRAR_STATES,
  STAY_END_LIMITS,
  STAY_END_VIEWS,
  SUMMARY_SENT_VIA,
} from "../stay-end-rules.js";
import { hold, listCursor, orNull, requiredText, rowVersion, textOrNull, uuid } from "./common.js";

export * from "../stay-end-rules.js";
export { admissionIdParams } from "./inpatient.js";
export { emptyRequest, staffNameQuery } from "./common.js";

const L = STAY_END_LIMITS;

// ---- Ids in the path
export const endRecordIdParams = z.object({ id: uuid("Not a valid record id") }).strict();

const instant = (message) => z.iso.datetime({ offset: true, error: message });
const dateOnly = (message) => z.string({ error: message }).refine(isDateOnly, message);
const flag = (message) => z.boolean({ error: message });
const tick = (message) => z.literal(true, { error: message });
const phone = (message = "Enter the phone number") => z.string({ error: message }).overwrite((s) => s.trim()).refine((s) => PHONE_PATTERN.test(s), hold(message));
const phoneOrNull = orNull(phone());
const name = (max, message) => requiredText(max, 2, message);
const issue = (path, error) => ({ error, path: [path] });

// ---- E3 LAMA
/**
 * POST /inpatient/admissions/:id/lama. The patient's age (stored), the dues and the recorder are the server's. `counselledById` defaults to the recorder.
 * A relative signs (name and relation) when `formSignedBy` is RELATIVE; the patient signs only when not under 18 (checked on the date of birth at `formSignedAt`:
 * 422 lama_relative_required { reason }) and `patientUnableToSign` is false. The witness must not be the recorder (422 witness_same_as_recorder).
 */
export const recordLamaRequest = z
  .object({
    counsellingDone: tick("Tick that the patient or relatives were counselled"),
    counselledById: orNull(uuid("Choose who counselled")).default(null),
    risksExplained: requiredText(L.risksMax, L.risksMin, `Write the risks explained (at least ${L.risksMin} characters)`),
    reasonCategory: z.enum(LAMA_REASONS, { error: "Choose the reason" }),
    reasonText: requiredText(L.reasonTextMax, 3, "Write the reason"),
    formSignedBy: z.enum(LAMA_SIGNERS, { error: "Choose who signed the form" }),
    patientUnableToSign: flag("Say whether the patient is unable to sign").default(false),
    signerName: textOrNull(L.personNameMax, 2).default(null),
    signerRelation: textOrNull(L.relationMax, 2).default(null),
    witnessStaffId: uuid("Choose the witness"),
    formSignedAt: instant("Enter when the form was signed"),
    paperFormNo: textOrNull(L.paperFormNoMax).default(null),
  })
  .strict()
  .refine((r) => r.formSignedBy !== "RELATIVE" || (r.signerName !== null && r.signerRelation !== null), issue("signerName", "Enter the relative's name and relation"))
  .refine((r) => r.formSignedBy !== "PATIENT" || (r.signerName === null && r.signerRelation === null), issue("signerName", "The patient signed: leave the relative's name and relation empty"))
  .refine((r) => r.formSignedBy !== "PATIENT" || r.patientUnableToSign === false, issue("formSignedBy", "A patient who cannot sign is represented by a relative"));

// ---- E4 Referral out
/** POST /inpatient/admissions/:id/referral-out. `acceptanceConfirmedAt` goes with `acceptanceConfirmed: true`. */
export const recordReferralRequest = z
  .object({
    reasonCategory: z.enum(REFERRAL_REASONS, { error: "Choose the reason" }),
    reasonText: requiredText(L.reasonTextMax, 3, "Write the reason"),
    receivingHospital: name(L.hospitalNameMax, "Enter the receiving hospital"),
    acceptedByName: name(L.personNameMax, "Enter who accepted the patient"),
    acceptedByDepartment: name(L.departmentMax, "Enter the accepting department"),
    acceptedByPhone: phoneOrNull.default(null),
    acceptanceConfirmed: flag("Say whether the acceptance is confirmed"),
    acceptanceConfirmedAt: orNull(instant("Enter when the acceptance was confirmed")).default(null),
    summarySentVia: z.enum(SUMMARY_SENT_VIA, { error: "Choose how the summary is sent" }),
    transport: z.enum(REFERRAL_TRANSPORTS, { error: "Choose the transport" }),
    escort: z.enum(REFERRAL_ESCORTS, { error: "Choose the escort" }),
    condition: z.enum(REFERRAL_CONDITIONS, { error: "Choose the condition at referral" }),
  })
  .strict()
  .refine((r) => r.acceptanceConfirmed === (r.acceptanceConfirmedAt !== null), issue("acceptanceConfirmedAt", "Enter when the acceptance was confirmed, only if it is confirmed"));

// ---- E5 Absconded
/** POST /inpatient/admissions/:id/absconding. The MS is always told (`msInformedAt`); police details or the reason they were not told. */
export const recordAbscondingRequest = z
  .object({
    noticedAt: instant("Enter when it was noticed"),
    lastSeenAt: instant("Enter when the patient was last seen"),
    searchDone: requiredText(L.searchMax, L.searchMin, `Write where and by whom the search was done (at least ${L.searchMin} characters)`),
    msInformedAt: instant("Enter when the medical superintendent was told"),
    relativesInformed: flag("Say whether relatives were told"),
    relativeName: textOrNull(L.personNameMax, 2).default(null),
    relativeRelation: textOrNull(L.relationMax, 2).default(null),
    relativeInformedAt: orNull(instant("Enter when the relatives were told")).default(null),
    securityInformed: flag("Say whether security was told"),
    policeInformed: flag("Say whether the police were told"),
    policeStation: textOrNull(L.policeStationMax, 2).default(null),
    policeReference: textOrNull(L.policeReferenceMax).default(null),
    policeNotInformedReason: textOrNull(L.policeReasonMax, L.policeReasonMin).default(null),
  })
  .strict()
  .refine((r) => Date.parse(r.lastSeenAt) <= Date.parse(r.noticedAt), issue("lastSeenAt", "The patient was last seen at or before it was noticed"))
  .refine((r) => !r.relativesInformed || (r.relativeName !== null && r.relativeRelation !== null && r.relativeInformedAt !== null), issue("relativeName", "Enter the relative's name, relation and the time they were told"))
  .refine((r) => r.relativesInformed || (r.relativeName === null && r.relativeRelation === null && r.relativeInformedAt === null), issue("relativeName", "Relatives were not told: leave their details empty"))
  .refine((r) => !r.policeInformed || r.policeStation !== null, issue("policeStation", "Enter the police station"))
  .refine((r) => !r.policeInformed || r.policeNotInformedReason === null, issue("policeNotInformedReason", "The police were told: leave the reason empty"))
  .refine((r) => r.policeInformed || r.policeNotInformedReason !== null, issue("policeNotInformedReason", `Write why the police were not told (at least ${L.policeReasonMin} characters)`))
  .refine((r) => r.policeInformed || (r.policeStation === null && r.policeReference === null), issue("policeStation", "The police were not told: leave their details empty"));
/** POST /inpatient/end-records/:id/ms-acknowledge: who and when are the server's. */
export const acknowledgeAbscondingRequest = z.object({ version: rowVersion, note: textOrNull(L.acknowledgeNoteMax).default(null) }).strict();

// ---- Withdraw and departure (LAMA and referral)
/** POST /inpatient/end-records/:id/withdraw: at least 10 characters, before the patient leaves. */
export const withdrawEndRequest = z
  .object({ version: rowVersion, reason: requiredText(L.withdrawReasonMax, L.withdrawReasonMin, `Say why (at least ${L.withdrawReasonMin} characters)`) })
  .strict();
/** POST /inpatient/end-records/:id/departure: Patient left, for a LAMA or a referral (a referral needs its signed summary: 409 referral_summary_unsigned). */
export const endDepartureRequest = z.object({ version: rowVersion }).strict();

// ---- E6 Death
const causeLine = z
  .object({
    text: requiredText(L.causeMax, 3, "Enter the cause"),
    interval: textOrNull(L.intervalMax).default(null),
  })
  .strict();
/** The causes laid out as on the medical certificate (SE6): the underlying cause is the last line filled and is never typed. (c) needs (b). */
export const causeOfDeathFields = z
  .object({
    immediate: causeLine,
    antecedentB: causeLine.nullable().default(null),
    antecedentC: causeLine.nullable().default(null),
    otherConditions: textOrNull(L.otherConditionsMax).default(null),
    mannerOfDeath: z.enum(MANNERS_OF_DEATH, { error: "Choose the manner of death" }),
  })
  .strict()
  .refine((c) => c.antecedentC === null || c.antecedentB !== null, issue("antecedentB", "Fill the line above before the next antecedent cause"));
/**
 * POST /inpatient/admissions/:id/death. `medicoLegal` may only turn the mark on; the server sets it from an emergency case marked MLC and never clears it.
 * `timeOfDeath` is checked with clinicalTimeProblem against the ward arrival and the server clock. A note of at least 3 characters is needed when resuscitation was attempted.
 */
export const recordDeathRequest = z
  .object({
    timeOfDeath: instant("Enter the time of death"),
    resuscitationAttempted: flag("Say whether resuscitation was attempted"),
    resuscitationNote: textOrNull(L.resuscitationNoteMax, 3).default(null),
    cause: causeOfDeathFields,
    medicoLegal: flag("Say whether the death is medico-legal").default(false),
    medicoLegalNote: textOrNull(L.medicoLegalNoteMax, 3).default(null),
  })
  .strict()
  .refine((r) => !r.resuscitationAttempted || r.resuscitationNote !== null, issue("resuscitationNote", "Write a note on the resuscitation"))
  .refine((r) => r.resuscitationAttempted || r.resuscitationNote === null, issue("resuscitationNote", "Resuscitation was not attempted: leave the note empty"))
  .refine((r) => r.medicoLegal || r.medicoLegalNote === null, issue("medicoLegalNote", "The note belongs to a medico-legal death"));
/** POST /inpatient/end-records/:id/certificate/sign: `version` is the end record's row version; the certificate copies the recorded cause as version 1. A second signature is 409 record_signed. */
export const signCertificateRequest = z.object({ version: rowVersion }).strict();
/** POST /inpatient/end-records/:id/certificate/amend: a new signed version with a reason; `basedOnVersionNo` is the latest signed version (409 note_version_stale when it moved). */
export const amendCertificateRequest = z
  .object({
    basedOnVersionNo: z.int({ error: "Reload the certificate: its version is missing" }).min(1, "Reload the certificate: its version is missing").max(1000, "Reload the certificate: its version is missing"),
    reason: requiredText(L.amendReasonMax, L.amendReasonMin, `Say why the certificate is amended (at least ${L.amendReasonMin} characters)`),
    cause: causeOfDeathFields,
  })
  .strict();
/**
 * POST /inpatient/end-records/:id/relatives-informed: either a relative who was told (name, relation, phone, when) or "No relative known" with a note.
 * The staff member who told them is the caller unless `informedById` names another.
 */
export const relativesInformedRequest = z
  .object({
    noRelativeKnown: flag("Say whether a relative is known"),
    name: textOrNull(L.personNameMax, 2).default(null),
    relation: textOrNull(L.relationMax, 2).default(null),
    phone: phoneOrNull.default(null),
    informedAt: orNull(instant("Enter when they were told")).default(null),
    informedById: orNull(uuid("Choose who told them")).default(null),
    note: textOrNull(L.noRelativeNoteMax, L.noRelativeNoteMin).default(null),
  })
  .strict()
  .refine((r) => r.noRelativeKnown || (r.name !== null && r.relation !== null && r.informedAt !== null), issue("name", "Enter the relative's name, relation and when they were told"))
  .refine((r) => !r.noRelativeKnown || r.note !== null, issue("note", `Write a note (at least ${L.noRelativeNoteMin} characters)`))
  .refine((r) => !r.noRelativeKnown || (r.name === null && r.relation === null && r.phone === null && r.informedAt === null), issue("name", "No relative known: leave their details empty"));

const relativesHandover = z
  .object({
    handedTo: z.literal("RELATIVES"),
    relativeName: name(L.personNameMax, "Enter the relative's name"),
    relativeRelation: name(L.relationMax, "Enter the relation"),
    idProofType: z.enum(ID_PROOF_TYPES, { error: "Choose the ID proof" }),
    idProofLast4: z.string({ error: "Enter the last 4 characters of the ID" }).overwrite((s) => s.trim()).refine((s) => ID_LAST4_PATTERN.test(s), hold("Enter the last 4 characters of the ID")),
    relativePhone: phone("Enter the relative's phone number"),
  })
  .strict();
const policeHandover = z
  .object({
    handedTo: z.literal("POLICE"),
    officerName: name(L.personNameMax, "Enter the officer's name"),
    officerRank: name(L.rankMax, "Enter the officer's rank"),
    badgeNo: requiredText(L.badgeMax, 1, "Enter the badge number"),
    policeStation: name(L.policeStationMax, "Enter the police station"),
    policeReference: requiredText(L.policeReferenceMax, 1, "Enter the inquest or diary number"),
  })
  .strict();
const handoverCommon = {
  handedAt: instant("Enter when the body was handed over"),
  witnessStaffId: uuid("Choose the staff witness"),
};
/**
 * The handover fields: to whom (`handedTo` RELATIVES or POLICE, with that party's fields), when, and the staff witness (who handed it over is the caller).
 * A medico-legal death only goes to the police (409 body_release_mlc). A body is never held for dues.
 */
export const bodyHandoverFields = z.discriminatedUnion("handedTo", [relativesHandover.extend(handoverCommon).strict(), policeHandover.extend(handoverCommon).strict()], {
  error: "Choose relatives or the police",
});
/**
 * POST /inpatient/end-records/:id/body-left: ends the stay. `destination` HANDED_OVER needs `handover` (step 5 at the same time); MORTUARY has none.
 * The time is checked with clinicalTimeProblem and must not be before the time of death. A body is never held for dues.
 */
export const bodyLeftRequest = z
  .object({
    version: rowVersion,
    leftAt: instant("Enter when the body left the ward"),
    destination: z.enum(BODY_DESTINATIONS, { error: "Choose the mortuary or handed over" }),
    handover: bodyHandoverFields.nullable().default(null),
  })
  .strict()
  .refine((r) => (r.destination === "HANDED_OVER") === (r.handover !== null), issue("handover", "Enter the handover details, only when the body is handed over"));
/** POST /inpatient/end-records/:id/body-handover: from the mortuary, after the body left the ward. */
export const bodyHandoverRequest = z.object({ version: rowVersion, handover: bodyHandoverFields }).strict();
/** POST /inpatient/end-records/:id/registrar-report: once; the date is not in the future and not before the death (the server checks on its date). */
export const registrarReportRequest = z
  .object({
    version: rowVersion,
    reportedOn: dateOnly("Enter the date reported as YYYY-MM-DD"),
    registrationReference: requiredText(L.registrationRefMax, 1, "Enter the registration reference"),
    certificateCopySent: flag("Say whether the certificate copy was sent"),
  })
  .strict();
/** POST /inpatient/end-records/:id/death-void: at least 20 characters ("Recorded on the wrong patient"). Only before the body leaves the ward (409 death_void_too_late). */
export const deathVoidProposalRequest = z
  .object({ version: rowVersion, reason: requiredText(L.voidReasonMax, L.voidReasonMin, `Say why the death was recorded in error (at least ${L.voidReasonMin} characters)`) })
  .strict();

// ---- The Stay ends page (E11)
/** GET /inpatient/stay-ends?view=&kind=&unitId=&departmentId= : enums and ids only. RECENT lists the last 30 days and every record with an open step; OPEN only those with an open step. */
export const stayEndsQuery = z
  .object({
    view: z.enum(STAY_END_VIEWS, { error: "Choose the last 30 days or open steps" }).default("RECENT"),
    kind: z.enum(END_RECORD_KINDS, { error: "Choose LAMA, death, referral or absconded" }).optional(),
    unitId: uuid("Not a valid unit id").optional(),
    departmentId: uuid("Not a valid department id").optional(),
  })
  .strict();

// ---- The Dues page (E8)
/** GET /billing/dues?endKind=&state=&cursor= : every ENDED admission with an amount due not covered by an approved credit, or with no final bill yet. */
export const duesQuery = z
  .object({
    endKind: z.enum(ADMISSION_END_KINDS, { error: "Choose how the stay ended" }).optional(),
    state: z.enum(DUES_FILTERS, { error: "Choose all, amount due or final bill not made" }).default("ALL"),
    cursor: listCursor.optional(),
  })
  .strict();

// ---- Answer shapes the screens read (non-strict: the server may add fields; every named field is required unless nullable)
const STEP_CODES = [...new Set(Object.values(END_STEPS).flat())];
const person = z.object({ staffId: z.string(), fullName: z.string() });
const patient = z.object({ id: z.string(), uhid: z.string(), fullName: z.string(), sex: z.string(), ageText: z.string(), ageYears: z.int().nullable() });
const idName = z.object({ id: z.string(), name: z.string() });
const instantOut = z.iso.datetime({ offset: true });
const dateOut = z.string().refine(isDateOnly);
const paiseOut = z.int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const wholePaiseOut = z.int().min(0).max(Number.MAX_SAFE_INTEGER);

export const deceasedMark = z.object({ at: instantOut, date: dateOut, source: z.enum(["INPATIENT_DEATH", "ED_DEATH"]) });

export const endStep = z.object({
  code: z.enum(STEP_CODES),
  label: z.string(),
  done: z.boolean(),
  at: instantOut.nullable(),
  by: person.nullable(),
  dueDate: dateOut.nullable(),
  overdue: z.boolean(),
});
export const recordYouCan = z.object({
  recordLama: z.boolean().optional(),
  referOut: z.boolean().optional(),
  recordDeath: z.boolean().optional(),
  recordAbsconding: z.boolean().optional(),
  withdraw: z.boolean(),
  patientLeft: z.boolean(),
  acknowledge: z.boolean(),
  signCertificate: z.boolean(),
  amendCertificate: z.boolean(),
  recordRelativesInformed: z.boolean(),
  recordBodyLeft: z.boolean(),
  recordBodyHandover: z.boolean(),
  recordRegistrarReport: z.boolean(),
  proposeVoid: z.boolean(),
  printLamaForm: z.boolean(),
  printReferralLetter: z.boolean(),
  printCertificate: z.boolean(),
  printDeathSummary: z.boolean(),
});
const causeLineOut = z.object({ text: z.string(), interval: z.string().nullable() });
export const causeOfDeathView = z.object({
  immediate: causeLineOut,
  antecedentB: causeLineOut.nullable(),
  antecedentC: causeLineOut.nullable(),
  underlying: z.object({ line: z.enum(["A", "B", "C"]), text: z.string() }),
  otherConditions: z.string().nullable(),
  mannerOfDeath: z.enum(MANNERS_OF_DEATH),
});
export const certificateVersion = z.object({ id: z.string(), versionNo: z.int().min(1), signedBy: person, signedAt: instantOut, amendmentReason: z.string().nullable(), cause: causeOfDeathView });
export const bodyHandoverView = z.object({
  handedTo: z.enum(HANDOVER_TO),
  handedAt: instantOut,
  handedBy: person,
  witness: person,
  relatives: z.object({ name: z.string(), relation: z.string(), idProofType: z.enum(ID_PROOF_TYPES), idProofLast4: z.string(), phone: z.string() }).nullable(),
  police: z.object({ officerName: z.string(), rank: z.string(), badgeNo: z.string(), station: z.string(), reference: z.string() }).nullable(),
});
export const lamaDetail = z.object({
  counsellingDone: z.literal(true),
  counselledBy: person,
  risksExplained: z.string(),
  reasonCategory: z.enum(LAMA_REASONS),
  reasonText: z.string(),
  formSignedBy: z.enum(LAMA_SIGNERS),
  patientUnableToSign: z.boolean(),
  signerName: z.string().nullable(),
  signerRelation: z.string().nullable(),
  patientAgeYears: z.int().min(0).max(150),
  witness: person,
  formSignedAt: instantOut,
  paperFormNo: z.string().nullable(),
});
export const referralDetail = z.object({
  reasonCategory: z.enum(REFERRAL_REASONS),
  reasonText: z.string(),
  receivingHospital: z.string(),
  acceptedBy: z.object({ name: z.string(), department: z.string(), phone: z.string().nullable() }),
  acceptanceConfirmed: z.boolean(),
  acceptanceConfirmedAt: instantOut.nullable(),
  summarySentVia: z.enum(SUMMARY_SENT_VIA),
  transport: z.enum(REFERRAL_TRANSPORTS),
  escort: z.enum(REFERRAL_ESCORTS),
  condition: z.enum(REFERRAL_CONDITIONS),
  summarySigned: z.boolean(),
});
export const abscondDetail = z.object({
  noticedAt: instantOut,
  lastSeenAt: instantOut,
  searchDone: z.string(),
  msInformedAt: instantOut,
  relatives: z.object({ informed: z.boolean(), name: z.string().nullable(), relation: z.string().nullable(), at: instantOut.nullable() }).nullable(),
  securityInformed: z.boolean(),
  police: z.union([z.object({ informed: z.literal(true), station: z.string(), reference: z.string().nullable() }), z.object({ informed: z.literal(false), reason: z.string() })]),
  acknowledgement: z.object({ at: instantOut, by: person, note: z.string().nullable() }).nullable(),
});
export const deathDetail = z.object({
  timeOfDeath: instantOut,
  resuscitationAttempted: z.boolean(),
  resuscitationNote: z.string().nullable(),
  cause: causeOfDeathView,
  medicoLegal: z.boolean(),
  medicoLegalAuto: z.boolean(),
  medicoLegalNote: z.string().nullable(),
  certificate: z.object({ latestVersionNo: z.int().min(1).nullable(), versions: z.array(certificateVersion) }),
  relativesInformed: z
    .object({
      noRelativeKnown: z.boolean(),
      name: z.string().nullable(),
      relation: z.string().nullable(),
      phone: z.string().nullable(),
      informedAt: instantOut.nullable(),
      note: z.string().nullable(),
      informedBy: person,
      recordedAt: instantOut,
    })
    .nullable(),
  bodyLeft: z.object({ at: instantOut, destination: z.enum(BODY_DESTINATIONS), by: person }).nullable(),
  handover: bodyHandoverView.nullable(),
  registrar: z.object({ reportedOn: dateOut, reference: z.string(), certificateCopySent: z.boolean(), recordedBy: person, recordedAt: instantOut }).nullable(),
  registrarDueDate: dateOut,
  registrarState: z.enum(REGISTRAR_STATES),
  summaryVersionId: z.string().nullable(),
  summarySigned: z.boolean(),
  voidProposal: z.object({ approvalRequestId: z.string(), status: z.string() }).nullable(),
});
const duesOut = z.object({ status: z.enum(DUES_STATUSES), balancePaise: paiseOut });
export const endRecordView = z.object({
  id: z.string(),
  version: z.int().min(0),
  admissionId: z.string(),
  ipNo: z.string(),
  kind: z.enum(END_RECORD_KINDS),
  status: z.enum(END_RECORD_STATUSES),
  patient,
  department: idName,
  ward: idName.nullable(),
  bed: z.object({ id: z.string(), code: z.string() }).nullable(),
  recordedBy: person,
  recordedAt: instantOut,
  eventAt: instantOut,
  endedAt: instantOut.nullable(),
  dues: duesOut,
  withdrawal: z.object({ at: instantOut, by: person, reason: z.string() }).nullable(),
  voided: z.object({ at: instantOut, by: person, reason: z.string(), approvalRequestId: z.string() }).nullable(),
  lama: lamaDetail.nullable(),
  referral: referralDetail.nullable(),
  abscond: abscondDetail.nullable(),
  death: deathDetail.nullable(),
  steps: z.array(endStep),
  openSteps: z.array(z.enum(STEP_CODES)),
  reviewId: z.string().nullable(),
  youCan: recordYouCan,
});
/** GET /inpatient/end-records/:id and every end-record write. */
export const endRecordAnswer = z.object({ endRecord: endRecordView });
/** GET /inpatient/admissions/:id/end-record. */
export const admissionEndRecordAnswer = z.object({ endRecord: endRecordView.nullable(), youCan: recordYouCan });

export const stayEndRow = z.object({
  endRecordId: z.string(),
  admissionId: z.string(),
  ipNo: z.string(),
  kind: z.enum(END_RECORD_KINDS),
  status: z.enum(END_RECORD_STATUSES),
  patient,
  department: idName,
  ward: idName.nullable(),
  bed: z.object({ id: z.string(), code: z.string() }).nullable(),
  eventAt: instantOut,
  recordedAt: instantOut,
  endedAt: instantOut.nullable(),
  medicoLegal: z.boolean(),
  steps: z.array(endStep),
  openSteps: z.array(z.enum(STEP_CODES)),
  acknowledged: z.boolean().nullable(),
  registrarDueDate: dateOut.nullable(),
  registrarState: z.enum(REGISTRAR_STATES).nullable(),
  youCan: z.object({ openChart: z.boolean(), openRecord: z.boolean(), acknowledge: z.boolean() }),
});
/** GET /inpatient/stay-ends. */
export const stayEndsAnswer = z.object({
  now: instantOut,
  refreshSeconds: z.int().min(1),
  view: z.enum(STAY_END_VIEWS),
  units: z.array(idName),
  departments: z.array(idName),
  rows: z.array(stayEndRow),
});
export const duesRow = z.object({
  admissionId: z.string(),
  ipNo: z.string(),
  patient: z.object({ id: z.string(), uhid: z.string(), fullName: z.string() }),
  endKind: z.enum(ADMISSION_END_KINDS),
  endedAt: instantOut,
  daysSinceEnd: z.int().min(0),
  state: z.enum(DUES_STATES),
  payerKind: z.enum(["CASH", "PANEL"]),
  finalBill: z.object({ id: z.string(), number: z.string(), current: z.boolean() }).nullable(),
  amountDuePaise: wholePaiseOut.nullable(),
  credit: z.object({ status: z.string() }).nullable(),
  youCan: z.object({ openBill: z.boolean() }),
});
/** GET /billing/dues. */
export const duesAnswer = z.object({ now: instantOut, rows: z.array(duesRow), nextCursor: z.string().nullable() });

/** The certificate lines in print order (re-exported for the print screen). */
export const CERTIFICATE_CAUSE_LINES = CAUSE_LINES;
