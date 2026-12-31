// The Outcome panel's form, without rendering: its state from a saved outcome,
// the checks before sending, and the request body (spec section 4). Pure.
//
// One department field serves the referral and the admission; changing the
// choice clears what belonged to the other. The provisional diagnosis defaults
// to the note's principal diagnosis (the doctor may pick another or type free
// text).
import { addDays, daysBetween, isDateOnly } from "@his/shared/dates";
import { DIAGNOSIS_TEXT_MAX, FOLLOW_UP_MAX_DAYS, OUTCOME_KINDS, OUTCOME_NOTE_MAX, REASON_MAX } from "./outcome-words.js";

export const EMPTY_OUTCOME_FORM = Object.freeze({
  kind: "",
  followUpDate: "",
  departmentId: "",
  doctorStaffId: "",
  consultantStaffId: "",
  reason: "",
  wardType: "",
  urgency: "ROUTINE",
  diagnosisCode: "",
  diagnosisTitle: "",
  diagnosisText: "",
  note: "",
});

/** The form as a saved outcome (GET /opd/visits/:id/outcome's `outcome`) fills it; an empty form for none. */
export function formFromOutcome(outcome) {
  if (!outcome) return { ...EMPTY_OUTCOME_FORM };
  const form = { ...EMPTY_OUTCOME_FORM, kind: outcome.kind, note: outcome.note ?? "" };
  if (outcome.kind === OUTCOME_KINDS.FOLLOW_UP) form.followUpDate = outcome.followUpDate ?? "";
  if (outcome.kind === OUTCOME_KINDS.REFERRAL && outcome.referral) {
    form.departmentId = outcome.referral.department?.id ?? "";
    form.doctorStaffId = outcome.referral.doctor?.staffId ?? "";
    form.reason = outcome.referral.reason ?? "";
  }
  if (outcome.kind === OUTCOME_KINDS.ADMISSION && outcome.admission) {
    const a = outcome.admission;
    form.departmentId = a.department?.id ?? "";
    form.consultantStaffId = a.consultant?.staffId ?? "";
    form.wardType = a.wardType ?? "";
    form.urgency = a.urgency ?? "ROUTINE";
    form.diagnosisCode = a.diagnosis?.code ?? "";
    form.diagnosisText = a.diagnosis?.code ? "" : (a.diagnosis?.text ?? "");
    form.diagnosisTitle = a.diagnosis?.code ? (a.diagnosis?.text ?? "") : "";
    form.note = a.note ?? "";
  }
  return form;
}

/** The form after choosing `kind`: what belonged to another kind is cleared (the note stays). */
export function withKind(form, kind) {
  if (form.kind === kind) return form;
  return { ...EMPTY_OUTCOME_FORM, kind, note: form.note, diagnosisCode: kind === OUTCOME_KINDS.ADMISSION ? form.diagnosisCode : "", diagnosisTitle: kind === OUTCOME_KINDS.ADMISSION ? form.diagnosisTitle : "" };
}

/** The form after choosing a department: the doctor or consultant belong to a department, so they are cleared. */
export function withDepartment(form, departmentId) {
  if (form.departmentId === departmentId) return form;
  return { ...form, departmentId, doctorStaffId: "", consultantStaffId: "" };
}

/** The note's principal diagnosis ({ code, title }) from the signed or draft note, or null. */
export function principalDiagnosis(note) {
  const list = note?.draft?.diagnoses ?? note?.versions?.[0]?.diagnoses ?? [];
  const d = list.find((x) => x.isPrincipal) ?? null;
  return d ? { code: d.code, title: d.title ?? "" } : null;
}

/**
 * The form checked against the visit's service date: { body } to send (with
 * `version`), or { errors: { field: message } }. The server checks all of it
 * again (and the consultant's eligibility, and the visit's own department).
 */
export function checkOutcomeForm(form, { version, serviceDate, visitDepartmentId }) {
  const errors = {};
  const kinds = Object.values(OUTCOME_KINDS);
  if (!kinds.includes(form.kind)) {
    errors.kind = "Choose the outcome of this visit";
    return { errors };
  }
  if (form.note.length > OUTCOME_NOTE_MAX) errors.note = `Up to ${OUTCOME_NOTE_MAX} characters`;
  const body = { version, kind: form.kind };
  // An admission's note belongs to the admission request; the other kinds carry it on the outcome.
  if (form.note.trim() && form.kind !== OUTCOME_KINDS.ADMISSION) body.note = form.note.trim();

  if (form.kind === OUTCOME_KINDS.FOLLOW_UP) {
    if (!isDateOnly(form.followUpDate)) errors.followUpDate = "Choose the follow-up date";
    else if (isDateOnly(serviceDate)) {
      if (daysBetween(serviceDate, form.followUpDate) <= 0) errors.followUpDate = "The follow-up date must be after the visit date";
      else if (form.followUpDate > addDays(serviceDate, FOLLOW_UP_MAX_DAYS)) errors.followUpDate = `The follow-up date can be at most ${FOLLOW_UP_MAX_DAYS} days ahead`;
    }
    if (!errors.followUpDate) body.followUpDate = form.followUpDate;
  }

  if (form.kind === OUTCOME_KINDS.REFERRAL) {
    if (!form.departmentId) errors.departmentId = "Choose the department";
    else if (form.departmentId === visitDepartmentId) errors.departmentId = "Choose another department than this visit's own";
    if (!form.reason.trim()) errors.reason = "Say why the patient is referred";
    else if (form.reason.trim().length < 3) errors.reason = "Say why the patient is referred (at least 3 characters)";
    else if (form.reason.length > REASON_MAX) errors.reason = `Up to ${REASON_MAX} characters`;
    if (!errors.departmentId && !errors.reason) {
      body.referral = { departmentId: form.departmentId, reason: form.reason.trim() };
      if (form.doctorStaffId) body.referral.doctorStaffId = form.doctorStaffId;
    }
  }

  if (form.kind === OUTCOME_KINDS.ADMISSION) {
    if (!form.departmentId) errors.departmentId = "Choose the department";
    if (!form.consultantStaffId) errors.consultantStaffId = "Choose the consultant";
    if (!form.wardType) errors.wardType = "Choose the ward type";
    if (!form.urgency) errors.urgency = "Choose the urgency";
    if (!form.diagnosisCode && !form.diagnosisText.trim()) errors.diagnosis = "Choose a diagnosis from the list or type one";
    else if (!form.diagnosisCode && form.diagnosisText.trim().length < 3) errors.diagnosis = "Type the diagnosis in at least 3 characters";
    else if (form.diagnosisText.length > DIAGNOSIS_TEXT_MAX) errors.diagnosis = `Up to ${DIAGNOSIS_TEXT_MAX} characters`;
    if (Object.keys(errors).length === 0) {
      const admission = {
        departmentId: form.departmentId,
        consultantStaffId: form.consultantStaffId,
        wardType: form.wardType,
        urgency: form.urgency,
      };
      if (form.diagnosisCode) admission.diagnosisCode = form.diagnosisCode;
      else admission.diagnosisText = form.diagnosisText.trim();
      if (form.note.trim()) admission.note = form.note.trim();
      body.admission = admission;
    }
  }

  return Object.keys(errors).length > 0 ? { errors } : { body };
}

/** A 422's errors ([{ field, message }]) as { form field: message }; unknown fields are left out. */
const SERVER_FIELD = Object.freeze({
  followUpDate: "followUpDate",
  "referral.departmentId": "departmentId",
  "referral.doctorStaffId": "doctorStaffId",
  "referral.reason": "reason",
  "admission.departmentId": "departmentId",
  "admission.consultantStaffId": "consultantStaffId",
  "admission.wardType": "wardType",
  "admission.urgency": "urgency",
  "admission.diagnosisCode": "diagnosis",
  "admission.diagnosisText": "diagnosis",
  "admission.note": "note",
  note: "note",
  kind: "kind",
});
export function serverOutcomeErrors(errors = []) {
  const out = {};
  for (const e of errors) {
    const field = SERVER_FIELD[e?.field];
    if (field && out[field] === undefined) out[field] = e.message;
  }
  return out;
}

/** Whether the form differs from the saved outcome (so Save outcome has something to save). */
export function outcomeDirty(form, outcome) {
  const saved = formFromOutcome(outcome);
  return Object.keys(EMPTY_OUTCOME_FORM).some((k) => form[k] !== saved[k]);
}
