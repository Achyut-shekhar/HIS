// SQL of the approvals engine. Every value is bound as a parameter by the
// tagged templates; there is no unsafe raw SQL here. Times the database made
// come back as Dates; ids as lower-case text.
import { Prisma } from "@prisma/client";

// The request row, without joins (safe to lock FOR UPDATE).
const REQUEST = Prisma.sql`
  ar.id::text AS "id", ar.kind, ar.subject_id::text AS "subjectId", ar.summary, ar.payload_hash AS "payloadHash",
  ar.status::text AS "status", ar.created_at AS "createdAt", ar.created_by_id::text AS "createdById",
  ar.decided_at AS "decidedAt", ar.decided_by_id::text AS "decidedById", ar.decision_note AS "decisionNote"`;
// Plus who asked and who decided, for ApprovalSummary.
const NAMES = Prisma.sql`rq.display_name AS "requestedByName", dc.display_name AS "decidedByName"`;
const JOIN_NAMES = Prisma.sql`
  LEFT JOIN app_user rq ON rq.id = ar.created_by_id
  LEFT JOIN app_user dc ON dc.id = ar.decided_by_id`;

/** Inserts a request; the guard trigger makes it PENDING and his_stamp records the requester. */
export async function insertRequest(tx, { kind, subjectId, summary, payloadHash }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO approval_request (kind, subject_id, summary, payload_hash)
    VALUES (${kind}, ${subjectId}::uuid, ${summary}, ${payloadHash}::bpchar)
    RETURNING id::text AS id`;
  return row;
}

/** The kind and requester of a request (neither ever changes), or null. */
export async function findHead(db, id) {
  const [row] = await db.$queryRaw`
    SELECT kind, created_by_id::text AS "createdById" FROM approval_request WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** The request row, locked until the transaction ends, or null. */
export async function lockRequest(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${REQUEST} FROM approval_request ar WHERE ar.id = ${id}::uuid FOR UPDATE`;
  return row ?? null;
}

/**
 * Moves a PENDING request to `status` with `note`; the guard trigger sets the
 * decider and the time from the transaction. The row as decided, or null when
 * it was not PENDING.
 */
export async function decideRequest(tx, id, status, note) {
  const [row] = await tx.$queryRaw`
    UPDATE approval_request ar
       SET status = ${status}::platform_approval_status, decision_note = ${note}
     WHERE ar.id = ${id}::uuid AND ar.status = 'PENDING'
    RETURNING ${REQUEST}`;
  return row ?? null;
}

/** The request with the requester's and decider's display names, or null. */
export async function findWithNames(db, id) {
  const [row] = await db.$queryRaw`SELECT ${REQUEST}, ${NAMES} FROM approval_request ar ${JOIN_NAMES} WHERE ar.id = ${id}::uuid`;
  return row ?? null;
}

/**
 * PENDING requests of `kinds` that someone other than `userId` made, oldest
 * first, at most `limit`, each with `total` (all that match, before the limit).
 */
export async function listPending(db, { kinds, userId, limit }) {
  return db.$queryRaw`
    SELECT ${REQUEST}, ${NAMES}, count(*) OVER ()::int AS "total"
      FROM approval_request ar ${JOIN_NAMES}
     WHERE ar.status = 'PENDING'
       AND ar.kind = ANY(${kinds}::text[])
       AND ar.created_by_id <> ${userId}::uuid
     ORDER BY ar.created_at, ar.id
     LIMIT ${limit}::int`;
}

/**
 * `userId`'s own requests of `kinds`, pending or decided, newest first, after
 * the keyset `after` ({ createdAt: exact UTC text, id }) when given. Each row
 * carries `createdAtExact`, the microsecond UTC time for the next cursor.
 */
export async function listOwn(db, { userId, kinds, decided, after, limit }) {
  const statusFilter = decided ? Prisma.sql`ar.status <> 'PENDING'` : Prisma.sql`ar.status = 'PENDING'`;
  const afterFilter = after
    ? Prisma.sql`AND (ar.created_at, ar.id) < (${after.createdAt}::timestamptz, ${after.id}::uuid)`
    : Prisma.empty;
  return db.$queryRaw`
    SELECT ${REQUEST}, ${NAMES},
           to_char(ar.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAtExact"
      FROM approval_request ar ${JOIN_NAMES}
     WHERE ar.created_by_id = ${userId}::uuid
       AND ar.kind = ANY(${kinds}::text[])
       AND ${statusFilter}
       ${afterFilter}
     ORDER BY ar.created_at DESC, ar.id DESC
     LIMIT ${limit}::int`;
}
