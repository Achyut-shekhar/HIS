// findCandidates: the stored patients a new registration may duplicate, scored
// and banded, in display order. Runs inside the registration transaction,
// after the registration lock, so what it finds is exactly what the gate
// judges. Logging the lookup is the caller's job (registration logs the
// candidates it shows, after its transaction).
import { birthWindow } from "../../internal/birth-window.js";
import { loadSummaries } from "../../internal/patient-view.js";
import { candidatesToShow, scoreCandidate } from "./duplicate-check.policy.js";
import * as repo from "./duplicate-check.repo.js";

/** The duplicate check's birth window: 5 years either side, or 15% of the age if wider. */
export const DUPLICATE_BIRTH_WINDOW = Object.freeze({ minYears: 5, pct: 0.15 });

const asScoring = (r) => ({
  sex: r.sex,
  birthDate: r.birth_date,
  birthDateEstimated: r.birth_date_estimated,
  mobile: r.mobile,
  pinCode: r.pin_code,
  nameSimilarity: Number(r.name_similarity),
  relativeSimilarity: r.relative_similarity === null ? null : Number(r.relative_similarity),
});

/**
 * Candidates for `draft` (a resolved registration: fullName, sex, birthDate,
 * birthDateEstimated, mobile, relative, pinCode, legacyMrn), in display
 * order: [{ patient: PatientSummary, band, score, reasons }]. Every
 * SAME_IDENTIFIER and LIKELY candidate is included, so the gate judges all of
 * them; POSSIBLE ones are capped (candidatesToShow). The retrieval LIMITs
 * bound the total.
 * `excludeId` leaves one patient out (the record being edited).
 */
export async function findCandidates(tx, draft, { today, excludeId = null } = {}) {
  const { key, relKey } = await repo.nameKeys(tx, draft.fullName, draft.relative?.name ?? null);
  await repo.useNameThreshold(tx);
  const { lo, hi } = birthWindow(draft.birthDate, today, DUPLICATE_BIRTH_WINDOW);

  const rows = new Map();
  const sameIdentifier = new Set();
  for (const r of await repo.byName(tx, { key, relKey, lo, hi, excludeId })) rows.set(r.id, r);
  if (draft.mobile) {
    for (const r of await repo.byMobile(tx, { mobile: draft.mobile, key, relKey, excludeId })) rows.set(r.id, r);
  }
  if (draft.legacyMrn) {
    for (const r of await repo.byLegacyMrn(tx, { legacyMrn: draft.legacyMrn, key, relKey, excludeId })) {
      rows.set(r.id, r);
      sameIdentifier.add(r.id);
    }
  }

  const scored = [];
  for (const r of rows.values()) {
    const result = scoreCandidate(draft, { ...asScoring(r), sameIdentifier: sameIdentifier.has(r.id) }, { today });
    if (result.band) scored.push({ id: r.id, uhid: r.uhid, ...result });
  }
  const shown = candidatesToShow(scored);

  const summaries = new Map((await loadSummaries(tx, shown.map((c) => c.id))).map((s) => [s.id, s]));
  return shown
    .filter((c) => summaries.has(c.id))
    .map((c) => ({ patient: summaries.get(c.id), band: c.band, score: c.score, reasons: c.reasons }));
}
