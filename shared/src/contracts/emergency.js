// Request schemas for the emergency department (Phase 2 slice 14, docs/specs E6; decision record 0018), shared by
// the API and the web app. Every object is strict: an unknown key (a price, a category on register, a status, an
// mlcNo, a dues amount, ...) is a 422. Dues, prices, times of arrival and the unknown patient's name are computed by
// the server and are never typed in. Instants (UTC, with an offset) are ISO strings; dates are YYYY-MM-DD.
// No patient data is ever in a URL: searches are POSTs and ids are random UUIDs.
//
// Shared shapes of the answers (the API builds each in one place):
//   Person: { staffId, fullName }.
//   EdPatient: { id, uhid, fullName, sex: PATIENT_SEX_STORED, ageText, ageYears, ageEstimated, isUnknown }.
//
// POST /ed/cases (201, Idempotency-Key) -> { case: { encounterId, visitNo, version, patient: EdPatient, state } }
//   409 ed_case_open_exists { encounterId } when the patient already has an open case; the consultation charge
//   (CONS-EMERG) is created at once, or a charge exception when no price is in force; payment is never asked.
//
// POST /ed/board (search body) -> { now: instant, refreshSeconds: 30, cases: [BoardRow] }
//   BoardRow: { encounterId, visitNo, version, patient: EdPatient, arrivalMode: ARRIVAL_MODES,
//     category: TRIAGE_CATEGORIES | null, categoryName: string | null (the scale's name: "Immediate"),
//     isMlc, arrivedAt, firstTriagedAt | null, doctorFirstSeenAt | null, disposedAt | null, departedAt | null,
//     minutesSinceArrival, arrivalToTriageMinutes | null, arrivalToDoctorMinutes | null,
//     targetMinutes | null (the current category's target to a doctor), overdue (boardTimings in emergency-rules.js),
//     doctor: Person | null, state: CASE_STATES, dispositionKind: DISPOSITION_KINDS | null }
//   Sorted by category (RED, YELLOW, GREEN, then untriaged), then earlier arrival first (compareBoardRows).
//   A case leaves the board BOARD_HANDED_OVER_HOURS (2) after hand-over unless includeHandedOver is true (then BOARD_HANDED_OVER_EXTENDED_HOURS, 24).
//   Rows carry isMlc only, never an MLC detail.
//
// GET /ed/today -> { today: date, arrivals, open, byDisposition: { ADMIT, HOME, OPD, LAMA, DEATH, REFERRED_OUT: count },
//     conversionRatePercent: number | null (one decimal; (ADMIT + HOME + OPD) / arrivals; null with no arrivals) }
//
// GET /ed/triage-scale -> { scale: { versionId, versionNo, status: "PROVISIONAL" | "APPROVED", categories:
//     [{ category: TRIAGE_CATEGORIES, name, targetMinutes, rank }] } }
//
// GET /ed/cases/:id -> { case: CaseDetail } (404 outside the caller's scope). Every case write below answers the
//   same { case: CaseDetail } (the register answer is the short form above).
//   CaseDetail: BoardRow fields plus { unitId, broughtBy: { name, phone, relation } | null, chiefComplaint,
//     triage: [{ category, chiefComplaint, triagedAt, triagedBy: Person, scaleVersionNo }] (latest last),
//     lastVitalsId | null (the vitals are read with the existing vitals routes), noteSigned: boolean,
//     youAreCurrentDoctor: boolean, mlcId: uuid | null (set only when the caller may read or write this case's MLC),
//     notedUhid: string | null (HAS_RECORD identify; for the merge of slice 15),
//     dues: { duesPaise, status: DUES_STATUSES, payerKind: "CASH" | "PANEL" } (live; read-only; never typed in),
//     medication: { lines: [{ prescriptionLineId, drugName, instruction }] (signed, not cancelled lines of this case),
//                   entries: [MedicationRow] },
//     disposition: Disposition | null, handover: { departedAt, handedOverBy: Person, note | null } | null }
//   MedicationRow: { id, prescriptionLineId, drugName, outcome: MEDICATION_OUTCOMES, givenAt: instant,
//     doseGiven | null, route: MEDICATION_ROUTES | null, notGivenReason | null, recordedBy: Person, recordedAt }
//   Disposition: { kind, reason, disposedAt, disposedBy: Person, ageYearsAtDisposition, duesPaise, duesStatus: DUES_STATUSES,
//     admissionRequestId | null (ADMIT), opdReferralId | null (OPD),
//     lama: { signedByName, signedByRelation: LAMA_SIGNER_RELATIONS, witness: Person } | null,
//     death: { deathAt, deathCause, broughtDead } | null, referredOut: { referredTo, transport: TRANSPORTS } | null }
//
// POST /ed/cases/:id/mlc (201) and POST /ed/mlc/:mlcId/versions (201) -> { mlc: MlcDetail }
// GET /ed/mlc/:mlcId -> { mlc: MlcDetail } (logged: who, which MLC, when; 404 for anyone without scope)
//   MlcDetail: { id, mlcNo ("MLC-2627-000001"), encounterId, patient: { id, uhid, fullName }, caseState: CASE_STATES,
//     caseOpen: boolean, canWrite: boolean (the caller is the case's current doctor and the case is open),
//     registeredAt, unitName, latestVersionNo,
//     versions: [{ versionNo, nature, historyAsTold, injuriesNoted, policeStation, intimatedAt, intimationMode,
//       officerName | null, gdEntryNo | null, broughtByPolice, recordedBy: Person, recordedAt }] }
// POST /ed/mlc/search -> { entries: [MlcRow], nextCursor }   (a head of department sees only their unit's entries)
//   MlcRow: { id, mlcNo, encounterId, registeredAt, patient: { id, uhid, fullName }, nature (latest), policeStation (latest),
//     caseState: CASE_STATES, unitName }
//
// Rejections: 404 outside scope; 409 conflict (stale version), ed_case_open_exists, ed_case_closed, ed_not_taken,
//   ed_note_not_signed, ed_disposition_exists, ed_no_disposition, ed_line_not_signed, patient_not_unknown;
//   403 mlc_not_open_for_you; 422 on a value that does not fit (a death before arrival, a witness who is not staff).
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  ARRIVAL_MODES,
  INTIMATION_MODES,
  LAMA_SIGNER_RELATIONS,
  MAX_UNKNOWN_AGE_YEARS,
  MEDICATION_ROUTES,
  MLC_NATURES,
  TRANSPORTS,
  TRIAGE_CATEGORIES,
  UNKNOWN_PATIENT_SEXES,
} from "../emergency-rules.js";
import { recordVitalsRequest } from "./clinical.js";
import { hold, listCursor, noteText, optionalText, orNull, requiredText, rowVersion, textOrNull, uuid } from "./common.js";
import { visitPayer } from "./opd.js";
import { admissionInput } from "./outcome.js";
import { PATIENT_SEX, birthInput, mobileNumber, personName } from "./patients.js";

export * from "../emergency-rules.js";

export const REASON_MAX = 500;
export const TEXT_MAX = 4000;

const INSTANT_MESSAGE = "Enter a real date and time";
const instant = z.iso.datetime({ offset: true, error: INSTANT_MESSAGE });
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const dateOnly = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const cleanPhone = orNull(mobileNumber).default(null);

// ---- Params
export const edCaseIdParams = z.object({ id: uuid("Not a valid case id") }).strict();
export const mlcIdParams = z.object({ mlcId: uuid("Not a valid medico-legal record id") }).strict();

// ---- Arrival (POST /ed/cases)
const broughtBy = z
  .object({
    name: orNull(personName).default(null),
    phone: cleanPhone,
    relation: textOrNull(40).default(null),
  })
  .strict();

const unknownPatient = z
  .object({
    kind: z.literal("UNKNOWN"),
    sex: z.enum(UNKNOWN_PATIENT_SEXES, { error: "Choose Male, Female or Unknown" }),
    ageYears: z
      .int({ error: "Enter the estimated age in years" })
      .min(0, "Enter the estimated age in years")
      .max(MAX_UNKNOWN_AGE_YEARS, `Enter an age up to ${MAX_UNKNOWN_AGE_YEARS}`),
  })
  .strict();

const newPatient = z
  .object({
    kind: z.literal("NEW"),
    fullName: personName,
    sex: z.enum(PATIENT_SEX, { error: "Choose the sex" }),
    birth: birthInput,
    mobile: cleanPhone,
  })
  .strict();

const existingPatient = z.object({ kind: z.literal("EXISTING"), patientId: uuid("Choose the patient") }).strict();

/**
 * Quick registration of an emergency arrival: an existing patient, a new one (mobile optional), or an unknown one
 * (sex and estimated age only; the server builds the name). The payer defaults to cash.
 */
export const registerCaseRequest = z
  .object({
    patient: z.discriminatedUnion("kind", [existingPatient, newPatient, unknownPatient], { error: "Choose a known, new or unknown patient" }),
    arrivalMode: z.enum(ARRIVAL_MODES, { error: "Choose how the patient arrived" }),
    broughtBy: broughtBy.nullable().default(null),
    chiefComplaint: noteText(500).default(null),
    payer: visitPayer.default(() => ({ kind: "CASH" })),
  })
  .strict();

// ---- Board and counts
export const boardSearchRequest = z.object({ includeHandedOver: z.boolean({ error: "Choose yes or no" }).default(false) }).strict();

// ---- Triage (POST /ed/cases/:id/triage, Idempotency-Key). `version` is the case's version as read; stale: 409.
export const triageRequest = z
  .object({
    version: rowVersion,
    category: z.enum(TRIAGE_CATEGORIES, { error: "Choose Red, Yellow or Green" }),
    chiefComplaint: requiredText(500, 3, "Write the chief complaint"),
    /** Vitals taken at triage, the same fields as the OPD vitals form (null: none taken yet). */
    vitals: recordVitalsRequest.nullable().default(null),
  })
  .strict();

// ---- Take the case (POST /ed/cases/:id/take). The reason is required by the server for a take-over.
export const takeCaseRequest = z.object({ version: rowVersion, reason: textOrNull(REASON_MAX, 3).default(null) }).strict();

// ---- Medicines given (POST /ed/cases/:id/medication, Idempotency-Key)
const line = { prescriptionLineId: uuid("Choose the medicine") };
const when = { givenAt: instant.nullable().default(null) }; // null: now; never in the future, never before arrival (server)
export const medicationRequest = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        outcome: z.literal("GIVEN"),
        ...line,
        ...when,
        doseGiven: requiredText(60, 1, "Write the dose given"),
        route: z.enum(MEDICATION_ROUTES, { error: "Choose the route" }),
      })
      .strict(),
    z.object({ outcome: z.literal("NOT_GIVEN"), ...line, ...when, notGivenReason: requiredText(200, 3, "Say why it was not given") }).strict(),
  ],
  { error: "Choose Given or Not given" },
);

// ---- Disposition (POST /ed/cases/:id/disposition, Idempotency-Key): exactly the fields of the chosen kind.
const base = { version: rowVersion, reason: requiredText(REASON_MAX, 3, "Say why") };
/** To OPD: the referral's department and, optionally, a doctor; the disposition reason is the referral's reason. */
const opdReferral = z.object({ departmentId: uuid("Choose the department"), doctorStaffId: orNull(uuid("Choose the doctor")).default(null) }).strict();
export const dispositionRequest = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("ADMIT"), ...base, admission: admissionInput }).strict(),
    z.object({ kind: z.literal("HOME"), ...base }).strict(),
    z.object({ kind: z.literal("OPD"), ...base, referral: opdReferral }).strict(),
    z
      .object({
        kind: z.literal("LAMA"),
        ...base,
        signedByName: personName,
        signedByRelation: z.enum(LAMA_SIGNER_RELATIONS, { error: "Choose who signed" }),
        witnessStaffId: uuid("Choose the witness"),
      })
      .strict(),
    z
      .object({
        kind: z.literal("DEATH"),
        ...base,
        deathAt: instant, // not before arrival (a day before for one brought dead) and not in the future (server)
        deathCause: requiredText(300, 3, "Write the cause of death"),
        broughtDead: z.boolean({ error: "Say whether the patient was brought dead" }),
      })
      .strict(),
    z
      .object({
        kind: z.literal("REFERRED_OUT"),
        ...base,
        referredTo: requiredText(200, 2, "Write where the patient is referred to"),
        transport: z.enum(TRANSPORTS, { error: "Choose the transport" }),
      })
      .strict(),
  ],
  { error: "Choose the disposition" },
);

// ---- Hand-over (POST /ed/cases/:id/handover, Idempotency-Key). departedAt null: now. For LAMA the server needs
// lamaFormSigned: true (the paper form is signed; the signer and witness were recorded with the disposition).
export const handoverRequest = z
  .object({
    version: rowVersion,
    departedAt: instant.nullable().default(null),
    note: noteText(REASON_MAX).default(null),
    lamaFormSigned: z.boolean({ error: "Tick whether the LAMA form is signed" }).default(false),
  })
  .strict();

// ---- Medico-legal (POST /ed/cases/:id/mlc; POST /ed/mlc/:mlcId/versions)
export const mlcDetails = z
  .object({
    nature: z.enum(MLC_NATURES, { error: "Choose the nature of the case" }),
    historyAsTold: requiredText(TEXT_MAX, 3, "Write the history as told"),
    injuriesNoted: requiredText(TEXT_MAX, 3, "Write the injuries noted"),
    policeStation: requiredText(100, 2, "Write the police station"),
    intimatedAt: instant, // not in the future (server)
    intimationMode: z.enum(INTIMATION_MODES, { error: "Choose how the police were told" }),
    officerName: optionalText(100),
    gdEntryNo: optionalText(40),
    broughtByPolice: z.boolean({ error: "Say whether the police brought the patient" }),
  })
  .strict();
export const markMlcRequest = z.object({ details: mlcDetails }).strict();
/** A new version replaces nothing: `basedOnVersionNo` is the latest version the writer read (stale: 409 conflict). */
export const mlcVersionRequest = z.object({ basedOnVersionNo: z.int({ error: "Reload the record" }).min(1, "Reload the record").max(10_000, "Reload the record"), details: mlcDetails }).strict();

export const MLC_SEARCH_PAGE = 50;
/** The MLC register. No free text: it is filtered by date, nature and whether the case is still open. */
export const mlcSearchRequest = z
  .object({
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    nature: z.enum(MLC_NATURES, { error: "Choose the nature" }).optional(),
    caseOpen: z.boolean({ error: "Choose yes or no" }).optional(),
    cursor: listCursor.optional(),
  })
  .strict()
  .refine((q) => q.from === undefined || q.to === undefined || q.from <= q.to, { error: "The first date must not be after the last", path: ["to"] });
