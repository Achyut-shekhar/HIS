// The clash check of a merge (spec PM4), used by the preview, the proposal, the approval inbox (annotate and describe) and the apply
// (which runs it again under the locks). One list, blocking ones first then warnings, each in CLASH_CODE_LIST order. A clash detail
// carries ids and counts only, never another patient's clinical text.
import { BLOCKING_CLASH_CODES, CLASH_CODE_LIST, MERGE_RECENT_VISIT_HOURS, birthDatesFarApart, sexDiffers } from "@his/shared/contracts/patient-merge";
import * as repo from "./merge.repo.js";

const clash = (code, detail = {}) => ({ code, blocking: BLOCKING_CLASH_CODES.includes(code), detail });

/**
 * The clashes of merging `merged` into `survivor` ({ id, status, isUnknown, sex, birthDate } rows, as merge.repo's patientRows reads them).
 * `exceptRequestId` leaves one request out of MERGE_PENDING (a request does not clash with itself).
 */
export async function findClashes(db, { survivor, merged, exceptRequestId = null }) {
  if (survivor.id === merged.id) return [clash("SAME_RECORD")];
  const found = [];
  if (survivor.status === "MERGED" || merged.status === "MERGED") found.push(clash("EITHER_MERGED"));
  if (survivor.isUnknown) found.push(clash("SURVIVOR_UNKNOWN"));
  const pending = await repo.pendingRequestIds(db, [survivor.id, merged.id], exceptRequestId);
  if (pending.length > 0) found.push(clash("MERGE_PENDING", { requestIds: pending }));

  const [survivorCases, mergedCases] = await Promise.all([repo.openEdCases(db, survivor.id), repo.openEdCases(db, merged.id)]);
  if (survivorCases > 0 && mergedCases > 0) found.push(clash("BOTH_OPEN_ED_CASE", { survivorCases, mergedCases }));

  const [survivorAdmissions, mergedAdmissions] = await Promise.all([repo.liveAdmissions(db, survivor.id), repo.liveAdmissions(db, merged.id)]);
  if (survivorAdmissions > 0 && mergedAdmissions > 0) found.push(clash("BOTH_LIVE_ADMISSION", { survivorAdmissions, mergedAdmissions }));

  const days = await repo.sameDoctorSameDay(db, survivor.id, merged.id);
  if (days.length > 0) found.push(clash("SAME_DOCTOR_SAME_DAY_VISIT", { serviceDate: days[0].serviceDate, visitCount: days.reduce((n, d) => n + d.visits, 0) }));

  const appointmentDays = await repo.sameDoctorSameDayAppointments(db, survivor.id, merged.id);
  if (appointmentDays.length > 0) found.push(clash("SAME_DOCTOR_SAME_DAY_APPOINTMENT", { date: appointmentDays[0].date, dayCount: appointmentDays.length }));

  const [survivorAdmission, mergedAdmission] = await Promise.all([repo.hasRequestedAdmission(db, survivor.id), repo.hasRequestedAdmission(db, merged.id)]);
  if (survivorAdmission && mergedAdmission) found.push(clash("BOTH_ADMISSION_REQUESTED"));

  const kinds = await repo.identifierKindClashes(db, survivor.id, merged.id);
  if (kinds.length > 0) found.push(clash("IDENTIFIER_CONFLICT", { kinds }));

  if (sexDiffers(survivor.sex, merged.sex)) found.push(clash("SEX_DIFFERS"));
  if (birthDatesFarApart(survivor.birthDate, merged.birthDate)) found.push(clash("BIRTH_DATES_FAR_APART"));
  if (await repo.notSamePersonDecided(db, survivor.id, merged.id)) found.push(clash("NOT_SAME_PERSON_DECIDED"));
  if (!merged.isUnknown) {
    const visits = await repo.recentVisits(db, merged.id, MERGE_RECENT_VISIT_HOURS);
    if (visits > 0) found.push(clash("RECENT_VISIT_ON_KNOWN_RECORD", { visits }));
  }
  return found.sort((a, b) => Number(b.blocking) - Number(a.blocking) || CLASH_CODE_LIST.indexOf(a.code) - CLASH_CODE_LIST.indexOf(b.code));
}

export const blockingOf = (clashes) => clashes.filter((c) => c.blocking);
export const warningCodesOf = (clashes) => clashes.filter((c) => !c.blocking).map((c) => c.code);

/**
 * The clashes that stop a reversal: the survivor is no longer an active record (or the merged one no longer points at it), or another merge or
 * reversal of either record waits for approval. Same shape as findClashes.
 */
export async function findReversalClashes(db, { merge, survivor, merged, exceptRequestId = null }) {
  const found = [];
  if (survivor.status !== "ACTIVE" || merged.status !== "MERGED" || merged.mergedIntoId !== merge.survivorId) found.push(clash("EITHER_MERGED"));
  const pending = await repo.pendingRequestIds(db, [merge.survivorId, merge.mergedId], exceptRequestId);
  if (pending.length > 0) found.push(clash("MERGE_PENDING", { requestIds: pending }));
  // Allergy facts written on the survivor after the merge (including through the merged record's still-open visit, which the survivor
  // takes) cannot be told apart from the survivor's own, so a person reconciles them before the reversal.
  if (await repo.allergiesChangedSince(db, merge.id)) found.push(clash("ALLERGIES_CHANGED_SINCE_MERGE"));
  return found;
}
