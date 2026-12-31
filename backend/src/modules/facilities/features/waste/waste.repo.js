// Biomedical waste (spec E3). Dates come back as YYYY-MM-DD text, instants as Dates. The SQL here that mirrors a shared rule:
//   Over 48 hours   waiting AND now - recorded_at MORE than 48 hours   = shared wasteIsOver48Hours (recorded_at < now - interval '48 hours')
//   weight difference  |operator - ours| * 100 > 5 * ours (integer maths) = shared weightDifference
//   the handover's lines = sum of bags and grams of the entries taken per category = shared handoverLines (and the deferred trigger of the migration)
import { Prisma } from "@prisma/client";

const where = (parts) => (parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}` : Prisma.empty);
export const unitPart = (col, unitIds) => (unitIds === null ? null : Prisma.sql`${col} = ANY(${unitIds}::uuid[])`);
const WAITING = Prisma.sql`e.voided_at IS NULL AND e.handover_id IS NULL`;

// ---- Units
export async function unitIsActive(db, unitId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM unit WHERE id = ${unitId}::uuid AND active) AS yes`;
  return row.yes;
}
export const activeUnits = (db, unitIds) =>
  db.$queryRaw`SELECT id::text AS id, name FROM unit WHERE active ${unitIds === null ? Prisma.empty : Prisma.sql`AND id = ANY(${unitIds}::uuid[])`} ORDER BY name, id LIMIT 500`;
export async function hospitalToday(db) {
  const [row] = await db.$queryRaw`SELECT public.hospital_today()::text AS today`;
  return row.today;
}

// ---- Entries
const ENTRY = Prisma.sql`
  e.id::text AS id, e.unit_id::text AS "unitId", u.name AS "unitName", e.entry_date::text AS date, e.category::text AS category, e.bags, e.grams,
  e.recorded_at AS "recordedAt", e.recorded_at::text AS "recordedAtKey", e.recorded_by_id::text AS "recordedById", rs.full_name AS "recordedByName", rs.employee_no AS "recordedByNo",
  e.voided_at AS "voidedAt", e.voided_by_id::text AS "voidedById", vs.full_name AS "voidedByName", vs.employee_no AS "voidedByNo", e.void_reason AS "voidReason",
  e.replaces_id::text AS "replacesId", (SELECT x.id::text FROM fac_waste_entry x WHERE x.replaces_id = e.id) AS "replacedById",
  e.handover_id::text AS "handoverId", h.number AS "handoverNumber"`;
const ENTRY_FROM = Prisma.sql`FROM fac_waste_entry e JOIN unit u ON u.id = e.unit_id JOIN staff rs ON rs.id = e.recorded_by_id LEFT JOIN staff vs ON vs.id = e.voided_by_id LEFT JOIN fac_waste_handover h ON h.id = e.handover_id`;
export async function entryById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${ENTRY} ${ENTRY_FROM} WHERE e.id = ${id}::uuid`;
  return row ?? null;
}
/** The entry locked FOR UPDATE (a correction and a handover queue behind each other), read after the wait. */
export async function lockEntry(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${ENTRY} ${ENTRY_FROM} WHERE e.id = ${id}::uuid FOR UPDATE OF e`;
  return row ?? null;
}
export async function insertEntry(tx, { unitId, date, category, bags, grams, recordedById, replacesId = null, recordedAt = null }) {
  // A corrected entry keeps the recorded time of the bags it corrects (the 48-hour storage clock does not restart); a new entry is recorded now.
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_waste_entry (unit_id, entry_date, category, bags, grams, recorded_by_id, replaces_id, recorded_at)
    VALUES (${unitId}::uuid, ${date}::date, ${category}::fac_waste_category, ${bags}::int, ${grams}::int, ${recordedById}::uuid, ${replacesId}::uuid, coalesce(${recordedAt}::timestamptz, now())) RETURNING id::text AS id`;
  return row.id;
}
export const voidEntry = (tx, { id, staffId, reason }) =>
  tx.$executeRaw`UPDATE fac_waste_entry SET voided_at = now(), voided_by_id = ${staffId}::uuid, void_reason = ${reason} WHERE id = ${id}::uuid AND voided_at IS NULL AND handover_id IS NULL`;

export function searchParts({ unitIds, unitId, category, status, over48Only, from, to, now }) {
  const parts = [];
  const scope = unitPart(Prisma.sql`e.unit_id`, unitIds);
  if (scope) parts.push(scope);
  if (unitId) parts.push(Prisma.sql`e.unit_id = ${unitId}::uuid`);
  if (category) parts.push(Prisma.sql`e.category = ${category}::fac_waste_category`);
  if (status === "WAITING" || over48Only) parts.push(WAITING);
  else if (status === "HANDED_OVER") parts.push(Prisma.sql`e.handover_id IS NOT NULL`);
  else if (status === "VOIDED") parts.push(Prisma.sql`e.voided_at IS NOT NULL`);
  if (over48Only) parts.push(Prisma.sql`e.recorded_at < ${now}::timestamptz - interval '48 hours'`);
  if (from) parts.push(Prisma.sql`e.entry_date BETWEEN ${from}::date AND ${to}::date`);
  return parts;
}
export function listEntries(db, { parts, cursor, limit }) {
  const all = cursor ? [...parts, Prisma.sql`(e.recorded_at, e.id) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`] : parts;
  return db.$queryRaw`SELECT ${ENTRY} ${ENTRY_FROM} ${where(all)} ORDER BY e.recorded_at DESC, e.id DESC LIMIT ${limit}::int`;
}
export const waitingRows = (db, { unitIds }) =>
  db.$queryRaw`
    SELECT e.unit_id::text AS "unitId", u.name AS "unitName", e.category::text AS category, sum(e.bags)::int AS bags, sum(e.grams)::int AS grams, count(*)::int AS entries, min(e.recorded_at) AS "oldestAt"
      FROM fac_waste_entry e JOIN unit u ON u.id = e.unit_id
     ${where([WAITING, ...[unitPart(Prisma.sql`e.unit_id`, unitIds)].filter(Boolean)])}
     GROUP BY e.unit_id, u.name, e.category ORDER BY u.name, e.unit_id, e.category`;
export async function counts(db, { unitIds, now }) {
  const parts = [WAITING, ...[unitPart(Prisma.sql`e.unit_id`, unitIds)].filter(Boolean)];
  const [row] = await db.$queryRaw`
    SELECT count(*)::int AS waiting, count(*) FILTER (WHERE e.recorded_at < ${now}::timestamptz - interval '48 hours')::int AS over48 FROM fac_waste_entry e ${where(parts)}`;
  return row;
}

// ---- Operators
const OPERATOR = Prisma.sql`o.id::text AS id, o.name, o.authorisation_no AS "authorisationNo", o.authorised_until::text AS "authorisedUntil", o.phone, o.active, o.version`;
export const operatorsList = (db, { includeInactive }) =>
  db.$queryRaw`SELECT ${OPERATOR} FROM fac_waste_operator o ${includeInactive ? Prisma.empty : Prisma.sql`WHERE o.active`} ORDER BY o.active DESC, lower(o.name), o.id LIMIT 500`;
export async function operatorById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${OPERATOR} FROM fac_waste_operator o WHERE o.id = ${id}::uuid`;
  return row ?? null;
}
/** Locked FOR UPDATE (an edit) or FOR SHARE (a handover: handovers do not wait for each other here, an edit waits for them). */
export async function lockOperator(tx, id, mode) {
  const lock = mode === "SHARE" ? Prisma.sql`FOR SHARE OF o` : Prisma.sql`FOR UPDATE OF o`;
  const [row] = await tx.$queryRaw`SELECT ${OPERATOR} FROM fac_waste_operator o WHERE o.id = ${id}::uuid ${lock}`;
  return row ?? null;
}
export async function insertOperator(tx, { name, authorisationNo, authorisedUntil, phone }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_waste_operator (name, authorisation_no, authorised_until, phone) VALUES (${name}, ${authorisationNo}, ${authorisedUntil}::date, ${phone}) RETURNING id::text AS id`;
  return row.id;
}
export const updateOperator = (tx, { id, version, name, authorisationNo, authorisedUntil, phone, active }) =>
  tx.$executeRaw`
    UPDATE fac_waste_operator SET name = ${name}, authorisation_no = ${authorisationNo}, authorised_until = ${authorisedUntil}::date, phone = ${phone}, active = ${active}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int`;

// ---- Handovers
/** The waiting entries recorded up to the start of this transaction, locked FOR UPDATE in id order (every handover takes them in the same order, so two at once queue and the second finds them taken). */
export const lockWaitingEntries = (tx) =>
  tx.$queryRaw`
    SELECT e.id::text AS id, e.unit_id::text AS "unitId", u.name AS "unitName", e.entry_date::text AS date, e.category::text AS category, e.bags, e.grams
      FROM fac_waste_entry e JOIN unit u ON u.id = e.unit_id
     WHERE e.voided_at IS NULL AND e.handover_id IS NULL AND e.recorded_at <= now()
     ORDER BY e.id FOR UPDATE OF e`;
export async function insertHandover(tx, { number, operatorId, staffId, vehicleNo, collectorName, manifestNo }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_waste_handover (number, operator_id, handover_date, handed_over_by_id, vehicle_no, collector_name, manifest_no)
    VALUES (${number}, ${operatorId}::uuid, public.hospital_today(), ${staffId}::uuid, ${vehicleNo}, ${collectorName}, ${manifestNo}) RETURNING id::text AS id`;
  return row.id;
}
export const insertLine = (tx, { handoverId, category, bags, grams }) =>
  tx.$executeRaw`INSERT INTO fac_waste_handover_line (handover_id, category, bags, grams) VALUES (${handoverId}::uuid, ${category}::fac_waste_category, ${bags}::int, ${grams}::int)`;
export const insertLeftOut = (tx, { handoverId, entryId, reason }) =>
  tx.$executeRaw`INSERT INTO fac_waste_left_out (handover_id, entry_id, reason) VALUES (${handoverId}::uuid, ${entryId}::uuid, ${reason})`;
export const takeEntries = (tx, { handoverId, ids }) =>
  tx.$executeRaw`UPDATE fac_waste_entry SET handover_id = ${handoverId}::uuid WHERE id = ANY(${ids}::uuid[]) AND handover_id IS NULL AND voided_at IS NULL`;

const HANDOVER = Prisma.sql`
  h.id::text AS id, h.number, h.handed_over_at AS "handedOverAt", h.handed_over_at::text AS "handedOverAtKey", h.handover_date::text AS "handoverDate",
  h.operator_id::text AS "operatorId", o.name AS "operatorName", o.authorisation_no AS "operatorAuthorisationNo", h.vehicle_no AS "vehicleNo", h.collector_name AS "collectorName", h.manifest_no AS "manifestNo",
  h.handed_over_by_id::text AS "byId", bs.full_name AS "byName", bs.employee_no AS "byNo", h.operator_grams AS "operatorGrams",
  (SELECT count(*)::int FROM fac_waste_entry x WHERE x.handover_id = h.id) AS "entryCount"`;
const HANDOVER_FROM = Prisma.sql`FROM fac_waste_handover h JOIN fac_waste_operator o ON o.id = h.operator_id JOIN staff bs ON bs.id = h.handed_over_by_id`;
export async function handoverById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${HANDOVER} ${HANDOVER_FROM} WHERE h.id = ${id}::uuid`;
  return row ?? null;
}
export async function lockHandover(tx, id) {
  const [row] = await tx.$queryRaw`SELECT h.id::text AS id, h.operator_grams AS "operatorGrams" FROM fac_waste_handover h WHERE h.id = ${id}::uuid FOR UPDATE OF h`;
  return row ?? null;
}
export const setOperatorGrams = (tx, { id, grams }) =>
  tx.$executeRaw`UPDATE fac_waste_handover SET operator_grams = ${grams}::int WHERE id = ${id}::uuid AND operator_grams IS NULL`;
export function searchHandovers(db, { from, to, operatorId, differenceOnly, cursor, limit }) {
  const parts = [];
  if (from) parts.push(Prisma.sql`h.handover_date BETWEEN ${from}::date AND ${to}::date`);
  if (operatorId) parts.push(Prisma.sql`h.operator_id = ${operatorId}::uuid`);
  if (differenceOnly) {
    parts.push(Prisma.sql`h.operator_grams IS NOT NULL AND abs(h.operator_grams - (SELECT sum(l.grams) FROM fac_waste_handover_line l WHERE l.handover_id = h.id)) * 100 > 5 * (SELECT sum(l.grams) FROM fac_waste_handover_line l WHERE l.handover_id = h.id)`);
  }
  if (cursor) parts.push(Prisma.sql`(h.handed_over_at, h.id) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`);
  return db.$queryRaw`SELECT ${HANDOVER} ${HANDOVER_FROM} ${where(parts)} ORDER BY h.handed_over_at DESC, h.id DESC LIMIT ${limit}::int`;
}
export const linesOf = (db, handoverIds) =>
  handoverIds.length === 0
    ? Promise.resolve([])
    : db.$queryRaw`SELECT handover_id::text AS "handoverId", category::text AS category, bags, grams FROM fac_waste_handover_line WHERE handover_id = ANY(${handoverIds}::uuid[])`;
export const entriesOfHandover = (db, handoverId) =>
  db.$queryRaw`
    SELECT e.id::text AS id, e.unit_id::text AS "unitId", u.name AS "unitName", e.entry_date::text AS date, e.category::text AS category, e.bags, e.grams
      FROM fac_waste_entry e JOIN unit u ON u.id = e.unit_id WHERE e.handover_id = ${handoverId}::uuid ORDER BY u.name, e.entry_date, e.category, e.id`;

// ---- Reports (voided entries are left out: they are replaced by their corrections)
export const dailyRows = (db, { unitIds, unitId, from, to }) => {
  const parts = [Prisma.sql`e.voided_at IS NULL`, Prisma.sql`e.entry_date BETWEEN ${from}::date AND ${to}::date`];
  const scope = unitPart(Prisma.sql`e.unit_id`, unitIds);
  if (scope) parts.push(scope);
  if (unitId) parts.push(Prisma.sql`e.unit_id = ${unitId}::uuid`);
  return db.$queryRaw`
    SELECT e.entry_date::text AS date, e.unit_id::text AS "unitId", u.name AS "unitName", e.category::text AS category, sum(e.bags)::text AS bags, sum(e.grams)::text AS grams
      FROM fac_waste_entry e JOIN unit u ON u.id = e.unit_id ${where(parts)}
     GROUP BY e.entry_date, e.unit_id, u.name, e.category ORDER BY e.entry_date, u.name, e.unit_id, e.category`;
};
export const monthlyRows = (db, { unitIds, unitId, year }) => {
  const parts = [Prisma.sql`e.voided_at IS NULL`, Prisma.sql`e.entry_date BETWEEN make_date(${year}::int, 1, 1) AND make_date(${year}::int, 12, 31)`];
  const scope = unitPart(Prisma.sql`e.unit_id`, unitIds);
  if (scope) parts.push(scope);
  if (unitId) parts.push(Prisma.sql`e.unit_id = ${unitId}::uuid`);
  return db.$queryRaw`
    SELECT to_char(e.entry_date, 'YYYY-MM') AS month, e.category::text AS category, sum(e.bags)::text AS bags, sum(e.grams)::text AS grams
      FROM fac_waste_entry e ${where(parts)} GROUP BY to_char(e.entry_date, 'YYYY-MM'), e.category ORDER BY 1, e.category`;
};
