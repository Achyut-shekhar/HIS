// Registering a patient: one transaction that claims the request's
// Idempotency-Key, takes the registration lock, runs the duplicate check,
// applies the gate, issues the UHID and writes the patient.
//
// The duplicate gate (§4.5) is enforced here, by the server, whatever the
// screen did:
// - an active old hospital number that belongs to someone else: 409
//   identifier_in_use, never overridable;
// - any candidate the clerk has not seen (duplicateReview.seen): 409
//   duplicate_review_required;
// - any LIKELY candidate without a "different person" decision: 409
//   duplicate_review_required, including one registered at another counter
//   a moment ago (the lock makes the check and the insert one step).
// A 409 rolls everything back (the key too, so the same key works on the
// resubmit) and then logs the lookup: the candidates' ids, never what was typed.
//
// Lock order: the idempotency key, then the named lock (idempotent() claims
// the key first; fn takes the lock). Both waits are bounded by lock_timeout
// 3 s, then 503 try_again.
import { PROBLEM } from "@his/shared/problems";
import { registrationRuleErrors, resolveBirth } from "@his/shared/patient-rules";
import { recordAccess, recordLookup } from "#platform/audit/access-log.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { issueRandomNumber } from "#platform/numbering/index.js";
import { loadDetail } from "../../internal/patient-view.js";
import { BAND, SCORER_VERSION } from "../duplicate-check/duplicate-check.policy.js";
import { findCandidates } from "../duplicate-check/duplicate-check.service.js";
import * as repo from "./registration.repo.js";

/** The Idempotency-Key scope of POST /patients. */
export const REGISTER_SCOPE = "patients.register";
/** The named lock that makes "check for duplicates, then insert" one step across counters. */
export const REGISTER_LOCK = "patients.register";
export const REGISTER_LOCK_TIMEOUT = "3s";
/** CSPRNG digits in a UHID; a Verhoeff check digit makes 11. */
export const UHID_DIGITS = 10;

/**
 * A registration request's patient, resolved for storage: the birth as a
 * date (an age becomes an estimated date on `today`), the mobile null when
 * "No mobile" was ticked.
 */
export function toDraft(p, today) {
  const { birthDate, estimated } = resolveBirth(p.birth, today);
  return Object.freeze({
    fullName: p.fullName,
    sex: p.sex,
    birthDate,
    birthDateEstimated: estimated,
    mobile: p.mobile ?? null,
    relative: p.relative ? Object.freeze({ relation: p.relative.relation, name: p.relative.name }) : null,
    relativePhone: p.relativePhone ?? null,
    email: p.email ?? null,
    addressLine: p.addressLine ?? null,
    cityOrVillage: p.cityOrVillage ?? null,
    pinCode: p.pinCode ?? null,
    legacyMrn: p.legacyMrn ?? null,
  });
}

/**
 * Checks the rules that need today (§5.5) on a parsed registerPatientRequest
 * and resolves it: { draft, review }. Throws 422 validation_failed, fields
 * prefixed "patient.", before any key is claimed or lookup point taken.
 */
export function prepareRegistration(body, today) {
  const errors = registrationRuleErrors(body.patient, today);
  if (errors.length > 0) throw problems.validation(errors.map((e) => ({ field: `patient.${e.field}`, message: e.message })));
  return { draft: toDraft(body.patient, today), review: body.duplicateReview };
}

/**
 * Issues a UHID and writes the patient (and its old hospital number). Inside
 * a withTx transaction; registration holds REGISTER_LOCK, which makes the
 * "is this UHID taken" check exact (patient.uhid UNIQUE is the backstop).
 */
export async function createPatientRecord(tx, draft) {
  const uhid = await issueRandomNumber({ digits: UHID_DIGITS, isTaken: (v) => repo.uhidTaken(tx, v) });
  const patient = await repo.insertPatient(tx, uhid, draft);
  if (draft.legacyMrn) await repo.insertIdentifier(tx, patient.id, { kind: "LEGACY_MRN", value: draft.legacyMrn });
  return patient;
}

/**
 * For emergency (slice 14), inside the caller's transaction: writes a patient without the duplicate gate (an arrival is not
 * held up by it; the identify step and the merge of slice 15 deal with doubles). `draft` is a toDraft() result, or
 * { isUnknown: true, ... } for an unidentified patient (the name is built by the caller). Returns { id, uhid }.
 */
export async function createEmergencyPatient(tx, draft) {
  return createPatientRecord(tx, draft);
}

/** A gate refusal that showed candidates: thrown out of the transaction (rolling it back), then logged. */
class CandidatesShown extends Error {
  constructor(problem, ids) {
    super(problem.title);
    this.problem = problem;
    this.ids = ids;
  }
}

function refuse(code, title, candidates) {
  return new CandidatesShown(new HttpProblem(409, code, title, { candidates }), candidates.map((c) => c.patient.id));
}

/**
 * The gate: throws CandidatesShown, or returns the decisions to store (one per
 * decided candidate in the current set; decisions about anyone else are ignored).
 * `candidates` must hold every SAME_IDENTIFIER and LIKELY candidate (findCandidates
 * caps only POSSIBLE ones): a LIKELY match left out of the list would escape
 * the decision it needs.
 */
export function applyGate(candidates, review) {
  if (candidates.some((c) => c.band === BAND.SAME_IDENTIFIER)) {
    throw refuse(PROBLEM.IDENTIFIER_IN_USE, "This old hospital number belongs to a registered patient: open that record instead", candidates);
  }
  if (candidates.length > 0 && review.seen !== true) {
    throw refuse(PROBLEM.DUPLICATE_REVIEW_REQUIRED, "This patient may already be registered: review the possible matches", candidates);
  }
  const decided = new Map(review.decisions.map((d) => [d.candidateId, d]));
  if (candidates.some((c) => c.band === BAND.LIKELY && !decided.has(c.patient.id))) {
    throw refuse(PROBLEM.DUPLICATE_REVIEW_REQUIRED, "Decide for each likely match whether it is the same person", candidates);
  }
  return candidates
    .filter((c) => decided.has(c.patient.id))
    .map((c) => {
      const d = decided.get(c.patient.id);
      return {
        candidateId: c.patient.id,
        band: c.band,
        score: c.score,
        scorerVersion: SCORER_VERSION,
        reasons: c.reasons,
        clerkReason: d.reason,
        note: d.note ?? null,
      };
    });
}

/**
 * Registers `draft` once per Idempotency-Key. Returns { status, resourceId,
 * replayed, patient: PatientDetail }. A replay re-reads the record as it is
 * now and logs that read (it may be days later, and show others' edits).
 */
export async function registerPatient({ prisma, ctx, idem, draft, review, today }) {
  try {
    return await withTx(prisma, ctx, async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${REGISTER_LOCK_TIMEOUT}, true)`;
      const outcome = await idempotent(tx, idem, async () => {
        await lockByName(tx, REGISTER_LOCK);
        const candidates = await findCandidates(tx, draft, { today });
        const decisions = applyGate(candidates, review);
        const patient = await createPatientRecord(tx, draft);
        await repo.insertDecisions(tx, patient.id, decisions);
        return { status: 201, resourceId: patient.id };
      });
      const patient = await loadDetail(tx, outcome.resourceId);
      if (!patient) throw new Error("registration: the registered patient cannot be read back"); // rows are never deleted: a bug
      if (outcome.replayed) await recordAccess(tx, "patient", outcome.resourceId);
      return { status: outcome.status, resourceId: outcome.resourceId, replayed: outcome.replayed, patient };
    });
  } catch (err) {
    if (!(err instanceof CandidatesShown)) throw err;
    // After the rollback. If this log cannot be written, the error propagates
    // and the candidates are not shown.
    await recordLookup(prisma, ctx, { subject: "patient", mode: "duplicate_check", ids: err.ids });
    throw err.problem;
  }
}

// For identifying an unknown patient (slice 14): an old hospital number entered at identification.
export { insertIdentifier } from "./registration.repo.js";
