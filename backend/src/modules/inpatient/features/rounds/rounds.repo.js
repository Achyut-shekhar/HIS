// Round notes (tables ip_round_note, ip_round_note_version). Insert-only; the database guard (HIS27) is the backstop for every rule the
// service checks first. Raw SQL for the reads, so the list is two queries whatever the page.
import { Prisma } from "@prisma/client";
import { CURSOR_AT } from "../../internal/cursor.js";

export async function insertNote(tx, { admissionId, encounterId, patientId, authorStaffId }) {
  const row = await tx.ipRoundNote.create({ data: { admissionId, encounterId, patientId, authorStaffId }, select: { id: true } });
  return row.id;
}

export async function insertVersion(tx, { noteId, versionNo, findings, assessment, plan, signedByStaffId, amendmentReason }) {
  await tx.ipRoundNoteVersion.create({ data: { noteId, versionNo, findings, assessment, plan, signedByStaffId, amendmentReason } });
}

/** Whether the admission has any round note yet. */
export async function hasNote(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM ip_round_note WHERE admission_id = ${admissionId}::uuid) AS yes`;
  return r.yes === true;
}

/** A note's author and newest version number: { id, admissionId, authorStaffId, currentVersionNo }, or null. */
export async function noteHead(db, noteId) {
  const [r] = await db.$queryRaw`
    SELECT n.id::text AS id, n.admission_id::text AS "admissionId", n.author_staff_id::text AS "authorStaffId",
           (SELECT max(v.version_no) FROM ip_round_note_version v WHERE v.note_id = n.id) AS "currentVersionNo"
      FROM ip_round_note n WHERE n.id = ${noteId}::uuid`;
  return r ?? null;
}

/** The admission's notes, newest first, as rows (head + versions), at most `limit`, after `cursor` ({ at, id }) when given. */
export async function notePage(db, { admissionId, ids = null, cursor = null, limit }) {
  const filters = [Prisma.sql`n.admission_id = ${admissionId}::uuid`];
  if (ids) filters.push(Prisma.sql`n.id = ANY(${ids}::uuid[])`);
  if (cursor) filters.push(Prisma.sql`(n.first_signed_at, n.id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`);
  const heads = await db.$queryRaw`
    SELECT n.id::text AS id, n.admission_id::text AS "admissionId", n.first_signed_at AS "firstSignedAt", n.author_staff_id::text AS "authorStaffId",
           a.full_name AS "authorName", ${Prisma.raw(CURSOR_AT("n.first_signed_at"))} AS "cursorAt"
      FROM ip_round_note n JOIN staff a ON a.id = n.author_staff_id
     WHERE ${Prisma.join(filters, " AND ")}
     ORDER BY n.first_signed_at DESC, n.id DESC LIMIT ${limit}`;
  if (heads.length === 0) return [];
  const versions = await db.$queryRaw`
    SELECT v.note_id::text AS "noteId", v.version_no AS "versionNo", v.findings, v.assessment, v.plan, v.signed_at AS "signedAt",
           v.signed_by_staff_id::text AS "signedByStaffId", s.full_name AS "signedByName", v.amendment_reason AS "amendmentReason"
      FROM ip_round_note_version v JOIN staff s ON s.id = v.signed_by_staff_id
     WHERE v.note_id = ANY(${heads.map((h) => h.id)}::uuid[]) ORDER BY v.note_id, v.version_no DESC`;
  const by = new Map(heads.map((h) => [h.id, { ...h, versions: [] }]));
  for (const v of versions) by.get(v.noteId).versions.push(v);
  return heads.map((h) => by.get(h.id));
}
