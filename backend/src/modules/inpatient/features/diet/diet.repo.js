// The SQL of diet orders, the diet list and the kitchen list (slice 21). Callers pass a client or a transaction. Lock order of a write:
// Idempotency-Key, the admission (FOR UPDATE: it serialises the orders of one admission), nothing else. Nothing here wraps a driver error.
import { Prisma } from "@prisma/client";

const ORDER_SELECT = Prisma.sql`
  o.id::text AS id, o.admission_id::text AS "admissionId", o.version, o.status, o.diet_type AS "dietType", o.modifiers, o.food_preference AS "foodPreference",
  o.food_allergies AS "foodAllergies", o.fluid_limit_ml AS "fluidLimitMl", o.energy_kcal AS "energyKcal", o.protein_g AS "proteinG", o.instructions,
  o.nbm_reason AS "nbmReason", o.nbm_until AS "nbmUntil", o.ordered_at AS "orderedAt", o.ordered_by_staff_id::text AS "orderedById", s.full_name AS "orderedByName",
  o.ordered_by_role AS "orderedByRole", o.replaced_by_id::text AS "replacedById", o.superseded_at AS "supersededAt"`;
const ORDER_FROM = Prisma.sql`FROM ip_diet_order o JOIN staff s ON s.id = o.ordered_by_staff_id`;

export async function orderById(db, id) {
  const [o] = await db.$queryRaw`SELECT ${ORDER_SELECT} ${ORDER_FROM} WHERE o.id = ${id}::uuid`;
  return o ?? null;
}

/** An admission's orders, newest first (the current one included). */
export function historyOf(db, admissionId) {
  return db.$queryRaw`SELECT ${ORDER_SELECT} ${ORDER_FROM} WHERE o.admission_id = ${admissionId}::uuid ORDER BY o.ordered_at DESC, o.id DESC`;
}

/** The ACTIVE order of an admission locked FOR UPDATE (id and version), or null. */
export async function lockedActive(tx, admissionId) {
  const [o] = await tx.$queryRaw`SELECT id::text AS id, version FROM ip_diet_order WHERE admission_id = ${admissionId}::uuid AND status = 'ACTIVE' FOR UPDATE`;
  return o ?? null;
}

/** The ACTIVE order moves to SUPERSEDED (the database stamps the time and checks who may). */
export async function supersede(tx, order) {
  const changed = await tx.$executeRaw`UPDATE ip_diet_order SET status = 'SUPERSEDED', version = version + 1 WHERE id = ${order.id}::uuid AND version = ${order.version}`;
  if (changed !== 1) throw new Error("diet order: the locked order did not change");
}

export async function insertOrder(tx, { admission, staffId, role, body }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO ip_diet_order (admission_id, patient_id, diet_type, modifiers, food_preference, food_allergies, fluid_limit_ml, energy_kcal, protein_g,
                               instructions, nbm_reason, nbm_until, ordered_by_staff_id, ordered_by_role)
    VALUES (${admission.id}::uuid, ${admission.patientId}::uuid, ${body.dietType}, ${body.modifiers}::text[], ${body.foodPreference}, ${body.foodAllergies ?? null},
            ${body.fluidLimitMl}, ${body.energyKcal}, ${body.proteinG}, ${body.instructions ?? null}, ${body.nbmReason ?? null}, ${body.nbmUntil}::timestamptz,
            ${staffId}::uuid, ${role})
    RETURNING id::text AS id`;
  return row.id;
}

/** The superseded order names its successor (once). */
export async function nameSuccessor(tx, oldOrder, newId) {
  const changed = await tx.$executeRaw`UPDATE ip_diet_order SET replaced_by_id = ${newId}::uuid, version = version + 1 WHERE id = ${oldOrder.id}::uuid AND status = 'SUPERSEDED' AND replaced_by_id IS NULL`;
  if (changed !== 1) throw new Error("diet order: the superseded order did not name its successor");
}

/** The order an order replaced (its predecessor), or null: for the answer of an order that was just written. */
export async function predecessorOf(db, id) {
  const [o] = await db.$queryRaw`SELECT ${ORDER_SELECT} ${ORDER_FROM} WHERE o.replaced_by_id = ${id}::uuid`;
  return o ?? null;
}

// ---- The kitchen
/** Every admission IN_WARD in a bed (optionally one unit) with its ACTIVE order, by unit name then bed code: the kitchen list's and the diet list's rows. */
export function bedRows(db, { unitId = null } = {}) {
  return db.$queryRaw(Prisma.sql`
    SELECT a.id::text AS "admissionId", a.admission_no AS "admissionNo", p.id::text AS "patientId", p.uhid, p.full_name AS "patientName", p.sex::text AS sex,
           p.birth_date::text AS "birthDate", p.birth_date_estimated AS "birthDateEstimated", p.is_unknown AS "isUnknown",
           b.id::text AS "bedId", b.code AS "bedCode", u.id::text AS "unitId", u.name AS "unitName",
           o.id::text AS "orderId", o.diet_type AS "dietType", o.modifiers, o.food_preference AS "foodPreference", o.food_allergies AS "foodAllergies",
           o.fluid_limit_ml AS "fluidLimitMl", o.instructions, o.nbm_until AS "nbmUntil", o.ordered_at AS "orderedAt", o.ordered_by_role AS "orderedByRole"
      FROM admission a
      JOIN patient p ON p.id = a.patient_id
      JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      JOIN bed b ON b.id = st.bed_id JOIN unit u ON u.id = b.unit_id
      LEFT JOIN ip_diet_order o ON o.admission_id = a.id AND o.status = 'ACTIVE'
     WHERE a.status = 'IN_WARD' ${unitId ? Prisma.sql`AND u.id = ${unitId}::uuid` : Prisma.empty}
     ORDER BY u.name, b.code, a.id`);
}

/** The last acknowledgement (time, person) and the greatest seen_up_to over all of them: New is measured from the latter. */
export async function lastAck(db) {
  const [r] = await db.$queryRaw`SELECT (SELECT max(seen_up_to) FROM ip_kitchen_ack) AS "seenUpTo", k.acked_at AS "at", k.acked_by_staff_id::text AS "staffId", s.full_name AS "fullName"
    FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT * FROM ip_kitchen_ack ORDER BY acked_at DESC, id LIMIT 1) k ON true LEFT JOIN staff s ON s.id = k.acked_by_staff_id`;
  return r ?? { seenUpTo: null, at: null, staffId: null, fullName: null };
}

export async function insertAck(tx, staffId, seenUpTo) {
  const [r] = await tx.$queryRaw`INSERT INTO ip_kitchen_ack (acked_by_staff_id, seen_up_to) VALUES (${staffId}::uuid, ${seenUpTo}::timestamptz) RETURNING id::text AS id`;
  return r.id;
}

export async function ackById(db, id) {
  const [r] = await db.$queryRaw`SELECT k.acked_at AS "at", k.seen_up_to AS "seenUpTo", k.acked_by_staff_id::text AS "staffId", s.full_name AS "fullName" FROM ip_kitchen_ack k JOIN staff s ON s.id = k.acked_by_staff_id WHERE k.id = ${id}::uuid`;
  return r ?? null;
}

/** Whether the encounter has an allergy review (the diet page's allergy reminder says so). */
export async function allergyReviewed(db, encounterId) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM allergy_review WHERE encounter_id = ${encounterId}::uuid) AS yes`;
  return r.yes === true;
}
