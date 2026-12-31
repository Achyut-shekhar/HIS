// Non-formulary use (table pharmacy_non_formulary_use, slice 29, E2, ST4): a doctor's request to use a medicine that is in the item master but not in the formulary, for the
// patient of one current encounter, and the approval that lets it be prescribed or ordered until the encounter ends or 30 days pass (pharmacy_non_formulary_valid).
import { Prisma } from "@prisma/client";

export const KIND = "pharmacy.non_formulary_use";

const ITEM_NAME = Prisma.sql`trim(concat_ws(' ', coalesce(g.name, i.brand_name), i.strength))`;

const COLUMNS = Prisma.sql`
  n.id::text AS id, n.status, n.version, n.encounter_kind AS kind, n.encounter_id::text AS "encounterId", n.patient_id::text AS "patientId",
  (SELECT a.id::text FROM admission a WHERE a.encounter_id = n.encounter_id) AS "admissionId",
  n.item_id::text AS "itemId", i.code AS "itemCode", ${ITEM_NAME} AS "itemName", n.reason, p.uhid, p.full_name AS "patientName",
  n.created_at AS "createdAt", to_char(n.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdText", n.decided_at AS "decidedAt",
  n.created_by_id::text AS "createdById",
  ar.id::text AS "approvalRequestId", ar.decided_by_id::text AS "decidedById",
  coalesce(his_user_staff_id(n.created_by_id)::text, n.created_by_id::text) AS "staffId", coalesce(his_user_staff_name(n.created_by_id), cu.display_name) AS "staffName",
  coalesce(his_user_staff_id(ar.decided_by_id)::text, ar.decided_by_id::text) AS "deciderStaffId", coalesce(his_user_staff_name(ar.decided_by_id), du.display_name) AS "deciderName",
  CASE WHEN n.encounter_kind = 'VISIT' THEN (SELECT coalesce(e.completed_at, e.cancelled_at, e.not_seen_at) FROM encounter e WHERE e.id = n.encounter_id)
       ELSE (SELECT ae.ended_at FROM admission_end ae JOIN admission a ON a.id = ae.admission_id WHERE a.encounter_id = n.encounter_id) END AS "endedAt"`;
const FROM = Prisma.sql`
  FROM pharmacy_non_formulary_use n
  JOIN patient p ON p.id = n.patient_id
  JOIN drug_item i ON i.id = n.item_id LEFT JOIN drug_generic g ON g.id = i.generic_id
  JOIN app_user cu ON cu.id = n.created_by_id
  LEFT JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = n.id
  LEFT JOIN app_user du ON du.id = ar.decided_by_id`;

export async function useById(db, id) {
  const [r] = await db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE n.id = ${id}::uuid`;
  return r ?? null;
}

/** A page of requests, newest first: `own` = the requester's user id (null: every request), `after` = { at, id }. */
export function listUses(db, { status, own, after, limit }) {
  const st = status ? Prisma.sql`AND n.status = ${status}` : Prisma.empty;
  const mine = own ? Prisma.sql`AND n.created_by_id = ${own}::uuid` : Prisma.empty;
  const page = after ? Prisma.sql`AND (n.created_at, n.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : Prisma.empty;
  return db.$queryRaw`SELECT ${COLUMNS} ${FROM} WHERE true ${st} ${mine} ${page} ORDER BY n.created_at DESC, n.id DESC LIMIT ${limit}`;
}

export async function lockUse(tx, id) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, status FROM pharmacy_non_formulary_use WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

export function setStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE pharmacy_non_formulary_use SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

export async function insertUse(tx, { patientId, encounterId, kind, itemId, reason }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO pharmacy_non_formulary_use (patient_id, encounter_id, encounter_kind, item_id, reason)
    VALUES (${patientId}::uuid, ${encounterId}::uuid, ${kind}, ${itemId}::uuid, ${reason}) RETURNING id::text AS id`;
  return r.id;
}

/** A waiting request for this encounter and item: { id, approvalRequestId } or null. */
export async function pendingFor(db, { encounterId, itemId }) {
  const [r] = await db.$queryRaw`
    SELECT n.id::text AS id, ar.id::text AS "approvalRequestId" FROM pharmacy_non_formulary_use n LEFT JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = n.id
     WHERE n.encounter_id = ${encounterId}::uuid AND n.item_id = ${itemId}::uuid AND n.status = 'PENDING'`;
  return r ?? null;
}

/** Is there an approved, unexpired use of the item for this patient and encounter right now? */
export async function validUse(db, { patientId, itemId, encounterId }) {
  const [r] = await db.$queryRaw`SELECT pharmacy_non_formulary_valid(${patientId}::uuid, ${itemId}::uuid, ${encounterId}::uuid) AS ok`;
  return r.ok === true;
}

/** The visit of a doctor, for a request: { id, patientId, type, status } or null. */
export async function visitOf(db, { visitId, staffId }) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, patient_id::text AS "patientId", type::text AS type, status::text AS status FROM encounter WHERE id = ${visitId}::uuid AND doctor_staff_id = ${staffId}::uuid`;
  return r ?? null;
}

/** The admission, for a request: { id, encounterId, patientId, status } or null (whether the doctor may order for it is checked separately). */
export async function admissionOf(db, admissionId) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, encounter_id::text AS "encounterId", patient_id::text AS "patientId", status::text AS status FROM admission WHERE id = ${admissionId}::uuid`;
  return r ?? null;
}

/** Whether this user is a doctor who may order medicines for the admission's encounter (the same test as a medicine order's guard). */
export async function mayOrderFor(db, { encounterId, userId }) {
  const [r] = await db.$queryRaw`SELECT public.ipd_doctor_may(${encounterId}::uuid, ${userId}::uuid, 'inpatient.medication.order') AS ok`;
  return r.ok === true;
}

/** The encounter id (the visit's, or the admission's encounter) and patient of the visit or admission the caller prescribes for: { encounterId, patientId } or null. */
export async function encounterOfVisitOrAdmission(db, { visitId, admissionId }) {
  if (visitId) {
    const [r] = await db.$queryRaw`SELECT id::text AS "encounterId", patient_id::text AS "patientId", doctor_staff_id::text AS "doctorStaffId" FROM encounter WHERE id = ${visitId}::uuid`;
    return r ? { ...r, kind: "VISIT" } : null;
  }
  const [r] = await db.$queryRaw`SELECT encounter_id::text AS "encounterId", patient_id::text AS "patientId" FROM admission WHERE id = ${admissionId}::uuid`;
  return r ? { ...r, kind: "ADMISSION" } : null;
}
