// E-prescriptions (spec slice 6, P1-P9). The prescription is composed on the
// screen and saved once, signed: Check runs the three checks and saves nothing;
// Sign and send runs them again inside the transaction (the server, never the
// screen, decides) and writes the prescription and its lines. Lock order: the
// Idempotency-Key -> the visit FOR UPDATE -> (cancel) the prescription FOR
// UPDATE, so signing and cancelling for one visit never interleave.
import { MAX_PRESCRIPTION_LINES } from "@his/shared/contracts/prescriptions";
import { PROBLEM } from "@his/shared/problems";
import { patientActiveAllergies } from "#modules/patients/index.js";
import { activeDispenseOf, currentDoseRuleSet, doseRulesFor, nonFormularyIdsAmong, prescribableItems } from "#modules/pharmacy/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { patientOf } from "../../internal/visit-view.js";
import { assertAllergiesReviewed } from "../consultation/consultation.service.js";
import { lockVisit, OPD_LOCK_TIMEOUT } from "../visits/visits.service.js";
import { checkLines, isAdult, signProblems, toPrescriptionView } from "./prescriptions.policy.js";
import * as repo from "./prescriptions.repo.js";

export const SIGN_PRESCRIPTION_SCOPE = "opd.sign_prescription";
/** Today's list is a work list: one page, newest first. */
export const TODAY_LIST_LIMIT = 200;

const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${OPD_LOCK_TIMEOUT}, true)`;

/**
 * Runs the checks of `lines` for the visit: { ruleSet, checks }. 422
 * not_in_formulary { itemIds } for a drug that is not an active formulary
 * item; 422 validation when a dose is not in its drug's unit.
 */
async function runChecks(tx, visit, lines, today) {
  const ids = [...new Set(lines.map((l) => l.itemId))];
  const items = await prescribableItems(tx, ids, { patientId: visit.patientId, encounterId: visit.id });
  const missing = ids.filter((id) => !items.has(id));
  if (missing.length > 0) {
    // Slice 29 (E2): an active medicine outside the formulary can be asked for (409), anything else (unknown, inactive) is not prescribable (422).
    const outside = await nonFormularyIdsAmong(tx, missing);
    if (outside.size > 0) {
      throw new HttpProblem(409, PROBLEM.NON_FORMULARY_NOT_APPROVED, "This medicine is not in the formulary: ask the medical superintendent to approve it for this patient", {
        lines: lines.flatMap((l, i) => (outside.has(l.itemId) ? [i] : [])),
        itemIds: [...outside],
      });
    }
  }
  if (missing.length > 0) throw new HttpProblem(422, PROBLEM.NOT_IN_FORMULARY, "Only active drugs of the formulary can be prescribed", { itemIds: missing });
  const wrongUnit = lines.flatMap((l, i) => (items.get(l.itemId).doseUnit === l.doseUnit ? [] : [{ field: `lines.${i}.doseUnit`, message: `Dose this drug in ${items.get(l.itemId).doseUnit.toLowerCase()}` }]));
  if (wrongUnit.length > 0) throw problems.validation(wrongUnit);
  const ruleSet = await currentDoseRuleSet(tx);
  if (!ruleSet) throw new Error("prescriptions: no dose rule set is seeded");
  const rules = await doseRulesFor(tx, ruleSet.id, lines.map((l) => ({ genericId: items.get(l.itemId).genericId, route: l.route, doseUnit: l.doseUnit })));
  const allergies = await patientActiveAllergies(tx, visit.patientId);
  const earlier = await repo.signedGenerics(tx, visit.id);
  const adult = isAdult(await repo.birthDateOf(tx, visit.patientId), today);
  return { ruleSet, checks: checkLines({ lines, items, rules, allergies, earlier, adult }) };
}

const requireOpenVisit = (visit) => {
  if (visit.status !== "IN_CONSULTATION") {
    throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Prescriptions are written while the patient is with the doctor", { status: visit.status });
  }
};

/** POST /opd/visits/:id/prescriptions/check: { ruleSet: { version, status }, lines }. 404 unless the caller is the visit's doctor. Saves nothing. */
export async function checkPrescription({ prisma, ctx, visitId, staffId, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!staffId) throw problems.notFound();
    const visit = await repo.ownVisit(tx, visitId, staffId);
    if (!visit) throw problems.notFound();
    requireOpenVisit(visit);
    const { ruleSet, checks } = await runChecks(tx, visit, body.lines, today);
    return {
      ruleSet: { version: ruleSet.version, status: ruleSet.status },
      lines: checks.map(({ ruleId: _ruleId, ...c }) => c),
    };
  });
}

/** One prescription as the screens show it, inside the caller's transaction. */
async function oneView(db, id) {
  const row = await repo.prescriptionById(db, id);
  if (!row) throw new Error("prescriptions: the prescription is gone");
  return toPrescriptionView(row, await repo.linesOf(db, [id]));
}

/** The visit's prescriptions, newest first, inside the caller's transaction. */
async function listView(db, visitId) {
  const rows = await repo.prescriptionsOfVisit(db, visitId);
  const lines = rows.length > 0 ? await repo.linesOf(db, rows.map((r) => r.id)) : [];
  return {
    visitId,
    prescriptions: rows.map((r) =>
      toPrescriptionView(
        r,
        lines.filter((l) => l.prescriptionId === r.id),
      ),
    ),
  };
}

/** GET /opd/visits/:id/prescriptions (logged as an access to the visit's prescriptions); 404 when there is no visit. */
export async function getPrescriptions({ prisma, ctx, visitId }) {
  return withTx(prisma, ctx, async (tx) => {
    const [visit] = await tx.$queryRaw`SELECT id::text AS id FROM encounter WHERE id = ${visitId}::uuid`;
    if (!visit) throw problems.notFound();
    const view = await listView(tx, visit.id);
    const latest = await repo.latestPrescriptionId(tx, visit.id);
    await recordAccess(tx, latest ? "prescription" : "encounter", latest ?? visit.id);
    return view;
  });
}

/**
 * POST /opd/visits/:id/prescriptions: { replayed, status, prescription }. 404
 * unless the caller is the visit's doctor; 409 invalid_state { status },
 * allergies_not_reviewed, allergies_changed, prescription_checks { lines };
 * 422 not_in_formulary { itemIds }.
 */
export async function signPrescription({ prisma, ctx, idem, visitId, staffId, body, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      if (!staffId) throw problems.notFound();
      await lockTimeout(tx);
      const visit = await lockVisit(tx, visitId, { doctorStaffId: staffId });
      if (!visit) throw problems.notFound();
      requireOpenVisit(visit);
      await assertAllergiesReviewed(tx, visit);
      if (body.lines.length > MAX_PRESCRIPTION_LINES) throw problems.validation([{ field: "lines", message: "Too many drugs" }]);
      const { ruleSet, checks } = await runChecks(tx, visit, body.lines, today);
      const refused = signProblems(checks, body.lines);
      if (refused.length > 0) {
        throw new HttpProblem(409, PROBLEM.PRESCRIPTION_CHECKS, "Some drugs need attention before the prescription can be signed", { lines: refused });
      }
      const id = await repo.insertPrescription(tx, { encounterId: visit.id, patientId: visit.patientId, doctorStaffId: staffId, doseRuleSetId: ruleSet.id });
      let position = 0;
      for (const [i, l] of body.lines.entries()) {
        const c = checks[i];
        position += 1;
        await repo.insertLine(tx, {
          prescriptionId: id,
          encounterId: visit.id,
          patientId: visit.patientId,
          position,
          line: {
            ...l,
            allergyCheck: c.allergy.match ? "MATCH" : "NONE",
            allergyOverrideReason: c.allergy.match ? l.allergyOverrideReason : null, // a reason nobody asked for is not kept
            doseCheck: c.dose.result,
            doseRuleId: c.ruleId,
            doseOverrideReason: c.dose.result === "OUT_OF_RANGE" ? l.doseOverrideReason : null,
          },
        });
      }
      return { status: 201, resourceId: id };
    });
    if (out.replayed) await recordAccess(tx, "prescription", out.resourceId);
    return { replayed: out.replayed, status: out.status, prescription: await oneView(tx, out.resourceId) };
  });
}

/**
 * POST /opd/prescriptions/:id/cancel: { prescription }. 404 unless the
 * prescription is the caller's own visit's; 409 invalid_state { status }
 * (already cancelled, or the visit is not open), conflict (stale version), already_dispensed
 * (the pharmacy has an active dispense of it: slice 8, D10).
 */
export async function cancelPrescription({ prisma, ctx, id, staffId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!staffId) throw problems.notFound();
    await lockTimeout(tx);
    const own = await repo.ownPrescription(tx, id, staffId);
    if (!own) throw problems.notFound();
    const visit = await lockVisit(tx, own.encounterId, { doctorStaffId: staffId });
    if (!visit) throw problems.notFound();
    if (visit.edDeparted === true) throw new HttpProblem(409, PROBLEM.ED_CASE_CLOSED, "This case has been handed over: nothing about it changes any more");
    const rx = await repo.lockPrescription(tx, id);
    if (!rx) throw problems.notFound();
    if (rx.status !== "SIGNED") throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This prescription is already cancelled", { status: rx.status });
    const dispensed = await activeDispenseOf(tx, rx.id);
    if (dispensed) {
      throw new HttpProblem(409, PROBLEM.ALREADY_DISPENSED, "The pharmacy has already prepared this prescription: ask them to cancel the dispense first", { dispenseId: dispensed.id });
    }
    if (visit.status !== "IN_CONSULTATION" && visit.status !== "COMPLETED") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This visit is not open for prescriptions", { status: visit.status });
    }
    if (rx.version !== body.version) throw problems.conflict();
    const changed = await repo.cancelPrescription(tx, { id: rx.id, version: rx.version, reason: body.reason });
    if (changed !== 1) throw new Error("cancelPrescription: the locked prescription did not change");
    return { prescription: await oneView(tx, rx.id) };
  });
}

/** GET /opd/prescriptions/today: the SIGNED prescriptions of the hospital date `today`, newest first. A work list: no per-row access log. */
export async function listToday(prisma, { today }) {
  const rows = await repo.signedOnDay(prisma, { today, limit: TODAY_LIST_LIMIT });
  return {
    prescriptions: rows.map((r) => ({
      id: r.id,
      visitId: r.visitId,
      signedAt: r.signedAt.toISOString(),
      patient: patientOf(r, today),
      doctor: { fullName: r.doctorName },
      lineCount: r.lineCount,
    })),
  };
}
