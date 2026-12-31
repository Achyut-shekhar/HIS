// The pharmacy.high_alert_check approval kind (slice 20, M5). A pharmacist verifies a high-alert medicine order (insulin, heparin, potassium
// chloride, morphine) and that asks a SECOND pharmacist to check it: the order waits as AWAITING_SECOND_CHECK and the second pharmacist
// approves (the order is VERIFIED, second_checked_by recorded) or rejects it (the order is REJECTED with the reason) in the Approvals inbox.
// The database refuses the same person twice (approval_request_maker_checker for the request, HIS28 for the order). Approving needs a
// re-authentication within 5 minutes (requiresRecentAuth: most robust; the cost is a password re-entry). A request whose order was stopped
// meanwhile (or whose patient left the ward) cannot be approved: annotate says blockedBy, apply is 409 order_state_changed. Lock order in
// apply: the kind's lock and the request (the engine), then the admission, then the order.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import * as repo from "./medication-orders.repo.js";
import { buildRows, HIGH_ALERT_KIND } from "./order-rows.js";
import { ordersByIds } from "./order-view.js";

export const HIGH_ALERT_LOCK = "pharmacy.medication";
export { HIGH_ALERT_KIND };

const WORDS = {
  order_stopped: "The order was stopped: reject this request",
  order_changed: "The order is no longer waiting for a second check: reject this request",
  not_in_ward: "The patient is no longer in the ward: reject this request",
};

/** Why the request cannot be approved now, or null (reads the order and its admission). */
async function staleOf(db, orderId) {
  const [row] = await db.$queryRaw`
    SELECT o.status::text AS status, a.status::text AS "admissionStatus" FROM ip_med_order o JOIN admission a ON a.id = o.admission_id WHERE o.id = ${orderId}::uuid`;
  if (!row) throw new Error("pharmacy.high_alert_check: no such order"); // never deleted: a bug
  if (row.status === "STOPPED") return "order_stopped";
  if (row.status !== "AWAITING_SECOND_CHECK") return "order_changed";
  if (row.admissionStatus !== "IN_WARD") return "not_in_ward";
  return null;
}

/** What the approver signs: the immutable facts of the order (never its status or version, which move). Names are left out. */
async function payload(db, orderId) {
  const [o] = await db.$queryRaw`
    SELECT admission_id::text AS "admissionId", patient_id::text AS "patientId", item_id::text AS "itemId", generic_id::text AS "genericId", dose::text AS dose,
           dose_unit::text AS "doseUnit", route::text AS route, frequency::text AS frequency, start_at AS "startAt", stop_at AS "stopAt", days,
           first_dose_now AS "firstDoseNow", indication, min_interval_hours AS "minIntervalHours", verified_by_staff_id::text AS "verifiedById"
      FROM ip_med_order WHERE id = ${orderId}::uuid`;
  if (!o) throw new Error("pharmacy.high_alert_check: no such order"); // never deleted: a bug
  return { ...o, startAt: o.startAt.toISOString(), stopAt: o.stopAt ? o.stopAt.toISOString() : null };
}

/** The detail GET /approvals/:id shows: the order row as the pharmacy list shows it, who verified first, and why it cannot be approved now (while PENDING). */
async function describe(db, request, { now = new Date(), actor } = {}) {
  // The detail shows the patient (name, UHID, allergies, ward, bed): opening it is an access to the admission, logged for the reader (as the pharmacy's list does).
  if (actor?.userId && typeof db.$transaction === "function") {
    return withTx(db, { userId: actor.userId }, async (tx) => {
      const admissionId = await repo.admissionOfOrder(tx, request.subjectId);
      if (admissionId) await recordAccess(tx, "admission", admissionId);
      return describeOrder(tx, request, now);
    });
  }
  return describeOrder(db, request, now);
}

async function describeOrder(db, request, now) {
  const [order] = await ordersByIds(db, [request.subjectId]);
  const [row] = await buildRows(db, [order], { now, canVerify: false, staffId: null });
  const stale = request.status === "PENDING" ? await staleOf(db, request.subjectId) : null;
  return { orderId: order.id, firstVerifiedBy: row.order.verification.verifiedBy, firstVerifiedAt: row.order.verification.verifiedAt, ...row, stale, staleWords: stale ? WORDS[stale] : null, today: hospitalDate(now) };
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) out.set(r.id, { blockedBy: r.status === "PENDING" ? ((await staleOf(db, r.subjectId)) === null ? null : PROBLEM.ORDER_STATE_CHANGED) : null });
  return out;
}

/** Approves: re-checks under the locks, then AWAITING_SECOND_CHECK -> VERIFIED (the guard records the second checker and refuses the first verifier). */
async function apply(tx, request) {
  const admissionId = await repo.admissionOfOrder(tx, request.subjectId);
  if (!admissionId) throw new Error("pharmacy.high_alert_check: no such order"); // a bug
  const admission = await repo.lockAdmission(tx, admissionId);
  const order = await repo.lockOrder(tx, request.subjectId);
  if (!admission || !order) throw new Error("pharmacy.high_alert_check: order or admission cannot be read"); // a bug
  if (order.status !== "AWAITING_SECOND_CHECK" || admission.status !== "IN_WARD") {
    throw new HttpProblem(409, PROBLEM.ORDER_STATE_CHANGED, order.status === "STOPPED" ? WORDS.order_stopped : admission.status !== "IN_WARD" ? WORDS.not_in_ward : WORDS.order_changed);
  }
  if ((await repo.moveOrder(tx, { id: order.id, from: "AWAITING_SECOND_CHECK", to: "VERIFIED", version: order.version })) !== 1) {
    throw new Error("pharmacy.high_alert_check: the locked order did not change"); // locked and re-read: a bug
  }
  return { orderId: order.id, admissionId };
}

/** A rejection or a withdrawal: the order is REJECTED (with the note, or a standard reason) while it still waits; one already stopped stays stopped. */
async function onDecided(tx, request, { action }) {
  const admissionId = await repo.admissionOfOrder(tx, request.subjectId);
  if (!admissionId) throw new Error("pharmacy.high_alert_check: no such order"); // a bug
  await repo.lockAdmission(tx, admissionId);
  const order = await repo.lockOrder(tx, request.subjectId);
  if (!order || order.status !== "AWAITING_SECOND_CHECK") return;
  const reason = (request.decisionNote ?? "").trim().length >= 3 ? request.decisionNote.trim().slice(0, 200) : action === "withdraw" ? "Second check withdrawn" : "Rejected at the second check";
  if ((await repo.moveOrder(tx, { id: order.id, from: "AWAITING_SECOND_CHECK", to: "REJECTED", version: order.version, reason })) !== 1) {
    throw new Error("pharmacy.high_alert_check: the locked order did not change"); // a bug
  }
}

/** The kind createPharmacyModule registers. */
export const highAlertCheckKind = Object.freeze({
  kind: HIGH_ALERT_KIND,
  title: "High-alert medicine second check",
  approvePermission: "pharmacy.medication.verify",
  readPermission: "pharmacy.medication.verify",
  lockName: HIGH_ALERT_LOCK,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  apply,
  onDecided,
});
