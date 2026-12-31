// The imaging study setup form: its state and what it sends. Pure. The server checks everything again.
import { MAX_REPORT_FINDINGS, MAX_REPORT_IMPRESSION, MAX_REPORT_TECHNIQUE, MODALITIES, MODALITY_LABELS } from "@his/shared/radiology-rules";

export const MODALITY_OPTIONS = MODALITIES.map((m) => ({ value: m, label: MODALITY_LABELS[m] }));
export const TEMPLATE_FIELDS = Object.freeze([
  Object.freeze({ name: "templateTechnique", label: "Technique", max: MAX_REPORT_TECHNIQUE, rows: 2 }),
  Object.freeze({ name: "templateFindings", label: "Findings", max: MAX_REPORT_FINDINGS, rows: 6 }),
  Object.freeze({ name: "templateImpression", label: "Impression", max: MAX_REPORT_IMPRESSION, rows: 2 }),
]);

const text = (v) => (v === null || v === undefined ? "" : String(v));

/** The form's state: from a version (the current one), or empty for a new study. */
export function formFrom(version = null) {
  return {
    modality: "XRAY",
    slotMinutes: text(version?.slotMinutes ?? 20),
    usesContrast: version?.usesContrast ?? false,
    preparation: text(version?.preparation),
    templateTechnique: text(version?.templateTechnique),
    templateFindings: text(version?.templateFindings),
    templateImpression: text(version?.templateImpression),
  };
}

const slot = (v) => {
  const t = String(v ?? "").trim();
  // Not whole digits is sent as typed (a string) so the server names the field; never as null.
  return /^\d+$/.test(t) ? Number(t) : t;
};
const versionFields = (f) => ({
  slotMinutes: slot(f.slotMinutes),
  usesContrast: f.usesContrast,
  preparation: f.preparation.trim() === "" ? null : f.preparation.trim(),
  templateTechnique: f.templateTechnique,
  templateFindings: f.templateFindings,
  templateImpression: f.templateImpression,
});

export const studyCreate = (serviceId, f) => ({ op: "DEFINITION_CREATE", serviceId, modality: f.modality, ...versionFields(f) });
export const studyVersion = (definition, baseVersion, f) => ({ op: "VERSION", definitionId: definition.id, baseVersion, ...versionFields(f) });
