// Cleaning areas, slots and rounds (spec E2). Dates come back as YYYY-MM-DD text, instants as Dates. The SQL here that mirrors a shared rule:
//   due instant   (round_on + time_of_day) at Asia/Kolkata  = shared roundDueAt (the guard in migration 20261229100000 says the same)
//   weekday       bit (isodow - 1) of the mask               = shared slotRunsOn / weekdayIndex (Monday is bit 0)
//   Late (DUE)    now MORE than due + window                 = shared roundIsLate
import { Prisma } from "@prisma/client";

const where = (parts) => (parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}` : Prisma.empty);
const unitsOf = (col, unitIds) => (unitIds === null ? null : Prisma.sql`${col} = ANY(${unitIds}::uuid[])`);
export const unitPart = (col, unitIds) => unitsOf(col, unitIds);

// ---- Areas and slots
const AREA = Prisma.sql`a.id::text AS id, a.unit_id::text AS "unitId", u.name AS "unitName", a.name, a.risk_level::text AS "riskLevel", a.active, a.version`;
const AREA_FROM = Prisma.sql`FROM fac_clean_area a JOIN unit u ON u.id = a.unit_id`;
export async function areasList(db, { unitIds, unitId, includeInactive, limit }) {
  const parts = [];
  const scope = unitsOf(Prisma.sql`a.unit_id`, unitIds);
  if (scope) parts.push(scope);
  if (unitId) parts.push(Prisma.sql`a.unit_id = ${unitId}::uuid`);
  if (!includeInactive) parts.push(Prisma.sql`a.active`);
  return db.$queryRaw`SELECT ${AREA} ${AREA_FROM} ${where(parts)} ORDER BY a.active DESC, u.name, lower(a.name), a.id LIMIT ${limit}::int`;
}
export async function areaById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${AREA} ${AREA_FROM} WHERE a.id = ${id}::uuid`;
  return row ?? null;
}
/** The area locked FOR UPDATE (slot changes and area changes queue behind each other). */
export async function lockArea(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${AREA} ${AREA_FROM} WHERE a.id = ${id}::uuid FOR UPDATE OF a`;
  return row ?? null;
}
export async function unitIsActive(db, unitId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM unit WHERE id = ${unitId}::uuid AND active) AS yes`;
  return row.yes;
}
export async function insertArea(tx, { unitId, name, riskLevel }) {
  const [row] = await tx.$queryRaw`INSERT INTO fac_clean_area (unit_id, name, risk_level) VALUES (${unitId}::uuid, ${name}, ${riskLevel}::fac_risk_level) RETURNING id::text AS id`;
  return row.id;
}
export async function updateArea(tx, { id, version, name, riskLevel, active }) {
  return tx.$executeRaw`UPDATE fac_clean_area SET name = ${name}, risk_level = ${riskLevel}::fac_risk_level, active = ${active}, version = version + 1 WHERE id = ${id}::uuid AND version = ${version}::int`;
}

const SLOT = Prisma.sql`s.id::text AS id, s.area_id::text AS "areaId", s.time_of_day AS "timeOfDay", s.kind::text AS kind, s.weekday_mask::int AS "weekdayMask", s.window_minutes AS "windowMinutes", s.active, s.version, s.starts_on::text AS "startsOn"`;
export const slotsOfAreas = (db, areaIds) =>
  areaIds.length === 0
    ? Promise.resolve([])
    : db.$queryRaw`SELECT ${SLOT} FROM fac_clean_slot s WHERE s.area_id = ANY(${areaIds}::uuid[]) ORDER BY s.active DESC, s.time_of_day, s.id`;
export async function slotById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${SLOT} FROM fac_clean_slot s WHERE s.id = ${id}::uuid`;
  return row ?? null;
}
export async function lockSlot(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${SLOT} FROM fac_clean_slot s WHERE s.id = ${id}::uuid FOR UPDATE OF s`;
  return row ?? null;
}
export async function activeSlotCount(db, areaId, exceptSlotId = null) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM fac_clean_slot WHERE area_id = ${areaId}::uuid AND active AND (${exceptSlotId}::uuid IS NULL OR id <> ${exceptSlotId}::uuid)`;
  return row.n;
}
/** A new slot starts tomorrow (hospital_today() + 1): the guard says the same. */
export async function insertSlot(tx, { areaId, timeOfDay, kind, weekdayMask, windowMinutes }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_clean_slot (area_id, time_of_day, kind, weekday_mask, window_minutes, starts_on)
    VALUES (${areaId}::uuid, ${timeOfDay}, ${kind}::fac_clean_slot_kind, ${weekdayMask}::smallint, ${windowMinutes}::int, public.hospital_today() + 1) RETURNING id::text AS id`;
  return row.id;
}
export async function updateSlot(tx, { id, version, timeOfDay, kind, weekdayMask, windowMinutes, active, reactivated }) {
  return tx.$executeRaw`
    UPDATE fac_clean_slot SET time_of_day = ${timeOfDay}, kind = ${kind}::fac_clean_slot_kind, weekday_mask = ${weekdayMask}::smallint, window_minutes = ${windowMinutes}::int, active = ${active},
      starts_on = CASE WHEN ${reactivated}::boolean THEN public.hospital_today() + 1 ELSE starts_on END, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;
}

// ---- Rounds
const ROUND = Prisma.sql`
  r.id::text AS id, r.kind::text AS kind, r.state::text AS state, r.round_on::text AS "roundOn", r.due_at AS "dueAt", r.due_at::text AS "dueAtKey", r.window_minutes AS "windowMinutes", r.slot_id::text AS "slotId",
  r.area_id::text AS "areaId", a.name AS "areaName", a.risk_level::text AS "riskLevel", a.unit_id::text AS "unitId", u.name AS "unitName", a.active AS "areaActive",
  r.done_at AS "doneAt", r.done_by_id::text AS "doneById", ds.full_name AS "doneByName", ds.employee_no AS "doneByNo", r.done_note AS "doneNote",
  r.inspected_at AS "inspectedAt", r.inspected_by_id::text AS "inspectedById", ins.full_name AS "inspectedByName", ins.employee_no AS "inspectedByNo", r.inspection_reason AS "inspectionReason",
  r.cancelled_at AS "cancelledAt", r.cancelled_by_id::text AS "cancelledById", cs.full_name AS "cancelledByName", cs.employee_no AS "cancelledByNo", r.cancel_reason AS "cancelReason",
  r.requested_by_id::text AS "requestedById", rs.full_name AS "requestedByName", rs.employee_no AS "requestedByNo", r.requested_at AS "requestedAt", r.urgency::text AS urgency, r.request_reason AS "requestReason",
  r.redo_of_id::text AS "redoOfId", (SELECT x.id::text FROM fac_clean_round x WHERE x.redo_of_id = r.id) AS "redoRoundId"`;
const ROUND_FROM = Prisma.sql`FROM fac_clean_round r JOIN fac_clean_area a ON a.id = r.area_id JOIN unit u ON u.id = a.unit_id
  LEFT JOIN staff ds ON ds.id = r.done_by_id LEFT JOIN staff ins ON ins.id = r.inspected_by_id LEFT JOIN staff cs ON cs.id = r.cancelled_by_id LEFT JOIN staff rs ON rs.id = r.requested_by_id`;
export async function roundById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${ROUND} ${ROUND_FROM} WHERE r.id = ${id}::uuid`;
  return row ?? null;
}
/** The round locked FOR UPDATE with the facts the actions judge by. */
export async function lockRound(tx, id) {
  const [row] = await tx.$queryRaw`
    SELECT r.id::text AS id, r.state::text AS state, r.due_at AS "dueAt", r.window_minutes AS "windowMinutes", r.done_by_id::text AS "doneById", r.area_id::text AS "areaId", a.unit_id::text AS "unitId", a.active AS "areaActive"
      FROM fac_clean_round r JOIN fac_clean_area a ON a.id = r.area_id WHERE r.id = ${id}::uuid FOR UPDATE OF r`;
  return row ?? null;
}
export function listRounds(db, { parts, cursor, limit, desc }) {
  const all = cursor
    ? [...parts, desc ? Prisma.sql`(r.due_at, r.id) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)` : Prisma.sql`(r.due_at, r.id) > (${cursor.t}::timestamptz, ${cursor.id}::uuid)`]
    : parts;
  const order = desc ? Prisma.sql`ORDER BY r.due_at DESC, r.id DESC` : Prisma.sql`ORDER BY r.due_at, r.id`;
  return db.$queryRaw`SELECT ${ROUND} ${ROUND_FROM} ${where(all)} ${order} LIMIT ${limit}::int`;
}
export function searchPartsOf({ unitIds, unitId, areaId, state, kind, queue, from, to, now, staffId = null }) {
  const parts = [Prisma.sql`r.round_on BETWEEN ${from}::date AND ${to}::date`];
  const scope = unitsOf(Prisma.sql`a.unit_id`, unitIds);
  if (scope) parts.push(scope);
  if (unitId) parts.push(Prisma.sql`a.unit_id = ${unitId}::uuid`);
  if (areaId) parts.push(Prisma.sql`r.area_id = ${areaId}::uuid`);
  if (state) parts.push(Prisma.sql`r.state = ${state}::fac_clean_round_state`);
  if (kind) parts.push(Prisma.sql`r.kind = ${kind}::fac_clean_round_kind`);
  if (queue === "LATE") parts.push(Prisma.sql`r.state = 'DUE' AND ${now}::timestamptz > r.due_at + make_interval(mins => r.window_minutes)`);
  if (queue === "TO_INSPECT") parts.push(Prisma.sql`r.state = 'DONE' AND (${staffId}::uuid IS NULL OR r.done_by_id IS DISTINCT FROM ${staffId}::uuid)`); // never the caller's own rounds, as in the menu count
  return parts;
}

export async function markDone(tx, { id, staffId, note }) {
  return tx.$executeRaw`UPDATE fac_clean_round SET state = 'DONE', done_at = now(), done_by_id = ${staffId}::uuid, done_note = ${note} WHERE id = ${id}::uuid AND state = 'DUE'`;
}
export async function markInspected(tx, { id, staffId, result, reason }) {
  return tx.$executeRaw`
    UPDATE fac_clean_round SET state = ${result === "PASS" ? "PASSED" : "FAILED"}::fac_clean_round_state, inspected_at = now(), inspected_by_id = ${staffId}::uuid, inspection_reason = ${reason}
     WHERE id = ${id}::uuid AND state = 'DONE'`;
}
export async function markCancelled(tx, { id, staffId, reason }) {
  return tx.$executeRaw`UPDATE fac_clean_round SET state = 'CANCELLED', cancelled_at = now(), cancelled_by_id = ${staffId}::uuid, cancel_reason = ${reason} WHERE id = ${id}::uuid AND state = 'DUE'`;
}
/** A redo round: due now, 60 minutes, linked to the failed round (shared redoRoundTimes). */
export async function insertRedo(tx, { failedId, areaId }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_clean_round (area_id, kind, round_on, due_at, window_minutes, redo_of_id)
    VALUES (${areaId}::uuid, 'REDO', public.hospital_date(now()), now(), 60, ${failedId}::uuid) RETURNING id::text AS id`;
  return row.id;
}
/** An extra cleaning: due now, the window of its urgency (shared extraRoundTimes). */
export async function insertExtra(tx, { areaId, staffId, urgency, windowMinutes, reason }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_clean_round (area_id, kind, round_on, due_at, window_minutes, requested_at, requested_by_id, urgency, request_reason)
    VALUES (${areaId}::uuid, 'EXTRA', public.hospital_date(now()), now(), ${windowMinutes}::int, now(), ${staffId}::uuid, ${urgency}::fac_clean_urgency, ${reason}) RETURNING id::text AS id`;
  return row.id;
}

// ---- The compliance report: the rounds of a range (the counts are the shared complianceCounts)
export function reportRounds(db, { unitIds, unitId, from, to }) {
  const parts = [Prisma.sql`r.round_on BETWEEN ${from}::date AND ${to}::date`];
  const scope = unitsOf(Prisma.sql`a.unit_id`, unitIds);
  if (scope) parts.push(scope);
  if (unitId) parts.push(Prisma.sql`a.unit_id = ${unitId}::uuid`);
  return db.$queryRaw`
    SELECT r.area_id::text AS "areaId", r.round_on::text AS "roundOn", r.state::text AS state, r.due_at AS "dueAt", r.window_minutes AS "windowMinutes", r.done_at AS "doneAt"
      FROM fac_clean_round r JOIN fac_clean_area a ON a.id = r.area_id ${where(parts)}`;
}
/** Areas that hold rounds in the range (for rows of areas made inactive since), plus the active ones of the scope. */
export function reportAreas(db, { unitIds, unitId, from, to }) {
  const parts = [Prisma.sql`(a.active OR EXISTS (SELECT 1 FROM fac_clean_round r WHERE r.area_id = a.id AND r.round_on BETWEEN ${from}::date AND ${to}::date))`];
  const scope = unitsOf(Prisma.sql`a.unit_id`, unitIds);
  if (scope) parts.push(scope);
  if (unitId) parts.push(Prisma.sql`a.unit_id = ${unitId}::uuid`);
  return db.$queryRaw`SELECT ${AREA} ${AREA_FROM} ${where(parts)} ORDER BY u.name, lower(a.name), a.id`;
}

// ---- Menu counts and the form pickers
export async function lateCount(db, { unitIds, now }) {
  const parts = [Prisma.sql`r.state = 'DUE' AND ${now}::timestamptz > r.due_at + make_interval(mins => r.window_minutes)`];
  const scope = unitsOf(Prisma.sql`a.unit_id`, unitIds);
  if (scope) parts.push(scope);
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM fac_clean_round r JOIN fac_clean_area a ON a.id = r.area_id ${where(parts)}`;
  return row.n;
}
/** Done rounds of the last 7 days (the Last 7 days range of the inspection queue) waiting for an inspection, not counting the ones the caller did themselves. */
export async function toInspectCount(db, { staffId }) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM fac_clean_round WHERE state = 'DONE' AND round_on >= hospital_today() - 6 AND (${staffId}::uuid IS NULL OR done_by_id IS DISTINCT FROM ${staffId}::uuid)`;
  return row.n;
}
export const lookupUnits = (db, unitIds) =>
  db.$queryRaw`SELECT u.id::text AS id, u.name FROM unit u ${where([Prisma.sql`u.active`, ...(unitIds === null ? [] : [Prisma.sql`u.id = ANY(${unitIds}::uuid[])`])])} ORDER BY u.name, u.id`;
export const lookupAreas = (db, unitIds) =>
  db.$queryRaw`SELECT ${AREA} ${AREA_FROM} ${where([Prisma.sql`a.active`, ...(unitIds === null ? [] : [Prisma.sql`a.unit_id = ANY(${unitIds}::uuid[])`])])} ORDER BY u.name, lower(a.name), a.id`;

// ---- The job: the day's rounds and the missed ones
/**
 * Makes the rounds of `date` from the active slots of active areas that run on its weekday and have started (the rows are locked FOR SHARE so a slot or area made inactive meanwhile waits
 * for the commit and the guard never sees a half-changed one); a round that exists is left (unique slot and day). Returns the number made.
 */
export async function makeRounds(tx, date) {
  const made = await tx.$queryRaw`
    WITH due AS (
      SELECT s.id AS slot_id, s.area_id, s.kind, s.window_minutes, s.time_of_day
        FROM fac_clean_slot s JOIN fac_clean_area a ON a.id = s.area_id
       WHERE s.active AND a.active AND s.starts_on <= ${date}::date AND (s.weekday_mask & (1 << (extract(isodow FROM ${date}::date)::int - 1))) <> 0
       ORDER BY s.id
         FOR SHARE OF s, a)
    INSERT INTO fac_clean_round (slot_id, area_id, kind, round_on, due_at, window_minutes)
    SELECT slot_id, area_id, kind::text::fac_clean_round_kind, ${date}::date, (${date}::date::timestamp + time_of_day::time) AT TIME ZONE 'Asia/Kolkata', window_minutes FROM due
    ON CONFLICT (slot_id, round_on) DO NOTHING RETURNING id`;
  return made.length;
}
/** Marks every DUE round of a day before `date` whose window has also ended MISSED (a window may run past midnight; shared roundShouldBeMissed), skipping a round a person holds at this moment (the next run takes it). Returns the number marked. */
export async function markMissed(tx, date) {
  const rows = await tx.$queryRaw`
    WITH c AS (SELECT id FROM fac_clean_round WHERE state = 'DUE' AND round_on < ${date}::date AND now() > due_at + make_interval(mins => window_minutes) ORDER BY id FOR UPDATE SKIP LOCKED)
    UPDATE fac_clean_round r SET state = 'MISSED', missed_at = now() FROM c WHERE r.id = c.id RETURNING r.id`;
  return rows.length;
}
