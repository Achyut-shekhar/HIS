// Small helpers the admission, bed, transfer and ward features share: instants, people, the patient as the ward screens show them,
// what the caller may see (money, allergy and MLC markers) and unit scope. Ward answers never carry money.
import { ageOn } from "@his/shared/dates";
import { ageText } from "@his/shared/patient-rules";
import { inScope } from "#platform/authz/permissions.js";
import { problems } from "#platform/http/problem.js";

export const LOCK_TIMEOUT = "3s";
export const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

export const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
export const person = (staffId, fullName) => (fullName === null || fullName === undefined ? null : { staffId: staffId ?? null, fullName });
export const minutesSince = (from, now) => Math.max(0, Math.floor((new Date(now).getTime() - new Date(from).getTime()) / 60_000));

/** Pat: { id, uhid, fullName, sex, ageText, ageYears, isUnknown } from a row with patientId, uhid, patientName, sex, birthDate, birthDateEstimated, isUnknown. */
export function patientView(r, today) {
  const estimated = r.birthDateEstimated === true;
  return {
    id: r.patientId,
    uhid: r.uhid,
    fullName: r.patientName,
    sex: r.sex,
    ageText: ageText(r.birthDate, today, { estimated }),
    ageYears: ageOn(r.birthDate, today).years,
    isUnknown: r.isUnknown === true,
  };
}

/** "R. S." for a name: the initials the bed board shows to readers without patient read. */
export function initialsOf(name) {
  const parts = String(name ?? "").split(/\s+/).filter(Boolean);
  return parts.length === 0 ? "?" : parts.map((p) => `${[...p][0].toUpperCase()}.`).join(" ");
}

/** BedRef from a row with the prefixed columns `${p}Id`, `${p}Code`, `${p}UnitId`, `${p}UnitName`, `${p}Class`, `${p}ClassName`; null when the id is null. */
export function bedRef(r, p = "bed") {
  if (r[`${p}Id`] === null || r[`${p}Id`] === undefined) return null;
  return { id: r[`${p}Id`], code: r[`${p}Code`], unitId: r[`${p}UnitId`], unitName: r[`${p}UnitName`], bedClass: r[`${p}Class`], className: r[`${p}ClassName`] };
}

/** The caller as the services take them: { userId, staffId, perms (Map of code -> { all, units }) }. */
export const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });

/** The scope of a permission the caller holds ({ all, units }), or null. */
export const scopeOf = (caller, code) => caller.perms?.get(code) ?? null;
export const holds = (caller, code) => scopeOf(caller, code) !== null;
/**
 * Slice 26 (E2): the medical records department (records.chart.read, hospital-wide) reads the chart of a stay that has ENDED, read-only, whatever its department; never a stay
 * that has not ended (callers check the status), and never a write (the write permissions are other codes).
 */
export const recordsReader = (caller) => scopeOf(caller, "records.chart.read")?.all === true;

/** Whether the caller may see deposits, balances and prices: the admission desk and the billing desk, never ward and housekeeping screens. */
export const canSeeMoney = (caller) => holds(caller, "inpatient.admission.manage") || holds(caller, "billing.deposit.read");
/** The allergy marker (never its detail) goes to those who read allergies, print the band or care for the patient. */
export const canSeeAllergyMarker = (caller) => holds(caller, "patients.allergy.read") || holds(caller, "inpatient.admission.manage") || holds(caller, "inpatient.ward.care");
export const canSeeMlcMarker = (caller) => holds(caller, "ed.mlc.read");
/** Names and UHIDs on the bed board: those who read patients (the desk has the admission permission instead). */
export const canSeePatientOnBoard = (caller) => holds(caller, "patients.patient.read") || holds(caller, "inpatient.admission.manage") || holds(caller, "inpatient.ward.care");

/**
 * Doctors hold inpatient.admission.read hospital-wide and see the admissions of their own department only: a reader who holds none of
 * the broader permissions (manage, operations, deposits, ward care) is narrowed to the department of their staff record.
 */
export const narrowsToDepartment = (caller) =>
  (holds(caller, "inpatient.transfer.request") || holds(caller, "inpatient.rounds.oversee")) &&
  !holds(caller, "inpatient.admission.manage") &&
  !holds(caller, "inpatient.operations.read") &&
  !holds(caller, "billing.deposit.read") &&
  !holds(caller, "inpatient.ward.care");

/** 404 unless `unitId` is inside the scope. */
export function requireUnitInScope(scope, unitId) {
  if (!inScope(scope, unitId)) throw problems.notFound();
}

/** Route guard: the caller holds at least one of the permissions; res.locals.scopes = Map code -> scope for those held. */
export function requireAnyPermission(...codes) {
  return (req, res, next) => {
    const held = new Map();
    for (const c of codes) {
      const s = req.auth?.permissions?.get(c);
      if (s) held.set(c, s);
    }
    if (held.size === 0) throw problems.forbidden();
    res.locals.scopes = held;
    next();
  };
}

/** The version a write is based on must be the record's: 409 conflict otherwise. */
export function requireVersion(locked, version) {
  if (locked.version !== version) throw problems.conflict();
}
