// Professional registrations: reads and writes. Every value is bound as a
// parameter by the tagged templates; there is no unsafe raw SQL here. Date
// columns are read as text (YYYY-MM-DD). The verification and revocation
// times are the database's (professional_registration_guard sets them).
import { Prisma } from "@prisma/client";
import { REGISTRATION_KIND } from "./registration.policy.js";

// A registration, the name it was entered under and the staff member's name
// now (it counts only while they are the same), the names of who entered,
// verified and revoked it, and its verification request (one per
// registration: approval_request_kind_subject_id_key).
const REGISTRATION = Prisma.sql`
  r.id::text AS id, r.staff_id::text AS "staffId", r.profession::text AS profession, r.council,
  r.registration_no AS "registrationNo", r.registered_on::text AS "registeredOn", r.valid_until::text AS "validUntil",
  r.registered_name AS "registeredName", s.full_name AS "staffName",
  r.created_at AS "enteredAt", r.created_by_id::text AS "enteredById", ce.display_name AS "enteredByName",
  r.verified_at AS "verifiedAt", r.verified_by_id::text AS "verifiedById", ve.display_name AS "verifiedByName",
  r.revoked_at AS "revokedAt", r.revoked_by_id::text AS "revokedById", re.display_name AS "revokedByName",
  r.revoke_reason::text AS "revokeReason", r.revoke_note AS "revokeNote",
  a.id::text AS "approvalId", a.status::text AS "approvalStatus"`;

const FROM = Prisma.sql`
  FROM professional_registration r
  JOIN staff s ON s.id = r.staff_id
  LEFT JOIN app_user ce ON ce.id = r.created_by_id
  LEFT JOIN app_user ve ON ve.id = r.verified_by_id
  LEFT JOIN app_user re ON re.id = r.revoked_by_id
  LEFT JOIN approval_request a ON a.kind = ${REGISTRATION_KIND} AND a.subject_id = r.id`;

/** The staff member's registrations, newest entry first (as the REGISTRATION columns). */
export function registrationsOfStaff(db, staffId) {
  return db.$queryRaw`
    SELECT ${REGISTRATION} ${FROM}
     WHERE r.staff_id = ${staffId}::uuid
     ORDER BY r.created_at DESC, r.id DESC`;
}

/** One registration (as registrationsOfStaff), or null. */
export async function findRegistration(db, id) {
  const [row] = await db.$queryRaw`SELECT ${REGISTRATION} ${FROM} WHERE r.id = ${id}::uuid`;
  return row ?? null;
}

/**
 * Locks registration `id` for a revocation: { id, staffId, profession,
 * verifiedAt, revokedAt }, or null.
 */
export async function lockRegistration(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.staff_id::text AS "staffId", r.profession::text AS profession,
           r.verified_at AS "verifiedAt", r.revoked_at AS "revokedAt"
      FROM professional_registration r WHERE r.id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/** Whether staff member `id` exists. */
export async function staffExists(db, id) {
  return (await db.staff.count({ where: { id } })) > 0;
}

/**
 * Locks the staff row (an edit, a new registration, a verification and a
 * revocation of one person then run one at a time): { id, employeeNo,
 * fullName, status, loginId (any kind) }, or null. The login is read after
 * the lock is held, by its own statement (a statement that waited for a lock
 * keeps the snapshot it started with; the locked row itself is read as it is
 * once the lock is held).
 */
export async function lockStaff(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT s.id::text AS id, s.employee_no AS "employeeNo", s.full_name AS "fullName", s.status::text AS status
      FROM staff s WHERE s.id = ${id}::uuid FOR UPDATE`;
  if (!row) return null;
  const [login] = await tx.$queryRaw`SELECT u.id::text AS id FROM app_user u WHERE u.staff_id = ${id}::uuid`;
  return { ...row, loginId: login?.id ?? null };
}

/** The staff record a login belongs to (any kind of login), or null. */
export async function staffOfLogin(db, userId) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { staffId: true } });
  return u?.staffId ?? null;
}

/** The id of the PENDING verification request of the staff member's registrations of `profession`, or null (R6). */
export async function waitingRequestFor(db, { staffId, profession }) {
  const [row] = await db.$queryRaw`
    SELECT a.id::text AS id
      FROM professional_registration r
      JOIN approval_request a ON a.kind = ${REGISTRATION_KIND} AND a.subject_id = r.id
     WHERE r.staff_id = ${staffId}::uuid AND r.profession = ${profession}::hr_profession AND a.status = 'PENDING'
     ORDER BY a.created_at
     LIMIT 1`;
  return row?.id ?? null;
}

/**
 * Inserts an unverified registration (dates YYYY-MM-DD or null): its id. The
 * database sets registered_name from the staff record (whatever is sent).
 */
export async function insertRegistration(tx, { staffId, profession, council, registrationNo, registeredOn, validUntil }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO professional_registration (staff_id, profession, council, registration_no, registered_on, valid_until)
    VALUES (${staffId}::uuid, ${profession}::hr_profession, ${council}, ${registrationNo}, ${registeredOn}::date, ${validUntil}::date)
    RETURNING id::text AS id`;
  return row.id;
}

/**
 * Marks registration `id` verified by `userId` (the approver, acting). The
 * database sets the time and checks the approved request. Resolves to the
 * rows changed (0: it was already verified).
 */
export function markVerified(tx, id, userId) {
  return tx.$executeRaw`
    UPDATE professional_registration SET verified_at = now(), verified_by_id = ${userId}::uuid
     WHERE id = ${id}::uuid AND verified_at IS NULL`;
}

/** Marks a verified, unrevoked registration revoked by `userId` (acting). Resolves to the ids revoked ([] or [id]). */
export async function markRevoked(tx, id, { userId, reason, note }) {
  const rows = await tx.$queryRaw`
    UPDATE professional_registration
       SET revoked_at = now(), revoked_by_id = ${userId}::uuid,
           revoke_reason = ${reason}::hr_registration_revoke_reason, revoke_note = ${note}
     WHERE id = ${id}::uuid AND verified_at IS NOT NULL AND revoked_at IS NULL
     RETURNING id::text AS id`;
  return rows.map((r) => r.id);
}

/**
 * Marks every verified, unrevoked registration of staff member `staffId` and
 * `profession` revoked by `userId` (acting), whatever its number, council or
 * last valid day. Resolves to the ids revoked, in id order.
 */
export async function markRevokedAllOf(tx, { staffId, profession }, { userId, reason, note }) {
  const rows = await tx.$queryRaw`
    UPDATE professional_registration
       SET revoked_at = now(), revoked_by_id = ${userId}::uuid,
           revoke_reason = ${reason}::hr_registration_revoke_reason, revoke_note = ${note}
     WHERE staff_id = ${staffId}::uuid AND profession = ${profession}::hr_profession
       AND verified_at IS NOT NULL AND revoked_at IS NULL
     RETURNING id::text AS id`;
  return rows.map((r) => r.id).sort();
}

/**
 * For the approval kind: the registration with the staff member's record,
 * designation and department, or null.
 */
export async function findForApproval(db, id) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS id, r.staff_id::text AS "staffId", r.profession::text AS profession, r.council,
           r.registration_no AS "registrationNo", r.registered_on::text AS "registeredOn", r.valid_until::text AS "validUntil",
           r.registered_name AS "registeredName",
           s.employee_no AS "employeeNo", s.full_name AS "fullName", s.status::text AS "staffStatus",
           d.code AS "designationCode", d.name AS "designationName", dep.code AS "departmentCode", dep.name AS "departmentName"
      FROM professional_registration r
      JOIN staff s ON s.id = r.staff_id
      JOIN designation d ON d.id = s.designation_id
      LEFT JOIN department dep ON dep.id = s.department_id
     WHERE r.id = ${id}::uuid`;
  return row ?? null;
}

/** For lists of requests: [{ id, staffId, validUntil, registeredName, staffName, staffStatus }] of these registrations. */
export function findManyForApproval(db, ids) {
  if (ids.length === 0) return [];
  return db.$queryRaw`
    SELECT r.id::text AS id, r.staff_id::text AS "staffId", r.valid_until::text AS "validUntil",
           r.registered_name AS "registeredName", s.full_name AS "staffName", s.status::text AS "staffStatus"
      FROM professional_registration r JOIN staff s ON s.id = r.staff_id
     WHERE r.id = ANY(${ids}::uuid[])`;
}

/**
 * R7: registrations of other staff with the same profession and number, any
 * status, at most `limit`, newest first: [{ staffId, employeeNo, fullName,
 * council, registrationId, and what registrationStatus reads }].
 */
export function sameNumberElsewhere(db, { staffId, profession, registrationNo, limit }) {
  return db.$queryRaw`
    SELECT s.id::text AS "staffId", s.employee_no AS "employeeNo", s.full_name AS "fullName", r.council,
           r.id::text AS "registrationId", r.verified_at AS "verifiedAt", r.revoked_at AS "revokedAt",
           r.valid_until::text AS "validUntil", r.registered_name AS "registeredName", s.full_name AS "staffName",
           a.status::text AS "approvalStatus"
      FROM professional_registration r
      JOIN staff s ON s.id = r.staff_id
      LEFT JOIN approval_request a ON a.kind = ${REGISTRATION_KIND} AND a.subject_id = r.id
     WHERE r.profession = ${profession}::hr_profession AND r.registration_no = ${registrationNo} AND r.staff_id <> ${staffId}::uuid
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT ${limit}::int`;
}
