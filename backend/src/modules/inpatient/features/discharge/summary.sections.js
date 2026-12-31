// The discharge summary's sections (slice 24, D3): the typed part the doctor saves (a jsonb document) and the part the server fills at every read of
// a draft (the header, the closed OT cases, the released reports on offer, the allergies) and freezes into the version when it is signed. A signed
// version reads from `frozen`, so it reads the same later.
import { hospitalDate } from "@his/shared/dates";
import { frequencyLabelText } from "@his/shared/medication-rules";
import { iso, patientView, person } from "../../internal/common.js";
import * as repo from "./discharge.repo.js";

const personOrNull = (id, name) => person(id, name);
const reportView = (r) => ({ kind: r.kind, reportId: r.reportId, test: r.test, date: hospitalDate(r.at), flags: r.flags ?? [] });

/** The typed defaults of an empty draft (what the zod schema gives for `{}`). */
export const EMPTY_TYPED = Object.freeze({
  finalDiagnoses: [],
  bedsideProcedures: [],
  includedResults: [],
  course: null,
  condition: null,
  conditionText: null,
  medicines: [],
  followUpDate: null,
  followUpDepartmentId: null,
  followUpDoctorId: null,
  followUpInstructions: null,
  adviceDiet: null,
  adviceActivity: null,
  adviceWarningSigns: null,
});

/** The typed part of a stored version, completed with the defaults. */
export const typedOf = (stored) => ({ ...EMPTY_TYPED, ...stored });

/** The patient as the summary header shows them (no unknown-patient marker). */
export function headerPatient(row, today) {
  const { id, uhid, fullName, sex, ageText: age, ageYears } = patientView(row, today);
  return { id, uhid, fullName, sex, ageText: age, ageYears };
}

/**
 * What the server fills: { header, provisional, otCases, available (released reports), allergies }. `expectedAt` is the live advice's expected departure
 * (the discharge date until the patient left).
 */
export async function serverParts(db, row, { today, expectedAt }) {
  const [cases, available, allergies, provisional] = await Promise.all([
    repo.closedOtCases(db, row.id),
    repo.releasedReports(db, row.encounterId),
    repo.allergiesOf(db, row.patientId),
    repo.provisionalDiagnosis(db, row.admissionRequestId),
  ]);
  return {
    header: {
      patient: headerPatient(row, today),
      ipNo: row.admissionNo,
      admittedAt: iso(row.startedAt),
      department: { id: row.departmentId, name: row.departmentName },
      consultant: person(row.consultantStaffId, row.consultantName),
      ward: row.bedUnitId ? { id: row.bedUnitId, name: row.bedUnitName } : null,
      bed: row.bedId ? { id: row.bedId, code: row.bedCode } : null,
      dischargeDate: hospitalDate(expectedAt ? new Date(expectedAt) : new Date()),
    },
    provisional,
    otCases: cases.map((c) => ({ caseId: c.caseId, procedure: c.procedure, date: hospitalDate(c.at), surgeon: person(c.surgeonId, c.surgeonName) })),
    available: available.map(reportView),
    allergies: {
      reviewed: allergies.state !== "UNKNOWN",
      noKnownAllergies: allergies.state === "NONE_KNOWN",
      items: allergies.items.map((a) => ({ substance: a.substance, reaction: a.reaction ?? null, severity: a.severity ?? null })),
    },
  };
}

/** The follow-up as shown: department and doctor looked up by id. */
export async function followUpOf(db, typed) {
  const department = typed.followUpDepartmentId ? { id: typed.followUpDepartmentId, name: await repo.departmentName(db, typed.followUpDepartmentId) } : null;
  const doctorRow = typed.followUpDoctorId ? await repo.staffRow(db, typed.followUpDoctorId) : null;
  return {
    date: typed.followUpDate,
    department: department && department.name !== null ? department : null,
    doctor: doctorRow ? personOrNull(doctorRow.id, doctorRow.fullName) : null,
    instructions: typed.followUpInstructions,
  };
}

/** The ticked results as shown, resolved against the reports on offer (a ticked report that is no longer released drops out). */
export function includedOf(typed, available) {
  const byKey = new Map(available.map((r) => [`${r.kind}:${r.reportId}`, r]));
  return typed.includedResults.map((r) => byKey.get(`${r.kind}:${r.reportId}`)).filter((r) => r !== undefined);
}

/** The Summary of a DRAFT: typed part, server parts at this moment. */
export async function draftSections(db, row, stored, { today, expectedAt }) {
  const typed = typedOf(stored);
  const s = await serverParts(db, row, { today, expectedAt });
  return assemble(typed, {
    header: s.header,
    provisional: s.provisional,
    otCases: s.otCases,
    available: s.available,
    included: includedOf(typed, s.available),
    allergies: s.allergies,
    followUp: await followUpOf(db, typed),
  });
}

/** The Summary of a SIGNED version: the frozen server parts. */
export function signedSections(stored, frozen) {
  return assemble(typedOf(stored), { header: frozen.header, provisional: frozen.provisional, otCases: frozen.otCases, available: [], included: frozen.included, allergies: frozen.allergies, followUp: frozen.followUp });
}

function assemble(typed, f) {
  return {
    header: f.header,
    diagnoses: { provisional: f.provisional, finalDiagnoses: typed.finalDiagnoses },
    procedures: { otCases: f.otCases, bedside: typed.bedsideProcedures },
    keyResults: { available: f.available, included: f.included },
    course: typed.course,
    condition: typed.condition,
    conditionText: typed.conditionText,
    medicines: typed.medicines,
    allergies: f.allergies,
    followUp: f.followUp,
    advice: { diet: typed.adviceDiet, activity: typed.adviceActivity, warningSigns: typed.adviceWarningSigns },
  };
}

/** What is frozen into a version at signing: the server parts at that moment. */
export async function frozenOf(db, row, stored, { today, expectedAt }) {
  const typed = typedOf(stored);
  const s = await serverParts(db, row, { today, expectedAt });
  return { header: s.header, provisional: s.provisional, otCases: s.otCases, included: includedOf(typed, s.available), allergies: s.allergies, followUp: await followUpOf(db, typed) };
}

/** The version's head: { id, versionNo, status, version, draftedBy, draftedAt, signedBy, signedAt, amendmentReason }. */
export const headOf = (v) => ({
  id: v.id,
  versionNo: v.versionNo,
  status: v.status,
  version: v.version,
  draftedBy: person(v.draftedById, v.draftedByName),
  draftedAt: iso(v.draftedAt),
  signedBy: v.signedById ? person(v.signedById, v.signedByName) : null,
  signedAt: iso(v.signedAt),
  amendmentReason: v.amendmentReason,
});

/** "Fill from current orders": the admission's VERIFIED, not stopped medicine orders as discharge medicine lines. */
export async function medicineLinesFromOrders(db, admissionId) {
  const rows = await repo.verifiedMedicineOrders(db, admissionId);
  return rows.map((o) => ({
    medicine: o.strength ? `${o.generic} ${o.strength}` : o.generic,
    dose: `${Number(o.dose)} ${o.doseUnit.toLowerCase()}`.slice(0, 60),
    route: o.route,
    frequency: frequencyLabelText({ frequency: o.frequency, indication: o.indication, minIntervalHours: o.minIntervalHours }).slice(0, 60),
    durationDays: o.days ?? null,
    instructions: o.instructions ?? null,
  }));
}
