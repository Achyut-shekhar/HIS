// The Triage card's form, without rendering. Pure. The category is chosen (Red, Yellow or Green), the chief complaint
// is written (at least 3 characters), and the vitals are optional: when any vitals field is filled the same checks as
// Record vitals run (diastolic below systolic, both pressures together, ...); when none is filled no vitals are sent.
// The request carries the case's version (a stale one is a 409) and never a time: the server stamps it.
import { triageRequest } from "@his/shared/contracts/emergency";
import { checkVitals, EMPTY_VITALS } from "../../opd/index.js";

export const EMPTY_TRIAGE = Object.freeze({ category: "", chiefComplaint: "", vitals: EMPTY_VITALS });

/** The form when the card opens: the case's complaint and the latest category (a re-triage starts from them). */
export function triageFormFor(caseDetail) {
  const last = caseDetail?.triage?.[caseDetail.triage.length - 1] ?? null;
  return { ...EMPTY_TRIAGE, category: last?.category ?? "", chiefComplaint: last?.chiefComplaint ?? caseDetail?.chiefComplaint ?? "" };
}

const vitalsBlank = (v) => ["heightCm", "weightKg", "systolic", "diastolic", "pulse", "temperature", "spo2"].every((f) => String(v[f] ?? "").trim() === "");

/** { body } for POST /ed/cases/:id/triage, or { errors: { field: message } }. */
export function checkTriage(values, { version }) {
  const errors = {};
  if (!values.category) errors.category = "Choose Red, Yellow or Green";
  const complaint = values.chiefComplaint.trim().replace(/\s+/g, " ");
  if (complaint.length < 3) errors.chiefComplaint = "Write the chief complaint (at least 3 characters)";
  else if (complaint.length > 500) errors.chiefComplaint = "Use at most 500 characters";
  let vitals = null;
  if (!vitalsBlank(values.vitals)) {
    const checked = checkVitals(values.vitals);
    if (checked.errors) Object.assign(errors, Object.fromEntries(Object.entries(checked.errors).map(([k, m]) => [k === "form" ? "vitals" : k, m])));
    else vitals = checked.body;
  }
  if (Object.keys(errors).length > 0) return { errors };
  const parsed = triageRequest.safeParse({ version, category: values.category, chiefComplaint: complaint, vitals });
  if (!parsed.success) return { errors: { form: parsed.error.issues[0]?.message ?? "Check the form" } };
  return { body: parsed.data };
}
