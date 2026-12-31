// Inpatient rules both sides need (Phase 2 slice 16, spec AD3 to AD11): the enums, the bed state machine, the bed
// reservation expiry, the deposit status, the low-balance rule, the day of stay and the estimate totals.
// Pure: "now" is always passed in (an ISO instant string or a Date). Dates are YYYY-MM-DD in hospital time.
import { daysBetween, hospitalDate } from "./dates.js";

// ---- Enums
export const BED_STATES = Object.freeze(["VACANT_CLEAN", "RESERVED", "OCCUPIED", "VACANT_DIRTY", "CLEANING", "BLOCKED"]);
/** The word each bed state shows on the bed board. */
export const BED_STATE_LABELS = Object.freeze({
  VACANT_CLEAN: "Vacant",
  RESERVED: "Reserved",
  OCCUPIED: "Occupied",
  VACANT_DIRTY: "To clean",
  CLEANING: "Cleaning",
  BLOCKED: "Blocked",
});
/** Stay statuses of a portal admission (the admission REQUEST has its own list, ADMISSION_STATUSES in outcome.js). */
export const INPATIENT_ADMISSION_STATUSES = Object.freeze(["STARTED", "ALLOTTED", "IN_WARD", "CANCELLED", "ENDED"]);
export const INPATIENT_ADMISSION_STATUS_LABELS = Object.freeze({
  STARTED: "Started",
  ALLOTTED: "Bed allotted",
  IN_WARD: "In ward",
  CANCELLED: "Cancelled",
  ENDED: "Stay ended",
});
/** Statuses in which an admission is live (counts against "one live admission per patient and per request"). */
export const LIVE_ADMISSION_STATUSES = Object.freeze(["STARTED", "ALLOTTED", "IN_WARD"]);
/** The admission can still be cancelled (before the ward received the patient). */
export const CANCELLABLE_ADMISSION_STATUSES = Object.freeze(["STARTED", "ALLOTTED"]);
export const TRANSFER_STATUSES = Object.freeze(["REQUESTED", "BED_HELD", "DONE", "CANCELLED"]);
export const TRANSFER_STATUS_LABELS = Object.freeze({ REQUESTED: "Waiting for a bed", BED_HELD: "Bed held", DONE: "Done", CANCELLED: "Cancelled" });
export const LIVE_TRANSFER_STATUSES = Object.freeze(["REQUESTED", "BED_HELD"]);
/** Ward types and bed classes are the same five codes (bed_class.code matches InpatientWardType). */
export const BED_CLASSES = Object.freeze(["GENERAL", "SEMI_PRIVATE", "PRIVATE", "HDU", "ICU"]);
export const BED_CLASS_LABELS = Object.freeze({ GENERAL: "General", SEMI_PRIVATE: "Semi-private", PRIVATE: "Private", HDU: "HDU", ICU: "ICU" });
export const CONSENT_KINDS = Object.freeze(["GENERAL"]);
export const CONSENT_SIGNER_KINDS = Object.freeze(["PATIENT", "RELATIVE"]);
export const CONSENT_LANGUAGES = Object.freeze(["ENGLISH", "HINDI", "OTHER"]);
export const CONSCIOUSNESS_LEVELS = Object.freeze(["ALERT", "VOICE", "PAIN", "UNRESPONSIVE"]);
export const MOBILITY_LEVELS = Object.freeze(["INDEPENDENT", "ASSISTED", "BEDBOUND"]);
export const RISK_LEVELS = Object.freeze(["LOW", "HIGH"]);
export const DIET_KINDS = Object.freeze(["NORMAL", "NIL_BY_MOUTH", "SPECIAL"]);
export const DEPOSIT_STATUSES = Object.freeze(["MET", "SHORT", "NOT_NEEDED_EMERGENCY", "NOT_NEEDED_PANEL", "WAIVED", "WAIVER_PENDING"]);
/** The words the admission page shows ({amount} is filled in for SHORT: "Short by ₹X"). */
export const DEPOSIT_STATUS_LABELS = Object.freeze({
  MET: "Met",
  SHORT: "Short",
  NOT_NEEDED_EMERGENCY: "Not needed: emergency admission",
  NOT_NEEDED_PANEL: "Not needed: panel admission",
  WAIVED: "Waived",
  WAIVER_PENDING: "Waiver waiting for approval",
});
export const RECEIPT_KINDS = Object.freeze(["CHARGES", "DEPOSIT", "SETTLEMENT"]);
/** The kind of a refund: of one charge (as before) or of a whole deposit receipt. */
export const REFUND_KINDS = Object.freeze(["CHARGE", "DEPOSIT"]);
export const WRISTBAND_PRINT_KINDS = Object.freeze(["FIRST", "REPRINT"]);
export const RESERVATION_RELEASE_REASONS = Object.freeze(["RELEASED", "EXPIRED", "ALLOTTED", "CANCELLED"]);
export const RESERVATION_STATES = Object.freeze(["LIVE", "EXPIRED", "RELEASED"]);
/** Why a bed changed state: the `via` of an allowed transition, stored on bed_state_event.reason_code. */
export const BED_TRANSITION_VIAS = Object.freeze(["RESERVE", "RELEASE", "EXPIRE", "ALLOT", "STAY_ENDED", "STAY_VOIDED", "START_CLEANING", "MARK_READY", "BLOCK", "UNBLOCK"]);
export const OPERATIONS_REFRESH_SECONDS = 30;
export const BED_BOARD_REFRESH_SECONDS = 20;
export const DEPOSITS_REFRESH_SECONDS = 30;

// ---- Limits
export const ESTIMATE_DAYS_MIN = 1;
export const ESTIMATE_DAYS_MAX = 60;
export const ESTIMATE_QUANTITY_MAX = 99;
export const ESTIMATE_EXTRAS_MAX = 30;
export const REASON_MAX = 300;
/** A reservation holds a bed this many hours (AD17 item 4). A transfer's hold has no expiry. */
export const RESERVATION_HOURS = 4;
export const NURSING_VITAL_LIMITS = Object.freeze({ respiratoryRate: Object.freeze({ min: 4, max: 80 }), pain: Object.freeze({ min: 0, max: 10 }) });

// ---- Bed state machine (AD11)
/** BED_TRANSITIONS[from][to] = the vias allowed for that step. Anything absent is refused. The database enforces the same table. */
export const BED_TRANSITIONS = Object.freeze({
  VACANT_CLEAN: Object.freeze({ RESERVED: Object.freeze(["RESERVE"]), OCCUPIED: Object.freeze(["ALLOT"]), BLOCKED: Object.freeze(["BLOCK"]) }),
  RESERVED: Object.freeze({ VACANT_CLEAN: Object.freeze(["RELEASE", "EXPIRE"]), OCCUPIED: Object.freeze(["ALLOT"]) }),
  OCCUPIED: Object.freeze({ VACANT_DIRTY: Object.freeze(["STAY_ENDED"]), VACANT_CLEAN: Object.freeze(["STAY_VOIDED"]) }),
  VACANT_DIRTY: Object.freeze({ CLEANING: Object.freeze(["START_CLEANING"]), BLOCKED: Object.freeze(["BLOCK"]) }),
  CLEANING: Object.freeze({ VACANT_CLEAN: Object.freeze(["MARK_READY"]), BLOCKED: Object.freeze(["BLOCK"]) }),
  BLOCKED: Object.freeze({ VACANT_DIRTY: Object.freeze(["UNBLOCK"]) }),
});

/** True when a bed may go `from` -> `to` (and, when `via` is given, for that reason). Unknown states are refused. */
export function canTransition(from, to, via) {
  const row = Object.hasOwn(BED_TRANSITIONS, from) ? BED_TRANSITIONS[from] : undefined;
  const vias = row && Object.hasOwn(row, to) ? row[to] : undefined;
  if (!vias) return false;
  return via === undefined ? true : vias.includes(via);
}
/** The states a bed in `from` may go to. */
export function nextBedStates(from) {
  return Object.hasOwn(BED_TRANSITIONS, from) ? Object.keys(BED_TRANSITIONS[from]) : [];
}
/** States from which the ward nurse may block a bed (spec AD8: VACANT_CLEAN, VACANT_DIRTY, CLEANING). */
export const BLOCKABLE_BED_STATES = Object.freeze(["VACANT_CLEAN", "VACANT_DIRTY", "CLEANING"]);

// ---- Time helpers
function ms(instant) {
  const t = instant instanceof Date ? instant.getTime() : new Date(instant).getTime();
  if (!Number.isFinite(t)) throw new TypeError("expected a valid instant");
  return t;
}

// ---- Reservations (AD4 item 5)
/** The instant a reservation made at `reservedAt` expires: exactly RESERVATION_HOURS later, as an ISO string. */
export function reservationExpiresAt(reservedAt, hours = RESERVATION_HOURS) {
  return new Date(ms(reservedAt) + hours * 3_600_000).toISOString();
}
/**
 * LIVE, EXPIRED or RELEASED. `reservation` is { expiresAt | null, releasedAt | null }. A reservation with no expiry (a
 * transfer's hold) is LIVE until released. It is live up to, not including, expiresAt: at exactly expiresAt it is EXPIRED.
 */
export function reservationState(reservation, now) {
  if (reservation.releasedAt) return "RELEASED";
  if (reservation.expiresAt === null || reservation.expiresAt === undefined) return "LIVE";
  return ms(now) < ms(reservation.expiresAt) ? "LIVE" : "EXPIRED";
}
/**
 * Whether `bed` ({ state, reservation: { expiresAt, releasedAt } | null }) counts as available at `now`: a clean vacant
 * bed, or one RESERVED whose reservation has expired (the board shows it as available again; no job is needed).
 */
export function isBedAvailable(bed, now) {
  if (bed.state === "VACANT_CLEAN") return true;
  return bed.state === "RESERVED" && bed.reservation !== null && bed.reservation !== undefined && reservationState(bed.reservation, now) === "EXPIRED";
}
/**
 * Whether `admissionId` may be allotted this bed now: it is available, or RESERVED live for that same admission
 * (`bed.reservation.admissionId`). A bed held for a transfer is allotted through that transfer, not here.
 */
export function canAllotBed(bed, admissionId, now) {
  if (isBedAvailable(bed, now)) return true;
  return bed.state === "RESERVED" && bed.reservation !== null && bed.reservation !== undefined && bed.reservation.admissionId === admissionId && reservationState(bed.reservation, now) === "LIVE";
}

// ---- Deposits (AD4 item 3, AD5, AD17)
/**
 * The deposit status of an admission. `depositedPaise` is deposits received less deposit refunds paid.
 * `waiver` is null, "PENDING" or "APPROVED". Emergency wins over panel; a cash admission is MET when the
 * deposits reach the minimum (even with a waiver), otherwise WAIVED (approved), WAIVER_PENDING or SHORT.
 * Returns { status, shortByPaise }: shortByPaise is the shortfall for SHORT, WAIVER_PENDING and WAIVED, otherwise 0.
 */
export function depositStatus({ payerKind, isEmergency, minimumPaise, depositedPaise, waiver = null }) {
  if (isEmergency) return { status: "NOT_NEEDED_EMERGENCY", shortByPaise: 0 };
  if (payerKind !== "CASH") return { status: "NOT_NEEDED_PANEL", shortByPaise: 0 };
  const shortByPaise = Math.max(0, minimumPaise - depositedPaise);
  if (shortByPaise === 0) return { status: "MET", shortByPaise: 0 };
  if (waiver === "APPROVED") return { status: "WAIVED", shortByPaise };
  if (waiver === "PENDING") return { status: "WAIVER_PENDING", shortByPaise };
  return { status: "SHORT", shortByPaise };
}
/** The statuses that let a bed be allotted. */
export const DEPOSIT_ALLOWS_ALLOTMENT = Object.freeze(["MET", "NOT_NEEDED_EMERGENCY", "NOT_NEEDED_PANEL", "WAIVED"]);
export const depositAllowsAllotment = (status) => DEPOSIT_ALLOWS_ALLOTMENT.includes(status);
/** A waiver may be asked for only while a cash, non-emergency admission is SHORT. */
export const canAskForWaiver = (status) => status === "SHORT";
/** A deposit may be taken while the admission is live, and a refund proposed only for a CANCELLED one. */
export const canTakeDeposit = (admissionStatus) => LIVE_ADMISSION_STATUSES.includes(admissionStatus);
export const canRefundDeposit = (admissionStatus) => admissionStatus === "CANCELLED";

/**
 * Balance of an admission in paise (can be negative): deposit receipts - deposit refunds paid - (charges - reversals
 * - approved discounts). All arguments are integer paise >= 0.
 */
export function admissionBalancePaise({ depositsPaise, depositRefundsPaidPaise, netChargesPaise }) {
  for (const n of [depositsPaise, depositRefundsPaidPaise, netChargesPaise]) if (!Number.isSafeInteger(n) || n < 0) throw new TypeError("expected whole paise from 0");
  return depositsPaise - depositRefundsPaidPaise - netChargesPaise;
}
/** Low balance (AD5): a cash, non-emergency admission whose balance is below the bed class's low-balance threshold. */
export function isLowBalance({ payerKind, isEmergency, balancePaise, lowBalancePaise }) {
  return payerKind === "CASH" && !isEmergency && balancePaise < lowBalancePaise;
}

// ---- Day of stay
/** The day of stay: 1 on the hospital date the stay started, 2 the next hospital date, and so on (hospital midnight, 00:00 IST = 18:30 UTC). */
export function dayOfStay(startedAt, now) {
  const start = hospitalDate(new Date(ms(startedAt)));
  const today = hospitalDate(new Date(ms(now)));
  return Math.max(1, daysBetween(start, today) + 1);
}

// ---- Estimate
/** A line total in paise: quantity x unit price, or null when the service has no price ("Price not set"). */
export function estimateLineTotalPaise(quantity, unitPricePaise) {
  if (unitPricePaise === null || unitPricePaise === undefined) return null;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(unitPricePaise) || unitPricePaise < 0) throw new TypeError("expected a whole quantity and whole paise");
  const total = quantity * unitPricePaise;
  if (!Number.isSafeInteger(total)) throw new TypeError("line total too large");
  return total;
}
/** The estimate total: priced lines only; a line with lineTotalPaise null is left out. */
export function estimateTotalPaise(lines) {
  return lines.reduce((sum, l) => sum + (l.lineTotalPaise ?? 0), 0);
}
