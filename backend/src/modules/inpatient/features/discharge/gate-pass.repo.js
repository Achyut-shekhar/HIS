// Planned discharge, the gate pass and the end of the stay (slice 24, D8, D9): raw SQL. The guards (HIS32) are the backstop for every rule the services
// check first. A VALID pass whose final bill is no longer current reads as VOID (from the ledger, never a flag; ip_bill_is_current).
import { Prisma } from "@prisma/client";

const PASS_SELECT = Prisma.sql`
  g.id::text AS id, g.number, g.admission_id::text AS "admissionId", g.version,
  CASE WHEN g.status = 'VALID' AND NOT ip_bill_is_current(g.final_bill_id) THEN 'VOID' ELSE g.status END AS status, g.status AS "storedStatus",
  g.issued_by_staff_id::text AS "issuedById", ib.full_name AS "issuedByName", g.issued_at AS "issuedAt", g.used_at AS "usedAt",
  g.final_bill_id::text AS "finalBillId", b.number AS "billNumber", b.billed_through::text AS "billedThrough"`;
const PASS_FROM = Prisma.sql`FROM ip_gate_pass g JOIN staff ib ON ib.id = g.issued_by_staff_id JOIN ip_bill b ON b.id = g.final_bill_id`;

export async function passRow(db, id) {
  const [r] = await db.$queryRaw`SELECT ${PASS_SELECT} ${PASS_FROM} WHERE g.id = ${id}::uuid`;
  return r ?? null;
}

/** The newest gate pass of an admission (any status), or null. */
export async function latestPassOf(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT ${PASS_SELECT} ${PASS_FROM} WHERE g.admission_id = ${admissionId}::uuid ORDER BY g.issued_at DESC, g.id DESC LIMIT 1`;
  return r ?? null;
}

/** The pass with this number, locked FOR UPDATE, or null. */
export async function passByNumberLocked(tx, number) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id FROM ip_gate_pass WHERE number = ${number} FOR UPDATE`;
  return r ? passRow(tx, r.id) : null;
}

/** The admission's live final bill: { id, number, billedThrough, current }, or null. */
export async function liveFinalBill(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, number, billed_through::text AS "billedThrough", ip_bill_is_current(id) AS current
      FROM ip_bill WHERE admission_id = ${admissionId}::uuid AND kind = 'FINAL' AND status = 'LIVE'`;
  return r ?? null;
}

/** Writes VOID on the VALID passes whose bill is no longer current (the next pass can then be issued). */
export function voidStalePasses(tx, admissionId) {
  return tx.$executeRaw`
    UPDATE ip_gate_pass SET status = 'VOID', version = version + 1
     WHERE admission_id = ${admissionId}::uuid AND status = 'VALID' AND NOT ip_bill_is_current(final_bill_id)`;
}

export async function insertPass(tx, { admissionId, patientId, finalBillId, staffId, number }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_gate_pass (number, admission_id, patient_id, final_bill_id, issued_by_staff_id)
    VALUES (${number}, ${admissionId}::uuid, ${patientId}::uuid, ${finalBillId}::uuid, ${staffId}::uuid) RETURNING id::text AS id`;
  return r.id;
}

export async function markPassUsed(tx, { id, version, staffId }) {
  const changed = await tx.$executeRaw`UPDATE ip_gate_pass SET status = 'USED', used_by_staff_id = ${staffId}::uuid, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}`;
  if (changed !== 1) throw new Error("gate pass: the locked pass did not change");
}

/** The ward and bed of the last (open or ended) stay: { bedId, bedCode, unitId, unitName }, or null. */
export async function lastStayBed(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT b.id::text AS "bedId", b.code AS "bedCode", u.id::text AS "unitId", u.name AS "unitName"
      FROM bed_stay s JOIN bed b ON b.id = s.bed_id JOIN unit u ON u.id = b.unit_id
     WHERE s.admission_id = ${admissionId}::uuid AND s.voided_at IS NULL ORDER BY s.started_at DESC LIMIT 1`;
  return r ?? null;
}

/** ip_departure_may: the nurse of exactly the unit of the open stay, with a valid gate pass whose bill is current. */
export async function departureMay(db, { admissionId, userId }) {
  const [r] = await db.$queryRaw`SELECT ip_departure_may(${admissionId}::uuid, ${userId}::uuid) AS ok`;
  return r?.ok === true;
}

export async function endRow(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT e.kind::text AS kind, e.ended_at AS "endedAt", e.recorded_by_staff_id::text AS "recordedById", s.full_name AS "recordedByName", e.gate_pass_id::text AS "gatePassId"
      FROM admission_end e JOIN staff s ON s.id = e.recorded_by_staff_id WHERE e.admission_id = ${admissionId}::uuid`;
  return r ?? null;
}

export async function insertEnd(tx, { admissionId, patientId, gatePassId, staffId }) {
  await tx.$executeRaw`
    INSERT INTO admission_end (admission_id, patient_id, kind, gate_pass_id, recorded_by_staff_id)
    VALUES (${admissionId}::uuid, ${patientId}::uuid, 'DISCHARGED', ${gatePassId}::uuid, ${staffId}::uuid)`;
}

/** The medicine orders still active, locked FOR UPDATE: { id, version }. */
export function activeMedOrdersLocked(tx, admissionId) {
  return tx.$queryRaw`
    SELECT id::text AS id, version FROM ip_med_order
     WHERE admission_id = ${admissionId}::uuid AND status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK', 'VERIFIED') ORDER BY id FOR UPDATE`;
}

/** Whether a transfer of the admission is still open (requested or holding a bed). */
export async function openTransfer(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM transfer WHERE admission_id = ${admissionId}::uuid AND status IN ('REQUESTED', 'BED_HELD')) AS yes`;
  return r.yes === true;
}

// ---- The Discharges board
/**
 * The admissions the board may show: IN_WARD with a live advice (view ADVISED), those that left today (LEFT_TODAY), or both (ALL). Each row has the
 * ADMISSION_COLUMNS-style fields the scope check needs plus the live advice and the end time.
 */
export function boardCandidates(db, { view, today, columns, from }) {
  // Slice 25: a LAMA or referral recorded (still in the ward) or ended today is on the board too, as its own kind of row.
  const advised = Prisma.sql`((a.status = 'IN_WARD' AND adv.id IS NOT NULL) OR (a.status = 'IN_WARD' AND er.status = 'RECORDED' AND er.kind IN ('LAMA', 'REFERRED')))`;
  const left = Prisma.sql`(a.status = 'ENDED' AND hospital_date(en.ended_at) = ${today}::date AND (er.id IS NULL OR er.kind IN ('LAMA', 'REFERRED')))`;
  const where = view === "ADVISED" ? advised : view === "LEFT_TODAY" ? left : Prisma.sql`(${advised} OR ${left})`;
  return db.$queryRaw`
    SELECT ${columns}, coalesce(adv.advice_at, er.recorded_at) AS "adviceAt", adv.expected_departure_at AS "expectedDepartureAt", en.ended_at AS "endedAt",
           CASE WHEN er.id IS NULL THEN 'DISCHARGED' ELSE er.kind END AS "endKind", er.id::text AS "endRecordId", er.status AS "endRecordStatus"
      ${from}
      LEFT JOIN ip_discharge_advice adv ON adv.admission_id = a.id AND adv.status = 'LIVE'
      LEFT JOIN admission_end en ON en.admission_id = a.id
      LEFT JOIN ip_end_record er ON er.admission_id = a.id AND er.status IN ('RECORDED', 'ENDED')
     WHERE ${where}
     ORDER BY (a.status = 'ENDED'), adv.expected_departure_at, en.ended_at, a.id LIMIT 500`;
}

/** The steps of each admission in one query: summary signed, clearances, the final bill and its currency, the balance, an approved credit, the gate pass, and the live insurance case (slice 27). */
export function boardFacts(db, ids) {
  return db.$queryRaw`
    SELECT a.id::text AS id,
           EXISTS (SELECT 1 FROM ip_discharge_summary_version v WHERE v.admission_id = a.id AND v.status = 'SIGNED') AS "summarySigned",
           EXISTS (SELECT 1 FROM ip_discharge_clearance c WHERE c.admission_id = a.id AND c.kind = 'NURSING' AND c.undone_at IS NULL) AS nursing,
           EXISTS (SELECT 1 FROM ip_discharge_clearance c WHERE c.admission_id = a.id AND c.kind = 'PHARMACY' AND c.undone_at IS NULL) AS pharmacy,
           fb.id IS NOT NULL AS "hasFinalBill", coalesce(ip_bill_is_current(fb.id), false) AS "billCurrent",
           admission_balance_paise(a.id)::text AS balance,
           EXISTS (SELECT 1 FROM ip_discharge_credit c WHERE c.final_bill_id = fb.id AND c.status = 'APPROVED') AS "creditApproved",
           gp.status AS "gateStatus", gp.final_bill_id::text AS "gateBillId", coalesce(ip_bill_is_current(gp.final_bill_id), false) AS "gateBillCurrent",
           ic.id::text AS "insuranceCaseId", ic.status AS "insuranceCaseStatus"
      FROM admission a
      LEFT JOIN ins_case ic ON ic.admission_id = a.id AND ic.status <> 'CANCELLED'
      LEFT JOIN LATERAL (SELECT id FROM ip_bill WHERE admission_id = a.id AND kind = 'FINAL' AND status = 'LIVE') fb ON true
      LEFT JOIN LATERAL (SELECT status, final_bill_id FROM ip_gate_pass WHERE admission_id = a.id ORDER BY issued_at DESC, id DESC LIMIT 1) gp ON true
     WHERE a.id = ANY(${ids}::uuid[])`;
}
