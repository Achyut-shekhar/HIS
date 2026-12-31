// Patient allergies service (Phase 1 slice 4, C4/C9): reading (writes ACCESS),
// adding an allergy (Idempotency-Key), marking entered in error (version check),
// and recording "No known allergies" (refused if any active allergy exists).
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { rootOf } from "../../internal/family.js";
import { mergedProblem } from "../../internal/merged.js";
import { computeAllergyDigest, toAllergyView } from "./allergies.policy.js";
import * as repo from "./allergies.repo.js";

export const ADD_ALLERGY_SCOPE = "patients.allergy_add";
const ALLERGY_LOCK_TIMEOUT = "3s";

// The allergy list and state belong to the person: a MERGED record reads and (for work on its open visit) writes through its survivor, so every
// writer locks the record and its survivor, in id order (a merge takes the same locks in the same order).
const lockAllergies = async (tx, patientId) => {
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${ALLERGY_LOCK_TIMEOUT}, true)`;
  for (let attempt = 0, held = new Set(); attempt < 2; attempt += 1) {
    const root = await rootOf(tx, patientId);
    const ids = [...new Set([patientId, root?.id ?? patientId])].filter((id) => !held.has(id)).sort();
    if (ids.length === 0) return;
    for (const id of ids) {
      await lockByName(tx, `patients.allergies:${id}`);
      held.add(id);
    }
  }
};

/**
 * The id the allergy list and state are written on: the record itself when it is ACTIVE; for a MERGED record, its survivor, but only while
 * the merged record has an open visit (the doctor of that visit still reviews and records allergies to sign, order and prescribe).
 * Otherwise 409 patient_merged.
 */
async function assertWritablePatient(tx, patientId) {
  const patient = await repo.findPatientStatus(tx, patientId);
  if (!patient) throw problems.notFound();
  if (patient.status === "ACTIVE") return patient.id;
  const root = await rootOf(tx, patientId);
  if (root && (await repo.hasOpenEncounter(tx, patientId))) return root.id;
  throw await mergedProblem(tx, patientId);
}

const stateOwner = async (db, patientId) => (await rootOf(db, patientId))?.id ?? patientId;

async function loadView(db, patientId, { visitId = null } = {}) {
  const owner = await stateOwner(db, patientId);
  const [stateRow, allergyRows, reviewRow] = await Promise.all([
    repo.findAllergyState(db, owner),
    repo.findAllergies(db, patientId),
    visitId ? repo.latestAllergyReviewForVisit(db, visitId) : Promise.resolve(undefined),
  ]);
  return toAllergyView({ patientId, stateRow, allergyRows, reviewRow, includeReview: Boolean(visitId) });
}

/** GET /patients/:id/allergies(?visitId=): current AllergyView, logged as an access to the patient. */
export async function getAllergies({ prisma, ctx, patientId, visitId = null, inUnits = null }) {
  return withTx(prisma, ctx, async (tx) => {
    const patient = await repo.findPatientStatus(tx, patientId);
    if (!patient) throw problems.notFound();
    // A unit-scoped reader (an ICU doctor): only a patient now in a bed of one of their units; anything else is a 404, as for a missing patient.
    if (inUnits !== null && !(await repo.inpatientInUnits(tx, patientId, inUnits))) throw problems.notFound();
    if (visitId && !(await repo.findVisitForPatient(tx, { visitId, patientId }))) throw problems.notFound();
    const view = await loadView(tx, patientId, { visitId });
    // The allergy list is logged against patient_allergy_state (keyed by patient_id) so it is a
    // separate access row from opening the patient page. A patient whose state was never recorded
    // has no such row and nothing on the list to disclose: that read is logged as the patient.
    const owner = await stateOwner(tx, patient.id);
    const hasState = Boolean(await repo.findAllergyState(tx, owner));
    await recordAccess(tx, hasState ? "patient_allergy_state" : "patient", hasState ? owner : patient.id);
    return view;
  });
}

/** POST /patients/:id/allergies: adds one ACTIVE allergy; state becomes HAS_ALLERGIES. */
export async function addAllergy({ prisma, ctx, idem, patientId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockAllergies(tx, patientId);
      const owner = await assertWritablePatient(tx, patientId);
      const created = await repo.insertAllergy(tx, { patientId: owner, ...body });
      const stateRow = await repo.findAllergyState(tx, owner);
      await repo.upsertAllergyState(tx, { patientId: owner, state: "HAS_ALLERGIES", expectedVersion: stateRow ? stateRow.version : null });
      return { status: 201, resourceId: created.id };
    });
    const allergies = await loadView(tx, patientId);
    return { replayed: out.replayed, status: out.status, allergies };
  });
}

/** POST /patients/:id/allergies/:allergyId/entered-in-error: marks an allergy entered in error with a reason. */
export async function markAllergyInError({ prisma, ctx, patientId, allergyId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockAllergies(tx, patientId);
    const owner = await assertWritablePatient(tx, patientId);
    const existing = await repo.findAllergy(tx, { patientId, allergyId });
    if (!existing) throw problems.notFound();
    if (existing.status !== "ACTIVE") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This allergy was already marked entered in error", { status: existing.status });
    }
    if (existing.version !== body.version) throw problems.conflict();
    const changed = await repo.markAllergyInError(tx, { allergyId, reason: body.reason, version: existing.version });
    if (changed !== 1) throw problems.conflict();

    const activeCount = await repo.countActiveAllergies(tx, owner);
    if (activeCount === 0) {
      const stateRow = await repo.findAllergyState(tx, owner);
      if (stateRow && stateRow.state !== "UNKNOWN") {
        await repo.upsertAllergyState(tx, { patientId: owner, state: "UNKNOWN", expectedVersion: stateRow.version });
      }
    }
    return loadView(tx, patientId);
  });
}

/** POST /patients/:id/allergies/none-known: records No known allergies; refused if any active allergy exists. */
export async function recordNoneKnown({ prisma, ctx, patientId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockAllergies(tx, patientId);
    const owner = await assertWritablePatient(tx, patientId);
    const stateRow = await repo.findAllergyState(tx, owner);
    const currentVersion = stateRow?.version ?? 0;
    if (body.version !== currentVersion) throw problems.conflict();
    if ((await repo.countActiveAllergies(tx, owner)) > 0) {
      throw new HttpProblem(409, PROBLEM.ACTIVE_ALLERGY_EXISTS, "Mark every active allergy entered in error before recording No known allergies");
    }
    const updated = await repo.upsertAllergyState(tx, {
      patientId: owner,
      state: "NONE_KNOWN",
      expectedVersion: stateRow ? stateRow.version : null,
    });
    if (updated !== 1) throw problems.conflict();
    return loadView(tx, patientId);
  });
}

/** Used by opd (consultation allergy review & note signing): { state, listDigest }. */
export async function patientAllergySnapshot(tx, patientId) {
  const owner = await stateOwner(tx, patientId);
  const [stateRow, allergyRows] = await Promise.all([repo.findAllergyState(tx, owner), repo.findAllergies(tx, patientId)]);
  const state = stateRow?.state ?? "UNKNOWN";
  return { state, listDigest: computeAllergyDigest(state, allergyRows) };
}

/** Used by opd (prescription checks): the patient's ACTIVE allergies as [{ substance }], inside the caller's transaction. */
export async function patientActiveAllergies(tx, patientId) {
  const rows = await repo.findAllergies(tx, patientId);
  return rows.filter((a) => a.status === "ACTIVE").map((a) => ({ substance: a.substance }));
}
