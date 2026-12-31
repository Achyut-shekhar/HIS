// The summary editor's form state: from the server's draft sections to the typed sections the API takes, and back.
import { summaryDraftSections } from "@his/shared/contracts/discharge";

/** The typed parts of a draft Summary, as the form holds them (text fields are strings, never null). */
export function formFromSections(s) {
  return {
    finalDiagnoses: [...s.diagnoses.finalDiagnoses],
    bedsideProcedures: [...s.procedures.bedside],
    included: s.keyResults.included.map((r) => `${r.kind}:${r.reportId}`),
    course: s.course ?? "",
    condition: s.condition ?? "",
    conditionText: s.conditionText ?? "",
    medicines: s.medicines.map((m) => ({ ...m, durationDays: m.durationDays === null ? "" : String(m.durationDays), instructions: m.instructions ?? "" })),
    followUpDate: s.followUp.date ?? "",
    followUpDepartmentId: s.followUp.department?.id ?? null,
    followUpDoctorId: s.followUp.doctor?.staffId ?? null,
    followUpInstructions: s.followUp.instructions ?? "",
    adviceDiet: s.advice.diet ?? "",
    adviceActivity: s.advice.activity ?? "",
    adviceWarningSigns: s.advice.warningSigns ?? "",
  };
}

const text = (v) => (v.trim() === "" ? null : v.trim());

/** The request's `sections` (parsed by the shared schema) or { error } with the first problem in words. Blank lines are dropped. */
export function sectionsFromForm(f) {
  const parsed = summaryDraftSections.safeParse({
    finalDiagnoses: f.finalDiagnoses.map((d) => d.trim()).filter(Boolean),
    bedsideProcedures: f.bedsideProcedures.map((d) => d.trim()).filter(Boolean),
    includedResults: f.included.map((k) => {
      const [kind, reportId] = k.split(":");
      return { kind, reportId };
    }),
    course: text(f.course),
    condition: f.condition || null,
    conditionText: text(f.conditionText),
    medicines: f.medicines
      .filter((m) => [m.medicine, m.dose, m.route, m.frequency].some((v) => v.trim() !== ""))
      .map((m) => ({
        medicine: m.medicine.trim(),
        dose: m.dose.trim(),
        route: m.route.trim(),
        frequency: m.frequency.trim(),
        durationDays: String(m.durationDays).trim() === "" ? null : Number(m.durationDays),
        instructions: text(m.instructions),
      })),
    followUpDate: f.followUpDate || null,
    followUpDepartmentId: f.followUpDepartmentId,
    followUpDoctorId: f.followUpDoctorId,
    followUpInstructions: text(f.followUpInstructions),
    adviceDiet: text(f.adviceDiet),
    adviceActivity: text(f.adviceActivity),
    adviceWarningSigns: text(f.adviceWarningSigns),
  });
  return parsed.success ? { sections: parsed.data } : { error: parsed.error.issues[0].message };
}

export const emptyMedicine = () => ({ medicine: "", dose: "", route: "", frequency: "", durationDays: "", instructions: "" });
