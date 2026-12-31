// What the pharmacist's medicine-order screens read and write (slice 20, M5): the orders by tab with the patient, ward, bed and allergies,
// the admission and order locks, and the verify and reject updates. The pharmacist never reads the chart: this is the whole of what they see.
import { ORDER_COLUMNS, ORDER_FROM } from "./order-view.js";
import { Prisma } from "@prisma/client";

const LIST_LIMIT = 200;

/** The orders of a tab (verify | second-check | rejected), STAT first then oldest; `today` is the hospital date for the rejected tab. */
export function ordersOfTab(db, tab, today) {
  if (tab === "verify") {
    return db.$queryRaw`
      SELECT ${ORDER_COLUMNS} ${ORDER_FROM} JOIN admission a ON a.id = o.admission_id
       WHERE o.status = 'PENDING_VERIFY' AND a.status = 'IN_WARD'
       ORDER BY (o.frequency = 'STAT') DESC, o.ordered_at, o.id LIMIT ${LIST_LIMIT}`;
  }
  if (tab === "second-check") {
    return db.$queryRaw`
      SELECT ${ORDER_COLUMNS} ${ORDER_FROM} JOIN admission a ON a.id = o.admission_id
       WHERE o.status = 'AWAITING_SECOND_CHECK' AND a.status = 'IN_WARD'
       ORDER BY (o.frequency = 'STAT') DESC, o.verified_at, o.id LIMIT ${LIST_LIMIT}`;
  }
  return db.$queryRaw`
    SELECT ${ORDER_COLUMNS} ${ORDER_FROM}
     WHERE o.status = 'REJECTED' AND hospital_date(o.rejected_at) = ${today}::date
     ORDER BY o.rejected_at DESC, o.id LIMIT ${LIST_LIMIT}`;
}

/** The patient, ward and bed of these admissions: Map admission id -> row. */
export async function admissionFacts(db, admissionIds) {
  if (admissionIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT a.id::text AS "admissionId", a.admission_no AS "ipNo", a.status::text AS status, a.encounter_id::text AS "encounterId",
           p.id::text AS "patientId", p.uhid, p.full_name AS "fullName", p.sex::text AS sex, p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated",
           b.id::text AS "bedId", b.code AS "bedCode", u.id::text AS "unitId", u.name AS "unitName",
           EXISTS (SELECT 1 FROM allergy_review r WHERE r.encounter_id = a.encounter_id) AS "allergiesReviewed"
      FROM admission a
      JOIN patient p ON p.id = a.patient_id
      LEFT JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      LEFT JOIN bed b ON b.id = st.bed_id
      LEFT JOIN unit u ON u.id = b.unit_id
     WHERE a.id = ANY(${admissionIds}::uuid[])`;
  return new Map(rows.map((r) => [r.admissionId, r]));
}

/** The active allergies of these patients (and "No known allergies"): Map patient id -> { noKnownAllergies, items }. Through the merged family. */
export async function allergiesOf(db, patientIds) {
  const out = new Map(patientIds.map((id) => [id, { noKnownAllergies: false, items: [] }]));
  for (const id of patientIds) {
    const [state] = await db.$queryRaw`SELECT s.state::text AS state FROM patient_allergy_state s WHERE s.patient_id = ANY(patient_family_ids(${id}::uuid)) ORDER BY s.updated_at DESC LIMIT 1`;
    const items = await db.$queryRaw`
      SELECT substance, reaction, severity::text AS severity FROM patient_allergy
       WHERE patient_id = ANY(patient_family_ids(${id}::uuid)) AND status = 'ACTIVE' ORDER BY substance LIMIT 50`;
    out.set(id, {
      noKnownAllergies: state?.state === "NONE_KNOWN" && items.length === 0,
      items: items.map((a) => ({ substance: a.substance, reaction: a.reaction ?? null, severity: a.severity ?? null })),
    });
  }
  return out;
}

/** The other active orders of these admissions (any status that is not rejected or stopped): Map admission id -> rows. */
export async function activeOrdersOf(db, admissionIds) {
  const out = new Map(admissionIds.map((id) => [id, []]));
  if (admissionIds.length === 0) return out;
  const rows = await db.$queryRaw`
    SELECT o.id::text AS id, o.admission_id::text AS "admissionId", coalesce(i.brand_name, g.name) AS "itemName", o.dose::text AS dose, o.dose_unit::text AS "doseUnit",
           o.route::text AS route, o.frequency::text AS frequency, o.status::text AS status, o.start_at AS "startAt", o.stop_at AS "stopAt"
      FROM ip_med_order o JOIN drug_item i ON i.id = o.item_id JOIN drug_generic g ON g.id = o.generic_id
     WHERE o.admission_id = ANY(${admissionIds}::uuid[]) AND o.status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK', 'VERIFIED')
     ORDER BY o.ordered_at, o.id`;
  for (const r of rows) out.get(r.admissionId).push(r);
  return out;
}

/** The pending second-check requests of these orders: Map order id -> approval request id. */
export async function pendingApprovals(db, kind, orderIds) {
  if (orderIds.length === 0) return new Map();
  const rows = await db.$queryRaw(Prisma.sql`
    SELECT r.subject_id::text AS "orderId", r.id::text AS id FROM approval_request r
     WHERE r.kind = ${kind} AND r.subject_id = ANY(${orderIds}::uuid[]) AND r.status = 'PENDING'`);
  return new Map(rows.map((r) => [r.orderId, r.id]));
}

/** The admission of an order, with its status, or null. */
export async function admissionOfOrder(db, orderId) {
  const [row] = await db.$queryRaw`
    SELECT o.admission_id::text AS "admissionId" FROM ip_med_order o WHERE o.id = ${orderId}::uuid`;
  return row?.admissionId ?? null;
}

/** The admission locked FOR UPDATE: { id, status }, or null. The first lock of every write on an order (as the ward-care features take it). */
export async function lockAdmission(tx, id) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, status::text AS status FROM admission WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** The order locked FOR UPDATE: the fields a move needs, or null. */
export async function lockOrder(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT o.id::text AS id, o.admission_id::text AS "admissionId", o.version, o.status::text AS status, o.high_alert AS "highAlert", o.frequency::text AS frequency,
           o.verified_by_staff_id::text AS "verifiedById", coalesce(i.brand_name, g.name) AS "itemName", o.stopped_at AS "stoppedAt"
      FROM ip_med_order o JOIN drug_item i ON i.id = o.item_id JOIN drug_generic g ON g.id = o.generic_id
     WHERE o.id = ${id}::uuid FOR UPDATE OF o`;
  return row ?? null;
}

/** Moves the order from `from` to `to` at `version` (the guard sets who and when); the rows changed (1 or 0). */
export function moveOrder(tx, { id, from, to, version, reason = null }) {
  if (to === "REJECTED") {
    return tx.$executeRaw`
      UPDATE ip_med_order SET status = 'REJECTED', rejection_reason = ${reason}, version = version + 1
       WHERE id = ${id}::uuid AND version = ${version} AND status = ${from}::ip_med_order_status`;
  }
  return tx.$executeRaw`
    UPDATE ip_med_order SET status = ${to}::ip_med_order_status, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND status = ${from}::ip_med_order_status`;
}
