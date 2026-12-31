// Allergies policy (Phase 1 slice 4, C4/C5): sorting, digest for per-visit
// allergy reviews, and AllergyView shaping. Pure: no DB, no I/O.
import { createHash } from "node:crypto";

const SEVERITY_ORDER = Object.freeze({ SEVERE: 0, MODERATE: 1, MILD: 2, UNKNOWN: 3 });

/**
 * Deterministic SHA-256 digest of the patient's allergy state and active
 * allergies, used so a consultation's "Mark reviewed" proves the doctor saw
 * the current list (409 allergies_changed if anything changes before review
 * or signing).
 */
export function computeAllergyDigest(state, rows) {
  const active = rows
    .filter((r) => r.status === "ACTIVE")
    .map((r) => ({ id: r.id, substance: r.substance, reaction: r.reaction ?? null, severity: r.severity }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return createHash("sha256").update(JSON.stringify({ state, active })).digest("hex");
}

/** ACTIVE first (SEVERE -> MODERATE -> MILD -> UNKNOWN, then substance); ENTERED_IN_ERROR newest first. */
export function sortAllergies(rows) {
  const active = rows
    .filter((r) => r.status === "ACTIVE")
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || a.substance.localeCompare(b.substance) || a.id.localeCompare(b.id));
  const inError = rows
    .filter((r) => r.status === "ENTERED_IN_ERROR")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
  return [...active, ...inError];
}

export function toAllergyView({ patientId, stateRow, allergyRows, reviewRow, includeReview = false }) {
  const state = stateRow?.state ?? "UNKNOWN";
  const version = stateRow?.version ?? 0;
  const listDigest = computeAllergyDigest(state, allergyRows);
  const allergies = sortAllergies(allergyRows).map((r) => ({
    id: r.id,
    substance: r.substance,
    reaction: r.reaction ?? null,
    severity: r.severity,
    status: r.status,
    errorReason: r.errorReason ?? null,
    version: r.version,
    recordedAt: r.createdAt.toISOString(),
    recordedBy: r.recordedByName ? { displayName: r.recordedByName } : null,
  }));
  const view = { patientId, state, version, listDigest, allergies };
  if (includeReview) {
    view.review = reviewRow
      ? {
          id: reviewRow.id,
          reviewedAt: reviewRow.reviewedAt.toISOString(),
          reviewedBy: reviewRow.reviewedByName ? { displayName: reviewRow.reviewedByName } : null,
          listDigest: reviewRow.listDigest,
          current: reviewRow.listDigest === listDigest,
        }
      : null;
  }
  return view;
}
