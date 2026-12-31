// Request schemas and answer shapes for admission, beds and deposits (Phase 2 slice 16, docs/specs AD3 to AD12),
// shared by the API and the web app. Every object is strict: an unknown key (a price, a status, an amount on a
// waiver, a bed state, a time of arrival, ...) is a 422. Prices, deposit totals, the IP number, times and states are
// computed by the server and never typed in. Instants (UTC, with an offset) are ISO strings; dates are YYYY-MM-DD.
// No patient data is ever in a URL: searches are POSTs, ids are random UUIDs, queries carry ids and enums only.
// Paths are under /api/v1/inpatient unless they say /billing. Creating POSTs (marked IK) take an Idempotency-Key.
// The admission-request contracts (slice 7) stay in outcome.js; the request status ADMITTED is new (ADMISSION_STATUSES).
//
// Shared shapes of the answers (the API builds each in one place):
//   Person: { staffId, fullName }.
//   Pat: { id, uhid, fullName, sex, ageText, ageYears, isUnknown } (readers without patient read get initials in fullName on the bed board only).
//   BedRef: { id, code, unitId, unitName, bedClass: BED_CLASSES, className }.
//   DepositState: { status: DEPOSIT_STATUSES, minimumPaise, depositedPaise, shortByPaise, waiver: null | { id, status: "PENDING" | "APPROVED" | "REJECTED", reason } }.
//     Present only for holders of inpatient.admission.read AND (billing.deposit.read or inpatient.admission.manage); ward and housekeeping
//     answers never carry money, deposits or balances (the server omits the key).
//
// AdmissionDetail (every admission write answers { admission: AdmissionDetail }; POST /admissions is 201):
//   { id, admissionNo ("IP-2627-000001"), version, status: INPATIENT_ADMISSION_STATUSES, patient: Pat, encounterId,
//     admissionRequestId, department: { id, name }, consultant: Person, payer: { kind: "CASH" } | { kind: "PANEL", priceListId, priceListName, reference },
//     isEmergency, requestedWardType: BED_CLASSES, urgency, startedAt, allottedAt | null, wardArrivedAt | null,
//     cancelledAt | null, cancelReason | null, dayOfStay: number | null (null before allotment or when cancelled),
//     bed: BedRef & { stayStartedAt } | null (the open bed stay), isMlc (only for readers allowed it, else false/absent),
//     hasAllergy: boolean (only for readers with patients.allergy.read),
//     deposit: DepositState (see above),
//     estimate: Estimate | null (the latest), consent: Consent | null (the live GENERAL one), consents: Consent[] (all, newest first, voided included),
//     reservation: Reservation | null (live, for this admission), wristband: { printedCount, lastPrintedAt | null },
//     transfer: Transfer | null (the live one), canAllot: boolean, blockers: [ "CONSENT_REQUIRED" | "DEPOSIT_SHORT" ] (why not, for the screen),
//     youCan: { manage, receive, requestTransfer, cancelTransfer (a live transfer exists and the caller may request or manage) } (booleans for the caller) }
//   Estimate: { id, versionNo, bedClass, className, expectedDays, priceListId, priceListName, lines: EstimateLine[], totalPaise, createdAt, createdBy: Person }
//   EstimateLine: { serviceId, serviceCode, serviceName, kind: "ROOM" | "EXTRA", quantity, unitPricePaise | null, lineTotalPaise | null, priced: boolean }
//     (priced false = "Price not set"; the line is left out of totalPaise; the room line is the class's ACCOMMODATION service x expectedDays.)
//   Consent: { id, kind: "GENERAL", formNo, signer: { kind: CONSENT_SIGNER_KINDS, name | null, relationship | null, phone | null }, language: CONSENT_LANGUAGES,
//     signedAt, recordedAt, recordedBy: Person, voided: null | { at, by: Person, reason } }
//   Reservation: { id, bed: BedRef, admissionId | null, transferId | null, reservedAt, expiresAt | null (null for a transfer hold), state: RESERVATION_STATES }
//
// POST /admissions/search (search body) -> { entries: [AdmissionRow], nextCursor }
//   AdmissionRow: { id, admissionNo, status, patient: Pat, department: { id, name }, consultant: Person, bed: BedRef | null, isEmergency,
//     payerKind: "CASH" | "PANEL", startedAt, dayOfStay | null, depositStatus: DEPOSIT_STATUSES | null (null when the caller may not see deposits), transferStatus: TRANSFER_STATUSES | null }
//   Newest first. A ward nurse sees admissions of the units they are granted (the admission's bed or requested unit); a doctor those of their department.
//
// GET /beds/board?unitId&bedClass&state -> { now, refreshSeconds, wards: [Ward] }
//   Ward: { unitId, name, summary: { total, occupied, available, toClean, cleaning, blocked, reserved }, beds: [BedTile] }
//     available = VACANT_CLEAN + RESERVED with an expired reservation; blocked beds are in `blocked` and excluded from `available`; toClean = VACANT_DIRTY.
//   BedTile: { id, code, bedClass, className, state: BED_STATES, stateSince, version, available: boolean (computed at `now`),
//     reservation: { id, admissionId | null, transferId | null, expiresAt | null, state: RESERVATION_STATES } | null,
//     occupant: { admissionId, admissionNo, dayOfStay, patient: { fullName (initials without patients.patient.read), uhid | null } } | null (occupied or reserved-for-an-admission),
//     blockedReason | null, allottable: boolean | null (null unless chooseFor is given) }
//   In "choose a bed" mode the screen passes `chooseFor` (boardQuery); each tile then carries allottable = canAllotBed(...) for that
//   admission (for a transfer: available, or held for that transfer). Tiles never carry money.
//
// GET /wards/:unitId/census -> { now, unit: { id, name }, beds: [CensusBed], arriving: [CensusPatient], transfersIn: [TransferRow], transfersOut: [TransferRow] }
//   CensusBed: { bed: BedRef, state: BED_STATES, stateSince, patient: CensusPatient | null }
//   CensusPatient: { admissionId, admissionNo, patient: Pat, consultant: Person, admittedOn: date, dayOfStay, hasAllergy, isMlc (only for readers allowed it) }
//   No money. 404 for a unit the caller is not granted.
//
// POST /transfers/search -> { entries: [TransferRow], nextCursor }; TransferRow: { id, admissionId, admissionNo, status: TRANSFER_STATUSES, version,
//   patient: Pat, fromBed: BedRef | null, requestedWardType: BED_CLASSES, requestedUnit: { id, name } | null, reason, urgency: ADMISSION_URGENCIES,
//   requestedBy: Person, requestedAt, waitingMinutes, heldBed: BedRef | null, bedHeldAt | null, doneAt | null, cancelReason | null }
//   (urgent first, then oldest; the admission desk, the ward of the held bed or of the old bed, and the requesting doctor's department see it.)
//   Transfer on AdmissionDetail is the same row without patient. Every transfer write answers { transfer: TransferRow }.
//
// GET /beds/to-clean?unitId -> { now, beds: [{ bed: BedRef, state: "VACANT_DIRTY" | "CLEANING", stateSince, waitingMinutes, version }] } (oldest first; units the caller is granted)
//
// GET /operations/board -> { now, refreshSeconds, wards: [{ unitId, name, occupied, available, blocked, occupancyPercent | null }],
//   toClean: [BedRef & { state, stateSince, waitingMinutes }], turnaround: { date, count, averageMinutes | null, longestMinutes | null } (vacated to ready, from bed_state_event, today),
//   waitingForBed: [{ admissionRequestId, patient: Pat, wardType, urgency, waitingMinutes }], transfersWaiting: [TransferRow],
//   expiringReservations: [{ reservationId, bed: BedRef, admissionId, expiresAt, minutesLeft (never below 0), expired: boolean }] }
//
// Ward answers to receive: POST /admissions/:id/receive -> { admission: AdmissionDetail (IN_WARD) , assessment: Assessment }
//   Assessment: { id, versionNo, vitals: { temperatureC | null, pulse | null, systolic | null, diastolic | null, respiratoryRate | null, spo2 | null, pain | null,
//     flags: { TEMPERATURE | PULSE | SYSTOLIC | DIASTOLIC | SPO2: VITAL_FLAGS } }, consciousness, mobility, fallRisk, pressureRisk, diet, dietNote | null,
//     belongings | null, identityChecked, allergiesReviewed, recordedAt, recordedBy: Person }
//
// Wristband: POST /admissions/:id/wristband-prints (IK) -> { print: { id, kind: WRISTBAND_PRINT_KINDS, printedAt, printedBy: Person, reason | null },
//   band: { patientName, uhid, admissionNo, ageText, sex, birthDate | null, admittedOn: date, hasAllergy, isUnknown } }
//
// Approval kind inpatient.deposit_waiver (maker: inpatient.deposit_waiver.propose; checker: inpatient.deposit_waiver.approve, re-authentication):
//   payload as the Review screen reads it: depositWaiverPayload below. POST /admissions/:id/deposit-waivers (IK) -> { admission: AdmissionDetail, approvalId }.
//
// Rejections: 404 outside the caller's scope; 409 conflict (stale version), admission_not_startable, admission_live_exists, admission_state_changed,
//   bed_not_available, consent_required, consent_exists, deposit_short, waiver_not_allowed, reservation_not_live, transfer_live_exists,
//   transfer_state_changed, bed_transition_refused; 422 bed_class_reason_required, wristband_check_required, reprint_reason_required and any value that does not fit.
import { z } from "zod";
import {
  BED_CLASSES,
  BED_STATES,
  CONSCIOUSNESS_LEVELS,
  CONSENT_LANGUAGES,
  DIET_KINDS,
  ESTIMATE_DAYS_MAX,
  ESTIMATE_DAYS_MIN,
  ESTIMATE_EXTRAS_MAX,
  ESTIMATE_QUANTITY_MAX,
  INPATIENT_ADMISSION_STATUSES,
  MOBILITY_LEVELS,
  NURSING_VITAL_LIMITS,
  REASON_MAX,
  RISK_LEVELS,
  TRANSFER_STATUSES,
} from "../inpatient-rules.js";
import { VITAL_LIMITS } from "../vitals.js";
import { measurement, temperatureInput } from "./clinical.js";
import { hold, listCursor, noteText, optionalText, requiredText, rowVersion, searchText, uuid } from "./common.js";
import { shortLabel } from "./billing.js";
import { ADMISSION_URGENCIES } from "./outcome.js";
import { visitPayer } from "./opd.js";
import { mobileNumber, personName } from "./patients.js";

export * from "../inpatient-rules.js";
export const BED_BLOCK_REASON_MAX = 200;
export const FORM_NO_MAX = 30;

const INSTANT_MESSAGE = "Enter a real date and time";
const instant = z.iso.datetime({ offset: true, error: INSTANT_MESSAGE });
const bedClass = z.enum(BED_CLASSES, { error: "Choose the bed class" });
const reason = (message) => requiredText(REASON_MAX, 3, message);
const bedClassReason = noteText(REASON_MAX).default(null);

// ---- Params
export const admissionIdParams = z.object({ id: uuid("Not a valid admission id") }).strict();
export const consentParams = z.object({ id: uuid("Not a valid admission id"), consentId: uuid("Not a valid consent id") }).strict();
export const reservationIdParams = z.object({ id: uuid("Not a valid reservation id") }).strict();
export const bedIdParams = z.object({ id: uuid("Not a valid bed id") }).strict();
export const transferIdParams = z.object({ id: uuid("Not a valid transfer id") }).strict();
export const unitIdParams = z.object({ unitId: uuid("Not a valid ward id") }).strict();

// ---- Start, estimate, consent
/**
 * POST /admissions (IK): start an admission from a REQUESTED admission request. payer null = the source encounter's
 * payer; consultantStaffId and departmentId null = the request's. The server checks the consultant is an eligible doctor of the department.
 */
export const startAdmissionRequest = z
  .object({
    admissionRequestId: uuid("Choose the admission request"),
    payer: visitPayer.nullable().default(null),
    departmentId: uuid("Choose the department").nullable().default(null),
    consultantStaffId: uuid("Choose the consultant").nullable().default(null),
  })
  .strict();

const estimateExtra = z
  .object({
    serviceId: uuid("Choose the service"),
    quantity: z
      .int({ error: `Enter a quantity from 1 to ${ESTIMATE_QUANTITY_MAX}` })
      .min(1, hold(`Enter a quantity from 1 to ${ESTIMATE_QUANTITY_MAX}`))
      .max(ESTIMATE_QUANTITY_MAX, hold(`Enter a quantity from 1 to ${ESTIMATE_QUANTITY_MAX}`)),
  })
  .strict();

/** POST /admissions/:id/estimates (IK): never a price; the server prices every line from the admission's list. */
export const estimateRequest = z
  .object({
    bedClass,
    expectedDays: z
      .int({ error: `Enter the expected days, ${ESTIMATE_DAYS_MIN} to ${ESTIMATE_DAYS_MAX}` })
      .min(ESTIMATE_DAYS_MIN, hold(`Enter the expected days, ${ESTIMATE_DAYS_MIN} to ${ESTIMATE_DAYS_MAX}`))
      .max(ESTIMATE_DAYS_MAX, hold(`Enter the expected days, ${ESTIMATE_DAYS_MIN} to ${ESTIMATE_DAYS_MAX}`)),
    extras: z.array(estimateExtra, { error: "Add the extra services as a list" }).max(ESTIMATE_EXTRAS_MAX, `At most ${ESTIMATE_EXTRAS_MAX} extra services`).default([]),
  })
  .strict()
  .refine((e) => new Set(e.extras.map((x) => x.serviceId)).size === e.extras.length, { error: "A service is listed twice", path: ["extras"] });

const consentSigner = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("PATIENT") }).strict(),
    z
      .object({
        kind: z.literal("RELATIVE"),
        name: personName,
        relationship: requiredText(40, 2, "Enter the relationship to the patient"),
        phone: mobileNumber,
      })
      .strict(),
  ],
  { error: "Choose the patient or a relative" },
);

/** POST /admissions/:id/consents (IK): the signed paper form's number, who signed, when, the language it was explained in. */
export const consentRequest = z
  .object({
    formNo: shortLabel(FORM_NO_MAX, "Enter the form number"),
    signer: consentSigner,
    language: z.enum(CONSENT_LANGUAGES, { error: "Choose the language" }),
    signedAt: instant,
  })
  .strict();

/** POST /admissions/:id/consents/:consentId/void */
export const voidConsentRequest = z.object({ reason: reason("Say why the consent is voided") }).strict();

// ---- Reservation, allotment, wristband, cancel
/** POST /admissions/:id/reservations (IK): hold a vacant, clean bed for 4 hours. -> 201 { reservation: Reservation } */
export const reserveBedRequest = z.object({ bedId: uuid("Choose a bed") }).strict();
/** POST /reservations/:id/release -> { reservation: Reservation } */
export const releaseReservationRequest = z.object({}).strict();

/**
 * POST /admissions/:id/allotment (IK): the bed is a vacant clean one, or reserved for this admission (or expired). A class
 * different from the requested ward type needs classDifferenceReason (bed_class_reason_required). version = the admission's.
 */
export const allotBedRequest = z.object({ bedId: uuid("Choose a bed"), version: rowVersion, classDifferenceReason: bedClassReason }).strict();
/** POST /admissions/:id/allotment/undo: ALLOTTED only. */
export const undoAllotmentRequest = z.object({ version: rowVersion, reason: reason("Say why the allotment is undone") }).strict();
/** POST /admissions/:id/wristband-prints (IK): the first print needs nothing; a reprint needs a reason (reprint_reason_required). */
export const wristbandPrintRequest = z.object({ reason: optionalText(200) }).strict();
/** POST /admissions/:id/cancel: STARTED or ALLOTTED only. */
export const cancelInpatientAdmissionRequest = z.object({ version: rowVersion, reason: reason("Say why the admission is cancelled") }).strict();

// ---- Receiving the patient in the ward (initial nursing assessment)
const vital = (min, max, unit) => measurement(min, max, 0, unit);
const respiratoryRate = vital(NURSING_VITAL_LIMITS.respiratoryRate.min, NURSING_VITAL_LIMITS.respiratoryRate.max, "per minute");
const pain = vital(NURSING_VITAL_LIMITS.pain.min, NURSING_VITAL_LIMITS.pain.max, "out of 10");

const assessment = z
  .object({
    temperature: temperatureInput.nullable().default(null),
    pulse: measurement(VITAL_LIMITS.pulse.min, VITAL_LIMITS.pulse.max, 0, "per minute"),
    systolic: measurement(VITAL_LIMITS.systolic.min, VITAL_LIMITS.systolic.max, 0, "mmHg"),
    diastolic: measurement(VITAL_LIMITS.diastolic.min, VITAL_LIMITS.diastolic.max, 0, "mmHg"),
    respiratoryRate,
    spo2: measurement(VITAL_LIMITS.spo2.min, VITAL_LIMITS.spo2.max, 0, "%"),
    pain,
    consciousness: z.enum(CONSCIOUSNESS_LEVELS, { error: "Choose the level of consciousness" }),
    mobility: z.enum(MOBILITY_LEVELS, { error: "Choose the mobility" }),
    fallRisk: z.enum(RISK_LEVELS, { error: "Choose the fall risk" }),
    pressureRisk: z.enum(RISK_LEVELS, { error: "Choose the pressure-area risk" }),
    diet: z.enum(DIET_KINDS, { error: "Choose the diet" }),
    dietNote: noteText(200).default(null),
    belongings: noteText(300).default(null),
    /** "Wristband checked against the patient". false is accepted here and refused by the server as 422 wristband_check_required. */
    identityChecked: z.boolean({ error: "Confirm the wristband was checked against the patient" }),
    allergiesReviewed: z.boolean({ error: "Say whether the allergies were reviewed" }),
  })
  .strict()
  .refine((a) => (a.systolic === null) === (a.diastolic === null), { error: "Enter both the systolic and the diastolic pressure", path: ["diastolic"], when: (p) => p.issues.length === 0 })
  .refine((a) => a.systolic === null || a.diastolic === null || a.diastolic < a.systolic, { error: "The diastolic pressure must be below the systolic", path: ["diastolic"], when: (p) => p.issues.length === 0 })
  .refine((a) => a.diet !== "SPECIAL" || a.dietNote !== null, { error: "Describe the special diet", path: ["dietNote"] })
  .refine((a) => a.diet === "SPECIAL" || a.dietNote === null, { error: "A diet note is only for a special diet", path: ["dietNote"] })
  .refine((a) => ["temperature", "pulse", "systolic", "respiratoryRate", "spo2"].some((k) => a[k] !== null), { error: "Enter at least one vital sign", when: (p) => p.issues.length === 0 });
export const nursingAssessmentInput = assessment;

/** POST /admissions/:id/receive (IK): ALLOTTED admission in the nurse's unit; saving sets IN_WARD. */
export const receivePatientRequest = z.object({ version: rowVersion, assessment }).strict();

// ---- Deposit waiver (approval kind inpatient.deposit_waiver)
/** POST /admissions/:id/deposit-waivers (IK): the amount is the shortfall the server computes now, never typed. */
export const depositWaiverRequest = z.object({ version: rowVersion, reason: reason("Say why the deposit is waived") }).strict();
/** The approval payload the Review screen reads (and the approver signs the hash of). */
export const depositWaiverPayload = z
  .object({
    admissionId: uuid("Not a valid admission id"),
    admissionNo: z.string(),
    patient: z.object({ id: uuid("Not a valid patient id"), uhid: z.string(), fullName: z.string() }).strict(),
    bedClass,
    className: z.string(),
    minimumPaise: z.int().min(0),
    depositedPaise: z.int().min(0),
    shortByPaise: z.int().min(1),
    reason: z.string(),
  })
  .strict();

// ---- Transfers
/** POST /admissions/:id/transfers (IK): the doctor asks; unitId optionally names the ward. */
export const requestTransferRequest = z
  .object({
    wardType: bedClass,
    unitId: uuid("Choose the ward").nullable().default(null),
    reason: reason("Say why the patient is moved"),
    urgency: z.enum(ADMISSION_URGENCIES, { error: "Choose Routine or Urgent" }),
  })
  .strict();
/** POST /transfers/:id/hold: a bed of the requested type; a different class needs classDifferenceReason. */
export const holdTransferBedRequest = z.object({ bedId: uuid("Choose a bed"), version: rowVersion, classDifferenceReason: bedClassReason }).strict();
/** POST /transfers/:id/release and POST /transfers/:id/receive. For receive, wristbandChecked false is refused as 422 wristband_check_required. */
export const releaseTransferBedRequest = z.object({ version: rowVersion }).strict();
export const receiveTransferRequest = z.object({ version: rowVersion, wristbandChecked: z.boolean({ error: "Confirm the wristband was checked against the patient" }) }).strict();
/** POST /transfers/:id/cancel: REQUESTED or BED_HELD. */
export const cancelTransferRequest = z.object({ version: rowVersion, reason: reason("Say why the transfer is cancelled") }).strict();

// ---- Beds
export const blockBedRequest = z.object({ version: rowVersion, reason: requiredText(BED_BLOCK_REASON_MAX, 3, "Say why the bed is blocked") }).strict();
export const unblockBedRequest = z.object({ version: rowVersion }).strict();
export const startCleaningRequest = z.object({ version: rowVersion }).strict();
export const cleaningDoneRequest = z.object({ version: rowVersion }).strict();

// ---- Searches and queries
const ADMISSION_FILTER_STATUSES = INPATIENT_ADMISSION_STATUSES;
/** POST /admissions/search: every field optional; text is an IP number, a UHID or a name. */
export const admissionSearchRequest = z
  .object({
    statuses: z.array(z.enum(ADMISSION_FILTER_STATUSES, { error: "Choose a status" })).max(5).optional(),
    unitId: uuid("Choose the ward").optional(),
    departmentId: uuid("Choose the department").optional(),
    text: searchText.optional(),
    cursor: listCursor.optional(),
  })
  .strict();
/** POST /transfers/search: statuses default to the live ones (REQUESTED, BED_HELD). */
export const transferSearchRequest = z
  .object({
    statuses: z.array(z.enum(TRANSFER_STATUSES, { error: "Choose a status" })).min(1).max(4).default(["REQUESTED", "BED_HELD"]),
    unitId: uuid("Choose the ward").optional(),
    cursor: listCursor.optional(),
  })
  .strict();
/**
 * GET /beds/board. chooseFor = "admission:<uuid>" or "transfer:<uuid>" puts the board in "choose a bed" mode (tiles then carry
 * allottable). Ids only in the query, never patient data.
 */
const chooseFor = z
  .string({ error: "Not a valid choice" })
  .regex(/^(admission|transfer):[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, "Not a valid choice")
  .overwrite((s) => s.toLowerCase());
export const boardQuery = z
  .object({
    unitId: uuid("Choose the ward").optional(),
    bedClass: bedClass.optional(),
    state: z.enum(BED_STATES, { error: "Choose a bed state" }).optional(),
    chooseFor: chooseFor.optional(),
  })
  .strict();
export const toCleanQuery = z.object({ unitId: uuid("Choose the ward").optional() }).strict();
export const censusQuery = z.object({}).strict();
export const operationsBoardQuery = z.object({}).strict();

