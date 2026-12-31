// Small helpers the emergency features share: instants, people, the patient as the emergency screens show them, scope.
import { ageOn } from "@his/shared/dates";
import { ageText } from "@his/shared/patient-rules";
import { inScope } from "#platform/authz/permissions.js";
import { problems } from "#platform/http/problem.js";

export const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
export const person = (staffId, fullName) => (fullName === null || fullName === undefined ? null : { staffId: staffId ?? null, fullName });

/** EdPatient: { id, uhid, fullName, sex, ageText, ageYears, ageEstimated, isUnknown } from a row with patientId, uhid, patientName, sex, birthDate, birthDateEstimated, isUnknown. */
export function edPatient(r, today) {
  const estimated = r.birthDateEstimated === true;
  return {
    id: r.patientId,
    uhid: r.uhid,
    fullName: r.patientName,
    sex: r.sex,
    ageText: ageText(r.birthDate, today, { estimated }),
    ageYears: ageOn(r.birthDate, today).years,
    ageEstimated: estimated,
    isUnknown: r.isUnknown === true,
  };
}

/** 404 unless the case's unit is inside the caller's scope for the permission (a case outside it does not exist for the caller). */
export function requireInScope(scope, unitId) {
  if (!inScope(scope, unitId)) throw problems.notFound();
}

/** The version a write is based on must be the case's: 409 conflict otherwise. */
export function requireVersion(locked, version) {
  if (locked.version !== version) throw problems.conflict();
}
