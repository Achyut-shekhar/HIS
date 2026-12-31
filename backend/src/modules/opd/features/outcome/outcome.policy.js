// How the visit outcome is shown (V7, pure): the clinical parts (a referral's
// reason, an admission's diagnosis and note, the outcome's note) only when the
// reader holds opd.note.read.
const iso = (d) => (d ? d.toISOString() : null);

/** Whether the signed-in user may read the clinical parts: opd.note.read, hospital-wide. */
export const seesClinical = (auth) => auth?.permissions?.get("opd.note.read")?.all === true;

/** The outcome view: `row` from the repo, `referral` and `admission` their summaries (or null). */
export function toOutcomeView(row, { referral, admission, clinical }) {
  if (!row) return null;
  const out = {
    kind: row.kind,
    version: row.version,
    followUpDate: row.followUpDate ?? null,
    referral: referral ?? null,
    admission: admission ?? null,
    decidedAt: iso(row.decidedAt),
    decidedBy: { fullName: row.decidedByName },
  };
  if (clinical) out.note = row.note ?? null;
  return out;
}
