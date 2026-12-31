// Consultation service (Phase 1 slice 4, C5/C6/C7/C8/C9):
// - ICD-10 diagnosis search
// - Visit allergy review (confirms the listDigest shown to the visit's own doctor)
// - Reading the note (writes ACCESS; draft hidden from everyone except own doctor)
// - Saving drafts, signing immutable versions, and amending signed notes
import { MAX_DIAGNOSIS_RESULTS } from "@his/shared/contracts/clinical";
import { PROBLEM } from "@his/shared/problems";
import { patientAllergySnapshot } from "#modules/patients/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockVisit, OPD_LOCK_TIMEOUT, refuseInpatient } from "../visits/visits.service.js";
import { toNoteView } from "./consultation.policy.js";
import * as repo from "./consultation.repo.js";

export const ALLERGY_REVIEW_SCOPE = "opd.allergy_review";
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${OPD_LOCK_TIMEOUT}, true)`;

/** GET /opd/diagnosis-codes?q=: active ICD-10 codes matching code prefix or title words. */
export async function listDiagnosisCodes(prisma, q) {
  return { codes: await repo.searchDiagnosisCodes(prisma, q, MAX_DIAGNOSIS_RESULTS) };
}

async function loadFullNoteView(db, encounterId, { includeDraft }) {
  const noteRow = await repo.findNoteByEncounter(db, encounterId);
  if (!noteRow) return null;
  const versionRows = await repo.findNoteVersions(db, noteRow.id);
  const versionIds = versionRows.map((v) => v.id);
  const diagRows = await repo.findDiagnosesForVersions(db, versionIds);
  const diagnosesByVersion = new Map();
  for (const d of diagRows) {
    if (!diagnosesByVersion.has(d.noteVersionId)) diagnosesByVersion.set(d.noteVersionId, []);
    diagnosesByVersion.get(d.noteVersionId).push(d);
  }
  const draftCodes = Array.isArray(noteRow.draftDiagnoses) ? noteRow.draftDiagnoses.map((d) => d.code) : [];
  const icdTitles = await repo.findIcd10TitlesAny(db, draftCodes);
  return toNoteView({ noteRow, versionRows, diagnosesByVersion, icdTitles, includeDraft });
}

/**
 * The shared core of an allergy review, inside the caller's transaction, after the encounter is locked and its state checked: the patient's
 * allergy list is recorded (409 allergies_not_recorded) and unchanged since the digest the doctor saw (409 allergies_changed); writes the
 * review row (the database checks who may: the visit's own doctor, or on an inpatient encounter any doctor of the department). Used by the
 * OPD and emergency endpoint and by the inpatient chart (slice 19). Returns the row { id, visitId, reviewedAt, listDigest, reviewedByName }.
 */
export async function reviewAllergiesIn(tx, visit, body) {
  const snapshot = await patientAllergySnapshot(tx, visit.patientId);
  if (snapshot.state === "UNKNOWN") {
    throw new HttpProblem(409, PROBLEM.ALLERGIES_NOT_RECORDED, "Ask about allergies and add them or record No known allergies first");
  }
  if (snapshot.listDigest !== body.listDigest) {
    throw new HttpProblem(409, PROBLEM.ALLERGIES_CHANGED, "The allergy list changed while it was on your screen: read it again before marking reviewed");
  }
  return repo.insertAllergyReview(tx, { encounterId: visit.id, listDigest: snapshot.listDigest });
}

/** POST /opd/visits/:id/allergy-review: visit's own doctor confirms the patient's allergy list. */
export async function reviewAllergies({ prisma, ctx, idem, visitId, staffId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      if (!staffId) throw problems.notFound();
      await lockTimeout(tx);
      const visit = await lockVisit(tx, visitId, { doctorStaffId: staffId });
      if (!visit) throw problems.notFound();
      refuseInpatient(visit); // an inpatient's allergies are reviewed from the chart
      if (visit.status !== "IN_CONSULTATION" && visit.status !== "COMPLETED") {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Call the patient in before reviewing their allergies", { status: visit.status });
      }
      const row = await reviewAllergiesIn(tx, visit, body);
      return { status: 201, resourceId: row.id, row };
    });
    const r =
      out.row ??
      (await tx.$queryRaw`
        SELECT r.id::text AS id, r.encounter_id::text AS "visitId", r.reviewed_at AS "reviewedAt",
               r.list_digest AS "listDigest", u.display_name AS "reviewedByName"
          FROM allergy_review r LEFT JOIN app_user u ON u.id = r.created_by_id WHERE r.id = ${out.resourceId}::uuid`)[0];
    return {
      replayed: out.replayed,
      status: out.status,
      review: {
        id: r.id,
        visitId: r.visitId,
        reviewedAt: r.reviewedAt.toISOString(),
        reviewedBy: r.reviewedByName ? { displayName: r.reviewedByName } : null,
        listDigest: r.listDigest,
      },
    };
  });
}

/** GET /opd/visits/:id/note: note view + whether caller is the visit's doctor; logs ACCESS. */
export async function getNote({ prisma, ctx, visitId, staffId }) {
  return withTx(prisma, ctx, async (tx) => {
    const enc = await repo.findEncounterForNote(tx, visitId);
    if (!enc) throw problems.notFound();
    const mine = Boolean(staffId && enc.doctorStaffId === staffId);
    const note = await loadFullNoteView(tx, enc.id, { includeDraft: mine });
    // C9: the note is its own record. With no note yet there is nothing to log but the visit.
    const noteRow = note ? await repo.findNoteByEncounter(tx, enc.id) : null;
    if (noteRow) await recordAccess(tx, "consultation_note", noteRow.id);
    else await recordAccess(tx, "encounter", enc.id);
    return { visitId: enc.id, note, mine };
  });
}

/** PUT /opd/visits/:id/note/draft: saves draft (creating it on first save); own doctor only. */
export async function saveDraft({ prisma, ctx, visitId, staffId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!staffId) throw problems.notFound();
    await lockTimeout(tx);
    const visit = await lockVisit(tx, visitId, { doctorStaffId: staffId });
    if (!visit) throw problems.notFound();
    const existing = await repo.findNoteByEncounter(tx, visit.id);

    const mayEditStatus = existing?.currentVersion > 0 ? visit.status === "IN_CONSULTATION" || visit.status === "COMPLETED" : visit.status === "IN_CONSULTATION";
    if (!mayEditStatus) {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This visit is not open for consultation notes", { status: visit.status });
    }
    if (existing && existing.status !== "DRAFT") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This note is already signed: choose Amend to make a new version", { status: existing.status });
    }
    const currentVersion = existing ? existing.version : 0;
    if (body.version !== currentVersion) throw problems.conflict();

    const codes = body.diagnoses.map((d) => d.code);
    const titles = await repo.findActiveIcd10Titles(tx, codes);
    if (titles.size !== codes.length) {
      throw problems.validation([{ field: "diagnoses", message: "Choose active diagnoses from the hospital's ICD-10 list" }]);
    }

    const draft = {
      complaints: body.complaints,
      history: body.history,
      examination: body.examination,
      advice: body.advice,
      diagnoses: body.diagnoses.map((d) => ({ code: d.code, qualifier: d.qualifier, isPrincipal: d.isPrincipal })),
    };

    if (!existing) {
      await repo.insertDraftNote(tx, { encounterId: visit.id, doctorStaffId: staffId, draft });
    } else {
      const changed = await repo.updateDraftNote(tx, { id: existing.id, version: existing.version, draft });
      if (changed !== 1) throw problems.conflict();
    }
    return { note: await loadFullNoteView(tx, visit.id, { includeDraft: true }) };
  });
}

/** POST /opd/visits/:id/note/sign: signs the draft into a frozen consultation_note_version. */
export async function signNote({ prisma, ctx, visitId, staffId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!staffId) throw problems.notFound();
    await lockTimeout(tx);
    const visit = await lockVisit(tx, visitId, { doctorStaffId: staffId });
    if (!visit) throw problems.notFound();
    const note = await repo.findNoteByEncounter(tx, visit.id);
    if (!note || note.status !== "DRAFT") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Save a draft before signing the consultation note", { status: note?.status ?? "NONE" });
    }
    const editableStatus = note.currentVersion > 0 ? visit.status === "IN_CONSULTATION" || visit.status === "COMPLETED" : visit.status === "IN_CONSULTATION";
    if (!editableStatus) {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This visit is not open for signing a consultation note", { status: visit.status });
    }
    if (note.version !== body.version) throw problems.conflict();

    const isAmendment = note.currentVersion > 0;
    if (!isAmendment && body.amendmentReason !== null) {
      throw problems.validation([{ field: "amendmentReason", message: "A first signing does not take an amendment reason" }]);
    }
    if (isAmendment && !body.amendmentReason) {
      throw new HttpProblem(409, PROBLEM.REASON_REQUIRED, "Say why the note is amended before signing the new version");
    }

    const review = await repo.latestAllergyReview(tx, visit.id);
    if (!review) {
      throw new HttpProblem(409, PROBLEM.ALLERGIES_NOT_REVIEWED, "Mark the patient's allergy list reviewed in this visit before signing");
    }
    const snapshot = await patientAllergySnapshot(tx, visit.patientId);
    if (snapshot.state === "UNKNOWN" || snapshot.listDigest !== review.listDigest) {
      throw new HttpProblem(409, PROBLEM.ALLERGIES_CHANGED, "The patient's allergy list changed after it was reviewed: mark it reviewed again");
    }

    const diagnoses = Array.isArray(note.draftDiagnoses) ? note.draftDiagnoses : [];
    const principals = diagnoses.filter((d) => d.isPrincipal === true).length;
    if (diagnoses.length === 0 || principals !== 1) {
      throw new HttpProblem(409, PROBLEM.NO_PRINCIPAL_DIAGNOSIS, "Add at least one diagnosis and mark exactly one as Principal before signing");
    }

    const titles = await repo.findActiveIcd10Titles(tx, diagnoses.map((d) => d.code));
    if (titles.size !== diagnoses.length) {
      throw problems.validation([{ field: "diagnoses", message: "One of the draft diagnoses is no longer active; replace it before signing" }]);
    }

    const nextVersionNo = note.currentVersion + 1;
    const marked = await repo.markNoteSigned(tx, { id: note.id, version: note.version, nextVersionNo });
    if (marked !== 1) throw problems.conflict();

    const versionRow = await repo.insertNoteVersion(tx, {
      noteId: note.id,
      versionNo: nextVersionNo,
      complaints: note.draftComplaints,
      history: note.draftHistory,
      examination: note.draftExamination,
      advice: note.draftAdvice,
      amendmentReason: isAmendment ? body.amendmentReason : null,
      allergyReviewId: review.id,
    });
    await repo.insertVersionDiagnoses(tx, versionRow.id, diagnoses);

    return { note: await loadFullNoteView(tx, visit.id, { includeDraft: true }) };
  });
}

/** POST /opd/visits/:id/note/amend: opens a new draft from the last signed version. */
export async function amendNote({ prisma, ctx, visitId, staffId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    if (!staffId) throw problems.notFound();
    await lockTimeout(tx);
    const visit = await lockVisit(tx, visitId, { doctorStaffId: staffId });
    if (!visit) throw problems.notFound();
    if (visit.status !== "IN_CONSULTATION" && visit.status !== "COMPLETED") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Only an active or finished visit's signed note can be amended", { status: visit.status });
    }
    const note = await repo.findNoteByEncounter(tx, visit.id);
    if (!note || note.status !== "SIGNED") {
      throw new HttpProblem(409, PROBLEM.INVALID_STATE, "Only a signed consultation note can be amended", { status: note?.status ?? "NONE" });
    }
    if (note.version !== body.version) throw problems.conflict();

    const versions = await repo.findNoteVersions(tx, note.id);
    const latest = versions[0];
    if (!latest) throw new Error("amendNote: signed note has no signed versions");
    const diags = await repo.findDiagnosesForVersions(tx, [latest.id]);

    const reopened = await repo.reopenNoteAsDraft(tx, {
      id: note.id,
      version: note.version,
      draft: {
        complaints: latest.complaints,
        history: latest.history,
        examination: latest.examination,
        advice: latest.advice,
        diagnoses: diags.map((d) => ({ code: d.icd10Code, qualifier: d.qualifier ?? null, isPrincipal: d.isPrincipal === true })),
      },
    });
    if (reopened !== 1) throw problems.conflict();

    return { note: await loadFullNoteView(tx, visit.id, { includeDraft: true }) };
  });
}

/** Used by queue.service when finishing a visit (C8). */
export const hasSignedConsultationNote = (tx, visitId) => repo.hasSignedNoteRow(tx, visitId);

/**
 * Slice 5 (O3): the visit's doctor has reviewed the allergy list in this visit
 * and it is unchanged since, as signing needs it. 409 allergies_not_reviewed or
 * allergies_changed. Call inside the transaction, after the visit is locked.
 */
export async function assertAllergiesReviewed(tx, visit) {
  const review = await repo.latestAllergyReview(tx, visit.id);
  if (!review) {
    throw new HttpProblem(409, PROBLEM.ALLERGIES_NOT_REVIEWED, "Review the patient's allergy list in this visit before ordering");
  }
  const snapshot = await patientAllergySnapshot(tx, visit.patientId);
  if (snapshot.state === "UNKNOWN" || snapshot.listDigest !== review.listDigest) {
    throw new HttpProblem(409, PROBLEM.ALLERGIES_CHANGED, "The patient's allergy list changed after it was reviewed: mark it reviewed again");
  }
}
