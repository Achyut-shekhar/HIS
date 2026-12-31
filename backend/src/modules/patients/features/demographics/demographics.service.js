// One patient's record ("the chart"): opening it, and correcting its
// registration details.
//
// - Opening: the read and the log of who opened it, in one transaction, so if
//   the log cannot be written nothing is returned.
// - Editing (§5.4): optimistic. The request carries the version the user saw;
//   the write happens only if the record is still ACTIVE at that version, so
//   a repeated or crossed edit fails safely with 409 (no Idempotency-Key is
//   needed). Each edit that changes something writes a patient_revision row
//   with the reason and the old values of the changed columns. The answer
//   shows the whole record, so it is logged as an ACCESS like an open.
import { registrationRuleErrors } from "@his/shared/patient-rules";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { problems } from "#platform/http/problem.js";
import { mergedProblem } from "../../internal/merged.js";
import { loadDetail } from "../../internal/patient-view.js";
import { applyChanges, changedFields, editable, ruleSubject } from "./demographics.policy.js";
import * as repo from "./demographics.repo.js";

/** How long an edit waits for a row another edit holds, before 503 try_again. */
export const EDIT_LOCK_TIMEOUT = "3s";

/**
 * The PatientDetail of patient `id`, logged as opened by ctx.userId (one
 * ACCESS row per user and patient per 15 minutes), or null when there is no
 * such patient (nothing is logged: there was nothing to open).
 */
export async function openPatient({ prisma, ctx, id, mergeReasons = false }) {
  return withTx(prisma, ctx, async (tx) => {
    const patient = await loadDetail(tx, id, { mergeReasons });
    if (!patient) return null;
    await recordAccess(tx, "patient", patient.id);
    return patient;
  });
}

const birthField = (changes) => (changes.birth?.kind === "AGE" ? "changes.birth" : "changes.birth.date");

/**
 * Rule errors for the record as it would be after the edit: the registration
 * rules (§5.5), and a birth date no later than the day the patient was
 * registered (the database refuses that too). Fields are request paths.
 */
export function editRuleErrors(current, next, changes, today) {
  const errors = registrationRuleErrors(ruleSubject(next, changes), today).map((e) => ({ field: `changes.${e.field}`, message: e.message }));
  if (!errors.some((e) => e.field.startsWith("changes.birth")) && next.birthDate > current.registeredOn) {
    errors.push({ field: birthField(changes), message: "Date of birth cannot be after the day the patient was registered" });
  }
  return errors;
}

/**
 * Applies a parsed updatePatientRequest to patient `id`: { patient:
 * PatientDetail, changed }. Throws 404 (no such patient), 409 conflict (merged,
 * or not at `version` any more), 422 (rules). An edit that changes nothing
 * answers with the record as it is and writes no revision.
 */
export async function editPatient({ prisma, ctx, id, request, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${EDIT_LOCK_TIMEOUT}, true)`;
    const current = await repo.loadForEdit(tx, id);
    if (!current) throw problems.notFound();
    if (!editable(current)) throw await mergedProblem(tx, current.id);
    if (current.version !== request.version) throw problems.conflict();

    const next = applyChanges(current, request.changes, today);
    const errors = editRuleErrors(current, next, request.changes, today);
    if (errors.length > 0) throw problems.validation(errors);

    const diff = changedFields(current, next);
    const changed = diff.changedFields.length > 0;
    if (changed) {
      const count = await repo.updatePatient(tx, { id: current.id, version: current.version, data: diff.data });
      if (count !== 1) throw problems.conflict(); // changed or merged since it was read
      await repo.insertRevision(tx, {
        patientId: current.id,
        fromVersion: current.version,
        changedFields: diff.changedFields,
        previous: diff.previous,
        reason: request.reason,
        note: request.note ?? null,
      });
    }
    const patient = await loadDetail(tx, current.id);
    if (!patient) throw new Error("demographics: the edited patient cannot be read back"); // rows are never deleted: a bug
    await recordAccess(tx, "patient", current.id);
    return { patient, changed };
  });
}

// For identifying an unknown patient (slice 14): the other feature calls this service, never the repository.
export { loadForEdit, insertRevision } from "./demographics.repo.js";
