// Dispensing tables: dispense, dispense_line, dispense_line_batch,
// dispense_bounce, h1_register, narcotic_register, and the reads around them
// (the prescription being dispensed, the charges of the lines). The triggers
// (HIS17, HIS12) are the backstop for every rule the service checks first.
// Money is selected as text and read with fromDbPaise.
import { fromDbPaise } from "#platform/db/money.js";

/**
 * The prescription as the dispense plan needs it, or null:
 * { id, status, version, visitId, visitNo, patientId, uhid, patientName, sex, birthDate, birthDateEstimated,
 *   doctorStaffId, doctorName, payerKind }.
 */
export async function prescriptionForDispense(db, id) {
  const [row] = await db.$queryRaw`
    SELECT p.id::text AS id, p.status::text AS status, p.version, e.id::text AS "visitId", e.visit_no AS "visitNo",
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex,
           pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated",
           p.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName", e.payer_kind::text AS "payerKind"
      FROM prescription p
      JOIN encounter e ON e.id = p.encounter_id
      JOIN patient pt ON pt.id = p.patient_id
      JOIN staff st ON st.id = p.doctor_staff_id
     WHERE p.id = ${id}::uuid`;
  return row ?? null;
}

/** The prescription's lines in order, with the drug: dose as text. */
export async function prescriptionLines(db, prescriptionId) {
  return db.$queryRaw`
    SELECT l.id::text AS "prescriptionLineId", l.item_id::text AS "itemId", i.code, g.name, i.form::text AS form, i.strength,
           i.schedule::text AS schedule, l.dose::text AS dose, l.dose_unit::text AS "doseUnit", l.route::text AS route,
           l.frequency::text AS frequency, l.duration_days AS "durationDays", l.instructions
      FROM prescription_line l
      JOIN drug_item i ON i.id = l.item_id
      JOIN drug_generic g ON g.id = i.generic_id
     WHERE l.prescription_id = ${prescriptionId}::uuid
     ORDER BY l.position`;
}

/** The prescription's active (not cancelled) dispense: { id, status } or null. */
export async function activeDispenseOf(db, prescriptionId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, status::text AS status FROM dispense WHERE prescription_id = ${prescriptionId}::uuid AND status <> 'CANCELLED'`;
  return row ?? null;
}

/** What each item has on the shelf and may be dispensed today (unexpired batches): Map itemId -> units. */
export async function usableOnHand(db, storeId, itemIds, today) {
  if (itemIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT b.item_id::text AS "itemId", sum(s.on_hand)::int AS "onHand"
      FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id
     WHERE s.store_id = ${storeId}::uuid AND b.item_id = ANY(${itemIds}::uuid[]) AND b.expiry_date >= ${today}::date
     GROUP BY b.item_id`;
  return new Map(rows.map((r) => [r.itemId, r.onHand]));
}

/** Locks the visit row FOR UPDATE (the lock order of every money-moving request) and returns { id, patientId, status }, or null. */
export async function lockVisit(tx, encounterId) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, patient_id::text AS "patientId", status::text AS status FROM encounter WHERE id = ${encounterId}::uuid FOR UPDATE`;
  return row ?? null;
}

/** An unlocked read of a dispense's visit and state, or null. */
export async function dispenseHeader(db, id) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, encounter_id::text AS "encounterId", status::text AS status, version FROM dispense WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** The dispense row locked FOR UPDATE: { id, encounterId, prescriptionId, patientId, storeId, status, version } or null. */
export async function lockDispense(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, encounter_id::text AS "encounterId", prescription_id::text AS "prescriptionId", patient_id::text AS "patientId",
           store_id::text AS "storeId", status::text AS status, version,
           (SELECT e.type = 'EMERGENCY' FROM encounter e WHERE e.id = dispense.encounter_id) AS emergency
      FROM dispense WHERE id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** Writes the dispense; its id. */
export async function insertDispense(tx, d) {
  const row = await tx.dispense.create({
    data: { prescriptionId: d.prescriptionId, encounterId: d.encounterId, patientId: d.patientId, storeId: d.storeId },
    select: { id: true },
  });
  return row.id;
}

/** Writes a dispensed line; its id. */
export async function insertLine(tx, l) {
  const row = await tx.dispenseLine.create({
    data: { dispenseId: l.dispenseId, prescriptionLineId: l.prescriptionLineId, itemId: l.itemId, quantity: l.quantity },
    select: { id: true },
  });
  return row.id;
}

/** Writes the batch a line was taken from; its id. */
export async function insertLineBatch(tx, b) {
  const row = await tx.dispenseLineBatch.create({ data: { lineId: b.lineId, batchId: b.batchId, quantity: b.quantity }, select: { id: true } });
  return row.id;
}

/** Writes a bounce. */
export async function insertBounce(tx, b) {
  await tx.dispenseBounce.create({
    data: { dispenseId: b.dispenseId, prescriptionLineId: b.prescriptionLineId, itemId: b.itemId, reason: b.reason, note: b.note, prescriberStaffId: b.prescriberStaffId },
    select: { id: true },
  });
}

/**
 * Moves a PREPARED dispense to `status` ("HANDED_OVER" | "CANCELLED") when its version is `version`: rows changed
 * (0 or 1). The database sets the times and the acting user, and checks the payment (hand-over) or that nothing is
 * paid (cancel).
 */
export function moveDispense(tx, { id, version, status, cancelReason }) {
  return tx.$executeRaw`
    UPDATE dispense SET status = ${status}::pharmacy_dispense_status, version = version + 1, cancel_reason = ${cancelReason ?? null}
     WHERE id = ${id}::uuid AND version = ${version}`;
}

/** The dispense's lines with their drug and batches: lines [{ id, prescriptionLineId, itemId, quantity, schedule, ... }] and batches by line. */
export async function linesOf(db, dispenseId) {
  const lines = await db.$queryRaw`
    SELECT l.id::text AS id, l.prescription_line_id::text AS "prescriptionLineId", l.item_id::text AS "itemId", l.quantity,
           i.code, g.name, i.form::text AS form, i.strength, i.schedule::text AS schedule,
           pl.dose::text AS dose, pl.dose_unit::text AS "doseUnit", pl.route::text AS route, pl.frequency::text AS frequency,
           pl.duration_days AS "durationDays", pl.instructions
      FROM dispense_line l
      JOIN prescription_line pl ON pl.id = l.prescription_line_id
      JOIN drug_item i ON i.id = l.item_id
      JOIN drug_generic g ON g.id = i.generic_id
     WHERE l.dispense_id = ${dispenseId}::uuid
     ORDER BY pl.position`;
  const batches = await db.$queryRaw`
    SELECT x.id::text AS id, x.line_id::text AS "lineId", x.batch_id::text AS "batchId", x.quantity, b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate",
           b.pack_size AS "packSize", b.mrp_pack_paise::text AS mrp
      FROM dispense_line_batch x
      JOIN dispense_line l ON l.id = x.line_id
      JOIN drug_batch b ON b.id = x.batch_id
     WHERE l.dispense_id = ${dispenseId}::uuid
     ORDER BY b.expiry_date, b.batch_no, b.id`;
  return {
    lines,
    batches: batches.map((b) => ({ ...b, mrpPackPaise: fromDbPaise(b.mrp) })),
  };
}

/** The dispense's bounces in prescription order. */
export function bouncesOf(db, dispenseId) {
  return db.$queryRaw`
    SELECT b.prescription_line_id::text AS "prescriptionLineId", b.item_id::text AS "itemId", i.code, g.name, i.strength, i.form::text AS form,
           b.reason::text AS reason, b.note
      FROM dispense_bounce b
      JOIN prescription_line pl ON pl.id = b.prescription_line_id
      JOIN drug_item i ON i.id = b.item_id
      JOIN drug_generic g ON g.id = i.generic_id
     WHERE b.dispense_id = ${dispenseId}::uuid
     ORDER BY pl.position`;
}

/** One dispense's header for the view, or null. */
export async function dispenseView(db, id) {
  const [r] = await db.$queryRaw`
    SELECT d.id::text AS id, d.version, d.status::text AS status, d.prescription_id::text AS "prescriptionId", d.encounter_id::text AS "visitId",
           e.visit_no AS "visitNo", e.payer_kind::text AS "payerKind", (e.type = 'EMERGENCY') AS emergency,
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName", pt.sex::text AS sex,
           pt.birth_date::text AS "birthDate", pt.birth_date_estimated AS "birthDateEstimated",
           st.full_name AS "doctorName",
           d.prepared_at AS "preparedAt", up.display_name AS "preparedBy",
           d.handed_over_at AS "handedOverAt", uh.display_name AS "handedOverBy",
           d.cancelled_at AS "cancelledAt", d.cancel_reason AS "cancelReason"
      FROM dispense d
      JOIN encounter e ON e.id = d.encounter_id
      JOIN patient pt ON pt.id = d.patient_id
      JOIN prescription p ON p.id = d.prescription_id
      JOIN staff st ON st.id = p.doctor_staff_id
      LEFT JOIN app_user up ON up.id = d.created_by_id
      LEFT JOIN app_user uh ON uh.id = d.handed_over_by_id
     WHERE d.id = ${id}::uuid`;
  return r ?? null;
}

/** The dispenses in `status` (newest first, but oldest first while PREPARED, the work list), at most `limit`. */
export function listDispenses(db, { status, limit }) {
  return db.$queryRaw`
    SELECT d.id::text AS id, d.version, d.status::text AS status, d.prepared_at AS "preparedAt", pt.uhid, pt.full_name AS "patientName",
           (e.type = 'EMERGENCY') AS emergency
      FROM dispense d JOIN patient pt ON pt.id = d.patient_id JOIN encounter e ON e.id = d.encounter_id
     WHERE d.status = ${status}::pharmacy_dispense_status
     ORDER BY (e.type = 'EMERGENCY') DESC, (CASE WHEN d.status = 'PREPARED' THEN d.prepared_at END) ASC NULLS LAST, d.prepared_at DESC, d.id
     LIMIT ${limit}`;
}

/**
 * The charges of the dispense lines, one row per line, with whether the visit's list is CASH and the receipt that paid it:
 * [{ lineId, amountPaise, cash, receiptId, reversed }]. (Billing's chargesOfSources answers the same by source ids; the lists
 * of dispenses use this one query for all their lines.)
 */
export async function chargesOfDispenses(db, dispenseIds) {
  if (dispenseIds.length === 0) return [];
  const rows = await db.$queryRaw`
    SELECT l.dispense_id::text AS "dispenseId", l.id::text AS "lineId", c.amount_paise::text AS amount, (p.payer_type = 'CASH') AS cash,
           a.receipt_id::text AS "receiptId",
           EXISTS (SELECT 1 FROM charge v WHERE v.source_type = c.source_type AND v.source_id = c.source_id AND v.entry_type = 'REVERSAL') AS reversed
      FROM dispense_line l
      JOIN charge c ON c.source_type = 'PHARMACY_DISPENSE_LINE' AND c.source_id = l.id AND c.entry_type = 'CHARGE'
      JOIN price_list p ON p.id = c.price_list_id
      LEFT JOIN receipt_allocation a ON a.charge_id = c.id
     WHERE l.dispense_id = ANY(${dispenseIds}::uuid[])
     ORDER BY l.dispense_id, l.id`;
  return rows.map((r) => ({
    dispenseId: r.dispenseId,
    lineId: r.lineId,
    amountPaise: fromDbPaise(r.amount),
    cash: r.cash === true,
    receiptId: r.receiptId ?? null,
    reversed: r.reversed === true,
  }));
}

/** Medicines due at the cashier: PREPARED dispenses with unpaid cash charges above zero, oldest first, one row per line. */
export async function dueRows(db, limit) {
  const rows = await db.$queryRaw`
    SELECT d.id::text AS "dispenseId", e.visit_no AS "visitNo", (e.type = 'EMERGENCY') AS emergency, d.prepared_at AS "preparedAt",
           pt.id::text AS "patientId", pt.uhid, pt.full_name AS "patientName",
           g.name || ' ' || i.strength AS name, l.quantity, c.amount_paise::text AS amount
      FROM dispense d
      JOIN encounter e ON e.id = d.encounter_id
      JOIN patient pt ON pt.id = d.patient_id
      JOIN dispense_line l ON l.dispense_id = d.id
      JOIN drug_item i ON i.id = l.item_id
      JOIN drug_generic g ON g.id = i.generic_id
      JOIN charge c ON c.source_type = 'PHARMACY_DISPENSE_LINE' AND c.source_id = l.id AND c.entry_type = 'CHARGE'
      JOIN price_list p ON p.id = c.price_list_id
     WHERE d.status = 'PREPARED' AND p.payer_type = 'CASH' AND c.amount_paise > 0
       AND NOT EXISTS (SELECT 1 FROM receipt_allocation a WHERE a.charge_id = c.id)
     ORDER BY d.prepared_at, d.id, l.id
     LIMIT ${limit}`;
  return rows.map((r) => ({ ...r, preparedAt: r.preparedAt.toISOString(), amountPaise: fromDbPaise(r.amount) }));
}

/** Enters a handed-over line in the H1 or narcotic register: the database writes the row's facts from the dispense. */
export async function insertRegisterRow(tx, register, lineId) {
  if (register === "h1") await tx.$executeRaw`INSERT INTO h1_register (dispense_line_id) VALUES (${lineId}::uuid)`;
  else if (register === "narcotic") await tx.$executeRaw`INSERT INTO narcotic_register (dispense_line_id) VALUES (${lineId}::uuid)`;
  else throw new Error("insertRegisterRow: register is h1 or narcotic");
}
