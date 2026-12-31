// Prisma/SQL queries for ICD-10 diagnosis search, visit allergy reviews,
// consultation notes, immutable signed versions and diagnoses.
import { Prisma } from "@prisma/client";

export async function searchDiagnosisCodes(db, q, limit) {
  const trimmed = (q ?? "").trim();
  if (!trimmed) {
    return db.icd10Code.findMany({
      where: { active: true },
      select: { code: true, title: true },
      orderBy: { code: "asc" },
      take: limit,
    });
  }
  const codePrefix = `${trimmed.toUpperCase()}%`;
  const words = trimmed.split(/\s+/).filter(Boolean);
  const wordConds = words.map((w) => Prisma.sql`title ILIKE ${`%${w}%`}`);
  const titleMatch = wordConds.length > 0 ? Prisma.join(wordConds, " AND ") : Prisma.sql`true`;
  return db.$queryRaw`
    SELECT code, title
      FROM icd10_code
     WHERE active = true
       AND (upper(code) LIKE ${codePrefix} OR (${titleMatch}))
     ORDER BY CASE WHEN upper(code) LIKE ${codePrefix} THEN 0 ELSE 1 END, code
     LIMIT ${limit}`;
}

export async function findActiveIcd10Titles(db, codes) {
  if (codes.length === 0) return new Map();
  const rows = await db.icd10Code.findMany({
    where: { code: { in: codes }, active: true },
    select: { code: true, title: true },
  });
  return new Map(rows.map((r) => [r.code, r.title]));
}

export async function findIcd10TitlesAny(db, codes) {
  if (codes.length === 0) return new Map();
  const rows = await db.icd10Code.findMany({
    where: { code: { in: codes } },
    select: { code: true, title: true },
  });
  return new Map(rows.map((r) => [r.code, r.title]));
}

export async function findEncounterForNote(db, visitId) {
  const [row] = await db.$queryRaw`
    SELECT e.id::text AS id, e.status::text AS status, e.patient_id::text AS "patientId",
           e.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName"
      FROM encounter e
      LEFT JOIN staff st ON st.id = e.doctor_staff_id
     WHERE e.id = ${visitId}::uuid`;
  return row ?? null;
}

export async function insertAllergyReview(tx, { encounterId, listDigest }) {
  const created = await tx.allergyReview.create({
    data: { encounterId, listDigest },
    select: { id: true },
  });
  const [row] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.encounter_id::text AS "visitId", r.reviewed_at AS "reviewedAt",
           r.list_digest AS "listDigest", u.display_name AS "reviewedByName"
      FROM allergy_review r
      LEFT JOIN app_user u ON u.id = r.created_by_id
     WHERE r.id = ${created.id}::uuid`;
  return row;
}

export async function latestAllergyReview(db, encounterId) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, reviewed_at AS "reviewedAt", list_digest AS "listDigest"
      FROM allergy_review
     WHERE encounter_id = ${encounterId}::uuid
     ORDER BY reviewed_at DESC, id DESC
     LIMIT 1`;
  return row ?? null;
}

export async function findNoteByEncounter(db, encounterId) {
  const [row] = await db.$queryRaw`
    SELECT n.id::text AS id, n.encounter_id::text AS "encounterId",
           n.doctor_staff_id::text AS "doctorStaffId", st.full_name AS "doctorName",
           n.status::text AS status,
           n.draft_complaints AS "draftComplaints", n.draft_history AS "draftHistory",
           n.draft_examination AS "draftExamination", n.draft_advice AS "draftAdvice",
           n.draft_diagnoses AS "draftDiagnoses",
           n.current_version AS "currentVersion", n.version
      FROM consultation_note n
      JOIN staff st ON st.id = n.doctor_staff_id
     WHERE n.encounter_id = ${encounterId}::uuid`;
  return row ?? null;
}

export async function hasSignedNoteRow(db, encounterId) {
  const n = await db.consultationNote.count({ where: { encounterId, currentVersion: { gte: 1 } } });
  return n > 0;
}

export async function findNoteVersions(db, noteId) {
  return db.$queryRaw`
    SELECT v.id::text AS id, v.version_no AS "versionNo",
           v.complaints, v.history, v.examination, v.advice,
           v.signed_at AS "signedAt", v.amendment_reason AS "amendmentReason",
           u.display_name AS "signedByName",
           ar.reviewed_at AS "reviewAt", ar.list_digest AS "reviewDigest"
      FROM consultation_note_version v
      LEFT JOIN app_user u ON u.id = v.signed_by_id
      JOIN allergy_review ar ON ar.id = v.allergy_review_id
     WHERE v.note_id = ${noteId}::uuid
     ORDER BY v.version_no DESC`;
}

export async function findDiagnosesForVersions(db, versionIds) {
  if (versionIds.length === 0) return [];
  return db.$queryRaw`
    SELECT d.note_version_id::text AS "noteVersionId", d.icd10_code AS "icd10Code",
           c.title, d.qualifier, d.is_principal AS "isPrincipal", d.line_no AS "lineNo"
      FROM consultation_diagnosis d
      JOIN icd10_code c ON c.code = d.icd10_code
     WHERE d.note_version_id = ANY(${versionIds}::uuid[])
     ORDER BY d.line_no ASC`;
}

export function insertDraftNote(tx, { encounterId, doctorStaffId, draft }) {
  return tx.consultationNote.create({
    data: {
      encounterId,
      doctorStaffId,
      status: "DRAFT",
      draftComplaints: draft.complaints,
      draftHistory: draft.history,
      draftExamination: draft.examination,
      draftAdvice: draft.advice,
      draftDiagnoses: draft.diagnoses,
    },
    select: { id: true },
  });
}

export async function updateDraftNote(tx, { id, version, draft }) {
  const { count } = await tx.consultationNote.updateMany({
    where: { id, status: "DRAFT", version },
    data: {
      draftComplaints: draft.complaints,
      draftHistory: draft.history,
      draftExamination: draft.examination,
      draftAdvice: draft.advice,
      draftDiagnoses: draft.diagnoses,
      version: version + 1,
    },
  });
  return count;
}

export async function markNoteSigned(tx, { id, version, nextVersionNo }) {
  const { count } = await tx.consultationNote.updateMany({
    where: { id, status: "DRAFT", version },
    data: { status: "SIGNED", currentVersion: nextVersionNo, version: version + 1 },
  });
  return count;
}

export async function insertNoteVersion(tx, { noteId, versionNo, complaints, history, examination, advice, amendmentReason, allergyReviewId }) {
  return tx.consultationNoteVersion.create({
    data: {
      noteId,
      versionNo,
      complaints,
      history,
      examination,
      advice,
      amendmentReason: amendmentReason ?? null,
      allergyReviewId,
    },
    select: { id: true },
  });
}

export function insertVersionDiagnoses(tx, noteVersionId, diagnoses) {
  return tx.consultationDiagnosis.createMany({
    data: diagnoses.map((d, i) => ({
      noteVersionId,
      icd10Code: d.code,
      qualifier: d.qualifier ?? null,
      isPrincipal: d.isPrincipal === true,
      lineNo: i + 1,
    })),
  });
}

export async function reopenNoteAsDraft(tx, { id, version, draft }) {
  const { count } = await tx.consultationNote.updateMany({
    where: { id, status: "SIGNED", version },
    data: {
      status: "DRAFT",
      draftComplaints: draft.complaints,
      draftHistory: draft.history,
      draftExamination: draft.examination,
      draftAdvice: draft.advice,
      draftDiagnoses: draft.diagnoses,
      version: version + 1,
    },
  });
  return count;
}
