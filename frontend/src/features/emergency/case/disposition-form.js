// The Disposition card's form, without rendering. Pure. Exactly one of six kinds, each with its own fields; the case's
// version is sent (a stale one is a 409). Dues, the time of the disposition and who recorded it are never sent: the
// server works them out. For To OPD the reason is the referral's reason.
import { dispositionRequest } from "@his/shared/contracts/emergency";
import { DISPOSITION_KINDS } from "@his/shared/emergency-rules";
import { hospitalTimeText, instantFromText } from "../times.js";

export const EMPTY_DISPOSITION = Object.freeze({
  kind: "",
  reason: "",
  // Admit and To OPD
  departmentId: "",
  consultantStaffId: "",
  doctorStaffId: "",
  wardType: "",
  urgency: "URGENT", // an emergency admission starts Urgent; the doctor may choose Routine
  diagnosisCode: "",
  diagnosisTitle: "",
  diagnosisText: "",
  note: "",
  // LAMA
  signedByName: "",
  signedByRelation: "",
  witnessStaffId: "",
  // Death
  deathAtText: "",
  deathCause: "",
  broughtDead: "", // "yes" | "no"
  // Referred out
  referredTo: "",
  transport: "",
});

/** The form after choosing a kind: the reason stays, what belonged to another kind is cleared. */
export function withKind(form, kind, now = new Date()) {
  if (form.kind === kind) return form;
  return { ...EMPTY_DISPOSITION, kind, reason: form.reason, deathAtText: kind === "DEATH" ? hospitalTimeText(now) : "" };
}

/** The form after choosing a department: the doctor and the consultant belong to it, so they are cleared. */
export const withDepartment = (form, departmentId) => (form.departmentId === departmentId ? form : { ...form, departmentId, doctorStaffId: "", consultantStaffId: "" });

const FIELD = Object.freeze({
  reason: "reason",
  "admission.departmentId": "departmentId",
  "admission.consultantStaffId": "consultantStaffId",
  "admission.wardType": "wardType",
  "admission.urgency": "urgency",
  "admission.diagnosisCode": "diagnosis",
  "admission.diagnosisText": "diagnosis",
  "admission.note": "note",
  "referral.departmentId": "departmentId",
  "referral.doctorStaffId": "doctorStaffId",
  signedByName: "signedByName",
  signedByRelation: "signedByRelation",
  witnessStaffId: "witnessStaffId",
  deathAt: "deathAtText",
  deathCause: "deathCause",
  broughtDead: "broughtDead",
  referredTo: "referredTo",
  transport: "transport",
});
const fieldOf = (path) => FIELD[Array.isArray(path) ? path.join(".") : String(path ?? "")] ?? null;

/** A 422's errors ([{ field, message }]) as { form field: message }. */
export function serverDispositionErrors(list = []) {
  const out = {};
  for (const e of list) {
    const f = fieldOf(e?.field);
    if (f && out[f] === undefined) out[f] = e.message;
  }
  return out;
}

/** { body } for POST /ed/cases/:id/disposition, or { errors: { field: message } }. */
export function checkDisposition(form, { version, arrivedAt = null, now = new Date() }) {
  const errors = {};
  if (!DISPOSITION_KINDS.includes(form.kind)) return { errors: { kind: "Choose the disposition" } };
  const reason = form.reason.trim().replace(/\s+/g, " ");
  const input = { kind: form.kind, version, reason };
  if (reason.length < 3) errors.reason = form.kind === "OPD" ? "Say why the patient is referred (at least 3 characters)" : "Say why (at least 3 characters)";

  if (form.kind === "ADMIT") {
    if (!form.departmentId) errors.departmentId = "Choose the department";
    if (!form.consultantStaffId) errors.consultantStaffId = "Choose the consultant";
    if (!form.wardType) errors.wardType = "Choose the ward type";
    if (!form.diagnosisCode && form.diagnosisText.trim().length < 3) errors.diagnosis = form.diagnosisText.trim() ? "Type the diagnosis in at least 3 characters" : "Choose a diagnosis from the list or type one";
    input.admission = {
      departmentId: form.departmentId || undefined,
      consultantStaffId: form.consultantStaffId || undefined,
      wardType: form.wardType || undefined,
      urgency: form.urgency || undefined,
      diagnosisCode: form.diagnosisCode || null,
      diagnosisText: form.diagnosisCode ? null : form.diagnosisText,
      note: form.note,
    };
  }
  if (form.kind === "OPD") {
    if (!form.departmentId) errors.departmentId = "Choose the department";
    input.referral = { departmentId: form.departmentId || undefined, doctorStaffId: form.doctorStaffId || null };
  }
  if (form.kind === "LAMA") {
    if (!form.signedByName.trim()) errors.signedByName = "Write who signed the form";
    if (!form.signedByRelation) errors.signedByRelation = "Choose who signed";
    if (!form.witnessStaffId) errors.witnessStaffId = "Choose the witness";
    input.signedByName = form.signedByName;
    input.signedByRelation = form.signedByRelation || undefined;
    input.witnessStaffId = form.witnessStaffId || undefined;
  }
  if (form.kind === "DEATH") {
    const deathAt = instantFromText(form.deathAtText);
    if (deathAt === null) errors.deathAtText = "Enter the date and time of death";
    else if (Date.parse(deathAt) > now.getTime()) errors.deathAtText = "The time of death cannot be in the future";
    else if (arrivedAt && form.broughtDead === "yes" && Date.parse(deathAt) < Date.parse(arrivedAt) - 86_400_000) errors.deathAtText = "The time of death cannot be more than a day before the patient arrived";
    else if (arrivedAt && form.broughtDead !== "yes" && Date.parse(deathAt) < Date.parse(arrivedAt)) errors.deathAtText = "The time of death cannot be before the patient arrived";
    if (form.deathCause.trim().length < 3) errors.deathCause = "Write the cause of death";
    if (form.broughtDead !== "yes" && form.broughtDead !== "no") errors.broughtDead = "Say whether the patient was brought dead";
    input.deathAt = deathAt ?? undefined;
    input.deathCause = form.deathCause;
    input.broughtDead = form.broughtDead === "" ? undefined : form.broughtDead === "yes";
  }
  if (form.kind === "REFERRED_OUT") {
    if (form.referredTo.trim().length < 2) errors.referredTo = "Write where the patient is referred to";
    if (!form.transport) errors.transport = "Choose the transport";
    input.referredTo = form.referredTo;
    input.transport = form.transport || undefined;
  }
  if (Object.keys(errors).length > 0) return { errors };
  const parsed = dispositionRequest.safeParse(input);
  if (!parsed.success) {
    const mapped = {};
    for (const issue of parsed.error.issues) {
      const f = fieldOf(issue.path) ?? "form";
      if (!(f in mapped)) mapped[f] = issue.message;
    }
    return { errors: mapped };
  }
  return { body: parsed.data };
}
