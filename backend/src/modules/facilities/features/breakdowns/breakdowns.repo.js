// Breakdowns (spec E5). Instants come back as Dates (and as text, "Key", where a cursor needs the database's microseconds). Lock order of every writer: the Idempotency-Key, the asset row
// FOR UPDATE (assets.repo lockAsset), the breakdown row FOR UPDATE, radiology's machine row FOR UPDATE (through radiology's index.js), then the request event.
import { Prisma } from "@prisma/client";

const SELECT = Prisma.sql`
  b.id::text AS id, b.asset_id::text AS "assetId", a.code AS "assetCode", a.name AS "assetName", a.kind::text AS "assetKind", a.category AS "assetCategory", a.status::text AS "assetStatus",
  a.unit_id::text AS "unitId", u.name AS "unitName", b.started_at AS "startedAt", b.started_at::text AS "startedKey", b.expected_back_at AS "expectedBackAt", b.repaired_at AS "repairedAt",
  b.description, b.action_taken AS "actionTaken", b.done_by_kind::text AS "doneByKind", coalesce(s.full_name, b.vendor_name) AS "doneBy", b.request_id::text AS "requestId", q.number AS "requestNumber",
  b.calibration_id::text AS "calibrationId", b.version`;
const FROM = Prisma.sql`
  FROM fac_breakdown b JOIN fac_asset a ON a.id = b.asset_id JOIN unit u ON u.id = a.unit_id LEFT JOIN staff s ON s.id = b.done_by_staff_id LEFT JOIN fac_request q ON q.id = b.request_id`;

export async function breakdownById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${SELECT} ${FROM} WHERE b.id = ${id}::uuid`;
  return row ?? null;
}
/** The breakdown locked FOR UPDATE (the asset row is already held by the caller), or null. */
/** When the asset was last put back in service (null: never). */
export async function lastRepairedAt(db, assetId) {
  const [row] = await db.$queryRaw`SELECT max(repaired_at) AS "at" FROM fac_breakdown WHERE asset_id = ${assetId}::uuid`;
  return row?.at ?? null;
}
export async function lockBreakdown(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${SELECT} ${FROM} WHERE b.id = ${id}::uuid FOR UPDATE OF b`;
  return row ?? null;
}
export const breakdownsOfAsset = (db, assetId, limit) =>
  db.$queryRaw`SELECT ${SELECT} ${FROM} WHERE b.asset_id = ${assetId}::uuid ORDER BY b.started_at DESC, b.id LIMIT ${limit}::int`;
export async function openBreakdownOfAsset(db, assetId) {
  const [row] = await db.$queryRaw`SELECT ${SELECT} ${FROM} WHERE b.asset_id = ${assetId}::uuid AND b.repaired_at IS NULL`;
  return row ?? null;
}

/** An active (ACTIVE or NOTICE) staff member, or null: the person who repaired it. */
export async function activeStaff(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM staff WHERE id = ${id}::uuid AND status IN ('ACTIVE', 'NOTICE')`;
  return row ?? null;
}

/** The request a breakdown may be reported from: { id, assetId, number } or null. */
export async function requestOf(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, asset_id::text AS "assetId", number FROM fac_request WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** Opens a breakdown (started at is an instant the service has checked); its id. A second open one for the asset is the unique index (23505). */
export async function insertBreakdown(tx, { assetId, startedAt, description, expectedBackAt, requestId, calibrationId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_breakdown (asset_id, started_at, description, expected_back_at, request_id, calibration_id)
    VALUES (${assetId}::uuid, ${startedAt}::timestamptz, ${description}, ${expectedBackAt}::timestamptz, ${requestId}::uuid, ${calibrationId}::uuid) RETURNING id::text AS id`;
  return row.id;
}
export function updateOpen(tx, { id, version, description, expectedBackAt }) {
  return tx.$executeRaw`
    UPDATE fac_breakdown SET description = ${description}, expected_back_at = ${expectedBackAt}::timestamptz, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int AND repaired_at IS NULL`;
}
export function repair(tx, { id, version, repairedAt, actionTaken, doneByKind, doneByStaffId, vendorName }) {
  return tx.$executeRaw`
    UPDATE fac_breakdown SET repaired_at = ${repairedAt}::timestamptz, action_taken = ${actionTaken}, done_by_kind = ${doneByKind}::fac_done_by_kind, done_by_staff_id = ${doneByStaffId}::uuid,
           vendor_name = ${vendorName}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int AND repaired_at IS NULL`;
}
/** Moves the (locked) asset between IN_SERVICE and OUT_OF_SERVICE; the rows changed. The database keeps the status and the open breakdown in step (a deferred check). */
export function setAssetStatus(tx, { id, version, from, to }) {
  return tx.$executeRaw`UPDATE fac_asset SET status = ${to}::fac_asset_status, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int AND status = ${from}::fac_asset_status`;
}
export function insertRequestEvent(tx, { requestId, byId, note }) {
  return tx.$executeRaw`
    INSERT INTO fac_request_event (request_id, kind, by_id, note) VALUES (${requestId}::uuid, 'BREAKDOWN_LOGGED'::fac_request_event_kind, ${byId}::uuid, ${note})`;
}

/** One page (limit rows), open ones first then newest; the cursor is { r: 0 | 1 (repaired), t: started_at text, i: id } of the last row before. */
export function searchBreakdowns(db, { status, kind, unitId, category, assetId, readsAll, cursor, limit }) {
  const parts = [
    ...(status === "OPEN" ? [Prisma.sql`b.repaired_at IS NULL`] : status === "REPAIRED" ? [Prisma.sql`b.repaired_at IS NOT NULL`] : []),
    ...(kind ? [Prisma.sql`a.kind = ${kind}::fac_asset_kind`] : []),
    ...(unitId ? [Prisma.sql`a.unit_id = ${unitId}::uuid`] : []),
    ...(category ? [Prisma.sql`a.category = ${category}`] : []),
    ...(assetId ? [Prisma.sql`b.asset_id = ${assetId}::uuid`] : []),
    ...(readsAll ? [] : [Prisma.sql`EXISTS (SELECT 1 FROM rad_machine m WHERE m.asset_id = a.id)`]),
    ...(cursor
      ? [Prisma.sql`((b.repaired_at IS NOT NULL)::int > ${cursor.r}::int
          OR ((b.repaired_at IS NOT NULL)::int = ${cursor.r}::int AND (b.started_at < ${cursor.t}::timestamptz OR (b.started_at = ${cursor.t}::timestamptz AND b.id > ${cursor.i}::uuid))))`]
      : []),
  ];
  const where = parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}` : Prisma.empty;
  return db.$queryRaw`SELECT ${SELECT} ${FROM} ${where} ORDER BY (b.repaired_at IS NOT NULL)::int, b.started_at DESC, b.id LIMIT ${limit}::int`;
}

/** The breakdowns that overlap a window [from, to) for the downtime report (the minutes are worked out by the shared rule). */
export function breakdownsInWindow(db, { from, to, kind, readsAll }) {
  const parts = [
    Prisma.sql`b.started_at < ${to}::timestamptz AND (b.repaired_at IS NULL OR b.repaired_at > ${from}::timestamptz)`,
    ...(kind ? [Prisma.sql`a.kind = ${kind}::fac_asset_kind`] : []),
    ...(readsAll ? [] : [Prisma.sql`EXISTS (SELECT 1 FROM rad_machine m WHERE m.asset_id = a.id)`]),
  ];
  return db.$queryRaw`SELECT ${SELECT} ${FROM} WHERE ${Prisma.join(parts, " AND ")} ORDER BY a.code COLLATE "C", b.started_at, b.id`;
}
/** How many assets of each kind and category the report covers: registered before the end of the window and not retired before its start. */
export function assetGroups(db, { from, to, kind, readsAll }) {
  const parts = [
    Prisma.sql`a.created_at < ${to}::timestamptz AND (a.retired_on IS NULL OR a.retired_on >= (${from}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date)`,
    ...(kind ? [Prisma.sql`a.kind = ${kind}::fac_asset_kind`] : []),
    ...(readsAll ? [] : [Prisma.sql`EXISTS (SELECT 1 FROM rad_machine m WHERE m.asset_id = a.id)`]),
  ];
  return db.$queryRaw`SELECT a.kind::text AS kind, a.category, count(*)::int AS "assetCount" FROM fac_asset a WHERE ${Prisma.join(parts, " AND ")} GROUP BY a.kind, a.category ORDER BY a.kind, a.category`;
}
