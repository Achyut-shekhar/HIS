// Who may use an admission for the discharge features (slice 24). The permission's scope decides: the doctor's, head of department's advice and summary
// permissions are hospital-wide and narrow to the admission's department; the ICU doctor's and the ward nurse's are per unit (the unit of the patient's
// current bed); the pharmacy, billing, cashier, admission desk and superintendents' are hospital-wide. Anything else is a 404 (never a 403 for an admission
// outside the caller's scope). `careVisible` is not used: it admits only the superintendent beyond the doctor's department.
import { problems } from "#platform/http/problem.js";
import { holds, recordsReader, scopeOf } from "../../internal/common.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM, departmentOfStaff } from "../../internal/views.js";

export const DISCHARGE = Object.freeze({
  READ: "inpatient.discharge.read",
  ADVISE: "inpatient.discharge.advise",
  WRITE: "inpatient.discharge.summary.write",
  SIGN: "inpatient.discharge.summary.sign",
  NURSING: "inpatient.discharge.clearance.nursing",
  PHARMACY: "inpatient.discharge.clearance.pharmacy",
  GATE_PASS: "inpatient.gate_pass.issue",
  DEPARTURE: "inpatient.departure.record",
});

const DEPARTMENT_NARROWED = new Set([DISCHARGE.ADVISE, DISCHARGE.WRITE, DISCHARGE.SIGN]);
/** A reader holding any of these is not a doctor of a department: the read is hospital-wide for them. */
const BROAD_READERS = ["inpatient.operations.read", "billing.ip_bill.read", DISCHARGE.PHARMACY, "inpatient.handover.oversee", "inpatient.gate_pass.issue"];

/** Whether the caller may use the admission row (ADMISSION_COLUMNS) under `code`; `departmentId` is the caller's own department (staff record) or null. */
export function dischargeVisible(caller, r, departmentId, code) {
  const scope = scopeOf(caller, code);
  if (!scope) return false;
  if (scope.all) {
    const narrowed = DEPARTMENT_NARROWED.has(code) || (code === DISCHARGE.READ && !BROAD_READERS.some((c) => holds(caller, c)));
    if (!narrowed || (departmentId !== null && r.departmentId === departmentId)) return true;
  }
  return r.bedUnitId !== null && scope.units.has(r.bedUnitId);
}

/** The admission row when the caller may use it under `code`, else null. */
export async function dischargeRow(db, id, caller, code) {
  const [r] = await db.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.id = ${id}::uuid`;
  if (!r) return null;
  await withLastBed(db, r);
  const scope = scopeOf(caller, code);
  const departmentId = scope?.all ? await departmentOfStaff(db, caller.staffId) : null;
  // Slice 26 (E2): the medical records department reads the discharge of any ENDED stay, read-only.
  if (code === DISCHARGE.READ && r.status === "ENDED" && recordsReader(caller)) return r;
  return dischargeVisible(caller, r, departmentId, code) ? r : null;
}

export async function dischargeRowOr404(db, id, caller, code) {
  const r = await dischargeRow(db, id, caller, code);
  if (!r) throw problems.notFound();
  return r;
}

/**
 * An ended admission has no open stay: its ward and bed are those of the last stay, so a nurse of that unit still reads the discharge of the patient who left
 * (the signed summary, the gate pass, the board's "left today"). Fills bedId, bedCode, bedUnitId and bedUnitName of the row in place; a row with an open stay is untouched.
 */
export async function withLastBed(db, r) {
  if (r.status !== "ENDED" || r.bedUnitId) return r;
  const [b] = await db.$queryRaw`
    SELECT b.id::text AS id, b.code, u.id::text AS "unitId", u.name AS "unitName"
      FROM bed_stay s JOIN bed b ON b.id = s.bed_id JOIN unit u ON u.id = b.unit_id
     WHERE s.admission_id = ${r.id}::uuid AND s.voided_at IS NULL ORDER BY s.started_at DESC LIMIT 1`;
  if (b) Object.assign(r, { bedId: b.id, bedCode: b.code, bedUnitId: b.unitId, bedUnitName: b.unitName });
  return r;
}
