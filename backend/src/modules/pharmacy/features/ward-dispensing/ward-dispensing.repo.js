// What dispensing to the ward reads and writes (slice 20, M6): the admission and its verified orders, the dispense and its lines (each
// from ONE batch), label prints, the register rows, and the supply of each order (units dispensed, given, returned). Money is selected as
// text and read with fromDbPaise. Lock order everywhere: the Idempotency-Key, the admission FOR UPDATE, its encounter FOR UPDATE, the orders
// FOR UPDATE (id order), the batches' balances in ascending batch id (lockStock), the line.
import { Prisma } from "@prisma/client";
import { fromDbPaise } from "#platform/db/money.js";

// ---- Locks
/** The admission locked FOR UPDATE: { id, status, encounterId, patientId }, or null. */
export async function lockAdmission(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, status::text AS status, encounter_id::text AS "encounterId", patient_id::text AS "patientId" FROM admission WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

export async function lockEncounter(tx, id) {
  await tx.$queryRaw`SELECT 1 FROM encounter WHERE id = ${id}::uuid FOR UPDATE`;
}

/** The orders of these ids locked FOR UPDATE, in id order: [{ id, admissionId, itemId, status, stopAt, statDone (a STAT order whose one dose was given or is over 24 h old), version }]. */
export function lockOrders(tx, ids) {
  return tx.$queryRaw`
    SELECT o.id::text AS id, o.admission_id::text AS "admissionId", o.item_id::text AS "itemId", o.status::text AS status, o.stop_at AS "stopAt", o.frequency::text AS frequency, o.version,
           ip_stat_order_done(o.id) AS "statDone"
      FROM ip_med_order o WHERE o.id = ANY(${ids}::uuid[]) ORDER BY o.id FOR UPDATE OF o`;
}

/** The admission of a line, or null. */
export async function admissionOfLine(db, lineId) {
  const [r] = await db.$queryRaw`SELECT d.admission_id::text AS id FROM ip_dispense_line l JOIN ip_dispense d ON d.id = l.dispense_id WHERE l.id = ${lineId}::uuid`;
  return r?.id ?? null;
}

/** The line locked FOR UPDATE: { id, version, itemId, batchId, quantity, cancelled, storeId, admissionId, orderId }, or null. */
export async function lockLine(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT l.id::text AS id, l.version, l.item_id::text AS "itemId", l.batch_id::text AS "batchId", l.quantity, (l.cancelled_at IS NOT NULL) AS cancelled,
           d.store_id::text AS "storeId", d.admission_id::text AS "admissionId", l.order_id::text AS "orderId"
      FROM ip_dispense_line l JOIN ip_dispense d ON d.id = l.dispense_id WHERE l.id = ${id}::uuid FOR UPDATE OF l`;
  return r ?? null;
}

// ---- Items and the patient
/** The drug facts a line needs by item id: Map id -> { id, code, name (generic), brandName, strength, form, schedule, highAlert }. */
export async function itemFacts(db, itemIds) {
  if (itemIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT i.id::text AS id, i.code, g.name, i.brand_name AS "brandName", i.strength, i.form::text AS form, i.schedule::text AS schedule, g.high_alert AS "highAlert", i.dose_unit::text AS "doseUnit"
      FROM drug_item i JOIN drug_generic g ON g.id = i.generic_id WHERE i.id = ANY(${itemIds}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** The patient, ward and bed of these admissions: Map admission id -> row (the same facts the pharmacist's order rows carry). */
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

/** The active allergies of the patient (and "No known allergies"), through the merged family: { noKnownAllergies, items }. */
export async function allergiesOf(db, patientId) {
  const [state] = await db.$queryRaw`SELECT s.state::text AS state FROM patient_allergy_state s WHERE s.patient_id = ANY(patient_family_ids(${patientId}::uuid)) ORDER BY s.updated_at DESC LIMIT 1`;
  const items = await db.$queryRaw`
    SELECT substance, reaction, severity::text AS severity FROM patient_allergy
     WHERE patient_id = ANY(patient_family_ids(${patientId}::uuid)) AND status = 'ACTIVE' ORDER BY substance LIMIT 50`;
  return {
    noKnownAllergies: state?.state === "NONE_KNOWN" && items.length === 0,
    items: items.map((a) => ({ substance: a.substance, reaction: a.reaction ?? null, severity: a.severity ?? null })),
  };
}

/** The dose times: { OD: ["09:00"], ... } as the SQL slot function reads them. */
export async function frequencyTimes(db) {
  const rows = await db.$queryRaw`SELECT frequency::text AS frequency, to_char(time_of_day, 'HH24:MI') AS at FROM ip_med_frequency_time ORDER BY frequency, time_of_day`;
  const out = { OD: [], BD: [], TDS: [], QID: [], HS: [], SOS: [], STAT: [] };
  for (const r of rows) out[r.frequency].push(r.at);
  return out;
}

// ---- The work lists
/**
 * The admissions IN_WARD with at least one VERIFIED order not past its stop time, oldest verification first: [{ admissionId }] (the patient
 * facts come from admissionFacts). STAT first. At most `limit`.
 */
export function admissionsToDispense(db, limit) {
  return db.$queryRaw`
    SELECT o.admission_id::text AS "admissionId", min(o.verified_at) AS "firstVerifiedAt", bool_or(o.frequency = 'STAT') AS stat
      FROM ip_med_order o JOIN admission a ON a.id = o.admission_id
     WHERE o.status = 'VERIFIED' AND (o.stop_at IS NULL OR o.stop_at > now()) AND NOT ip_stat_order_done(o.id) AND a.status = 'IN_WARD'
     GROUP BY o.admission_id ORDER BY bool_or(o.frequency = 'STAT') DESC, min(o.verified_at), o.admission_id LIMIT ${limit}`;
}

/** The orders of these admissions the pharmacist works on: VERIFIED and not past the stop, or having a line that is not cancelled. */
export function ordersToShow(db, admissionIds) {
  return db.$queryRaw(Prisma.sql`
    SELECT o.id::text AS id, ip_stat_order_done(o.id) AS "statDone" FROM ip_med_order o
     WHERE o.admission_id = ANY(${admissionIds}::uuid[])
       AND ((o.status = 'VERIFIED' AND (o.stop_at IS NULL OR o.stop_at > now()) AND NOT ip_stat_order_done(o.id))
            OR EXISTS (SELECT 1 FROM ip_dispense_line l WHERE l.order_id = o.id AND l.cancelled_at IS NULL))
     ORDER BY o.ordered_at, o.id`);
}

/** What each of these items has on the shelf of the store, by unexpired batch (earliest expiry first): [{ itemId, batchId, batchNo, expiryDate, onHand }]. */
export function batchesOf(db, storeId, itemIds, today) {
  if (itemIds.length === 0) return [];
  return db.$queryRaw`
    SELECT b.item_id::text AS "itemId", b.id::text AS "batchId", b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", s.on_hand AS "onHand"
      FROM stock_balance s JOIN drug_batch b ON b.id = s.batch_id
     WHERE s.store_id = ${storeId}::uuid AND b.item_id = ANY(${itemIds}::uuid[]) AND b.expiry_date >= ${today}::date AND s.on_hand > 0
     ORDER BY b.expiry_date, b.batch_no, b.id`;
}

// ---- Writes
/** The next ward dispense number (a database sequence: numbers are unique, not gap-free). */
export async function nextDispenseNo(tx) {
  const [r] = await tx.$queryRaw`SELECT 'WD' || lpad(nextval('ip_dispense_no_seq')::text, 7, '0') AS no`;
  return r.no;
}

/** Writes the ward dispense header; its id. The database sets the time and checks the pharmacist and the admission (HIS28). */
export async function insertDispense(tx, d) {
  const row = await tx.ipDispense.create({
    data: { dispenseNo: d.dispenseNo, admissionId: d.admissionId, encounterId: d.encounterId, patientId: d.patientId, storeId: d.storeId },
    select: { id: true },
  });
  return row.id;
}

/** Writes a line (one batch); its id. */
export async function insertLine(tx, l) {
  const row = await tx.ipDispenseLine.create({
    data: { dispenseId: l.dispenseId, orderId: l.orderId, itemId: l.itemId, batchId: l.batchId, quantity: l.quantity, labelCode: l.labelCode },
    select: { id: true },
  });
  return row.id;
}

/** The label codes among these that a line already has. */
export async function labelCodesTaken(db, codes) {
  const rows = await db.$queryRaw`SELECT label_code AS code FROM ip_dispense_line WHERE label_code = ANY(${codes}::text[])`;
  return new Set(rows.map((r) => r.code));
}

/** Enters a ward line in the H1 or narcotic register: the database writes the row's facts from the line and the ordering doctor. */
export async function insertRegisterRow(tx, register, lineId) {
  if (register === "h1") await tx.$executeRaw`INSERT INTO h1_register (ip_dispense_line_id) VALUES (${lineId}::uuid)`;
  else if (register === "narcotic") await tx.$executeRaw`INSERT INTO narcotic_register (ip_dispense_line_id) VALUES (${lineId}::uuid)`;
  else throw new Error("insertRegisterRow: register is h1 or narcotic");
}

/** Cancels the line at `version` (the database sets who and when and checks that no dose was charted and nothing was returned): rows changed (1 or 0). */
export function cancelLine(tx, { id, version, reason }) {
  return tx.$executeRaw`
    UPDATE ip_dispense_line SET cancel_reason = ${reason}, cancelled_at = now(), cancelled_by_id = public.his_current_user_id(), version = version + 1
     WHERE id = ${id}::uuid AND version = ${version} AND cancelled_at IS NULL`;
}

/** Writes a label print (the database decides the time and checks REPRINT); the printed-at time. */
export async function insertPrint(tx, { lineId, reprint }) {
  const row = await tx.ipMedLabelPrint.create({ data: { lineId, reprint }, select: { printedAt: true } });
  return row.printedAt;
}

/** The prints of these lines: Map line id -> count. */
export async function printCounts(db, lineIds) {
  if (lineIds.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT line_id::text AS "lineId", count(*)::int AS n FROM ip_med_label_print WHERE line_id = ANY(${lineIds}::uuid[]) GROUP BY line_id`;
  return new Map(rows.map((r) => [r.lineId, r.n]));
}

// ---- Reads of lines
const LINE_SELECT = Prisma.sql`
  l.id::text AS id, l.version, l.dispense_id::text AS "dispenseId", d.dispense_no AS "dispenseNo", d.admission_id::text AS "admissionId", d.patient_id::text AS "patientId",
  d.dispensed_at AS "dispensedAt", du.staff_id::text AS "dispensedByStaffId", ds.full_name AS "dispensedByName",
  l.order_id::text AS "orderId", l.item_id::text AS "itemId", l.batch_id::text AS "batchId", l.quantity, l.label_code AS "labelCode",
  l.cancelled_at AS "cancelledAt", cu.staff_id::text AS "cancelledByStaffId", cs.full_name AS "cancelledByName", l.cancel_reason AS "cancelReason",
  g.name AS "genericName", i.brand_name AS "brandName", i.strength, i.form::text AS form, i.code, i.schedule::text AS schedule, g.high_alert AS "highAlert",
  b.batch_no AS "batchNo", b.expiry_date::text AS expiry, b.pack_size AS "packSize", b.mrp_pack_paise::text AS mrp,
  o.dose::text AS dose, o.dose_unit::text AS "doseUnit", o.route::text AS route, o.frequency::text AS frequency, o.indication, o.min_interval_hours AS "minIntervalHours"`;
const LINE_FROM = Prisma.sql`
  FROM ip_dispense_line l
  JOIN ip_dispense d ON d.id = l.dispense_id
  JOIN drug_item i ON i.id = l.item_id
  JOIN drug_generic g ON g.id = i.generic_id
  JOIN drug_batch b ON b.id = l.batch_id
  JOIN ip_med_order o ON o.id = l.order_id
  LEFT JOIN app_user du ON du.id = d.created_by_id LEFT JOIN staff ds ON ds.id = du.staff_id
  LEFT JOIN app_user cu ON cu.id = l.cancelled_by_id LEFT JOIN staff cs ON cs.id = cu.staff_id`;
const toLineRow = (r) => ({ ...r, mrpPackPaise: fromDbPaise(r.mrp) });

/** The lines of these ids (any admission), oldest first. */
export async function linesByIds(db, ids) {
  if (ids.length === 0) return [];
  return (await db.$queryRaw`SELECT ${LINE_SELECT} ${LINE_FROM} WHERE l.id = ANY(${ids}::uuid[]) ORDER BY d.dispensed_at, l.id`).map(toLineRow);
}

/** The lines of a dispense. */
export async function linesOfDispense(db, dispenseId) {
  return (await db.$queryRaw`SELECT ${LINE_SELECT} ${LINE_FROM} WHERE l.dispense_id = ${dispenseId}::uuid ORDER BY l.created_at, l.id`).map(toLineRow);
}

/** Every line (cancelled ones too) of these orders, oldest first. */
export async function linesOfOrders(db, orderIds) {
  if (orderIds.length === 0) return [];
  return (await db.$queryRaw`SELECT ${LINE_SELECT} ${LINE_FROM} WHERE l.order_id = ANY(${orderIds}::uuid[]) ORDER BY d.dispensed_at, l.id`).map(toLineRow);
}

/** The line a scanned label code names, or null. */
export async function lineByLabelCode(db, code) {
  const [r] = await db.$queryRaw`SELECT ${LINE_SELECT} ${LINE_FROM} WHERE l.label_code = ${code}`;
  return r ? toLineRow(r) : null;
}

/** The dispense header: { id, dispenseNo, admissionId, dispensedAt, dispensedBy }, or null. */
export async function dispenseHeader(db, id) {
  const [r] = await db.$queryRaw`
    SELECT d.id::text AS id, d.dispense_no AS "dispenseNo", d.admission_id::text AS "admissionId", d.dispensed_at AS "dispensedAt",
           u.staff_id::text AS "staffId", s.full_name AS "fullName"
      FROM ip_dispense d LEFT JOIN app_user u ON u.id = d.created_by_id LEFT JOIN staff s ON s.id = u.staff_id WHERE d.id = ${id}::uuid`;
  return r ?? null;
}

/** Units returned from each of these lines, all returns (pending or checked): Map line id -> units. */
export async function returnedByLine(db, lineIds) {
  if (lineIds.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT line_id::text AS "lineId", sum(units)::int AS units FROM ip_med_return WHERE line_id = ANY(${lineIds}::uuid[]) GROUP BY line_id`;
  return new Map(rows.map((r) => [r.lineId, r.units]));
}

/** The label print's facts for a line: the patient's name and UHID, the IP number, the ward and bed now (ward = the unit's name), or null. */
export async function labelFacts(db, lineId) {
  const [r] = await db.$queryRaw`
    SELECT p.full_name AS "fullName", p.uhid, a.admission_no AS "ipNo", b.id::text AS "bedId", b.code AS "bedCode", u.id::text AS "unitId", u.name AS "unitName"
      FROM ip_dispense_line l JOIN ip_dispense d ON d.id = l.dispense_id JOIN admission a ON a.id = d.admission_id JOIN patient p ON p.id = d.patient_id
      LEFT JOIN bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      LEFT JOIN bed b ON b.id = st.bed_id LEFT JOIN unit u ON u.id = b.unit_id
     WHERE l.id = ${lineId}::uuid`;
  return r ?? null;
}

/** The time of the latest print of a line, as a Date (null when none). */
export async function lastPrintAt(db, lineId) {
  const [r] = await db.$queryRaw`SELECT max(printed_at) AS at FROM ip_med_label_print WHERE line_id = ${lineId}::uuid`;
  return r?.at ?? null;
}

/** The orders of these admissions that may be dispensed now (VERIFIED, not past their stop time): [{ id, admissionId }]. */
export function verifiedOrderIds(db, admissionIds) {
  if (admissionIds.length === 0) return [];
  return db.$queryRaw`
    SELECT o.id::text AS id, o.admission_id::text AS "admissionId" FROM ip_med_order o
     WHERE o.admission_id = ANY(${admissionIds}::uuid[]) AND o.status = 'VERIFIED' AND (o.stop_at IS NULL OR o.stop_at > now()) AND NOT ip_stat_order_done(o.id)
     ORDER BY o.ordered_at, o.id`;
}
