// The early-warning flags of the lists people watch (W6, W9): My ward, the doctor's Inpatients, Ward rounds, the chart's banner. Computed from the
// rows, never stored, in a fixed number of queries whatever the page (the lists call it once per page). The rules are the shared pure ones
// (shared/ews-rules.js); this only gathers the facts.
import { hospitalDate } from "@his/shared/dates";
import { RISK_KINDS, needsReview as needsReviewRule, observationsDue, riskReassessmentDue } from "@his/shared/ews-rules";
import { iso } from "../../internal/common.js";
import { dietSummaries } from "../../internal/diet-summary.js";
import { seenFlags } from "../../internal/ward-care.js";
import { emptyMedicationFlags, medicationFlags } from "../medication/medication-lists.service.js";
import { loadScale } from "./scale.js";
import * as repo from "./nursing.repo.js";

const EMPTY_FLAGS = Object.freeze({
  latestScore: null,
  band: null,
  scoredAt: null,
  needsReview: false,
  observationsDueAt: null,
  observationsOverdue: false,
  notSeenToday: false,
  lastRoundAt: null,
  risksDue: [],
});
export const emptyFlags = () => ({ ...EMPTY_FLAGS, risksDue: [], ...emptyMedicationFlags() });

/** The score facts of one admission from its runRows: { latest | null, needsReview, band, scoredAt, total }. */
export function scoreSummary(rows) {
  const latest = rows.length === 0 ? null : rows[rows.length - 1];
  return {
    latest,
    band: latest?.band ?? null,
    total: latest?.total ?? null,
    scoredAt: latest ? latest.observedAt : null,
    needsReview: needsReviewRule(rows.map((r) => ({ id: r.id, observedAt: r.observedAt, band: r.band, reviewed: r.reviewed }))),
  };
}

/** The score summary (scoreSummary) of each admission's current run as of now: Map admission id -> { latest, band, total, scoredAt, needsReview } (the handover's facts). */
export async function scoreSummaries(db, admissionIds) {
  const runs = await repo.runRows(db, admissionIds, null);
  return new Map(admissionIds.map((id) => [id, scoreSummary(runs.get(id))]));
}

/** The risk kinds due for reassessment: those whose latest assessment is 24 hours old, missing, or older than the ward's receipt of a transfer. */
export function risksDueOf(facts, now) {
  return RISK_KINDS.filter((kind) => riskReassessmentDue({ latestAssessedAt: facts[kind], transferReceivedAt: facts.transferReceivedAt, now }).due);
}

/**
 * WARD_LIST_FLAGS for admission rows (each { id, status, wardArrivedAt }) on hospital `date` as of `now`: Map admission id ->
 * { latestScore, band, scoredAt, needsReview, observationsDueAt, observationsOverdue, notSeenToday, lastRoundAt, risksDue }.
 * An admission not IN_WARD has the empty flags.
 */
export async function wardFlags(db, admissions, { now, date = hospitalDate(now) }) {
  const out = new Map(admissions.map((a) => [a.id, emptyFlags()]));
  const inWard = admissions.filter((a) => a.status === "IN_WARD");
  if (inWard.length === 0) return out;
  const ids = inWard.map((a) => a.id);
  const scale = await loadScale(db);
  const runs = await repo.runRows(db, ids, null);
  const seen = await seenFlags(db, inWard, { now, date });
  const risks = await repo.riskFacts(db, ids);
  const meds = await medicationFlags(db, inWard, { now }); // slice 20: doses due, overdue, missed; rejected by the pharmacy
  for (const a of inWard) {
    const s = scoreSummary(runs.get(a.id));
    const due = a.wardArrivedAt ? observationsDue({ latest: s.latest ? { observedAt: s.latest.observedAt, band: s.latest.band } : null, wardArrivedAt: a.wardArrivedAt, now, scale }) : null;
    const f = seen.get(a.id);
    out.set(a.id, {
      latestScore: s.total,
      band: s.band,
      scoredAt: iso(s.scoredAt),
      needsReview: s.needsReview,
      observationsDueAt: due?.dueAt ?? null,
      observationsOverdue: due?.overdue ?? false,
      notSeenToday: f.notSeenToday,
      lastRoundAt: f.lastRoundAt,
      risksDue: risksDueOf(risks.get(a.id), now),
      ...meds.get(a.id),
    });
  }
  return out;
}

/** The `extra` hook of Ward rounds: Map admission id -> { band, scoredAt, needsReview } as of the page's moment (the day's due time for a past date). */
export async function wardRoundsExtra(db, admissions, { date, asOf, now }) {
  const out = new Map();
  if (admissions.length === 0) return out;
  const runs = await repo.runRows(db, admissions.map((a) => a.id), date >= hospitalDate(now) ? null : asOf);
  for (const a of admissions) {
    const s = scoreSummary(runs.get(a.id));
    out.set(a.id, { band: s.band, scoredAt: s.scoredAt, needsReview: s.needsReview });
  }
  const meds = await medicationFlags(db, admissions, { now });
  const diets = await dietSummaries(db, admissions.map((a) => a.id), now); // slice 21: the diet in words
  for (const a of admissions) Object.assign(out.get(a.id), { missedDoses24h: meds.get(a.id).missedDoses24h, rejectedByPharmacy: meds.get(a.id).rejectedByPharmacy, diet: diets.get(a.id) });
  return out;
}
