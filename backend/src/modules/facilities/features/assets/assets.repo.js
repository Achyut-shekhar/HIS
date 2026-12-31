// The asset register's SQL. Dates come back as YYYY-MM-DD text, instants as Dates. Locks: the asset row FOR UPDATE is taken first by every writer (then a contract row, then radiology's
// machine row); the counter is taken last by the creator.
import { Prisma } from "@prisma/client";
import { CONTRACT_ENDING_DAYS } from "@his/shared/facilities-rules";
const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

const ASSET = Prisma.sql`
  a.id::text AS id, a.code, a.kind::text AS kind, a.name, a.category, a.make, a.model, a.serial_number AS "serialNumber", a.unit_id::text AS "unitId", u.name AS "unitName", a.place,
  a.criticality::text AS criticality, a.commissioned_on::text AS "commissionedOn", a.pm_every_months AS "pmEveryMonths", a.calibration_every_months AS "calibrationEveryMonths",
  a.status::text AS status, a.retired_on::text AS "retiredOn", a.retired_reason AS "retiredReason", a.version`;
const FROM = Prisma.sql`FROM fac_asset a JOIN unit u ON u.id = a.unit_id`;

export async function assetById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${ASSET} ${FROM} WHERE a.id = ${id}::uuid`;
  return row ?? null;
}

/** The asset locked FOR UPDATE (writers of one asset serialise on it), or null. */
export async function lockAsset(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${ASSET} ${FROM} WHERE a.id = ${id}::uuid FOR UPDATE OF a`;
  return row ?? null;
}

/** Whether an asset is a radiology machine (the radiology desk reads only those). */
export async function isRadiologyMachine(db, assetId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM rad_machine m WHERE m.asset_id = ${assetId}::uuid) AS yes`;
  return row.yes;
}

export async function unitIsActive(db, unitId) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM unit WHERE id = ${unitId}::uuid AND active) AS yes`;
  return row.yes;
}

export async function insertAsset(tx, a) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_asset (code, kind, name, category, make, model, serial_number, unit_id, place, criticality, commissioned_on, pm_every_months, calibration_every_months)
    VALUES (${a.code}, ${a.kind}::fac_asset_kind, ${a.name}, ${a.category}, ${a.make}, ${a.model}, ${a.serialNumber}, ${a.unitId}::uuid, ${a.place}, ${a.criticality}::fac_criticality,
            ${a.commissionedOn}::date, ${a.pmEveryMonths}::int, ${a.calibrationEveryMonths}::int)
    RETURNING id::text AS id`;
  return row.id;
}

/** Writes every editable column of the locked asset (the service merges first); the rows changed. */
export function updateAsset(tx, a) {
  return tx.$executeRaw`
    UPDATE fac_asset SET name = ${a.name}, category = ${a.category}, make = ${a.make}, model = ${a.model}, serial_number = ${a.serialNumber}, unit_id = ${a.unitId}::uuid, place = ${a.place},
           criticality = ${a.criticality}::fac_criticality, commissioned_on = ${a.commissionedOn}::date, pm_every_months = ${a.pmEveryMonths}::int,
           calibration_every_months = ${a.calibrationEveryMonths}::int, version = version + 1
     WHERE id = ${a.id}::uuid AND version = ${a.version}::int`;
}

export function insertMove(tx, { assetId, fromUnitId, toUnitId, fromPlace, toPlace, reason }) {
  return tx.$executeRaw`
    INSERT INTO fac_asset_move (asset_id, from_unit_id, to_unit_id, from_place, to_place, reason)
    VALUES (${assetId}::uuid, ${fromUnitId}::uuid, ${toUnitId}::uuid, ${fromPlace}, ${toPlace}, ${reason})`;
}

export function retireAsset(tx, { id, version, reason }) {
  return tx.$executeRaw`
    UPDATE fac_asset SET status = 'RETIRED', retired_on = hospital_today(), retired_reason = ${reason}, version = version + 1
     WHERE id = ${id}::uuid AND version = ${version}::int AND status = 'IN_SERVICE'`;
}

/** The open breakdown of an asset (its id) or null. The breakdown table belongs to the breakdowns part of this slice. */
export async function openBreakdownId(db, assetId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM fac_breakdown WHERE asset_id = ${assetId}::uuid AND repaired_at IS NULL`;
  return row?.id ?? null;
}

/** The start of the open breakdown of an asset (a Date) or null: a machine linked to an asset that is out of service takes it as its out_of_service_since. */
export async function openBreakdownStart(db, assetId) {
  const [row] = await db.$queryRaw`SELECT started_at AS "startedAt" FROM fac_breakdown WHERE asset_id = ${assetId}::uuid AND repaired_at IS NULL`;
  return row?.startedAt ?? null;
}

/** The assets with these ids, in the shape of the list (see ASSET). */
export function assetsByIds(db, ids) {
  return db.$queryRaw`SELECT ${ASSET} ${FROM} WHERE a.id = ANY(${ids}::uuid[]) ORDER BY a.code COLLATE "C"`;
}

// ---- Contracts
const CONTRACT = Prisma.sql`
  c.id::text AS id, c.asset_id::text AS "assetId", c.kind::text AS kind, c.vendor_id::text AS "vendorId", coalesce(v.name, c.vendor_name) AS "vendorName", c.vendor_name AS "vendorNameRaw", c.contract_number AS "contractNumber",
  c.starts_on::text AS "startsOn", c.ends_on::text AS "endsOn", c.notes, c.version`;
const CONTRACT_FROM = Prisma.sql`FROM fac_asset_contract c LEFT JOIN vendor v ON v.id = c.vendor_id`;

export function contractsOfAssets(db, assetIds) {
  return db.$queryRaw`SELECT ${CONTRACT} ${CONTRACT_FROM} WHERE c.asset_id = ANY(${assetIds}::uuid[]) ORDER BY c.ends_on DESC, c.starts_on DESC, c.id`;
}
export async function contractById(db, id) {
  const [row] = await db.$queryRaw`SELECT ${CONTRACT} ${CONTRACT_FROM} WHERE c.id = ${id}::uuid`;
  return row ?? null;
}
export async function lockContract(tx, id) {
  const [row] = await tx.$queryRaw`SELECT ${CONTRACT} ${CONTRACT_FROM} WHERE c.id = ${id}::uuid FOR UPDATE OF c`;
  return row ?? null;
}
export async function vendorExists(db, id) {
  const [row] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM vendor WHERE id = ${id}::uuid) AS yes`;
  return row.yes;
}
export async function insertContract(tx, c) {
  const [row] = await tx.$queryRaw`
    INSERT INTO fac_asset_contract (asset_id, kind, vendor_id, vendor_name, contract_number, starts_on, ends_on, notes)
    VALUES (${c.assetId}::uuid, ${c.kind}::fac_contract_kind, ${c.vendorId}::uuid, ${c.vendorName}, ${c.contractNumber}, ${c.startsOn}::date, ${c.endsOn}::date, ${c.notes})
    RETURNING id::text AS id`;
  return row.id;
}
export function updateContract(tx, c) {
  return tx.$executeRaw`
    UPDATE fac_asset_contract SET kind = ${c.kind}::fac_contract_kind, vendor_id = ${c.vendorId}::uuid, vendor_name = ${c.vendorName}, contract_number = ${c.contractNumber},
           starts_on = ${c.startsOn}::date, ends_on = ${c.endsOn}::date, notes = ${c.notes}, version = version + 1
     WHERE id = ${c.id}::uuid AND version = ${c.version}::int`;
}

// ---- The list
/** The SQL of one asset flag on `today` (alias a): the contract flags are here, the PM and calibration ones come from asset-hooks.js. Mirrors shared assetFlags. */
export function contractFlagSql(flag, today) {
  const current = Prisma.sql`(SELECT max(c.ends_on) FROM fac_asset_contract c WHERE c.asset_id = a.id AND c.starts_on <= ${today}::date AND c.ends_on >= ${today}::date)`;
  if (flag === "CONTRACT_ENDING") return Prisma.sql`(a.status <> 'RETIRED' AND ${current} IS NOT NULL AND ${current} - ${today}::date <= ${CONTRACT_ENDING_DAYS}::int)`;
  if (flag === "NO_CONTRACT") return Prisma.sql`(a.status <> 'RETIRED' AND a.criticality IN ('LIFE_SUPPORT', 'HIGH') AND ${current} IS NULL)`;
  return null;
}

/** One page after `afterCode` (by code), newest page size + 1 rows. `flagSql` is a ready condition or null; `readsAll` false limits to assets that are a radiology machine. */
export function searchAssets(db, { q, kind, unitId, category, status, criticality, flagSql, readsAll, afterCode, limit }) {
  const text = q ? Prisma.sql`AND (a.code ILIKE ${escapeLike(q)} || '%' ESCAPE '\\' OR a.name ILIKE '%' || ${escapeLike(q)} || '%' ESCAPE '\\' OR a.make ILIKE '%' || ${escapeLike(q)} || '%' ESCAPE '\\'
                           OR a.model ILIKE '%' || ${escapeLike(q)} || '%' ESCAPE '\\' OR a.serial_number ILIKE ${escapeLike(q)} || '%' ESCAPE '\\')` : Prisma.empty;
  const cond = (sql, v) => (v ? sql : Prisma.empty);
  return db.$queryRaw`
    SELECT ${ASSET} ${FROM}
     WHERE true ${text}
       ${cond(Prisma.sql`AND a.kind = ${kind}::fac_asset_kind`, kind)}
       ${cond(Prisma.sql`AND a.unit_id = ${unitId}::uuid`, unitId)}
       ${cond(Prisma.sql`AND a.category = ${category}`, category)}
       ${cond(Prisma.sql`AND a.status = ${status}::fac_asset_status`, status)}
       ${cond(Prisma.sql`AND a.criticality = ${criticality}::fac_criticality`, criticality)}
       ${flagSql ? Prisma.sql`AND ${flagSql}` : Prisma.empty}
       ${readsAll ? Prisma.empty : Prisma.sql`AND EXISTS (SELECT 1 FROM rad_machine m WHERE m.asset_id = a.id)`}
       ${afterCode ? Prisma.sql`AND a.code COLLATE "C" > ${afterCode}` : Prisma.empty}
     ORDER BY a.code COLLATE "C"
     LIMIT ${limit}::int`;
}
