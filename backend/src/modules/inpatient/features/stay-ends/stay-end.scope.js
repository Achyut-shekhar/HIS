// Who may use an admission or an end record for the other ways a stay ends (slice 25, E1). A doctor's grants (lama, referral, death, certificate, void proposal)
// are hospital-wide and narrow to the admission's DEPARTMENT; the ICU doctor's and the ward nurse's are per unit (the unit of the patient's current or last bed);
// the medical superintendent, the nursing superintendent, medical records, billing, the cashier and the quality team read hospital-wide. Anything else is a 404.
import { problems } from "#platform/http/problem.js";
import { holds, recordsReader, scopeOf } from "../../internal/common.js";
import { ADMISSION_COLUMNS, ADMISSION_FROM, departmentOfStaff } from "../../internal/views.js";
import { DISCHARGE, dischargeVisible, withLastBed } from "../discharge/discharge.scope.js";

export const END = Object.freeze({
  LAMA: "inpatient.lama.record",
  REFERRAL: "inpatient.referral_out.record",
  DEATH: "inpatient.death.record",
  CERTIFY: "inpatient.death.certify",
  ABSCOND: "inpatient.abscond.record",
  ACKNOWLEDGE: "inpatient.abscond.acknowledge",
  RELEASE: "inpatient.body.release",
  REGISTRAR: "inpatient.death.registrar",
  READ: "inpatient.stay_end.read",
  VOID_PROPOSE: "inpatient.death.void.propose",
  VOID_APPROVE: "inpatient.death.void.approve",
  DEPARTURE: DISCHARGE.DEPARTURE,
});

/** The permission that records each end kind. */
export const RECORD_CODE = Object.freeze({ LAMA: END.LAMA, REFERRED: END.REFERRAL, DEATH: END.DEATH, ABSCONDED: END.ABSCOND });

const DOCTOR_CODES = new Set([END.LAMA, END.REFERRAL, END.DEATH, END.CERTIFY, END.VOID_PROPOSE]);
/** A reader holding any of these is not a doctor of one department: the Stay ends read is hospital-wide for them. */
const BROAD_READERS = ["inpatient.operations.read", "billing.ip_bill.read", END.REGISTRAR, "inpatient.handover.oversee", DISCHARGE.GATE_PASS, "billing.dues.read"];

/** Whether the caller may use the admission row (ADMISSION_COLUMNS, with the last bed filled) under `code`; `departmentId` is the caller's own department or null. */
export function endVisible(caller, r, departmentId, code) {
  if (code === DISCHARGE.READ) return dischargeVisible(caller, r, departmentId, code);
  const scope = scopeOf(caller, code);
  if (!scope) return false;
  if (scope.all) {
    const narrowed = DOCTOR_CODES.has(code) || (code === END.READ && [END.LAMA, END.REFERRAL, END.DEATH, END.VOID_PROPOSE].some((c) => holds(caller, c)) && !BROAD_READERS.some((c) => holds(caller, c)));
    if (!narrowed || (departmentId !== null && r.departmentId === departmentId)) return true;
  }
  return r.bedUnitId !== null && scope.units.has(r.bedUnitId);
}

/** The admission row when the caller may use it under any of `codes` (the first that admits), else null. */
export async function endRow(db, admissionId, caller, codes) {
  const [r] = await db.$queryRaw`SELECT ${ADMISSION_COLUMNS} ${ADMISSION_FROM} WHERE a.id = ${admissionId}::uuid`;
  if (!r) return null;
  await withLastBed(db, r);
  const departmentId = await departmentOfStaff(db, caller.staffId);
  // Slice 26 (E2): the medical records department reads the end record of any ENDED stay, read-only.
  if (r.status === "ENDED" && recordsReader(caller) && codes.some((c) => c === END.READ || c === DISCHARGE.READ)) return r;
  return codes.some((c) => endVisible(caller, r, departmentId, c)) ? r : null;
}

export async function endRowOr404(db, admissionId, caller, codes) {
  const r = await endRow(db, admissionId, caller, Array.isArray(codes) ? codes : [codes]);
  if (!r) throw problems.notFound();
  return r;
}
