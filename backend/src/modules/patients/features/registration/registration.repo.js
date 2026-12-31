// Registration writes, inside the caller's withTx transaction. The database
// stamps who and when, derives name_key, and forces a new patient to ACTIVE,
// unmerged, version 0 (trigger patient_before_write); code sets none of them.
import { toDbDate } from "#platform/db/dates.js";

/** Whether a UHID is already issued (to any patient, merged ones included: numbers are never reused). */
export async function uhidTaken(tx, uhid) {
  const [row] = await tx.$queryRaw`SELECT EXISTS (SELECT 1 FROM patient WHERE uhid = ${uhid}::bpchar) AS taken`;
  return row.taken === true;
}

/** Inserts the patient row: { id }. `draft` is a resolved registration (birthDate as YYYY-MM-DD). */
export function insertPatient(tx, uhid, draft) {
  return tx.patient.create({
    data: {
      uhid,
      fullName: draft.fullName,
      sex: draft.sex,
      birthDate: toDbDate(draft.birthDate),
      birthDateEstimated: draft.birthDateEstimated,
      isUnknown: draft.isUnknown === true,
      mobile: draft.mobile,
      relativeRelation: draft.relative?.relation ?? null,
      relativeName: draft.relative?.name ?? null,
      relativePhone: draft.relativePhone ?? null,
      email: draft.email ?? null,
      addressLine: draft.addressLine,
      cityOrVillage: draft.cityOrVillage,
      pinCode: draft.pinCode,
    },
    select: { id: true, uhid: true },
  });
}

/** Records an old hospital number (already upper case, no spaces) for the patient. */
export function insertIdentifier(tx, patientId, { kind, value }) {
  return tx.patientIdentifier.create({ data: { patientId, kind, value }, select: { id: true } });
}

/**
 * Writes one "not the same person" decision per decided candidate:
 * [{ candidateId, band, score, scorerVersion, reasons, clerkReason, note }].
 */
export async function insertDecisions(tx, patientId, decisions) {
  if (decisions.length === 0) return;
  await tx.patientDuplicateDecision.createMany({
    data: decisions.map((d) => ({
      patientId,
      candidateId: d.candidateId,
      band: d.band,
      score: d.score,
      scorerVersion: d.scorerVersion,
      reasons: d.reasons,
      clerkReason: d.clerkReason,
      note: d.note,
    })),
  });
}
