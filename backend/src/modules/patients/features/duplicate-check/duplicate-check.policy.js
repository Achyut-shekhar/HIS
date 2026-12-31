// Duplicate scoring v1: how alike a new registration and a stored patient are.
// Pure: name similarities come in as numbers (computed by SQL from the one
// fold implementation, his_name_key), and "today" is passed in.
//
// Evidence and points (spec §4.3):
//   name s       >= 0.9: +40 same_name; >= 0.7: +30, >= 0.45: +20, >= 0.3: +10 (similar_name)
//   birth        both exact and equal: +30 same_birth_date (corroborating)
//                both exact, same year, day and month swapped: +20 birth_date_swapped
//                otherwise, by days apart against near = clamp(10% of the older age, 30, 730 days):
//                <= near +20 birth_close; <= 2 x near +10 birth_near;
//                > max(4 x near, 730) -20 birth_far (hard conflict)
//   sex          same (not OTHER) +10 same_sex; MALE vs FEMALE -30 different_sex (hard conflict)
//   mobile       both present and equal: +20 same_mobile (corroborating)
//   relative     both present: s >= 0.6 +15 same_relative (corroborating); s < 0.3 -15 different_relative (hard conflict)
//   PIN          both present and equal: +5 same_pin (corroborating)
// The score is clamped to 0-100. Bands (§4.4):
//   SAME_IDENTIFIER  the same active old hospital number: score 100, blocks, never overridable
//   LIKELY           score >= 70, name points >= 30, a corroborating fact, no hard conflict: needs a decision
//   POSSIBLE         otherwise score >= 45: shown (at most MAX_POSSIBLE_CANDIDATES), never blocks
//   (hidden)         below 45
// Reason codes are snake_case words, never values: they are stored with a
// clerk's decision (CHECK patient_duplicate_decision_reasons).
//
// Tuned once against the labelled pairs (duplicate-quality.test.js), as §4.6
// asks: the spec's 30-point name band started at s >= 0.6, which made 8 of
// 150 look-alike pairs LIKELY (5.3%, over the 5% ceiling), all of them twins
// whose names share a middle name and surname or rhyme (s 0.65-0.72), with
// every family fact in common. At 0.7: 2 of 150 (1.3%); recall unchanged
// (1.0); LIKELY on the same person 104 of 150 instead of 122.
import { daysBetween, isDateOnly } from "@his/shared/dates";

/** Stored with every decision, so decisions made under a later scorer can be told apart. */
export const SCORER_VERSION = 1;

export const BAND = Object.freeze({ SAME_IDENTIFIER: "SAME_IDENTIFIER", LIKELY: "LIKELY", POSSIBLE: "POSSIBLE" });

/** Name similarity from which a similar name earns 30 points (and can make a LIKELY). */
export const SIMILAR_NAME_30 = 0.7;

/**
 * At most this many POSSIBLE candidates are shown. Every SAME_IDENTIFIER and
 * LIKELY candidate is always shown, because each one gates the registration
 * (the retrieval paths' LIMITs bound how many there can be).
 */
export const MAX_POSSIBLE_CANDIDATES = 10;

export const LIKELY_MIN_SCORE = 70;
export const LIKELY_MIN_NAME_POINTS = 30;
export const POSSIBLE_MIN_SCORE = 45;

/** Name points and reason for a name similarity in [0, 1]. */
export function nameEvidence(s) {
  if (s >= 0.9) return { points: 40, reason: "same_name" };
  if (s >= SIMILAR_NAME_30) return { points: 30, reason: "similar_name" };
  if (s >= 0.45) return { points: 20, reason: "similar_name" };
  if (s >= 0.3) return { points: 10, reason: "similar_name" };
  return { points: 0 };
}

const NONE = Object.freeze({ points: 0 });

/** The same year, with day and month exchanged (12/05 typed as 05/12). Both are real dates. */
function isDayMonthSwap(a, b) {
  const [ya, ma, da] = a.split("-");
  const [yb, mb, db] = b.split("-");
  return a !== b && ya === yb && ma === db && da === mb;
}

/** Birth evidence for two { birthDate, birthDateEstimated } on `today`. */
export function birthEvidence(a, b, today) {
  const bothExact = !a.birthDateEstimated && !b.birthDateEstimated;
  if (bothExact && a.birthDate === b.birthDate) return { points: 30, reason: "same_birth_date", corroborating: true };
  if (bothExact && isDayMonthSwap(a.birthDate, b.birthDate)) return { points: 20, reason: "birth_date_swapped" };
  const apart = Math.abs(daysBetween(a.birthDate, b.birthDate));
  const older = a.birthDate < b.birthDate ? a.birthDate : b.birthDate;
  const olderAgeDays = Math.max(0, daysBetween(older, today));
  const near = Math.min(Math.max(0.1 * olderAgeDays, 30), 730);
  if (apart <= near) return { points: 20, reason: "birth_close" };
  if (apart <= 2 * near) return { points: 10, reason: "birth_near" };
  if (apart > Math.max(4 * near, 730)) return { points: -20, reason: "birth_far", conflict: true };
  return NONE;
}

function sexEvidence(a, b) {
  if (a === "OTHER" || b === "OTHER") return NONE;
  if (a === b) return { points: 10, reason: "same_sex" };
  return { points: -30, reason: "different_sex", conflict: true };
}

function relativeEvidence(rs) {
  if (rs === null) return NONE; // one side has no relative recorded
  if (rs >= 0.6) return { points: 15, reason: "same_relative", corroborating: true };
  if (rs < 0.3) return { points: -15, reason: "different_relative", conflict: true };
  return NONE;
}

const SEXES = new Set(["FEMALE", "MALE", "OTHER"]);
const isSimilarity = (s) => typeof s === "number" && Number.isFinite(s) && s >= 0 && s <= 1;

function checkPerson(p, what) {
  if (!p || typeof p !== "object" || !SEXES.has(p.sex) || !isDateOnly(p.birthDate) || typeof p.birthDateEstimated !== "boolean") {
    throw new TypeError(`scoreCandidate: ${what} needs sex, birthDate (YYYY-MM-DD) and birthDateEstimated`);
  }
}

/** The band for a scored candidate, or null when it is hidden. */
export function band({ score, nameScore, corroborating, conflict, sameIdentifier = false }) {
  if (sameIdentifier) return BAND.SAME_IDENTIFIER;
  if (score >= LIKELY_MIN_SCORE && nameScore >= LIKELY_MIN_NAME_POINTS && corroborating && !conflict) return BAND.LIKELY;
  if (score >= POSSIBLE_MIN_SCORE) return BAND.POSSIBLE;
  return null;
}

/**
 * Scores stored patient `cand` against the new registration `draft`.
 *   draft: { sex, birthDate, birthDateEstimated, mobile, pinCode }
 *   cand:  the same, plus nameSimilarity (0-1), relativeSimilarity (0-1, or null
 *          when either side has no relative) and sameIdentifier (boolean)
 * Returns { score, band, nameScore, reasons }; band is null when hidden.
 */
export function scoreCandidate(draft, cand, { today } = {}) {
  if (!isDateOnly(today)) throw new TypeError("scoreCandidate needs today as YYYY-MM-DD");
  checkPerson(draft, "the draft");
  checkPerson(cand, "the candidate");
  if (!isSimilarity(cand.nameSimilarity)) throw new TypeError("scoreCandidate: nameSimilarity must be a number from 0 to 1");
  if (cand.relativeSimilarity !== null && !isSimilarity(cand.relativeSimilarity)) {
    throw new TypeError("scoreCandidate: relativeSimilarity must be a number from 0 to 1, or null");
  }

  const name = nameEvidence(cand.nameSimilarity);
  const evidence = [
    name,
    birthEvidence(draft, cand, today),
    sexEvidence(draft.sex, cand.sex),
    draft.mobile && cand.mobile && draft.mobile === cand.mobile ? { points: 20, reason: "same_mobile", corroborating: true } : NONE,
    relativeEvidence(cand.relativeSimilarity),
    draft.pinCode && cand.pinCode && draft.pinCode === cand.pinCode ? { points: 5, reason: "same_pin", corroborating: true } : NONE,
  ];
  const total = evidence.reduce((sum, e) => sum + e.points, 0);
  const reasons = evidence.filter((e) => e.reason).map((e) => e.reason);
  const sameIdentifier = cand.sameIdentifier === true;
  const score = sameIdentifier ? 100 : Math.min(100, Math.max(0, total));
  return {
    score,
    band: band({
      score,
      nameScore: name.points,
      corroborating: evidence.some((e) => e.corroborating),
      conflict: evidence.some((e) => e.conflict),
      sameIdentifier,
    }),
    nameScore: name.points,
    reasons: sameIdentifier ? ["same_identifier", ...reasons] : reasons,
  };
}

const BAND_RANK = Object.freeze({ [BAND.SAME_IDENTIFIER]: 0, [BAND.LIKELY]: 1, [BAND.POSSIBLE]: 2 });

/**
 * Display order: SAME_IDENTIFIER, then LIKELY, then POSSIBLE; within a band by
 * score, highest first; then by UHID, so the same candidates always come in
 * the same order. Band before score, so the ones that need a decision come
 * first, above POSSIBLE ones that scored higher.
 */
export function compareCandidates(a, b) {
  return BAND_RANK[a.band] - BAND_RANK[b.band] || b.score - a.score || (a.uhid < b.uhid ? -1 : a.uhid > b.uhid ? 1 : 0);
}

/**
 * The candidates to show, in display order: every SAME_IDENTIFIER and LIKELY
 * one, because each of them gates the registration and a clerk cannot decide
 * on a candidate the 409 did not list; then the best MAX_POSSIBLE_CANDIDATES
 * POSSIBLE ones, which never block. `scored` items need band, score and uhid.
 */
export function candidatesToShow(scored) {
  const sorted = [...scored].sort(compareCandidates);
  const gating = sorted.filter((c) => c.band !== BAND.POSSIBLE);
  const possible = sorted.filter((c) => c.band === BAND.POSSIBLE).slice(0, MAX_POSSIBLE_CANDIDATES);
  return [...gating, ...possible];
}
