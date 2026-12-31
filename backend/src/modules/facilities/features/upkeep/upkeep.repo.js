// Preventive maintenance, calibration and the due lists (spec E4). Dates come back as YYYY-MM-DD text, instants as Dates. The due dates here mirror shared nextPmDueOn / calibrationDueOn /
// dueState (the SQL `date + make_interval(months => n)` clamps to the month's end exactly like shared addMonths; upkeep.test.js proves both agree over a leap year and at the month ends):
//   PM due   = the latest PM's done on (else commissioned on) + PM every;
//   cal due  = the valid-until of the latest calibration, which for a FAIL is its own date (due at once: FC-M4); else commissioned on + calibration every;
//   overdue  = due before today; due soon = from today up to 14 days ahead (FLAG_SOON_DAYS).
import { Prisma } from "@prisma/client";
import { CONTRACT_ENDED_LOOKBACK_DAYS, CONTRACT_ENDING_DAYS, FLAG_SOON_DAYS } from "@his/shared/facilities-rules";


// ---- The dates, as SQL on the asset alias `a`
const LAST_PM = Prisma.sql`(SELECT max(p.done_on) FROM fac_pm_record p WHERE p.asset_id = a.id)`;
const LAST_PASS_DONE = Prisma.sql`(SELECT max(c.done_on) FROM fac_calibration c WHERE c.asset_id = a.id AND c.result = 'PASS')`;
const LATEST_CAL = (col) => Prisma.sql`(SELECT ${col} FROM fac_calibration c WHERE c.asset_id = a.id ORDER BY c.done_on DESC, c.created_at DESC, c.id DESC LIMIT 1)`;
const LATEST_VALID_UNTIL = LATEST_CAL(Prisma.sql`c.valid_until`);
// Mirrors calibrationDueFrom in shared/src/facilities-rules.js: a FAIL is due from its own done-on date.
const CAL_DUE_FROM = LATEST_CAL(Prisma.sql`CASE WHEN c.result = 'FAIL' THEN c.done_on ELSE c.valid_until END`);
export const PM_DUE_SQL = Prisma.sql`(CASE WHEN a.pm_every_months IS NULL THEN NULL
  ELSE (coalesce(${LAST_PM}, a.commissioned_on) + make_interval(months => a.pm_every_months))::date END)`;
export const CAL_DUE_SQL = Prisma.sql`(CASE WHEN a.calibration_every_months IS NULL THEN NULL
  ELSE coalesce(${CAL_DUE_FROM}, (a.commissioned_on + make_interval(months => a.calibration_every_months))::date) END)`;

const overdue = (due, today) => Prisma.sql`(a.status <> 'RETIRED' AND ${due} IS NOT NULL AND ${due} < ${today}::date)`;
const soon = (due, today) => Prisma.sql`(a.status <> 'RETIRED' AND ${due} IS NOT NULL AND ${due} >= ${today}::date AND ${due} <= ${today}::date + ${FLAG_SOON_DAYS}::int)`;
/** The condition of a PM or calibration flag on the asset alias `a` (the asset list's filter, registered in asset-hooks); null for another flag. */
export function dueFlagSql(flag, today) {
  if (flag === "PM_OVERDUE") return overdue(PM_DUE_SQL, today);
  if (flag === "PM_DUE_SOON") return soon(PM_DUE_SQL, today);
  if (flag === "CALIBRATION_OVERDUE") return overdue(CAL_DUE_SQL, today);
  if (flag === "CALIBRATION_DUE_SOON") return soon(CAL_DUE_SQL, today);
  return null;
}

/** The dates the next PM and calibration are counted from: Map(assetId -> { lastPmOn, latestValidUntil, calibrationDueFrom }). */
export async function upkeepDates(db, assetIds) {
  if (assetIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT a.id::text AS id, ${LAST_PM}::text AS "lastPmOn", ${LATEST_VALID_UNTIL}::text AS "latestValidUntil", ${CAL_DUE_FROM}::text AS "calibrationDueFrom" FROM fac_asset a WHERE a.id = ANY(${assetIds}::uuid[])`;
  return new Map(rows.map((r) => [r.id, { lastPmOn: r.lastPmOn, latestValidUntil: r.latestValidUntil, calibrationDueFrom: r.calibrationDueFrom }]));
}

// ---- PM and calibration records
const PM = Prisma.sql`
  p.id::text AS id, p.done_on::text AS "doneOn", p.done_by_kind::text AS "doneByKind", coalesce(s.full_name, p.vendor_name) AS "doneBy", p.notes, p.result::text AS result, p.created_at AS "recordedAt"`;
export const pmOfAsset = (db, assetId, limit) =>
  db.$queryRaw`SELECT ${PM} FROM fac_pm_record p LEFT JOIN staff s ON s.id = p.done_by_staff_id WHERE p.asset_id = ${assetId}::uuid ORDER BY p.done_on DESC, p.created_at DESC, p.id LIMIT ${limit}::int`;
export async function pmById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${PM} FROM fac_pm_record p LEFT JOIN staff s ON s.id = p.done_by_staff_id WHERE p.id = ${id}::uuid`;
  return row ?? null;
}
export async function insertPm(tx, { assetId, doneOn, doneByKind, doneByStaffId, vendorName, notes, result }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_pm_record (asset_id, done_on, done_by_kind, done_by_staff_id, vendor_name, notes, result)
    VALUES (${assetId}::uuid, ${doneOn}::date, ${doneByKind}::fac_done_by_kind, ${doneByStaffId}::uuid, ${vendorName}, ${notes}, ${result}::fac_pm_result) RETURNING id::text AS id`;
  return row.id;
}

const CAL = Prisma.sql`c.id::text AS id, c.done_on::text AS "doneOn", c.agency, c.certificate_no AS "certificateNo", c.result::text AS result, c.valid_until::text AS "validUntil", c.created_at AS "recordedAt"`;
export const calibrationsOfAsset = (db, assetId, limit) =>
  db.$queryRaw`SELECT ${CAL} FROM fac_calibration c WHERE c.asset_id = ${assetId}::uuid ORDER BY c.done_on DESC, c.created_at DESC, c.id LIMIT ${limit}::int`;
export async function calibrationById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${CAL} FROM fac_calibration c WHERE c.id = ${id}::uuid`;
  return row ?? null;
}
export async function insertCalibration(tx, { assetId, doneOn, agency, certificateNo, result, validUntil }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_calibration (asset_id, done_on, agency, certificate_no, result, valid_until)
    VALUES (${assetId}::uuid, ${doneOn}::date, ${agency}, ${certificateNo}, ${result}::fac_calibration_result, ${validUntil}::date) RETURNING id::text AS id`;
  return row.id;
}

/** An active (ACTIVE or NOTICE) staff member, or null: the person who did the work. */
export async function activeStaff(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM staff WHERE id = ${id}::uuid AND status IN ('ACTIVE', 'NOTICE')`;
  return row ?? null;
}

// ---- The due list: one row per asset and kind
const where = (parts) => (parts.length ? Prisma.sql`AND ${Prisma.join(parts, " AND ")}` : Prisma.empty);
const DUE_CTE = Prisma.sql`
  d AS (
    SELECT a.id, 'PM'::text AS dk, ${PM_DUE_SQL} AS due_on, ${LAST_PM} AS last_done, a.pm_every_months AS every
      FROM fac_asset a WHERE a.status <> 'RETIRED' AND a.pm_every_months IS NOT NULL
    UNION ALL
    SELECT a.id, 'CALIBRATION'::text, ${CAL_DUE_SQL}, ${LAST_PASS_DONE}, a.calibration_every_months
      FROM fac_asset a WHERE a.status <> 'RETIRED' AND a.calibration_every_months IS NOT NULL
  )`;
const dueFilter = ({ flag, today }) => {
  if (flag === "PM_OVERDUE") return Prisma.sql`d.dk = 'PM' AND d.due_on < ${today}::date`;
  if (flag === "PM_DUE_SOON") return Prisma.sql`d.dk = 'PM' AND d.due_on >= ${today}::date AND d.due_on <= ${today}::date + ${FLAG_SOON_DAYS}::int`;
  if (flag === "CALIBRATION_OVERDUE") return Prisma.sql`d.dk = 'CALIBRATION' AND d.due_on < ${today}::date`;
  if (flag === "CALIBRATION_DUE_SOON") return Prisma.sql`d.dk = 'CALIBRATION' AND d.due_on >= ${today}::date AND d.due_on <= ${today}::date + ${FLAG_SOON_DAYS}::int`;
  return Prisma.sql`d.due_on <= ${today}::date + ${FLAG_SOON_DAYS}::int`;
};
const assetFilters = ({ kind, unitId, category, readsAll }) => [
  ...(kind ? [Prisma.sql`a.kind = ${kind}::fac_asset_kind`] : []),
  ...(unitId ? [Prisma.sql`a.unit_id = ${unitId}::uuid`] : []),
  ...(category ? [Prisma.sql`a.category = ${category}`] : []),
  ...(readsAll ? [] : [Prisma.sql`EXISTS (SELECT 1 FROM rad_machine m WHERE m.asset_id = a.id)`]),
];

/** One page (limit rows) of due rows, earliest due first (overdue ones are the earliest), after the cursor { d: due date, c: asset code, k: kind }: [{ assetId, dueKind, dueOn, lastDoneOn, everyMonths }]. */
export function dueRows(db, { flag, today, kind, unitId, category, readsAll, cursor, limit }) {
  const after = cursor ? Prisma.sql`AND (d.due_on, a.code COLLATE "C", d.dk) > (${cursor.d}::date, ${cursor.c}::text COLLATE "C", ${cursor.k}::text)` : Prisma.empty;
  return db.$queryRaw`
    WITH ${DUE_CTE}
    SELECT a.id::text AS "assetId", a.code AS code, d.dk AS "dueKind", d.due_on::text AS "dueOn", d.last_done::text AS "lastDoneOn", d.every AS "everyMonths"
      FROM d JOIN fac_asset a ON a.id = d.id
     WHERE ${dueFilter({ flag, today })} ${where(assetFilters({ kind, unitId, category, readsAll }))} ${after}
     ORDER BY d.due_on, a.code COLLATE "C", d.dk
     LIMIT ${limit}::int`;
}

/** The numbers the menu shows: { pmDue, calibrationDue } (overdue or due within 14 days) and the open breakdowns, for the assets the caller reads. */
export async function upkeepCounts(db, { today, readsAll }) {
  const reach = readsAll ? Prisma.empty : Prisma.sql`AND EXISTS (SELECT 1 FROM rad_machine m WHERE m.asset_id = a.id)`;
  const [row] = await db.$queryRaw`
    WITH ${DUE_CTE}
    SELECT count(*) FILTER (WHERE d.dk = 'PM')::int AS "pmDue", count(*) FILTER (WHERE d.dk = 'CALIBRATION')::int AS "calibrationDue"
      FROM d JOIN fac_asset a ON a.id = d.id
     WHERE d.due_on <= ${today}::date + ${FLAG_SOON_DAYS}::int ${reach}`;
  const [open] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM fac_breakdown b JOIN fac_asset a ON a.id = b.asset_id WHERE b.repaired_at IS NULL ${reach}`;
  return { pmDue: row.pmDue, calibrationDue: row.calibrationDue, openBreakdowns: open.n };
}

// ---- Contracts ending: the contracts ending from 30 days ago up to 60 days ahead (shared contractListed), of assets not retired, that no later contract of the same asset has taken over
const ENDING = Prisma.sql`
  FROM fac_asset_contract c JOIN fac_asset a ON a.id = c.asset_id JOIN unit u ON u.id = a.unit_id LEFT JOIN vendor v ON v.id = c.vendor_id
 WHERE a.status <> 'RETIRED'
   AND NOT EXISTS (SELECT 1 FROM fac_asset_contract n WHERE n.asset_id = c.asset_id AND n.ends_on > c.ends_on)`;
const endingRange = (today, includeEnded) =>
  includeEnded
    ? Prisma.sql`c.ends_on >= ${today}::date - ${CONTRACT_ENDED_LOOKBACK_DAYS}::int AND c.ends_on <= ${today}::date + ${CONTRACT_ENDING_DAYS}::int`
    : Prisma.sql`c.ends_on >= ${today}::date AND c.ends_on <= ${today}::date + ${CONTRACT_ENDING_DAYS}::int`;

export function endingRows(db, { today, includeEnded, kind, unitId, readsAll, cursor, limit }) {
  const parts = assetFilters({ kind, unitId, readsAll });
  const after = cursor ? Prisma.sql`AND (c.ends_on, a.code COLLATE "C", c.id) > (${cursor.d}::date, ${cursor.c}::text COLLATE "C", ${cursor.i}::uuid)` : Prisma.empty;
  return db.$queryRaw`
    SELECT c.id::text AS id, c.asset_id::text AS "assetId", c.kind::text AS kind, c.vendor_id::text AS "vendorId", coalesce(v.name, c.vendor_name) AS "vendorName", c.contract_number AS "contractNumber",
           c.starts_on::text AS "startsOn", c.ends_on::text AS "endsOn", c.notes, c.version,
           a.code AS "assetCode", a.name AS "assetName", a.kind::text AS "assetKind", a.category AS "assetCategory", a.status::text AS "assetStatus", a.unit_id::text AS "unitId", u.name AS "unitName"
      ${ENDING} AND ${endingRange(today, includeEnded)} ${where(parts)} ${after}
     ORDER BY c.ends_on, a.code COLLATE "C", c.id
     LIMIT ${limit}::int`;
}
export async function endingCount(db, { today, readsAll }) {
  const parts = assetFilters({ readsAll });
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n ${ENDING} AND ${endingRange(today, false)} ${where(parts)}`;
  return row.n;
}
