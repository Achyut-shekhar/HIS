// The visit as the API shows it (Visit in shared/src/contracts/opd.js), built
// in one place for every route that answers with a visit. The fee comes from
// billing (feesOfVisits); its amount only for a user who may see amounts
// (front office never sees prices: slice 2 open question 11).
import { Prisma } from "@prisma/client";
import { visitDayState } from "@his/shared/dates";
import { ageText } from "@his/shared/patient-rules";
import { feesOfVisits } from "#modules/billing/index.js";

/** Whether the signed-in user may see fee amounts: billing.payment.collect or billing.charge.read, hospital-wide. */
export const seesAmounts = (auth) =>
  auth?.permissions?.get("billing.payment.collect")?.all === true || auth?.permissions?.get("billing.charge.read")?.all === true;

/** The patient as visit screens show them. */
export const patientOf = (r, today) => ({
  id: r.patientId,
  uhid: r.uhid,
  fullName: r.patientName,
  sex: r.sex,
  ageText: ageText(r.birthDate, today, { estimated: r.birthDateEstimated === true }),
});

const iso = (d) => (d ? d.toISOString() : null);

/** { no, issuedAt } or null. */
export const tokenOf = (r) => (r.tokenNo === null ? null : { no: r.tokenNo, issuedAt: iso(r.tokenIssuedAt) });

/**
 * The fee as the view shows it: the amount only when `withAmount`; the
 * receipt when paid. A cancelled visit owes nothing: { status: "CANCELLED" } (its fee charge is reversed, slice 10a).
 * For a user who may see amounts (withAmount) the fee also carries the fee charge's id (chargeId), what is payable
 * after an approved discount (payablePaise), the live discount ({ id, status, amountPaise, reasonCode }) and refund
 * ({ id, status, number }), each null when there is none.
 */
export function feeView(fee, withAmount, visitStatus) {
  if (visitStatus === "CANCELLED") return { status: "CANCELLED" };
  // Closed as not seen (slice 9): an unpaid fee was reversed, so nothing is due; a paid one keeps its receipt until its
  // refund is approved (slice 10a), which reverses the charge too.
  if (visitStatus === "NOT_SEEN" && fee?.status !== "PAID") return { status: "CANCELLED" };
  if (!fee) return { status: "NO_TARIFF" }; // never: every visit is charged or excepted when it is created (encounter_charged)
  if (fee.status === "REVERSED") return { status: "CANCELLED" };
  const out = { status: fee.status };
  if (withAmount && fee.amountPaise !== null) out.amountPaise = fee.amountPaise;
  if (fee.status === "PAID") out.receiptId = fee.receiptId;
  if (withAmount && fee.chargeId !== null) {
    out.chargeId = fee.chargeId;
    out.payablePaise = fee.payablePaise;
    out.discount = fee.discount;
    out.refund = fee.refund;
  }
  return out;
}

/** The SELECT list every visit read uses (encounter e, patient p, department d, staff st, billable_service s, price_list pl). */
export const VISIT_COLUMNS = Prisma.sql`
  e.id::text AS id, e.visit_no AS "visitNo", e.status::text AS status, e.version, e.service_date::text AS "serviceDate",
  e.visit_type::text AS "visitType", e.payer_kind::text AS "payerKind", e.panel_reference AS "panelReference",
  e.token_no AS "tokenNo", e.token_issued_at AS "tokenIssuedAt", e.called_at AS "calledAt", e.completed_at AS "completedAt",
  e.cancelled_at AS "cancelledAt", e.cancel_reason AS "cancelReason", e.created_at AS "createdAt",
  e.not_seen_at AS "notSeenAt", e.not_seen_reason AS "notSeenReason", nsu.display_name AS "notSeenByName",
  e.doctor_staff_id::text AS "doctorStaffId", e.price_list_id::text AS "priceListId", e.type::text AS "encounterType",
  p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex, p.birth_date::text AS "birthDate",
  p.birth_date_estimated AS "birthDateEstimated",
  d.id::text AS "departmentId", d.name AS "departmentName",
  st.full_name AS "doctorName",
  s.id::text AS "serviceId", s.name AS "serviceName",
  pl.name AS "priceListName",
  ap.id::text AS "appointmentId", ap.appointment_no AS "appointmentNo", to_char(ap.slot_start, 'HH24:MI') AS "appointmentSlot"`;

export const VISIT_FROM = Prisma.sql`
  FROM encounter e
  JOIN patient p ON p.id = e.patient_id
  JOIN department d ON d.id = e.department_id
  LEFT JOIN staff st ON st.id = e.doctor_staff_id
  JOIN billable_service s ON s.id = e.consultation_service_id
  JOIN price_list pl ON pl.id = e.price_list_id
  LEFT JOIN app_user nsu ON nsu.id = e.not_seen_by_id
  LEFT JOIN opd_appointment ap ON ap.encounter_id = e.id`;

/** The visit view of one row (VISIT_COLUMNS) and its fee. */
export function toVisitView(r, fee, { today, withAmount }) {
  return {
    id: r.id,
    visitNo: r.visitNo,
    status: r.status,
    version: r.version,
    serviceDate: r.serviceDate,
    visitType: r.visitType,
    patient: patientOf(r, today),
    department: { id: r.departmentId, name: r.departmentName },
    // An emergency case (encounterType EMERGENCY, slice 14) has no doctor until one takes it, no token, and no day to end.
    encounterType: r.encounterType,
    doctor: r.doctorStaffId === null ? null : { staffId: r.doctorStaffId, fullName: r.doctorName },
    service: { id: r.serviceId, name: r.serviceName },
    payer: { kind: r.payerKind, priceListName: r.priceListName, reference: r.panelReference },
    token: tokenOf(r),
    fee: feeView(fee, withAmount, r.status),
    times: { createdAt: iso(r.createdAt), calledAt: iso(r.calledAt), completedAt: iso(r.completedAt), cancelledAt: iso(r.cancelledAt) },
    cancelReason: r.cancelReason,
    dayState: r.encounterType === "EMERGENCY" ? (r.status === "COMPLETED" ? "CLOSED" : "OPEN") : visitDayState(r, today),
    notSeenAt: iso(r.notSeenAt),
    notSeenReason: r.notSeenReason,
    notSeenBy: r.notSeenByName === null ? null : { fullName: r.notSeenByName },
    // Slice 18: the appointment this visit was checked in from (no phone, no caller).
    appointment: r.appointmentId ? { id: r.appointmentId, appointmentNo: r.appointmentNo, slotStart: r.appointmentSlot } : null,
  };
}

/** One visit's view, or null. `db` is the caller's transaction or client. */
export async function loadVisitView(db, id, { today, withAmount }) {
  const [row] = await db.$queryRaw`SELECT ${VISIT_COLUMNS} ${VISIT_FROM} WHERE e.id = ${id}::uuid`;
  if (!row) return null;
  const fees = await feesOfVisits(db, [row.id]);
  return toVisitView(row, fees.get(row.id), { today, withAmount });
}
