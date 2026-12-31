// The maintenance requests' SQL. Instants come back as Dates (and as text, "Key", where a cursor needs the database's microseconds), dates as YYYY-MM-DD text.
// The limits that apply to a request are NOT stored on it: they are the history row of its (final) priority in force at raised_at, read by the `lim` lateral join (shared limitInForce: the latest row
// not after the raise, else the oldest). The overdue and repeat-fault conditions below mirror shared overdueKinds / withinLimit (strictly MORE than the limit has passed) and isRepeatFault
// (other, not cancelled requests on the asset raised from 30 x 24 hours before this one up to, not including, it); requests.test.js proves the SQL and the shared rule agree at their edges.
import { Prisma } from "@prisma/client";

const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The limit lateral join: the priority's history row in force at raised_at (the oldest when the request is older than them all). */
const LIMITS = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT h.assign_within_minutes, h.done_within_minutes FROM fac_priority_limit_history h
     WHERE h.priority = r.priority
     ORDER BY (h.effective_from > r.raised_at), CASE WHEN h.effective_from <= r.raised_at THEN h.effective_from END DESC NULLS LAST, h.effective_from ASC
     LIMIT 1) lim ON true`;
const REPEAT = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS n FROM fac_request o
     WHERE r.asset_id IS NOT NULL AND o.asset_id = r.asset_id AND o.id <> r.id AND o.state <> 'CANCELLED'
       AND o.raised_at >= r.raised_at - interval '720 hours' AND o.raised_at < r.raised_at) rep ON true`;

const SELECT = Prisma.sql`
  r.id::text AS id, r.number, r.state::text AS state, r.priority::text AS priority, r.suggested_priority::text AS "suggestedPriority", r.category::text AS category,
  r.unit_id::text AS "unitId", u.name AS "unitName", r.place, r.description,
  r.asset_id::text AS "assetId", a.code AS "assetCode", a.name AS "assetName", a.kind::text AS "assetKind", a.category AS "assetCategory", a.status::text AS "assetStatus",
  r.raised_at AS "raisedAt", r.raised_at::text AS "raisedAtKey", r.raised_by_id::text AS "raisedById", rb.full_name AS "raisedByName", rb.employee_no AS "raisedByNo",
  r.assignee_id::text AS "assigneeId", ae.full_name AS "assigneeName", ae.employee_no AS "assigneeNo", r.assigned_at AS "assignedAt", r.started_at AS "startedAt",
  r.waiting_for_parts_since AS "waitingForPartsSince", r.done_at AS "doneAt", r.done_by_id::text AS "doneById", r.action_taken AS "actionTaken", r.parts_note AS "partsNote",
  r.closed_at AS "closedAt", r.closed_without_sign_off AS "closedWithoutSignOff", r.reopen_count AS "reopenCount", r.version,
  lim.assign_within_minutes AS "assignWithinMinutes", lim.done_within_minutes AS "doneWithinMinutes",
  coalesce((SELECT array_agg(e.kind::text ORDER BY e.kind) FROM fac_request_escalation e WHERE e.request_id = r.id), ARRAY[]::text[]) AS escalated,
  coalesce(rep.n, 0) AS "repeatCount",
  EXISTS (SELECT 1 FROM fac_request_photo p WHERE p.request_id = r.id) AS "hasPhoto"`;
const FROM = Prisma.sql`
  FROM fac_request r
  JOIN unit u ON u.id = r.unit_id
  JOIN staff rb ON rb.id = r.raised_by_id
  LEFT JOIN fac_asset a ON a.id = r.asset_id
  LEFT JOIN staff ae ON ae.id = r.assignee_id
  ${LIMITS}
  ${REPEAT}`;

// ---- The rules as SQL (alias r, lim). `now` is the app clock's instant, so the same value the shared rule gets.
export const notAssignedSql = (now) => Prisma.sql`(r.state = 'NEW' AND ${now}::timestamptz > r.raised_at + make_interval(mins => lim.assign_within_minutes))`;
export const notDoneSql = (now) => Prisma.sql`(r.state IN ('NEW', 'ASSIGNED', 'IN_PROGRESS') AND ${now}::timestamptz > r.raised_at + make_interval(mins => lim.done_within_minutes))`;
export const overdueSql = (now) => Prisma.sql`(${notAssignedSql(now)} OR ${notDoneSql(now)})`;
const OPEN = Prisma.sql`r.state IN ('NEW', 'ASSIGNED', 'IN_PROGRESS')`;
const ESCALATED = Prisma.sql`(${OPEN} AND EXISTS (SELECT 1 FROM fac_request_escalation x WHERE x.request_id = r.id))`;
const REPEATED = Prisma.sql`coalesce(rep.n, 0) >= 2`;

export async function requestSummaryById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${SELECT} ${FROM} WHERE r.id = ${id}::uuid`;
  return row ?? null;
}

/** The request row locked FOR UPDATE (writers of one request serialise on it): the plain columns, or null. */
export async function lockRequest(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.number, r.state::text AS state, r.priority::text AS priority, r.category::text AS category, r.unit_id::text AS "unitId", r.asset_id::text AS "assetId",
           r.raised_by_id::text AS "raisedById", r.assignee_id::text AS "assigneeId", r.done_by_id::text AS "doneById", r.done_at AS "doneAt", r.waiting_for_parts_since AS "waitingForPartsSince",
           r.reopen_count AS "reopenCount", r.version
      FROM fac_request r WHERE r.id = ${id}::uuid FOR UPDATE OF r`;
  return row ?? null;
}
/** The plain columns of a request without a lock (to decide who may read it). */
export async function requestHeader(db, id) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS id, r.state::text AS state, r.unit_id::text AS "unitId", r.raised_by_id::text AS "raisedById", r.assignee_id::text AS "assigneeId", r.category::text AS category
      FROM fac_request r WHERE r.id = ${id}::uuid`;
  return row ?? null;
}

// ---- Raising
export async function unitIsActive(db, unitId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM unit WHERE id = ${unitId}::uuid AND active) AS yes`;
  return row.yes;
}
/** The asset locked FOR SHARE (a retire, which locks it FOR UPDATE, waits for the raise or the raise sees it retired). */
export async function shareAsset(tx, id) {
  const [row] = await tx.$queryRaw`SELECT id::text AS id, kind::text AS kind, status::text AS status, unit_id::text AS "unitId" FROM fac_asset WHERE id = ${id}::uuid FOR SHARE`;
  return row ?? null;
}
/** The four limit rows locked FOR SHARE: a change of a limit (FOR UPDATE) and a raise do not interleave, so the limit in force at the raise is the one the raise saw. */
export function shareLimits(tx) {
  return tx.$queryRaw`SELECT priority::text AS priority FROM fac_priority_limit ORDER BY priority FOR SHARE`;
}
export async function insertRequest(tx, r) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_request (number, priority, suggested_priority, category, unit_id, place, description, asset_id, raised_by_id)
    VALUES (${r.number}, ${r.priority}::fac_priority, ${r.priority}::fac_priority, ${r.category}::fac_request_category, ${r.unitId}::uuid, ${r.place}, ${r.description}, ${r.assetId}::uuid, ${r.raisedById}::uuid)
    RETURNING id::text AS id`;
  return row.id;
}
export function insertEvent(tx, { requestId, kind, byId, fromState = null, toState = null, note = null }) {
  return tx.$executeRaw`
    INSERT INTO fac_request_event (request_id, kind, by_id, from_state, to_state, note)
    VALUES (${requestId}::uuid, ${kind}::fac_request_event_kind, ${byId}::uuid, ${fromState}::fac_request_state, ${toState}::fac_request_state, ${note})`;
}

// ---- State changes (each returns the rows changed; the row is locked and the version read first)
export function assign(tx, { id, version, assigneeId, priority }) {
  return tx.$executeRaw`
    UPDATE fac_request SET state = 'ASSIGNED', assignee_id = ${assigneeId}::uuid, assigned_at = now(), priority = ${priority}::fac_priority, started_at = NULL, waiting_for_parts_since = NULL, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;
}
export function start(tx, { id, version }) {
  return tx.$executeRaw`UPDATE fac_request SET state = 'IN_PROGRESS', started_at = now(), version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int`;
}
export function setWaiting(tx, { id, version, waiting }) {
  return tx.$executeRaw`UPDATE fac_request SET waiting_for_parts_since = ${waiting ? Prisma.sql`now()` : null}, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int`;
}
export function done(tx, { id, version, doneById, actionTaken, partsNote }) {
  return tx.$executeRaw`
    UPDATE fac_request SET state = 'DONE', done_at = now(), done_by_id = ${doneById}::uuid, action_taken = ${actionTaken}, parts_note = ${partsNote}, waiting_for_parts_since = NULL, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;
}
export function close(tx, { id, version, closedById, withoutSignOff }) {
  return tx.$executeRaw`
    UPDATE fac_request SET state = 'CLOSED', closed_at = now(), closed_by_id = ${closedById}::uuid, closed_without_sign_off = ${withoutSignOff}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;
}
export function reopen(tx, { id, version }) {
  return tx.$executeRaw`
    UPDATE fac_request SET state = 'ASSIGNED', assigned_at = now(), started_at = NULL, reopen_count = reopen_count + 1, done_at = NULL, done_by_id = NULL, action_taken = NULL, parts_note = NULL, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;
}
export function cancel(tx, { id, version, cancelledById }) {
  return tx.$executeRaw`
    UPDATE fac_request SET state = 'CANCELLED', closed_at = now(), closed_by_id = ${cancelledById}::uuid, waiting_for_parts_since = NULL, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;
}

// ---- The photo
export async function photoOf(db, requestId) {
  const [row] = await db.$queryRaw`SELECT media_type AS "mediaType", byte_size AS "byteSize", bytes FROM fac_request_photo WHERE request_id = ${requestId}::uuid`;
  return row ?? null;
}
export async function photoMeta(db, requestId) {
  const [row] = await db.$queryRaw`SELECT media_type AS "mediaType", byte_size AS "byteSize" FROM fac_request_photo WHERE request_id = ${requestId}::uuid`;
  return row ?? null;
}
export function insertPhoto(tx, { requestId, mediaType, bytes, sha256 }) {
  return tx.$executeRaw`
    INSERT INTO fac_request_photo (request_id, media_type, bytes, byte_size, sha256) VALUES (${requestId}::uuid, ${mediaType}, ${bytes}, ${bytes.length}::int, ${sha256})`;
}

// ---- Detail parts
export function eventsOf(db, requestId) {
  return db.$queryRaw`
    SELECT e.id::text AS id, e.kind::text AS kind, e.at, e.by_id::text AS "byId", s.full_name AS "byName", s.employee_no AS "byNo", e.from_state::text AS "fromState", e.to_state::text AS "toState", e.note
      FROM fac_request_event e LEFT JOIN staff s ON s.id = e.by_id WHERE e.request_id = ${requestId}::uuid ORDER BY e.at, e.created_at, e.id`;
}
/** The staff who marked this request done in any round (a WORK_DONE event): the database refuses them every sign-off and close (HIS41). */
export async function workDoneByIds(db, requestId) {
  const rows = await db.$queryRaw`SELECT DISTINCT e.by_id::text AS id FROM fac_request_event e WHERE e.request_id = ${requestId}::uuid AND e.kind = 'WORK_DONE' AND e.by_id IS NOT NULL`;
  return rows.map((r) => r.id);
}
export function escalationsOf(db, requestId) {
  return db.$queryRaw`SELECT kind::text AS kind, escalated_at AS "escalatedAt" FROM fac_request_escalation WHERE request_id = ${requestId}::uuid ORDER BY escalated_at, kind`;
}
let breakdownTable = false;
/** The id of the open breakdown of an asset (the breakdown table belongs to the breakdowns part of this slice), or null. */
export async function openBreakdownIdOfAsset(db, assetId) {
  if (!assetId) return null;
  if (!breakdownTable) {
    const [t] = await db.$queryRaw`SELECT to_regclass('public.fac_breakdown') IS NOT NULL AS yes`;
    if (!t.yes) return null;
    breakdownTable = true;
  }
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM fac_breakdown WHERE asset_id = ${assetId}::uuid AND repaired_at IS NULL`;
  return row?.id ?? null;
}

// ---- Lists. A page is limit + 1 rows; the cursor is (raised_at as text, id) or (escalated_at as text, id).
const where = (parts) => (parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}` : Prisma.empty);

/** One page of requests, newest raised first; the cursor is { t: raised_at as text, id } of the last row of the previous page. */
export function listRequests(db, { parts, cursor, limit }) {
  const all = cursor ? [...parts, Prisma.sql`(r.raised_at, r.id) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`] : parts;
  return db.$queryRaw`SELECT ${SELECT} ${FROM} ${where(all)} ORDER BY r.raised_at DESC, r.id DESC LIMIT ${limit}`;
}

/** The condition parts of the queue's tabs and filters. */
export function queuePartsOf({ tab, unitId, category, priority, assigneeId, repeatFault, overdue }, now) {
  const parts = [];
  switch (tab) {
    case "NEW":
      parts.push(Prisma.sql`r.state = 'NEW'`);
      break;
    case "ASSIGNED":
      parts.push(Prisma.sql`r.state = 'ASSIGNED'`);
      break;
    case "IN_PROGRESS":
      parts.push(Prisma.sql`r.state = 'IN_PROGRESS'`);
      break;
    case "WAITING_FOR_SIGN_OFF":
      parts.push(Prisma.sql`r.state = 'DONE'`);
      break;
    case "ESCALATED":
      parts.push(ESCALATED);
      break;
    case "CLOSED":
      parts.push(Prisma.sql`r.state IN ('CLOSED', 'CANCELLED')`);
      break;
    default:
      throw new TypeError("unknown tab");
  }
  if (unitId) parts.push(Prisma.sql`r.unit_id = ${unitId}::uuid`);
  if (category) parts.push(Prisma.sql`r.category = ${category}::fac_request_category`);
  if (priority) parts.push(Prisma.sql`r.priority = ${priority}::fac_priority`);
  if (assigneeId) parts.push(Prisma.sql`r.assignee_id = ${assigneeId}::uuid`);
  if (repeatFault === true) parts.push(REPEATED);
  if (overdue === true) parts.push(overdueSql(now));
  return parts;
}
export const minePartsOf = (staffId, state) => {
  const parts = [Prisma.sql`r.raised_by_id = ${staffId}::uuid`];
  if (state === "OPEN") parts.push(Prisma.sql`r.state IN ('NEW', 'ASSIGNED', 'IN_PROGRESS', 'DONE')`);
  if (state === "CLOSED") parts.push(Prisma.sql`r.state IN ('CLOSED', 'CANCELLED')`);
  return parts;
};
export const workPartsOf = (staffId, state) => {
  const parts = [Prisma.sql`r.assignee_id = ${staffId}::uuid`];
  if (state === "OPEN") parts.push(Prisma.sql`r.state IN ('ASSIGNED', 'IN_PROGRESS')`);
  if (state === "WAITING_FOR_SIGN_OFF") parts.push(Prisma.sql`r.state = 'DONE'`);
  return parts;
};
/** DONE requests the caller may sign off (a unit they hold the permission for, or all) or raised, never ones they worked on. covered: null = every unit, [] = none. */
export const signOffPartsOf = (staffId, covered, unitId) => {
  const mine = Prisma.sql`r.raised_by_id = ${staffId}::uuid`;
  const reach = covered === null ? Prisma.sql`true` : covered.length ? Prisma.sql`r.unit_id = ANY(${covered}::uuid[])` : Prisma.sql`false`;
  const parts = [Prisma.sql`r.state = 'DONE'`, Prisma.sql`(${mine} OR ${reach})`, Prisma.sql`r.assignee_id IS DISTINCT FROM ${staffId}::uuid`, Prisma.sql`r.done_by_id IS DISTINCT FROM ${staffId}::uuid`,
    Prisma.sql`NOT EXISTS (SELECT 1 FROM fac_request_event e WHERE e.request_id = r.id AND e.kind = 'WORK_DONE' AND e.by_id = ${staffId}::uuid)`];
  if (unitId) parts.push(Prisma.sql`r.unit_id = ${unitId}::uuid`);
  return parts;
};

export async function countRequests(db, parts) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n ${FROM} ${where(parts)}`;
  return row.n;
}

/** The numbers of the queue in one pass (for request.read holders). */
export async function queueCounts(db) {
  const [row] = await db.$queryRaw`
    SELECT count(*) FILTER (WHERE r.state = 'NEW')::int AS "new", count(*) FILTER (WHERE r.state = 'ASSIGNED')::int AS assigned, count(*) FILTER (WHERE r.state = 'IN_PROGRESS')::int AS "inProgress",
           count(*) FILTER (WHERE r.state = 'DONE')::int AS "waitingForSignOff",
           count(*) FILTER (WHERE ${ESCALATED})::int AS escalated, count(*) FILTER (WHERE ${ESCALATED} AND r.priority = 'CRITICAL')::int AS "criticalEscalated"
      FROM fac_request r`;
  return row;
}

/** Escalations, newest first, with their request (the summary columns come with the same names). */
export function listEscalations(db, { priority, kind, openOnly, cursor, limit }) {
  const parts = [];
  if (priority) parts.push(Prisma.sql`r.priority = ${priority}::fac_priority`);
  if (kind) parts.push(Prisma.sql`x.kind = ${kind}::fac_overdue_kind`);
  if (openOnly) parts.push(OPEN);
  if (cursor) parts.push(Prisma.sql`(x.escalated_at, x.id) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`);
  return db.$queryRaw`
    SELECT x.id::text AS "escalationId", x.kind::text AS "escalationKind", x.escalated_at AS "escalatedAt", x.escalated_at::text AS "escalatedAtKey", ${SELECT}
      FROM fac_request_escalation x JOIN fac_request r ON r.id = x.request_id
      JOIN unit u ON u.id = r.unit_id JOIN staff rb ON rb.id = r.raised_by_id LEFT JOIN fac_asset a ON a.id = r.asset_id LEFT JOIN staff ae ON ae.id = r.assignee_id
      ${LIMITS} ${REPEAT}
      ${where(parts)} ORDER BY x.escalated_at DESC, x.id DESC LIMIT ${limit}`;
}

/** An asset's own requests, newest first, and how many were raised on it in the last 30 days (cancelled ones not counted). */
export function requestsOfAsset(db, assetId, limit) {
  return db.$queryRaw`SELECT ${SELECT} ${FROM} WHERE r.asset_id = ${assetId}::uuid ORDER BY r.raised_at DESC, r.id DESC LIMIT ${limit}`;
}
export async function requestsOfAssetSince(db, assetId, since) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM fac_request WHERE asset_id = ${assetId}::uuid AND state <> 'CANCELLED' AND raised_at >= ${since}::timestamptz`;
  return row.n;
}

// ---- The job
/** Requests overdue by the SQL rule that lack the escalation row of a kind they are overdue for (candidates only: the job re-checks each one under its row lock with the shared rule). */
export function escalationCandidates(db, now, limit) {
  return db.$queryRaw`
    SELECT r.id::text AS id
      FROM fac_request r ${LIMITS}
     WHERE (${notAssignedSql(now)} AND NOT EXISTS (SELECT 1 FROM fac_request_escalation x WHERE x.request_id = r.id AND x.kind = 'NOT_ASSIGNED'))
        OR (${notDoneSql(now)} AND NOT EXISTS (SELECT 1 FROM fac_request_escalation x WHERE x.request_id = r.id AND x.kind = 'NOT_DONE'))
     ORDER BY r.raised_at, r.id LIMIT ${limit}`;
}
/** One candidate locked FOR UPDATE SKIP LOCKED (another writer holding it is skipped; the next run takes it) with what the shared rule needs. */
export async function lockForEscalation(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.state::text AS state, r.raised_at AS "raisedAt", lim.assign_within_minutes AS "assignWithinMinutes", lim.done_within_minutes AS "doneWithinMinutes"
      FROM fac_request r ${LIMITS}
     WHERE r.id = ${id}::uuid FOR UPDATE OF r SKIP LOCKED`;
  return row ?? null;
}
export async function escalatedKinds(tx, id) {
  const rows = await tx.$queryRaw`SELECT kind::text AS kind FROM fac_request_escalation WHERE request_id = ${id}::uuid`;
  return rows.map((r) => r.kind);
}
/** Writes one escalation; 1 when it was new, 0 when the request already had it (racing runs). */
export function insertEscalation(tx, { id, kind }) {
  return tx.$executeRaw`INSERT INTO fac_request_escalation (request_id, kind) VALUES (${id}::uuid, ${kind}::fac_overdue_kind) ON CONFLICT (request_id, kind) DO NOTHING`;
}

// ---- Who may work, and the pickers
const LIVE_WORK_GRANT = Prisma.sql`
  EXISTS (SELECT 1 FROM user_role ur JOIN role_permission rp ON rp.role_id = ur.role_id AND rp.permission = 'facilities.request.work'
           WHERE ur.user_id = u.id AND ur.unit_id IS NULL AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now()))`;
const LIVE_ENGINEER = Prisma.sql`
  EXISTS (SELECT 1 FROM user_role ur JOIN role ro ON ro.id = ur.role_id AND ro.code = 'biomedical_engineer'
           WHERE ur.user_id = u.id AND ur.unit_id IS NULL AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now()))`;
const ACTIVE_LOGIN = Prisma.sql`s.status IN ('ACTIVE', 'NOTICE') AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())`;

/** Staff who may be given work: active, with a live login holding facilities.request.work hospital-wide. biomedical = also a live biomedical engineer. */
export function technicians(db) {
  return db.$queryRaw`
    SELECT s.id::text AS id, s.full_name AS "fullName", s.employee_no AS "employeeNo", d.name AS designation, ${LIVE_ENGINEER} AS biomedical
      FROM staff s JOIN designation d ON d.id = s.designation_id JOIN app_user u ON u.staff_id = s.id
     WHERE ${ACTIVE_LOGIN} AND ${LIVE_WORK_GRANT}
     ORDER BY s.full_name, s.id`;
}
/** One staff member as a possible assignee: { active, mayWork, biomedical } or null when unknown. */
export async function assigneeFacts(db, staffId) {
  const [row] = await db.$queryRaw`
    SELECT (s.status IN ('ACTIVE', 'NOTICE')) AS active,
           coalesce(u.id IS NOT NULL AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now()) AND ${LIVE_WORK_GRANT}, false) AS "mayWork",
           coalesce(u.id IS NOT NULL AND ${LIVE_ENGINEER}, false) AS biomedical
      FROM staff s LEFT JOIN app_user u ON u.staff_id = s.id WHERE s.id = ${staffId}::uuid`;
  return row ?? null;
}
export function units(db) {
  return db.$queryRaw`SELECT id::text AS id, code, name, kind::text AS kind FROM unit WHERE active ORDER BY name, id`;
}
export function assetsOfUnit(db, unitId) {
  return db.$queryRaw`
    SELECT id::text AS id, code, name, kind::text AS kind, category, status::text AS status FROM fac_asset WHERE unit_id = ${unitId}::uuid AND status <> 'RETIRED' ORDER BY code LIMIT 200`;
}
export function staffByPrefix(db, q) {
  const like = `${escapeLike(q.toLowerCase())}%`;
  return db.$queryRaw`
    SELECT s.id::text AS id, s.full_name AS "fullName", s.employee_no AS "employeeNo" FROM staff s
     WHERE s.status IN ('ACTIVE', 'NOTICE') AND (lower(s.full_name) LIKE ${like} ESCAPE '\\' OR lower(s.employee_no) LIKE ${like} ESCAPE '\\')
     ORDER BY s.full_name, s.id LIMIT 50`;
}

// ---- Limits
export function limitRows(db) {
  return db.$queryRaw`SELECT priority::text AS priority, assign_within_minutes AS "assignWithinMinutes", done_within_minutes AS "doneWithinMinutes", version FROM fac_priority_limit`;
}
export async function lockLimit(tx, priority) {
  const [row] = await tx.$queryRaw`
    SELECT priority::text AS priority, assign_within_minutes AS "assignWithinMinutes", done_within_minutes AS "doneWithinMinutes", version FROM fac_priority_limit WHERE priority = ${priority}::fac_priority FOR UPDATE`;
  return row ?? null;
}
export function limitHistory(db) {
  return db.$queryRaw`
    SELECT h.priority::text AS priority, h.assign_within_minutes AS "assignWithinMinutes", h.done_within_minutes AS "doneWithinMinutes", h.effective_from AS "effectiveFrom", h.reason,
           s.id::text AS "byId", s.full_name AS "byName", s.employee_no AS "byNo"
      FROM fac_priority_limit_history h LEFT JOIN app_user au ON au.id = h.created_by_id LEFT JOIN staff s ON s.id = au.staff_id
     ORDER BY h.effective_from DESC, h.created_at DESC, h.id`;
}
export function insertLimitHistory(tx, { priority, assignWithinMinutes, doneWithinMinutes, reason }) {
  return tx.$executeRaw`
    INSERT INTO fac_priority_limit_history (priority, assign_within_minutes, done_within_minutes, reason) VALUES (${priority}::fac_priority, ${assignWithinMinutes}::int, ${doneWithinMinutes}::int, ${reason})`;
}
export function updateLimit(tx, { priority, version, assignWithinMinutes, doneWithinMinutes }) {
  return tx.$executeRaw`
    UPDATE fac_priority_limit SET assign_within_minutes = ${assignWithinMinutes}::int, done_within_minutes = ${doneWithinMinutes}::int, version = version + 1
     WHERE priority = ${priority}::fac_priority AND version = ${version}::int`;
}
