// The answers of the nursing features, built in one place so every write answers what the matching GET gives (shared/contracts/ward-care.js).
import { currentRun, isLateEntry, needsReview, recordedParameterCount } from "@his/shared/ews-rules";
import { iso, person } from "../../internal/common.js";

const errorOf = (r) => (r.status === "ENTERED_IN_ERROR" ? { at: iso(r.errorAt), by: person(r.errorById, r.errorByName), reason: r.errorReason } : null);

/** The ids of the observations in the current needs-review run, from runRows rows. */
export const flaggedIds = (rows) => {
  const obs = rows.map((r) => ({ id: r.id, observedAt: r.observedAt, band: r.band, reviewed: r.reviewed }));
  return needsReview(obs) ? new Set(currentRun(obs).map((o) => o.id)) : new Set();
};

/** Score: { calculated, recorded, total, highestSingle, band, points, scaleVersion, provisional } of an observation row. */
export function toScore(r) {
  return {
    calculated: r.calculated === true,
    recorded: recordedParameterCount(r),
    total: r.total ?? null,
    highestSingle: r.highestSingle ?? null,
    band: r.band ?? null,
    points: r.calculated === true ? r.points : null,
    scaleVersion: r.scaleVersion,
    provisional: r.scaleStatus !== "APPROVED",
  };
}

/** Observation. `flagged`: the ids in the current run; `mayReview`: the caller holds inpatient.ews.review for the admission and it is IN_WARD. */
export function toObservation(r, { flagged, mayReview }) {
  const review = r.reviewId ? { id: r.reviewId, reviewedAt: iso(r.reviewedAt), reviewedBy: person(r.reviewedById, r.reviewedByName), note: r.reviewNote } : null;
  return {
    id: r.id,
    version: r.version,
    observedAt: iso(r.observedAt),
    recordedAt: iso(r.recordedAt),
    recordedBy: person(r.recordedById, r.recordedByName),
    late: isLateEntry(r.observedAt, r.recordedAt),
    status: r.status,
    icuEntry: r.icuEntry === true,
    enteredInError: errorOf(r),
    respiratoryRate: r.respiratoryRate,
    spo2: r.spo2,
    onOxygen: r.onOxygen,
    systolicBp: r.systolicBp,
    diastolicBp: r.diastolicBp,
    pulse: r.pulse,
    temperatureTenths: r.temperatureTenths,
    consciousness: r.consciousness,
    painScore: r.painScore,
    note: r.note,
    score: toScore(r),
    review,
    canReview: mayReview && r.status === "ACTIVE" && r.calculated === true && (r.band === "MEDIUM" || r.band === "HIGH") && review === null,
    flagged: r.status === "ACTIVE" && flagged.has(r.id),
  };
}

export function toFluid(r) {
  return {
    id: r.id,
    version: r.version,
    observedAt: iso(r.observedAt),
    recordedAt: iso(r.recordedAt),
    recordedBy: person(r.recordedById, r.recordedByName),
    late: isLateEntry(r.observedAt, r.recordedAt),
    direction: r.direction,
    route: r.route,
    volumeMl: r.volumeMl,
    note: r.note,
    status: r.status,
    enteredInError: errorOf(r),
  };
}

export function toRisk(r) {
  return {
    id: r.id,
    version: r.version,
    kind: r.kind,
    level: r.level,
    score: r.score ?? null,
    note: r.note ?? null,
    assessedAt: iso(r.assessedAt),
    assessedBy: person(r.assessedById, r.assessedByName),
    source: r.source ?? "WARD",
    status: r.status,
    enteredInError: errorOf(r),
  };
}
