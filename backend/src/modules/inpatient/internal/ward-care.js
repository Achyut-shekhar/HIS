// What the ward-care features (round notes, inpatient orders, Ward rounds, the chart) share (slice 19, W1). Scope: a doctor's, HOD's or
// superintendent's grant is hospital-wide and the service narrows it to the admission's DEPARTMENT (the superintendent, who holds
// inpatient.operations.read, sees every department); a ward nurse's grant is for ward units and covers the admissions whose CURRENT bed
// is in one. Anything else is a 404. Writes need the admission IN_WARD, locked FOR UPDATE (lock order: Idempotency-Key, admission,
// encounter).
import { Prisma } from "@prisma/client";
import { notSeenToday } from "@his/shared/ews-rules";
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { getRoundDueTime } from "#platform/settings/index.js";
import { holds, recordsReader, requireAnyPermission, scopeOf } from "./common.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM, departmentOfStaff } from "./views.js";
import { lockAdmission } from "./write.js";

/** The permissions of the ward-care features (shared/src/permissions.js). */
export const CARE = Object.freeze({
  CHART: "inpatient.chart.read",
  ROUND: "inpatient.round.write",
  ORDER: "inpatient.order.place",
  OBSERVE: "inpatient.observation.record",
  REVIEW: "inpatient.ews.review",
  OVERSEE: "inpatient.rounds.oversee",
  MEDICATION_ORDER: "inpatient.medication.order", // slice 20: the doctors (department scope)
  ADMINISTER: "inpatient.medication.administer", // slice 20: the ward nurses (ward scope)
});

/**
 * Route guard of the chart reads: the ward-care chart permission, or (slice 26) the medical records department's read of ended stays. The service then narrows it: the
 * records department's holders reach only ENDED stays (careRow), everyone else their own department or unit.
 */
export const requireChartRead = () => requireAnyPermission(CARE.CHART, "records.chart.read");

/** Every department's admissions (the medical superintendent), not just the caller's own. */
export const seesAllDepartments = (caller) => holds(caller, "inpatient.operations.read");

/**
 * Whether the caller may use the admission row (ADMISSION_COLUMNS) under permission `code`: a hospital-wide holder sees the admissions of
 * their own department (all of them for the superintendent); a unit-scoped holder those whose current bed is in a granted unit.
 */
export function careVisible(caller, r, callerDepartmentId, code) {
  const scope = scopeOf(caller, code);
  if (!scope) return false;
  // A hospital-wide grant (the department's doctors) and a unit grant (the ICU doctor of the unit) of one permission can both be held: either opens it.
  if (scope.all && (seesAllDepartments(caller) || (callerDepartmentId !== null && r.departmentId === callerDepartmentId))) return true;
  return r.bedUnitId !== null && scope.units.has(r.bedUnitId);
}

/** The admission row (ADMISSION_COLUMNS) when the caller may use it under `code`, else null (a 404 for them). */
export async function careRow(db, id, caller, code) {
  const [r] = await db.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.id = ${id}::uuid`;
  if (!r) return null;
  const scope = scopeOf(caller, code);
  const departmentId = scope?.all && !seesAllDepartments(caller) ? await departmentOfStaff(db, caller.staffId) : null;
  // Slice 25 (SE-A4): a stay that ended by LAMA, referral, absconding or death stays readable on the chart for 72 hours (the return window) to the nurses of the unit
  // the patient was last in, so the body handover and the return of medicines can be done. Reads only: every write still needs the admission IN_WARD (or its own window rule).
  if (code === CARE.CHART && r.status === "ENDED" && !r.bedUnitId && scope && scope.units.size > 0) {
    const [w] = await db.$queryRaw`
      SELECT ip_return_window_open(${id}::uuid) AS open, b.id::text AS "bedId", b.code AS "bedCode", u.id::text AS "unitId", u.name AS "unitName"
        FROM (SELECT 1) x LEFT JOIN LATERAL (SELECT s.bed_id FROM bed_stay s WHERE s.admission_id = ${id}::uuid AND s.voided_at IS NULL ORDER BY s.started_at DESC LIMIT 1) s ON true
        LEFT JOIN bed b ON b.id = s.bed_id LEFT JOIN unit u ON u.id = b.unit_id`;
    if (w?.open && w.unitId) Object.assign(r, { bedId: w.bedId, bedCode: w.bedCode, bedUnitId: w.unitId, bedUnitName: w.unitName });
  }
  // Slice 26 (E2): the medical records department reads the chart of any ENDED stay, read-only (the write checks use other codes and need the admission IN_WARD).
  if (code === CARE.CHART && r.status === "ENDED" && recordsReader(caller)) return r;
  return careVisible(caller, r, departmentId, code) ? r : null;
}

export async function careRowOr404(db, id, caller, code) {
  const r = await careRow(db, id, caller, code);
  if (!r) throw problems.notFound();
  return r;
}

/** Slice 25 (E6): 409 patient_deceased. After a recorded death no new clinical activity is written on the admission (notes, the summary and returns are the exceptions). */
export const patientDeceased = () => new HttpProblem(409, PROBLEM.PATIENT_DECEASED, "The patient has died: no new clinical activity can be recorded on this admission");

/** Whether the admission has a live death record (RECORDED, or ENDED once the body has left the ward). */
export async function deathRecorded(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM ip_end_record WHERE admission_id = ${admissionId}::uuid AND kind = 'DEATH' AND status IN ('RECORDED', 'ENDED')) AS yes`;
  return r.yes === true;
}

export const notInWard = (status) => new HttpProblem(409, PROBLEM.ADMISSION_NOT_IN_WARD, "The patient is not in the ward: this admission is read-only", { status });

/**
 * A ward-care write: the 404 check under `code`, the admission locked FOR UPDATE and its encounter after it, the admission IN_WARD
 * (409 admission_not_in_ward). After a recorded death it is 409 patient_deceased, unless `allowDeceased` (round notes and the allergy review, medicine returns).
 * Returns { row, locked } (the visible row and the locked admission).
 */
export async function lockedCare(tx, id, { caller, code, allowDeceased = false }) {
  const row = await careRowOr404(tx, id, caller, code);
  const locked = await lockAdmission(tx, id);
  if (!locked) throw problems.notFound();
  if (locked.status !== "IN_WARD") throw notInWard(locked.status);
  if (!allowDeceased && (await deathRecorded(tx, id))) throw patientDeceased();
  await tx.$queryRaw`SELECT 1 FROM encounter WHERE id = ${locked.encounterId}::uuid FOR UPDATE`;
  return { row, locked };
}

/** Same as the visible row but for a record of the admission found by its own id first (a note, an item): the admission id, or null. */
export async function admissionIdOf(db, table, id) {
  const sql = {
    ip_round_note: Prisma.sql`SELECT admission_id::text AS id FROM ip_round_note WHERE id = ${id}::uuid`,
    clinical_order_item: Prisma.sql`SELECT a.id::text AS id FROM clinical_order_item i JOIN admission a ON a.encounter_id = i.encounter_id WHERE i.id = ${id}::uuid`,
    ip_med_order: Prisma.sql`SELECT admission_id::text AS id FROM ip_med_order WHERE id = ${id}::uuid`,
  }[table];
  const [r] = await db.$queryRaw(sql);
  return r?.id ?? null;
}

// ---- Not seen today (W9), computed from the rows, never stored
/**
 * For these admission rows (each { id, wardArrivedAt }), the round facts as of `now` on hospital `date`: Map admission id ->
 * { lastRoundAt, lastRoundBy: {staffId, fullName} | null, seenToday, firstSignedAt: [instants on `date`] }. One query for the lot.
 * `notSeenToday` itself is the shared pure rule (shared/ews-rules.js) applied to these.
 */
export async function roundFacts(db, admissionIds, date) {
  const out = new Map(admissionIds.map((id) => [id, { lastRoundAt: null, lastRoundBy: null, seenToday: false, firstSignedAt: [] }]));
  if (admissionIds.length === 0) return out;
  const last = await db.$queryRaw`
    SELECT DISTINCT ON (n.admission_id) n.admission_id::text AS "admissionId", n.first_signed_at AS "at", n.author_staff_id::text AS "staffId", s.full_name AS "fullName"
      FROM ip_round_note n JOIN staff s ON s.id = n.author_staff_id
     WHERE n.admission_id = ANY(${admissionIds}::uuid[])
     ORDER BY n.admission_id, n.first_signed_at DESC, n.id DESC`;
  for (const r of last) {
    const f = out.get(r.admissionId);
    f.lastRoundAt = r.at.toISOString();
    f.lastRoundBy = { staffId: r.staffId, fullName: r.fullName };
  }
  const onDate = await db.$queryRaw`
    SELECT n.admission_id::text AS "admissionId", n.first_signed_at AS "at"
      FROM ip_round_note n WHERE n.admission_id = ANY(${admissionIds}::uuid[]) AND hospital_date(n.first_signed_at) = ${date}::date`;
  for (const r of onDate) {
    const f = out.get(r.admissionId);
    f.firstSignedAt.push(r.at.toISOString());
  }
  for (const f of out.values()) f.seenToday = f.firstSignedAt.length > 0;
  return out;
}

/**
 * The seen-today flags of admission rows (each { id, status, wardArrivedAt }) on hospital `date` as of `now`: Map admission id ->
 * { seenToday, notSeenToday, lastRoundAt, lastRoundBy }. The due time is the round_due_time setting (default 12:00). Two queries for the
 * lot, whatever the count: the lists call it once per page.
 */
export async function seenFlags(db, admissions, { now, date }) {
  const dueTime = await getRoundDueTime(db);
  const facts = await roundFacts(db, admissions.map((a) => a.id), date);
  const out = new Map();
  for (const a of admissions) {
    const f = facts.get(a.id);
    out.set(a.id, {
      seenToday: f.seenToday,
      notSeenToday: a.status === "IN_WARD" && a.wardArrivedAt !== null && a.wardArrivedAt !== undefined && notSeenToday({ date, now, dueTime, arrivedAt: a.wardArrivedAt, firstSignedAt: f.firstSignedAt }),
      lastRoundAt: f.lastRoundAt,
      lastRoundBy: f.lastRoundBy,
    });
  }
  return out;
}
