// Intake and output (W7), fall and pressure-sore reassessments (W8) and entering any nursing entry in error (W4). A nurse of the ward writes;
// lock order: Idempotency-Key, admission FOR UPDATE, encounter FOR UPDATE. The database guard (HIS27) is the backstop.
import { addDays, hospitalDate } from "@his/shared/dates";
import { FLUID_PREVIOUS_DAYS, RISK_KINDS, fluidSummary, observedAtProblem, riskReassessmentDue } from "@his/shared/ews-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout, person } from "../../internal/common.js";
import { CARE, careRowOr404, lockedCare } from "../../internal/ward-care.js";
import * as repo from "./nursing.repo.js";
import { flaggedIds, toFluid, toObservation, toRisk } from "./nursing.views.js";
import { requireStaff } from "./observations.service.js";

export const FLUID_SCOPE = "inpatient.fluid_entry";
export const RISK_SCOPE = "inpatient.risk_assessment";

const fluidProblem = {
  FUTURE: () => new HttpProblem(422, PROBLEM.OBSERVATION_IN_FUTURE, "Enter a time that is not in the future"),
  TOO_OLD: () => new HttpProblem(422, PROBLEM.OBSERVATION_TOO_OLD, "Entries are made within 2 hours of being measured"),
  BEFORE_ARRIVAL: () => new HttpProblem(422, PROBLEM.OBSERVATION_BEFORE_ARRIVAL, "The patient had not reached the ward at that time"),
};

// ---- Intake and output
/** GET /admissions/:id/fluids?date=: { date, entries, totals, previousDays }. Logged as an access to the admission. */
export async function listFluids({ prisma, ctx, caller, id, query, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await careRowOr404(tx, id, caller, CARE.CHART);
    await recordAccess(tx, "admission", id);
    const date = query.date ?? hospitalDate(now);
    const rows = await repo.fluidsBetweenDates(tx, id, addDays(date, -FLUID_PREVIOUS_DAYS), date);
    const { day, previousDays } = fluidSummary(rows.map((r) => ({ observedAt: r.observedAt, direction: r.direction, volumeMl: r.volumeMl, status: r.status })), date);
    return {
      date,
      entries: rows.filter((r) => hospitalDate(r.observedAt) === date).map(toFluid),
      totals: day,
      previousDays,
    };
  });
}

/** POST /admissions/:id/fluids (IK): { replayed, status, entry }. 422 observation_in_future / observation_too_old; 409 admission_not_in_ward. */
export async function addFluid({ prisma, ctx, idem, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { row, locked } = await lockedCare(tx, id, { caller, code: CARE.OBSERVE });
      const problem = observedAtProblem({ observedAt: body.observedAt, recordedAt: now, arrivedAt: row.wardArrivedAt });
      if (problem) throw fluidProblem[problem]();
      const entryId = await repo.insertFluid(tx, { admissionId: id, encounterId: locked.encounterId, patientId: locked.patientId, observedAt: body.observedAt, recordedByStaffId: caller.staffId, body });
      return { status: 201, resourceId: entryId };
    });
    if (out.replayed) await recordAccess(tx, "admission", id);
    return { replayed: out.replayed, status: out.status, entry: toFluid(await repo.fluidRow(tx, out.resourceId)) };
  });
}

// ---- Risks
async function riskView(tx, id) {
  return toRisk(await repo.riskRow(tx, id));
}

/** GET /admissions/:id/risks: { risks: [{ kind, latest, dueAt, due, history }] }. The admission's nursing assessment is the first of each kind (read only). */
export async function listRisks({ prisma, ctx, caller, id, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const row = await careRowOr404(tx, id, caller, CARE.CHART);
    await recordAccess(tx, "admission", id);
    const [history, first, facts] = await Promise.all([repo.riskHistory(tx, id), repo.admissionAssessment(tx, id), repo.riskFacts(tx, [id])]);
    const transferReceivedAt = facts.get(id).transferReceivedAt;
    return {
      risks: RISK_KINDS.map((kind) => {
        const ward = history.filter((h) => h.kind === kind).map((h) => toRisk(h));
        const admission = first
          ? [{ id: first.id, version: 0, kind, level: kind === "FALL" ? first.fallRisk : first.pressureRisk, score: null, note: null, assessedAt: iso(first.assessedAt), assessedBy: person(first.staffId, first.staffName), source: "ADMISSION", status: "ACTIVE", enteredInError: null }]
          : [];
        const all = [...ward, ...admission].sort((a, b) => b.assessedAt.localeCompare(a.assessedAt));
        const latest = all.find((r) => r.status === "ACTIVE") ?? null;
        const due = row.status === "IN_WARD" ? riskReassessmentDue({ latestAssessedAt: latest?.assessedAt ?? null, transferReceivedAt, now }) : { dueAt: null, due: false };
        return { kind, latest, dueAt: due.dueAt, due: due.due, history: all };
      }),
    };
  });
}

/** POST /admissions/:id/risks (IK): { replayed, status, risk }. */
export async function addRisk({ prisma, ctx, idem, caller, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const out = await idempotent(tx, idem, async () => {
      requireStaff(caller);
      const { locked } = await lockedCare(tx, id, { caller, code: CARE.OBSERVE });
      const riskId = await repo.insertRisk(tx, { admissionId: id, encounterId: locked.encounterId, patientId: locked.patientId, assessedByStaffId: caller.staffId, body });
      return { status: 201, resourceId: riskId };
    });
    if (out.replayed) await recordAccess(tx, "admission", id);
    return { replayed: out.replayed, status: out.status, risk: await riskView(tx, out.resourceId) };
  });
}

// ---- Entered in error: one function for the three tables
const KIND = {
  ip_observation: { read: (db, id) => repo.observationRow(db, id) },
  ip_fluid_entry: { read: (db, id) => repo.fluidRow(db, id) },
  ip_risk_assessment: { read: (db, id) => repo.riskRow(db, id) },
};

/**
 * Marks an observation, a fluid entry or a risk assessment entered in error, by a nurse of the ward the patient is in, with the row's
 * version and a reason. Answers the row in its view; 409 entry_in_error when it already is, 409 conflict when its version moved.
 */
export async function enterInError({ prisma, ctx, caller, table, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    requireStaff(caller);
    const admissionId = await repo.admissionOfEntry(tx, table, id);
    if (!admissionId) throw problems.notFound();
    await lockedCare(tx, admissionId, { caller, code: CARE.OBSERVE });
    const current = await KIND[table].read(tx, id); // read again under the admission lock
    if (current.status !== "ACTIVE") throw new HttpProblem(409, PROBLEM.ENTRY_IN_ERROR, "This entry was already marked as entered in error");
    if (current.version !== body.version) throw problems.conflict();
    if ((await repo.markInError(tx, table, id, body.reason)) !== 1) throw problems.conflict();
    if (table === "ip_observation") {
      const [obs, runs] = await Promise.all([repo.observationRow(tx, id), repo.runRows(tx, [admissionId], null)]);
      return { observation: toObservation(obs, { flagged: flaggedIds(runs.get(admissionId)), mayReview: false }) };
    }
    if (table === "ip_fluid_entry") return { entry: toFluid(await repo.fluidRow(tx, id)) };
    return { risk: await riskView(tx, id) };
  });
}
