// Identifying an unknown emergency patient (spec slice 14, E4.4 and E5.8). Only a patient made unknown at arrival (is_unknown),
// and only once. Two paths:
//   NO_OTHER_RECORD: the duplicate search runs first, on what the clerk typed (any possible-same person the clerk must decide on
//     blocks with 409, as at registration; the way out is "has a record already"); then the record keeps its UHID, gets the real
//     name, birth, sex and contacts, loses the Unknown badge, and a patient revision of reason IDENTIFIED keeps the old values.
//   HAS_RECORD: nothing about the person changes; the existing UHID the clerk found is saved on the patient's open emergency case
//     (the emergency module's hook), for the patient merge of slice 15 to act on.
// Lock order: the idempotency key, then the patient row.
import { PROBLEM } from "@his/shared/problems";
import { registrationRuleErrors } from "@his/shared/patient-rules";
import { recordAccess, recordLookup } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { mergedProblem } from "../../internal/merged.js";
import { loadDetail } from "../../internal/patient-view.js";
import { BAND } from "../duplicate-check/duplicate-check.policy.js";
import { findCandidates } from "../duplicate-check/duplicate-check.service.js";
import { changedFields } from "../demographics/demographics.policy.js";
import * as demographics from "../demographics/demographics.service.js";
import { insertIdentifier, toDraft } from "../registration/registration.service.js";
import * as repo from "./identify.repo.js";

export const IDENTIFY_SCOPE = "patients.identify";
export const IDENTIFY_LOCK_TIMEOUT = "3s";

class CandidatesShown extends Error {
  constructor(problem, ids) {
    super(problem.title);
    this.problem = problem;
    this.ids = ids;
  }
}

/** The patient as the edit policy reads it, from a toDraft() result. */
const nextFrom = (draft) => ({
  fullName: draft.fullName,
  sex: draft.sex,
  birthDate: draft.birthDate,
  birthDateEstimated: draft.birthDateEstimated,
  mobile: draft.mobile,
  relativeRelation: draft.relative?.relation ?? null,
  relativeName: draft.relative?.name ?? null,
  relativePhone: draft.relativePhone,
  email: draft.email,
  addressLine: draft.addressLine,
  cityOrVillage: draft.cityOrVillage,
  pinCode: draft.pinCode,
});

/**
 * POST /patients/:id/identify. `noteExistingRecord(tx, { patientId, uhid })` is the emergency module's hook (composed in
 * modules/index.js): it saves the noted UHID on the patient's open case and answers { notedUhid }. Without it the "has a
 * record already" path answers 409 (the patients module alone has no case to note it on).
 * Returns { replayed, status, patient, notedUhid? }.
 */
export async function identifyPatient({ prisma, ctx, idem, id, body, today, noteExistingRecord = null }) {
  try {
    return await withTx(prisma, ctx, async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${IDENTIFY_LOCK_TIMEOUT}, true)`;
      let notedUhid;
      const outcome = await idempotent(tx, idem, async () => {
        const locked = await repo.lockForIdentify(tx, id);
        if (!locked) throw problems.notFound();
        if (locked.status !== "ACTIVE") throw await mergedProblem(tx, id);
        if (!locked.isUnknown) throw new HttpProblem(409, PROBLEM.PATIENT_NOT_UNKNOWN, "This patient is already identified");
        if (locked.version !== body.version) throw problems.conflict();

        if (body.kind === "HAS_RECORD") {
          const other = await repo.activePatientByUhid(tx, body.existingUhid, id);
          if (!other) throw problems.validation([{ field: "existingUhid", message: "No registered patient has this UHID: check the number" }]);
          if (!noteExistingRecord) throw new HttpProblem(409, PROBLEM.INVALID_STATE, "The existing UHID cannot be noted here");
          notedUhid = (await noteExistingRecord(tx, { patientId: id, uhid: other.uhid })).notedUhid;
          return { status: 200, resourceId: id };
        }

        const errors = registrationRuleErrors(body.patient, today);
        if (errors.length > 0) throw problems.validation(errors.map((e) => ({ field: `patient.${e.field}`, message: e.message })));
        const draft = toDraft(body.patient, today);
        // The duplicate search first: the person may be registered already (then it is "has a record already").
        const candidates = await findCandidates(tx, draft, { today, excludeId: id });
        if (candidates.some((c) => c.band === BAND.SAME_IDENTIFIER)) {
          throw refuse(PROBLEM.IDENTIFIER_IN_USE, "This old hospital number belongs to a registered patient: search for the existing record and choose 'Note this UHID on the case'", candidates);
        }
        if (candidates.some((c) => c.band === BAND.LIKELY)) {
          throw refuse(PROBLEM.DUPLICATE_REVIEW_REQUIRED, "This person looks already registered: search for the existing record and choose 'Note this UHID on the case'", candidates);
        }

        const current = await demographics.loadForEdit(tx, id);
        const diff = changedFields(current, nextFrom(draft));
        const count = await repo.identify(tx, { id, version: current.version, data: diff.data });
        if (count !== 1) throw problems.conflict();
        await demographics.insertRevision(tx, {
          patientId: id,
          fromVersion: current.version,
          changedFields: [...diff.changedFields, "is_unknown"].sort(),
          previous: { ...diff.previous, is_unknown: true },
          reason: "IDENTIFIED",
          note: null,
        });
        if (draft.legacyMrn) await insertIdentifier(tx, id, { kind: "LEGACY_MRN", value: draft.legacyMrn });
        return { status: 200, resourceId: id };
      });
      const patient = await loadDetail(tx, id);
      if (!patient) throw new Error("identify: the patient cannot be read back"); // rows are never deleted: a bug
      await recordAccess(tx, "patient", id);
      return { replayed: outcome.replayed, status: outcome.status, patient, ...(notedUhid ? { notedUhid } : {}) };
    });
  } catch (err) {
    if (!(err instanceof CandidatesShown)) throw err;
    await recordLookup(prisma, ctx, { subject: "patient", mode: "duplicate_check", ids: err.ids });
    throw err.problem;
  }
}

function refuse(code, title, candidates) {
  return new CandidatesShown(new HttpProblem(409, code, title, { candidates }), candidates.map((c) => c.patient.id));
}
