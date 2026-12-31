// Consultation policy (Phase 1 slice 4, C5/C6/C7): shaping the note view
// (draft shown only to its own doctor while DRAFT, signed versions newest first).

export function toDiagnosisView(d, titleMap) {
  return {
    code: d.code ?? d.icd10Code,
    title: d.title ?? titleMap.get(d.code ?? d.icd10Code) ?? "",
    qualifier: d.qualifier ?? null,
    isPrincipal: d.isPrincipal === true,
  };
}

export function toNoteView({ noteRow, versionRows, diagnosesByVersion, icdTitles, includeDraft }) {
  if (!noteRow) return null;
  const draftDiagnoses = Array.isArray(noteRow.draftDiagnoses) ? noteRow.draftDiagnoses : [];
  return {
    id: noteRow.id,
    status: noteRow.status,
    version: noteRow.version,
    currentVersion: noteRow.currentVersion,
    doctor: { staffId: noteRow.doctorStaffId, fullName: noteRow.doctorName },
    draft:
      includeDraft && noteRow.status === "DRAFT"
        ? {
            complaints: noteRow.draftComplaints ?? null,
            history: noteRow.draftHistory ?? null,
            examination: noteRow.draftExamination ?? null,
            advice: noteRow.draftAdvice ?? null,
            diagnoses: draftDiagnoses.map((d) => toDiagnosisView(d, icdTitles)),
          }
        : null,
    versions: versionRows.map((v) => ({
      versionNo: v.versionNo,
      complaints: v.complaints ?? null,
      history: v.history ?? null,
      examination: v.examination ?? null,
      advice: v.advice ?? null,
      diagnoses: (diagnosesByVersion.get(v.id) ?? []).map((d) => toDiagnosisView(d, icdTitles)),
      signedAt: v.signedAt.toISOString(),
      signedBy: v.signedByName ? { displayName: v.signedByName } : null,
      amendmentReason: v.amendmentReason ?? null,
      allergyReview: {
        reviewedAt: v.reviewAt.toISOString(),
        listDigest: v.reviewDigest,
      },
    })),
  };
}
