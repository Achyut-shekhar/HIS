// The report editor's rules. Pure.
//
// - A draft may be saved with empty sections; Verify and release and Amend need
//   Technique, Findings and Impression all filled in (the server checks the same).
// - Line breaks are kept; the server turns CRLF into LF and trims the edges, so the
//   comparison with the saved draft does the same.
// - Amend also needs a reason (5 to 200 characters) and says whether a critical finding is present.
import { MAX_REPORT_FINDINGS, MAX_REPORT_IMPRESSION, MAX_REPORT_TECHNIQUE, REPORT_SECTIONS } from "@his/shared/contracts/radiology";

export const SECTION_LABELS = Object.freeze({ technique: "Technique", findings: "Findings", impression: "Impression" });
export const SECTION_MAX = Object.freeze({ technique: MAX_REPORT_TECHNIQUE, findings: MAX_REPORT_FINDINGS, impression: MAX_REPORT_IMPRESSION });

/** The editor's form from the draft the server answered. */
export const formFromDraft = (draft) => ({
  technique: draft?.technique ?? "",
  findings: draft?.findings ?? "",
  impression: draft?.impression ?? "",
  critical: Boolean(draft?.critical),
  reason: "",
});

/** CRLF to LF, tabs to spaces (pasted text; the database refuses a tab), edges trimmed. */
const clean = (s) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, " ").trim();

/** The sections (in print order) that are empty, as their codes. */
export const emptySections = (form) => REPORT_SECTIONS.filter((k) => clean(form[k]) === "");

/** Whether the form differs from the saved draft. */
export const isDirty = (draft, form) =>
  clean(draft?.technique) !== clean(form.technique) ||
  clean(draft?.findings) !== clean(form.findings) ||
  clean(draft?.impression) !== clean(form.impression) ||
  Boolean(draft?.critical) !== Boolean(form.critical);

/** What is wrong with a release (or an amendment when `amending`), as { field: words }; {} when it can be sent. */
export function releaseProblems(form, { amending = false } = {}) {
  const out = {};
  for (const k of emptySections(form)) out[k] = `${SECTION_LABELS[k]} cannot be empty`;
  for (const k of Object.keys(SECTION_MAX)) if (clean(form[k]).length > SECTION_MAX[k]) out[k] = `Use at most ${SECTION_MAX[k]} characters`;
  if (amending) {
    const r = String(form.reason ?? "").trim().replace(/\s+/g, " ");
    if (r.length < 5) out.reason = "Write the reason for the amendment (at least 5 characters)";
    else if (r.length > 200) out.reason = "Use at most 200 characters";
  }
  return out;
}

export const saveBody = (version, form) => ({ version, technique: clean(form.technique), findings: clean(form.findings), impression: clean(form.impression), critical: Boolean(form.critical) });
export const amendBody = (version, form) => ({ ...saveBody(version, form), reason: String(form.reason).trim().replace(/\s+/g, " ") });
