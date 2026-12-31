// The package master's reads and writes (slice 27, E3). Raw SQL; money is selected as text and read with fromDbPaise, dates as YYYY-MM-DD text.
import { Prisma } from "@prisma/client";
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";
import { INCLUSION_KINDS } from "@his/shared/package-rules";

export const KIND = "billing.package_change";

const KIND_ORDER = Prisma.sql`CASE i.kind WHEN 'SERVICE' THEN 1 WHEN 'BED_DAYS' THEN 2 WHEN 'MEDICINES' THEN 3 ELSE 4 END`;

/** The packages, optionally of one status, with their newest version number, the version in force on `today` and how many payers have a price. */
export async function listPackages(db, { status, today }) {
  const only = status ? Prisma.sql`WHERE p.status = ${status}` : Prisma.empty;
  return db.$queryRaw`
    SELECT p.id::text AS id, p.code, p.name, p.status, p.version,
           (SELECT max(v.version_no) FROM billing_package_version v WHERE v.package_id = p.id)::int AS "latestVersionNo",
           (SELECT v.version_no FROM billing_package_version v WHERE v.package_id = p.id AND v.valid_from <= ${today}::date ORDER BY v.version_no DESC LIMIT 1)::int AS "inForceVersionNo",
           (SELECT count(DISTINCT x.price_list_id) FROM billing_package_price x WHERE x.package_id = p.id)::int AS "priceListCount"
      FROM billing_package p ${only} ORDER BY p.status, p.code`;
}

/** One package row, or null. */
export async function packageById(db, id, today) {
  const [r] = await db.$queryRaw`
    SELECT p.id::text AS id, p.code, p.name, p.description, p.status, p.version,
           (SELECT max(v.version_no) FROM billing_package_version v WHERE v.package_id = p.id)::int AS "latestVersionNo",
           (SELECT v.version_no FROM billing_package_version v WHERE v.package_id = p.id AND v.valid_from <= ${today}::date ORDER BY v.version_no DESC LIMIT 1)::int AS "inForceVersionNo",
           (SELECT count(DISTINCT x.price_list_id) FROM billing_package_price x WHERE x.package_id = p.id)::int AS "priceListCount"
      FROM billing_package p WHERE p.id = ${id}::uuid`;
  return r ?? null;
}

/** The versions of a package, newest first, each with its inclusions in the order SERVICE, BED_DAYS, MEDICINES, CATEGORY. */
export async function versionsOf(db, packageId) {
  const versions = await db.$queryRaw`
    SELECT v.id::text AS id, v.version_no AS "versionNo", v.valid_from::text AS "validFrom", v.bed_days AS "bedDays", v.bed_class AS "bedClass", v.exclusions_note AS "exclusionsNote"
      FROM billing_package_version v WHERE v.package_id = ${packageId}::uuid ORDER BY v.version_no DESC`;
  if (versions.length === 0) return [];
  const rows = await db.$queryRaw`
    SELECT i.id::text AS id, i.version_id::text AS "versionId", i.kind, s.code AS "serviceCode", s.name AS "serviceName", i.category, i.limit_value::text AS "limit"
      FROM billing_package_inclusion i LEFT JOIN billable_service s ON s.id = i.service_id
     WHERE i.version_id = ANY(${versions.map((v) => v.id)}::uuid[]) ORDER BY ${KIND_ORDER}, s.name NULLS LAST, i.category NULLS LAST, i.id`;
  return versions.map((v) => ({
    ...v,
    inclusions: rows
      .filter((i) => i.versionId === v.id)
      .map((i) => ({ id: i.id, kind: i.kind, serviceCode: i.serviceCode, serviceName: i.serviceName, category: i.category, limit: i.limit === null ? null : Number(i.limit) })),
  }));
}

/** The prices of a package, by payer list then start date. */
export async function pricesOf(db, packageId) {
  const rows = await db.$queryRaw`
    SELECT x.id::text AS id, x.price_list_id::text AS "priceListId", l.name AS "priceListName", x.price_paise::text AS price, x.valid_from::text AS "validFrom", x.valid_to::text AS "validTo"
      FROM billing_package_price x JOIN price_list l ON l.id = x.price_list_id WHERE x.package_id = ${packageId}::uuid ORDER BY l.name, x.valid_from, x.id`;
  return rows.map((r) => ({ id: r.id, priceListId: r.priceListId, priceListName: r.priceListName, pricePaise: fromDbPaise(r.price), validFrom: r.validFrom, validTo: r.validTo }));
}

/** The price in force on `on` for a payer list (paise), or null: what a proposed new price replaces. */
export async function priceInForce(db, { packageId, priceListId, on }) {
  const [r] = await db.$queryRaw`
    SELECT price_paise::text AS price FROM billing_package_price
     WHERE package_id = ${packageId}::uuid AND price_list_id = ${priceListId}::uuid AND valid_from <= ${on}::date AND (valid_to IS NULL OR valid_to >= ${on}::date)`;
  return r ? fromDbPaise(r.price) : null;
}

/** The pending change of a package: { approvalRequestId, operation, proposedBy, proposedAt }, or null. */
export async function pendingChangeOf(db, packageId) {
  const [r] = await db.$queryRaw`
    SELECT ar.id::text AS "approvalRequestId", c.op AS operation, c.created_at AS "proposedAt", his_user_staff_id(c.created_by_id)::text AS "staffId",
           coalesce(his_user_staff_name(c.created_by_id), u.display_name) AS "fullName"
      FROM billing_package_change c JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = c.id JOIN app_user u ON u.id = c.created_by_id
     WHERE c.package_id = ${packageId}::uuid AND c.status = 'PENDING'`;
  return r ? { approvalRequestId: r.approvalRequestId, operation: r.operation, proposedBy: { staffId: r.staffId ?? "", fullName: r.fullName }, proposedAt: r.proposedAt.toISOString() } : null;
}

/** The pending creation of a code: { approvalRequestId }, or null. */
export async function pendingCreateOfCode(db, code) {
  const [r] = await db.$queryRaw`
    SELECT ar.id::text AS "approvalRequestId" FROM billing_package_change c JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = c.id
     WHERE c.code = ${code} AND c.status = 'PENDING'`;
  return r ?? null;
}

export async function codeInUse(db, code) {
  const [r] = await db.$queryRaw`SELECT EXISTS (SELECT 1 FROM billing_package WHERE code = ${code}) AS yes`;
  return r.yes === true;
}

/** The package locked FOR UPDATE: { id, code, name, status, version }, or null. */
export async function lockPackage(tx, id) {
  const [r] = await tx.$queryRaw`SELECT id::text AS id, code, name, status, version FROM billing_package WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** Services by code: [{ id, code, name, active, category }]. */
export function servicesByCode(db, codes) {
  return db.$queryRaw`SELECT id::text AS id, code, name, active, category::text AS category FROM billable_service WHERE code = ANY(${codes}::text[])`;
}

/** A price list: { id, code, name, active }, or null. */
export async function priceListById(db, id) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, code, name, active FROM price_list WHERE id = ${id}::uuid`;
  return r ?? null;
}

// ---- The change rows
export async function insertChange(tx, c) {
  const [r] = await tx.$queryRaw`
    INSERT INTO billing_package_change (op, package_id, code, package_version, body, reason)
    VALUES (${c.op}, ${c.packageId}::uuid, ${c.code}, ${c.packageVersion}, ${JSON.stringify(c.body)}::jsonb, ${c.reason})
    RETURNING id::text AS id`;
  return r.id;
}

/** One change: { id, op, packageId, code, packageVersion, body, reason, status }, or null. */
export async function changeById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, op, package_id::text AS "packageId", code, package_version AS "packageVersion", body, reason, status FROM billing_package_change WHERE id = ${id}::uuid`;
  return r ?? null;
}

export async function lockChange(tx, id) {
  const [r] = await tx.$queryRaw`
    SELECT id::text AS id, op, package_id::text AS "packageId", code, package_version AS "packageVersion", body, reason, status FROM billing_package_change WHERE id = ${id}::uuid FOR UPDATE`;
  return r ?? null;
}

/** PENDING -> a decided status as the request says; the rows changed. */
export function setChangeStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE billing_package_change SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

// ---- The master's writes (each guarded by an approved change decided in the same transaction)
export async function insertPackage(tx, p) {
  const [r] = await tx.$queryRaw`INSERT INTO billing_package (code, name, description) VALUES (${p.code}, ${p.name}, ${p.description}) RETURNING id::text AS id`;
  return r.id;
}

/** A version and its inclusions: BED_DAYS from the version's bed days, then the listed ones (services resolved to ids by `serviceIds`: code -> id). Returns the version id. */
export async function insertVersion(tx, { packageId, validFrom, bedDays, bedClass, exclusionsNote, inclusions, serviceIds }) {
  const [{ n }] = await tx.$queryRaw`SELECT coalesce(max(version_no), 0)::int + 1 AS n FROM billing_package_version WHERE package_id = ${packageId}::uuid`;
  const [v] = await tx.$queryRaw`
    INSERT INTO billing_package_version (package_id, version_no, valid_from, bed_days, bed_class, exclusions_note)
    VALUES (${packageId}::uuid, ${n}, ${validFrom}::date, ${bedDays}, ${bedClass}, ${exclusionsNote}) RETURNING id::text AS id`;
  const rows = [{ kind: "BED_DAYS", serviceId: null, category: null, limit: bedDays }];
  for (const i of inclusions) {
    if (i.kind === "SERVICE") rows.push({ kind: "SERVICE", serviceId: serviceIds.get(i.serviceCode), category: null, limit: i.quantityLimit });
    else if (i.kind === "CATEGORY") rows.push({ kind: "CATEGORY", serviceId: null, category: i.category, limit: i.limitPaise });
    else rows.push({ kind: "MEDICINES", serviceId: null, category: null, limit: i.limitPaise });
  }
  for (const r of rows) {
    await tx.$executeRaw`
      INSERT INTO billing_package_inclusion (version_id, kind, service_id, category, limit_value)
      VALUES (${v.id}::uuid, ${r.kind}, ${r.serviceId}::uuid, ${r.category}, ${r.limit === null ? null : BigInt(r.limit)})`;
  }
  return { id: v.id, versionNo: n };
}

/** Moves the package's row version by one (every approved change does), optionally deactivating it; the rows changed. */
export function bumpPackage(tx, { id, deactivate = false }) {
  return deactivate
    ? tx.$executeRaw`UPDATE billing_package SET version = version + 1, status = 'INACTIVE' WHERE id = ${id}::uuid AND status = 'ACTIVE'`
    : tx.$executeRaw`UPDATE billing_package SET version = version + 1 WHERE id = ${id}::uuid`;
}

/** The prices of (package, list) overlapping [from, to] (to null = open), locked: [{ id, validFrom, validTo }]. */
export function overlappingPrices(tx, { packageId, priceListId, validFrom, validTo }) {
  return tx.$queryRaw`
    SELECT id::text AS id, valid_from::text AS "validFrom", valid_to::text AS "validTo" FROM billing_package_price
     WHERE package_id = ${packageId}::uuid AND price_list_id = ${priceListId}::uuid AND daterange(valid_from, valid_to, '[]') && daterange(${validFrom}::date, ${validTo}::date, '[]')
     ORDER BY valid_from FOR UPDATE`;
}

export function endPrice(tx, { id, validTo }) {
  return tx.$executeRaw`UPDATE billing_package_price SET valid_to = ${validTo}::date WHERE id = ${id}::uuid AND valid_to IS NULL`;
}

export function insertPrice(tx, p) {
  return tx.$executeRaw`
    INSERT INTO billing_package_price (package_id, price_list_id, price_paise, valid_from, valid_to)
    VALUES (${p.packageId}::uuid, ${p.priceListId}::uuid, ${toDbPaise(p.pricePaise)}, ${p.validFrom}::date, ${p.validTo}::date)`;
}

export { INCLUSION_KINDS };
