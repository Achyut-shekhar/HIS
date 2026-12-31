// The package on an admission: reads and writes (slice 27, E3). Raw SQL; money as text.
import { fromDbPaise, toDbPaise } from "#platform/db/money.js";

export const KIND = "billing.package_attach";

/** The admission's PENDING or ACTIVE package row: { id, status, packageId, packageVersionId, priceListId }, or null. */
export async function liveRowOf(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT id::text AS id, status, package_id::text AS "packageId", package_version_id::text AS "packageVersionId", price_list_id::text AS "priceListId"
      FROM ip_admission_package WHERE admission_id = ${admissionId}::uuid AND status IN ('PENDING', 'ACTIVE')`;
  return r ?? null;
}

/** The hospital date the admission started, whether it has ended, and whether a gate pass is issued, no lock. */
export async function stayFacts(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT hospital_date(a.started_at)::text AS "admittedOn", a.status::text AS status, ip_gate_pass_issued(a.id) AS "gatePass"
      FROM admission a WHERE a.id = ${admissionId}::uuid`;
  return r ?? null;
}

/** The package's version in force on a date (the latest whose start is on or before it) and the payer's price in force that day, or nulls. */
export async function versionAndPrice(db, { packageId, priceListId, on }) {
  const [v] = await db.$queryRaw`
    SELECT id::text AS id, version_no AS "versionNo" FROM billing_package_version WHERE package_id = ${packageId}::uuid AND valid_from <= ${on}::date ORDER BY version_no DESC LIMIT 1`;
  const [p] = await db.$queryRaw`
    SELECT price_paise::text AS price FROM billing_package_price
     WHERE package_id = ${packageId}::uuid AND price_list_id = ${priceListId}::uuid AND valid_from <= ${on}::date AND (valid_to IS NULL OR valid_to >= ${on}::date)`;
  return { versionId: v?.id ?? null, versionNo: v?.versionNo ?? null, pricePaise: p ? fromDbPaise(p.price) : null };
}

/** The content of a package version, for the approver's Review: { bedDays, bedClass, exclusionsNote, inclusions: [{ id, kind, serviceCode, serviceName, category, limit }] }, or null. */
export async function versionContent(db, versionId) {
  const [v] = await db.$queryRaw`SELECT bed_days AS "bedDays", bed_class AS "bedClass", exclusions_note AS "exclusionsNote" FROM billing_package_version WHERE id = ${versionId}::uuid`;
  if (!v) return null;
  const rows = await db.$queryRaw`
    SELECT i.id::text AS id, i.kind, s.code AS "serviceCode", s.name AS "serviceName", i.category, i.limit_value::text AS "limit"
      FROM billing_package_inclusion i LEFT JOIN billable_service s ON s.id = i.service_id WHERE i.version_id = ${versionId}::uuid
     ORDER BY i.kind, s.name NULLS LAST, i.category NULLS LAST, i.id`;
  return { ...v, inclusions: rows.map((i) => ({ ...i, limit: i.limit === null ? null : Number(i.limit) })) };
}

/** A package head: { id, code, name, status }, or null. */
export async function packageHead(db, id) {
  const [r] = await db.$queryRaw`SELECT id::text AS id, code, name, status FROM billing_package WHERE id = ${id}::uuid`;
  return r ?? null;
}

export async function insertAdmissionPackage(tx, p) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_admission_package (admission_id, patient_id, package_id, package_version_id, price_list_id, price_paise, reason)
    VALUES (${p.admissionId}::uuid, ${p.patientId}::uuid, ${p.packageId}::uuid, ${p.packageVersionId}::uuid, ${p.priceListId}::uuid, ${toDbPaise(p.pricePaise)}, ${p.reason})
    RETURNING id::text AS id`;
  return r.id;
}

export async function insertChange(tx, c) {
  const [r] = await tx.$queryRaw`
    INSERT INTO ip_package_change (admission_id, patient_id, operation, admission_package_id, reason)
    VALUES (${c.admissionId}::uuid, ${c.patientId}::uuid, ${c.operation}, ${c.admissionPackageId}::uuid, ${c.reason}) RETURNING id::text AS id`;
  return r.id;
}

/** One change with its admission package and the package's head: the Review and the payload read it. */
export async function changeById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, c.admission_id::text AS "admissionId", c.patient_id::text AS "patientId", c.operation, c.admission_package_id::text AS "admissionPackageId", c.reason, c.status,
           p.package_id::text AS "packageId", p.package_version_id::text AS "packageVersionId", p.price_list_id::text AS "priceListId", p.price_paise::text AS price, p.status AS "packageRowStatus",
           g.code AS "packageCode", g.name AS "packageName", v.version_no AS "versionNo", l.name AS "priceListName"
      FROM ip_package_change c JOIN ip_admission_package p ON p.id = c.admission_package_id JOIN billing_package g ON g.id = p.package_id
      JOIN billing_package_version v ON v.id = p.package_version_id JOIN price_list l ON l.id = p.price_list_id WHERE c.id = ${id}::uuid`;
  return r ? { ...r, pricePaise: fromDbPaise(r.price) } : null;
}

/** The change row locked FOR UPDATE, then its admission package row: { change, row } or null. */
export async function lockChange(tx, id) {
  const [c] = await tx.$queryRaw`SELECT id::text AS id, admission_id::text AS "admissionId", operation, admission_package_id::text AS "admissionPackageId", status FROM ip_package_change WHERE id = ${id}::uuid FOR UPDATE`;
  if (!c) return null;
  const [row] = await tx.$queryRaw`
    SELECT id::text AS id, status, package_id::text AS "packageId", price_list_id::text AS "priceListId", package_version_id::text AS "packageVersionId", price_paise::text AS price
      FROM ip_admission_package WHERE id = ${c.admissionPackageId}::uuid FOR UPDATE`;
  return { change: c, row: { ...row, pricePaise: fromDbPaise(row.price) } };
}

export function setChangeStatus(tx, { id, status }) {
  return tx.$executeRaw`UPDATE ip_package_change SET status = ${status}, version = version + 1 WHERE id = ${id}::uuid AND status = 'PENDING'`;
}

/** The admission package row follows its proposal (the guard checks the decided proposal is this transaction's). */
export function setRowStatus(tx, { id, from, to }) {
  return tx.$executeRaw`UPDATE ip_admission_package SET status = ${to}, version = version + 1 WHERE id = ${id}::uuid AND status = ${from}`;
}

/** The admission of a change (no lock), so the approval kind can lock the admission before the rows. */
export async function admissionOfChange(db, id) {
  const [r] = await db.$queryRaw`SELECT admission_id::text AS "admissionId" FROM ip_package_change WHERE id = ${id}::uuid`;
  return r?.admissionId ?? null;
}

/** The ACTIVE package of the admission with its names, or null. */
export async function activeOf(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT p.id::text AS "admissionPackageId", p.status, p.package_id::text AS "packageId", g.code AS "packageCode", g.name AS "packageName", p.package_version_id::text AS "packageVersionId",
           v.version_no AS "versionNo", v.bed_days AS "bedDays", v.bed_class AS "bedClass", p.price_list_id::text AS "priceListId", l.name AS "priceListName", p.price_paise::text AS price,
           p.activated_at AS "attachedAt", hospital_date(p.activated_at)::text AS "attachedOn", p.reason
      FROM ip_admission_package p JOIN billing_package g ON g.id = p.package_id JOIN billing_package_version v ON v.id = p.package_version_id JOIN price_list l ON l.id = p.price_list_id
     WHERE p.admission_id = ${admissionId}::uuid AND p.status = 'ACTIVE'`;
  return r ? { ...r, pricePaise: fromDbPaise(r.price), attachedAt: r.attachedAt.toISOString() } : null;
}

/** What ip_package_coverage says, per charge and inclusion: [{ chargeId, inclusionId, coversPaise, usedUnits }] (the one source of truth: never recomputed here). */
export async function coverageOf(db, admissionId) {
  const rows = await db.$queryRaw`
    SELECT for_charge_id::text AS "chargeId", by_inclusion_id::text AS "inclusionId", covers_paise::text AS covers, used_units::text AS units FROM ip_package_coverage(${admissionId}::uuid)`;
  return rows.map((r) => ({ chargeId: r.chargeId, inclusionId: r.inclusionId, coversPaise: fromDbPaise(r.covers), usedUnits: Number(r.units) }));
}

/** The inclusions of a version, in match order: [{ id, kind, serviceName, category, limit }]. */
export async function inclusionsOf(db, versionId) {
  const rows = await db.$queryRaw`
    SELECT i.id::text AS id, i.kind, s.name AS "serviceName", i.category, i.limit_value::text AS "limit"
      FROM billing_package_inclusion i LEFT JOIN billable_service s ON s.id = i.service_id WHERE i.version_id = ${versionId}::uuid
     ORDER BY CASE i.kind WHEN 'SERVICE' THEN 1 WHEN 'BED_DAYS' THEN 2 WHEN 'MEDICINES' THEN 3 ELSE 4 END, s.name NULLS LAST, i.category NULLS LAST, i.id`;
  return rows.map((r) => ({ ...r, limit: r.limit === null ? null : Number(r.limit) }));
}

/** The pending attach or remove of the admission: { id, approvalRequestId, operation, package, proposedBy, proposedAt, reason }, or null. */
export async function pendingOf(db, admissionId) {
  const [r] = await db.$queryRaw`
    SELECT c.id::text AS id, ar.id::text AS "approvalRequestId", c.operation, c.reason, c.created_at AS "proposedAt",
           g.id::text AS "packageId", g.code AS "packageCode", g.name AS "packageName",
           his_user_staff_id(c.created_by_id)::text AS "staffId", coalesce(his_user_staff_name(c.created_by_id), u.display_name) AS "fullName"
      FROM ip_package_change c JOIN approval_request ar ON ar.kind = ${KIND} AND ar.subject_id = c.id JOIN app_user u ON u.id = c.created_by_id
      JOIN ip_admission_package p ON p.id = c.admission_package_id JOIN billing_package g ON g.id = p.package_id
     WHERE c.admission_id = ${admissionId}::uuid AND c.status = 'PENDING'`;
  if (!r) return null;
  return {
    id: r.id,
    approvalRequestId: r.approvalRequestId,
    operation: r.operation,
    package: r.operation === "ATTACH" ? { id: r.packageId, code: r.packageCode, name: r.packageName } : null,
    proposedBy: { staffId: r.staffId ?? "", fullName: r.fullName },
    proposedAt: r.proposedAt.toISOString(),
    reason: r.reason,
  };
}
