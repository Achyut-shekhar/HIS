// The consultation note as the editor holds it, and what is sent. Pure.
//
// - Four sections of free text (complaints, history, examination, advice)
//   and the diagnoses: ICD-10 codes from the hospital's list, each with an
//   optional short qualifier, exactly one of them principal.
// - The first diagnosis added becomes the principal one; another can be made
//   principal at any time. Removing the principal one leaves none principal
//   until the doctor picks one (the system never guesses it).
// - Signing needs at least one diagnosis, exactly one principal, and the
//   allergy list reviewed in this visit; an amendment also needs a reason.
//   The server checks the same.

import { MAX_DIAGNOSES, NOTE_SECTION_LIMITS } from "@his/shared/contracts/clinical";

export const NOTE_SECTIONS = Object.freeze([
  Object.freeze({ field: "complaints", label: "Complaints", max: NOTE_SECTION_LIMITS.complaints }),
  Object.freeze({ field: "history", label: "History", max: NOTE_SECTION_LIMITS.history }),
  Object.freeze({ field: "examination", label: "Examination", max: NOTE_SECTION_LIMITS.examination }),
  Object.freeze({ field: "advice", label: "Advice", max: NOTE_SECTION_LIMITS.advice }),
]);

export const NOTE_LIMITS = Object.freeze({ ...NOTE_SECTION_LIMITS, qualifier: 200, diagnoses: MAX_DIAGNOSES });

export const EMPTY_NOTE = Object.freeze({ complaints: "", history: "", examination: "", advice: "", diagnoses: Object.freeze([]) });

/** The editor's starting values: the note's draft, or empty. */
export function editorFrom(note) {
  const d = note?.draft;
  if (!d) return { ...EMPTY_NOTE, diagnoses: [] };
  const text = (v) => (typeof v === "string" ? v : "");
  return {
    complaints: text(d.complaints),
    history: text(d.history),
    examination: text(d.examination),
    advice: text(d.advice),
    diagnoses: (d.diagnoses ?? []).map((x) => ({ code: x.code, title: x.title ?? "", qualifier: text(x.qualifier), isPrincipal: x.isPrincipal === true })),
  };
}

/** `list` with { code, title } added (once; principal when none is), or unchanged. */
export function addDiagnosis(list, { code, title }) {
  if (list.some((d) => d.code === code) || list.length >= NOTE_LIMITS.diagnoses) return list;
  return [...list, { code, title, qualifier: "", isPrincipal: !list.some((d) => d.isPrincipal) }];
}

export const removeDiagnosis = (list, code) => list.filter((d) => d.code !== code);
export const makePrincipal = (list, code) => list.map((d) => ({ ...d, isPrincipal: d.code === code }));
export const setQualifier = (list, code, qualifier) => list.map((d) => (d.code === code ? { ...d, qualifier } : d));

const blankAsNull = (s) => {
  const t = typeof s === "string" ? s.trim() : "";
  return t === "" ? null : t;
};

/** PUT /opd/visits/:id/note/draft's body. */
export function draftBody(values, version) {
  return {
    complaints: blankAsNull(values.complaints),
    history: blankAsNull(values.history),
    examination: blankAsNull(values.examination),
    advice: blankAsNull(values.advice),
    diagnoses: values.diagnoses.map((d) => ({ code: d.code, qualifier: blankAsNull(d.qualifier), isPrincipal: d.isPrincipal })),
    version,
  };
}

/** Whether the editor differs from what was saved (both as draftBody sends them). */
export function isDirty(values, saved) {
  return JSON.stringify(draftBody(values, 0)) !== JSON.stringify(draftBody(saved, 0));
}

/** Field mistakes the doctor can fix before saving: { field or "qualifier:CODE": words }. */
export function noteErrors(values) {
  const errors = {};
  for (const s of NOTE_SECTIONS) {
    if ((values[s.field] ?? "").length > s.max) errors[s.field] = `At most ${s.max} characters`;
  }
  for (const d of values.diagnoses) {
    if ((d.qualifier ?? "").trim().length > NOTE_LIMITS.qualifier) errors[`qualifier:${d.code}`] = `At most ${NOTE_LIMITS.qualifier} characters`;
  }
  return errors;
}

/**
 * What still stands in the way of signing, in the order to fix it:
 * [{ id, words }]. `reviewed`: the allergy list was reviewed in this visit.
 * `amending`: a reason is asked when signing (in the dialog), so it is not here.
 */
export function signingNeeds(values, { reviewed }) {
  const needs = [];
  if (!reviewed) needs.push({ id: "review", words: "Review the allergy list (Mark reviewed, in the Allergies panel)" });
  if (values.diagnoses.length === 0) needs.push({ id: "diagnosis", words: "Add at least one diagnosis" });
  else if (values.diagnoses.filter((d) => d.isPrincipal).length !== 1) needs.push({ id: "principal", words: "Mark one diagnosis Principal" });
  return needs;
}

/** The signed versions, newest first. */
export const versionsNewestFirst = (note) => [...(note?.versions ?? [])].sort((a, b) => b.versionNo - a.versionNo);
