// How an admission request is shown (pure).
import { ageText } from "@his/shared/patient-rules";

const minutesBetween = (from, to) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));
const iso = (d) => (d ? d.toISOString() : null);

/** The diagnosis in words: the free text, else the ICD-10 title; the code when there is one. */
export const diagnosisOf = (r) => ({ code: r.diagnosisCode ?? null, text: r.diagnosisText ?? r.diagnosisTitle ?? "" });

/** The request as the admission desk's list shows it. The waiting clock stops when the desk handled it. */
export function toRequestView(r, { now, today }) {
  return {
    id: r.id,
    version: r.version,
    status: r.status,
    source: r.sourceType === "EMERGENCY" ? "EMERGENCY" : "OPD", // slice 14: the list shows where the request came from
    patient: {
      id: r.patientId,
      uhid: r.uhid,
      fullName: r.patientName,
      ageText: ageText(r.birthDate, today, { estimated: r.birthDateEstimated === true }),
      sex: r.sex,
    },
    department: { id: r.departmentId, name: r.departmentName },
    consultant: { staffId: r.consultantId, fullName: r.consultantName },
    wardType: r.wardType,
    urgency: r.urgency,
    diagnosis: diagnosisOf(r),
    requestedAt: iso(r.requestedAt),
    waitingMinutes: minutesBetween(r.requestedAt, r.handledAt ?? now),
  };
}

/** One request with the note and how it was handled. */
export function toRequestDetail(r, ctx) {
  return {
    ...toRequestView(r, ctx),
    note: r.note ?? null,
    handledAt: iso(r.handledAt),
    handledBy: r.handledByName ? { displayName: r.handledByName } : null,
    externalIpNumber: r.externalIpNumber ?? null,
    cancelReason: r.cancelReason ?? null,
  };
}

/** The request as an OPD outcome shows it (the clinical fields only when `clinical`). */
export function toOutcomeSummary(r, { clinical }) {
  const out = {
    id: r.id,
    status: r.status,
    department: { id: r.departmentId, name: r.departmentName },
    consultant: { staffId: r.consultantId, fullName: r.consultantName },
    wardType: r.wardType,
    urgency: r.urgency,
  };
  if (clinical) {
    out.diagnosis = diagnosisOf(r);
    out.note = r.note ?? null;
  }
  return out;
}
