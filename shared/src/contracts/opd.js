// Request schemas for /api/v1/opd (OPD visits, the fee payment, the queues),
// shared by the API (validation) and the web app (form checks), so a rule is
// written once. Every object is strict: an unknown key (amountPaise,
// priceListId on a cash payer, tokenNo, status, ...) is a 422, never silently
// dropped. Messages never repeat the typed value. Nothing here carries a
// price: the server prices the consultation from the tariff (resolvePrices),
// and the payment states only the amount the cashier's screen showed.
//
// The answers, for the screens (the API builds them in one place each):
//
// Visit, answered as { visit } by GET /opd/visits/:id, POST
// /opd/patients/:patientId/visits (201, with Location), cancel, call and
// finish, and as the payment's `visit`:
//   { id, visitNo, status, version, serviceDate, visitType,
//     patient: { id, uhid, fullName, sex, ageText },
//     department: { id, name }, doctor: { staffId, fullName }, service: { id, name },
//     payer: { kind, priceListName, reference },
//     token: { no, issuedAt } | null,
//     fee: { status: FEE_STATUSES, amountPaise?, receiptId? },
//     times: { createdAt, calledAt, completedAt, cancelledAt }, cancelReason,
//     dayState: VISIT_DAY_STATES (slice 9),
//     notSeenAt, notSeenReason, notSeenBy: { fullName } (null unless status NOT_SEEN),
//     appointment: { id, appointmentNo, slotStart } | null (slice 18: the appointment it was checked in from) }
//   fee.amountPaise is present only for a user holding billing.payment.collect
//   or billing.charge.read (front office never sees prices); receiptId when PAID.
//   A cancelled visit's fee is { status: "CANCELLED" } (no amount, no receipt):
//   nothing is due, whatever its charge says (a REVERSAL comes with refunds).
//
// VisitSummary (GET /opd/patients/:patientId/visits):
//   { visits: [{ id, visitNo, status, serviceDate, visitType, department, doctor, service, token, fromUhid: string | null (the UHID of a merged record the visit was made on, else null) }],
//     lastVisits: [{ department: { id, name }, serviceDate, visitId }] }
//   visits: the last VISIT_HISTORY_DAYS days, newest first; lastVisits: the
//   latest visit that was not cancelled, per department, at any time.
//
// Dues (GET /opd/dues): { serviceDate, dues: [{ visitId, visitNo, version, createdAt,
//   patient: { id, uhid, fullName, sex, ageText }, department, doctor, service, amountPaise }] }
//   today's REGISTERED cash visits, oldest first.
//
// Payment (POST /opd/visits/:id/payment): 201 { receipt, visit } (receipt as
//   GET /billing/receipts/:id gives it).
//
// My queue (GET /opd/queue/mine): { serviceDate, visits: [{ id, visitNo, version, status,
//   visitType, token: { no, issuedAt }, patient: { id, uhid, fullName, sex, ageText },
//   service: { id, name }, times: { calledAt, completedAt }, waitingMinutes,
//   appointment: { slotStart: "HH:MM" } | null }] }  (the appointment the visit was checked in from, slice 18)
//   WAITING in token order, then IN_CONSULTATION, then COMPLETED; waitingMinutes
//   only while WAITING (else null).
//
// OPD queues (GET /opd/queues): { serviceDate, doctors: [{ doctor: { staffId, fullName },
//   department: { id, name }, waiting, inConsultation, completed, longestWaitMinutes,
//   appointmentsBooked, appointmentsCheckedIn }] }
//   longestWaitMinutes null when nobody is waiting. appointmentsBooked/CheckedIn: the doctor's live
//   appointments of today (slice 18); a doctor with appointments and no visit yet is listed with zero counts of visits.
//
// Departments (GET /opd/departments): { departments: [{ id, code, name }] }
// Options (GET /opd/departments/:id/options): { doctors: [{ staffId, fullName }],
//   services: [{ id, code, name }], panels: [{ id, code, name, payerType }] }
import { z } from "zod";
import { DOCTOR_INELIGIBLE_REASONS, PAYMENT_MODES, paymentReference, shortLabel } from "./billing.js";
import { MAX_CASH_PAISE, MAX_REFERENCE_LENGTH } from "../billing-limits.js";
import { emptyRequest, hold, listCursor, orNull, requiredText, rowVersion, uuid } from "./common.js";

export { PAYMENT_MODES } from "./billing.js";

export const VISIT_TYPES = Object.freeze(["NEW", "FOLLOW_UP"]);
/**
 * REGISTERED (fee due) -> WAITING (token issued) -> IN_CONSULTATION -> COMPLETED;
 * REGISTERED or WAITING -> CANCELLED while no receipt exists (a cancelled visit keeps its token, if it had one).
 */
export const VISIT_STATUSES = Object.freeze(["REGISTERED", "WAITING", "IN_CONSULTATION", "COMPLETED", "CANCELLED", "NOT_SEEN"]);
/**
 * Slice 9: where a visit stands at its day's end (visitDayState in dates.js), on every visit the API returns.
 * OPEN: its day is today. CLOSED: its day ended and it is COMPLETED, CANCELLED or NOT_SEEN. LEFT_OPEN: its day
 * ended and it is REGISTERED, WAITING or IN_CONSULTATION. GET /opd/visits/left-open lists only LEFT_OPEN.
 */
export const VISIT_DAY_STATES = Object.freeze(["OPEN", "CLOSED", "LEFT_OPEN"]);
export const PAYER_KINDS = Object.freeze(["CASH", "PANEL"]);
/** What the visit view says about the consultation fee (CANCELLED: the visit was cancelled, so nothing is due). */
export const FEE_STATUSES = Object.freeze(["DUE", "PAID", "PANEL", "FREE", "NO_TARIFF", "CANCELLED"]);
/**
 * Why a doctor cannot take a new OPD visit (409 doctor_not_eligible { reason }):
 * billing's four (staff, login, role, registration), then NOT_IN_DEPARTMENT
 * when the doctor's staff record is in another department.
 */
export const OPD_DOCTOR_INELIGIBLE_REASONS = Object.freeze([...DOCTOR_INELIGIBLE_REASONS, "NOT_IN_DEPARTMENT"]);
/** How far back a patient's visit list goes. */
export const VISIT_HISTORY_DAYS = 90;
/** How often the queue screens poll. */
export const QUEUE_REFRESH_SECONDS = 15;

// ---- Params
export const departmentIdParams = z.object({ id: uuid("Not a valid department id") }).strict();
export const visitIdParams = z.object({ id: uuid("Not a valid visit id") }).strict();
export const patientVisitsParams = z.object({ patientId: uuid("Not a valid patient id") }).strict();
/** The OPD lists and queues take no query: "today" is the server's hospital date. */
export const opdNoQuery = emptyRequest;

// ---- New visit (POST /opd/patients/:patientId/visits, with an Idempotency-Key)

/** The panel's policy or authorisation number, as typed (case kept). */
export const panelReference = shortLabel(MAX_REFERENCE_LENGTH, "Enter the panel's reference number");

export const visitPayer = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("CASH") }).strict(),
    z.object({ kind: z.literal("PANEL"), priceListId: uuid("Choose the panel"), reference: panelReference }).strict(),
  ],
  { error: "Choose Cash or a panel" },
);

export const createVisitRequest = z
  .object({
    departmentId: uuid("Choose the department"),
    doctorStaffId: uuid("Choose the doctor"),
    serviceId: uuid("Choose the consultation"),
    visitType: z.enum(VISIT_TYPES, { error: "Choose New or Follow-up" }),
    payer: visitPayer,
    /** A visit made from an open referral (slice 7): the referral must be this patient's, to this department. */
    referralId: uuid("Not a valid referral").nullish(),
  })
  .strict();

// ---- State changes (each sends the version it was based on: stale -> 409 conflict)

/**
 * POST /opd/visits/:id/cancel: a REGISTERED visit, or a WAITING one with no
 * receipt (a panel, free or unpriced visit); 409 invalid_state once the doctor
 * has called the patient in, 409 already_paid { receiptId } when its fee is paid.
 */
export const cancelVisitRequest = z
  .object({
    reason: requiredText(200, 3, "Say why the visit is cancelled"),
    version: rowVersion,
  })
  .strict();

/**
 * POST /opd/visits/:id/not-seen (slice 9): front office closes an earlier day's REGISTERED or WAITING visit as
 * "not seen"; 409 invalid_state for a visit of today or in another status, 409 conflict for a stale version.
 */
export const notSeenRequest = z
  .object({
    reason: requiredText(200, 3, "Say why the visit is closed as not seen"),
    version: rowVersion,
  })
  .strict();

/** GET /opd/visits/left-open?cursor= (slice 9): only a cursor the server gave; no filters. */
export const leftOpenQuery = z.object({ cursor: listCursor.optional() }).strict();

/** POST /opd/visits/:id/call and /finish: the visit's own doctor only, on the visit's own day (an earlier day's: 409 invalid_state). */
export const visitStepRequest = z.object({ version: rowVersion }).strict();

// ---- The fee (POST /opd/visits/:id/payment, with an Idempotency-Key)

const EXPECTED_MESSAGE = "Reload the visit: the amount on your screen is missing";
const NO_REFERENCE = "A cash payment has no reference";
const NEEDS_REFERENCE = "Enter the reference number from the card slip or the UPI screen";

/**
 * The cashier's payment: the mode, the reference (CARD and UPI only), and the
 * amount the screen showed. The server computes the amount due; a different
 * expectedAmountPaise is 409 amount_changed, never a different charge. Zero is
 * allowed: a fee fully covered by an approved discount is settled with no
 * receipt (the screen shows 0), and the server still checks it equals the payable.
 */
export const visitPaymentRequest = z
  .object({
    mode: z.enum(PAYMENT_MODES, { error: "Choose Cash, Card or UPI" }),
    reference: orNull(paymentReference).default(null), // blank means none
    expectedAmountPaise: z.int(hold(EXPECTED_MESSAGE)).min(0, hold(EXPECTED_MESSAGE)).max(MAX_CASH_PAISE, hold(EXPECTED_MESSAGE)),
  })
  .strict()
  .refine((p) => p.mode === "CASH" || p.reference !== null, { error: NEEDS_REFERENCE, path: ["reference"] })
  .refine((p) => p.mode !== "CASH" || p.reference === null, { error: NO_REFERENCE, path: ["reference"] });
