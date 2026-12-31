// The words for a refused roster change (slice 30): this slice's own words, and for a person who cannot be rostered or is double booked the reason per
// shift, from the server's `entries` list ({ index, reason } or { index, staffId, date, shift }). Plain text only.
import { PROBLEM } from "@his/shared/problems";
import { notRosterableWords, workforceRefusalText } from "../words.js";

/** The refusal as one sentence; a not-rosterable answer adds each distinct reason. */
export function rosterRefusalText(err) {
  const base = workforceRefusalText(err);
  if (err?.code === PROBLEM.NOT_ROSTERABLE && Array.isArray(err.problem?.entries)) {
    const reasons = [...new Set(err.problem.entries.map((e) => e?.reason).filter((r) => typeof r === "string"))].map(notRosterableWords);
    if (reasons.length > 0) return `${base} ${reasons.join(". ")}.`;
  }
  return base;
}
