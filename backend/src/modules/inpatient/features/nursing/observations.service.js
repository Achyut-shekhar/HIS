// Observations and the doctor's review of a high score (slice 19, W4, W5, W6). A nurse of the ward records them; the score is computed here
// by the shared rules against the latest scale version and stored with the row. Lock order: Idempotency-Key, admission FOR UPDATE, encounter
// FOR UPDATE. The database guard (HIS27) is the backstop for each rule checked here.
import { OBSERVATION_DEFAULT_HOURS } from "@his/shared/contracts/ward-care";
import { needsReview, observationsDue, observedAtProblem, scoreObservation } from "@his/shared/ews-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout } from "../../internal/common.js";
import { CARE, careRow, careRowOr404, lockedCare } from "../../internal/ward-care.js";
import { loadScale, scaleView } from "./scale.js";
import * as repo from "./nursing.repo.js";
import { flaggedIds, toObservation } from "./nursing.views.js";

export const OBSERVATION_SCOPE = "inpatient.observation";

export const requireStaff = (caller) => {
  if (!caller.staffId) throw problems.forbidden();
};

const timeProblem = {
  FUTURE: () => new HttpProblem(422, PROBLEM.OBSERVATION_IN_FUTURE, "Enter a time that is not in the future"),
  TOO_OLD: () => new HttpProblem(422, PROBLEM.OBSERVATION_TOO_OLD, "Observations are entered within 2 hours of being taken"),
  BEFORE_ARRIVAL: () => new HttpProblem(422, PROBLEM.OBSERVATION_BEFORE_ARRIVAL, "The patient had not reached the ward at that time"),
};

/** Whether the caller may review a score on this admission (a doctor of its department holding inpatient.ews.review; IN_WARD). */
export async function mayReviewOn(db, caller, row) {
  return row.status === "IN_WARD" && caller.perms?.has(CARE.REVIEW) === true && (await careRow(db, row.id, caller, CARE.REVIEW)) !== null;
}

/** The answer's view of one observation. */
async function viewOf(tx, admissionId, id, { caller, row }) {
  const [obs, runs, mayReview] = await Promise.all([repo.observationRow(tx, id), repo.runRows(tx, [admissionId], null), mayReviewOn(tx, caller, row)]);
  return toObservation(obs, { flagged: flaggedIds(runs.get(admissionId)), mayReview });
}

/** GET /admissions/:id/observations?from=&to=. Logged as an access to the admission's chart. */
export async function listObservations({ prisma, ctx, caller, id, query, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await careRowOr404(tx, id, caller, CARE.CHART);
    await recordAccess(tx, "admission", id);
    const to = query.to ?? new Date(now.getTime() + 3 * 60_000).toISOString(); // includes the clock allowance
    const from = query.from ?? new Date(new Date(to).getTime() - OBSERVATION_DEFAULT_HOURS * 3_600_000).toISOString();
    const [rows, runs, scale, mayReview] = await Promise.all([
      repo.observationsBetween(tx, id, from, to),
      repo.runRows(tx, [id], null),
      loadScale(tx),
      mayReviewOn(tx, caller, row),
    ]);
    const run = runs.get(id);
    const flagged = flaggedIds(run);
    const latest = run.length === 0 ? null : run[run.length - 1];
    const due = row.status === "IN_WARD" && row.wardArrivedAt ? observationsDue({ latest: latest ? { observedAt: latest.observedAt, band: latest.band } : null, wardArrivedAt: row.wardArrivedAt, now, scale }) : null;
    return {
      from: iso(from),
      to: iso(to),
      observations: rows.map((r) => toObservation(r, { flagged, mayReview })),
      dueAt: due?.dueAt ?? null,
      overdue: due?.overdue ?? false,
      needsReview: needsReview(run.map((r) => ({ id: r.id, observedAt: r.observedAt, band: r.band, reviewed: r.reviewed }))),
      scale: scaleView(scale),
    };
  });
}

/**
 * POST /admissions/:id/observations (IK): { replayed, status, observation }. 404 outside the nurse's ward; 409 admission_not_in_ward;
 * 422 observation_in_future / observation_too_old / observation_before_arrival.
 */
export async function recordObservation({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { row, locked } = await lockedCare(tx, id, { caller, code: CARE.OBSERVE });
      const problem = observedAtProblem({ observedAt: body.observedAt, recordedAt: now, arrivedAt: row.wardArrivedAt });
      if (problem) throw timeProblem[problem]();
      const scale = await loadScale(tx);
      const score = scoreObservation(body, scale);
      const obsId = await repo.insertObservation(tx, {
        admissionId: id,
        encounterId: locked.encounterId,
        patientId: locked.patientId,
        observedAt: body.observedAt,
        recordedByStaffId: caller.staffId,
        body,
        scaleVersionId: scale.id,
        score,
      });
      return { status: 201, resourceId: obsId, admissionId: id };
    });
    const row = await careRowOr404(tx, id, caller, CARE.OBSERVE);
    if (out.replayed) await recordAccess(tx, "admission", id);
    return { replayed: out.replayed, status: out.status, observation: await viewOf(tx, id, out.resourceId, { caller, row }) };
  });
}

/** POST /observations/:id/review { note }: { observation }. A doctor of the department; 409 entry_in_error / review_not_needed / already_reviewed. */
export async function reviewObservation({ prisma, ctx, caller, observationId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const admissionId = (await repo.observationRow(tx, observationId))?.admissionId ?? null;
    if (!admissionId) throw problems.notFound();
    const { row } = await lockedCare(tx, admissionId, { caller, code: CARE.REVIEW });
    const obs = await repo.observationRow(tx, observationId); // read again under the admission lock: another review or an error mark may have just committed
    if (obs.status !== "ACTIVE") throw new HttpProblem(409, PROBLEM.ENTRY_IN_ERROR, "This observation was entered in error");
    if (obs.reviewId) throw new HttpProblem(409, PROBLEM.ALREADY_REVIEWED, "This observation already has a doctor's review");
    if (obs.calculated !== true || (obs.band !== "MEDIUM" && obs.band !== "HIGH")) {
      throw new HttpProblem(409, PROBLEM.REVIEW_NOT_NEEDED, "Only a score of Medium or High is reviewed");
    }
    await repo.insertReview(tx, { observationId, admissionId, reviewedByStaffId: caller.staffId, note: body.note });
    return { observation: await viewOf(tx, admissionId, observationId, { caller, row }) };
  });
}
