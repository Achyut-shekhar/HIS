// SQL of catalogue changes: the reads the line checks need (set-based: one
// query each for the service codes, the list codes, the departments, the
// prices in force, and the pending lines), the change's own writes, and the
// apply handler's locks and writes. Every value is bound as a parameter by
// the tagged templates; there is no unsafe raw SQL here.
import { Prisma } from "@prisma/client";

/** The approval kind of a catalogue change (its approval_request.kind). */
export const KIND = "billing.catalogue_change";

const SERVICE = Prisma.sql`
  s.id::text AS id, s.code, s.name, s.category::text AS category, s.doctor_pricing AS "doctorPricing", s.active, s.version,
  d.id::text AS "departmentId", d.code AS "departmentCode", d.name AS "departmentName"`;
const LIST = Prisma.sql`
  p.id::text AS id, p.code, p.name, p.payer_type::text AS "payerType", p.fallback_to_cash AS "fallbackToCash", p.active, p.version`;

/** Services with these codes, active or not, each with its department: [{ id, code, name, category, doctorPricing, active, version, department... }]. */
export async function servicesByCode(db, codes) {
  if (codes.length === 0) return [];
  return db.$queryRaw`
    SELECT ${SERVICE} FROM billable_service s LEFT JOIN department d ON d.id = s.department_id
     WHERE s.code = ANY(${codes}::text[])`;
}

/** Price lists with these codes, active or not: [{ id, code, name, payerType, fallbackToCash, active, version }]. */
export async function priceListsByCode(db, codes) {
  if (codes.length === 0) return [];
  return db.$queryRaw`SELECT ${LIST} FROM price_list p WHERE p.code = ANY(${codes}::text[])`;
}

/**
 * The services `ids` (as servicesByCode). With `lock` (the apply handler's
 * UPDATE and DEACTIVATE targets) they are locked FOR UPDATE until the
 * transaction ends, in id order so two lockers never wait in a cycle.
 */
export async function servicesById(db, ids, { lock = false } = {}) {
  if (ids.length === 0) return [];
  const forUpdate = lock ? Prisma.sql`FOR UPDATE OF s` : Prisma.empty;
  return db.$queryRaw`
    SELECT ${SERVICE} FROM billable_service s LEFT JOIN department d ON d.id = s.department_id
     WHERE s.id = ANY(${ids}::uuid[])
     ORDER BY s.id
     ${forUpdate}`;
}

/** The price lists `ids` (as priceListsByCode); with `lock`, locked FOR UPDATE in id order. */
export async function priceListsById(db, ids, { lock = false } = {}) {
  if (ids.length === 0) return [];
  const forUpdate = lock ? Prisma.sql`FOR UPDATE OF p` : Prisma.empty;
  return db.$queryRaw`SELECT ${LIST} FROM price_list p WHERE p.id = ANY(${ids}::uuid[]) ORDER BY p.id ${forUpdate}`;
}

/** Departments with these codes, active or not: [{ id, code, name, active }]. */
export async function departmentsByCode(db, codes) {
  if (codes.length === 0) return [];
  return db.$queryRaw`SELECT id::text AS id, code, name, active FROM department WHERE code = ANY(${codes}::text[])`;
}

/**
 * Prices in force on `today` or later, counted per target: a non-void row
 * (valid_to <> valid_from) that is open or ends after today, in any list for
 * a service, for any service for a list. The same test as the triggers'
 * deactivation rule. Returns [{ kind: "SERVICE" | "PRICE_LIST", id, count,
 * doctorCount }] for targets that have any (doctorCount: services only).
 */
export async function pricesInForce(db, { serviceIds = [], priceListIds = [], today }) {
  if (serviceIds.length === 0 && priceListIds.length === 0) return [];
  return db.$queryRaw`
    SELECT 'SERVICE' AS kind, t.service_id::text AS id, count(*)::int AS count,
           (count(*) FILTER (WHERE t.doctor_id IS NOT NULL))::int AS "doctorCount"
      FROM tariff t
     WHERE t.service_id = ANY(${serviceIds}::uuid[])
       AND t.valid_to IS DISTINCT FROM t.valid_from AND (t.valid_to IS NULL OR t.valid_to > ${today}::date)
     GROUP BY t.service_id
    UNION ALL
    SELECT 'PRICE_LIST', t.price_list_id::text, count(*)::int, 0
      FROM tariff t
     WHERE t.price_list_id = ANY(${priceListIds}::uuid[])
       AND t.valid_to IS DISTINCT FROM t.valid_from AND (t.valid_to IS NULL OR t.valid_to > ${today}::date)
     GROUP BY t.price_list_id`;
}

/**
 * Lines of PENDING catalogue changes naming any of these codes, as targets:
 * [{ kind: "SERVICE" | "PRICE_LIST", code, approvalRequestId }], oldest
 * request first. A catalogue change has no effective date, so every pending
 * one blocks its targets until it is decided or withdrawn.
 */
export async function pendingTargets(db, { serviceCodes = [], priceListCodes = [] }) {
  if (serviceCodes.length === 0 && priceListCodes.length === 0) return [];
  return db.$queryRaw`
    SELECT CASE WHEN l.op IN ('SERVICE_CREATE', 'SERVICE_UPDATE', 'SERVICE_DEACTIVATE') THEN 'SERVICE' ELSE 'PRICE_LIST' END AS kind,
           l.code, r.id::text AS "approvalRequestId"
      FROM catalogue_change_line l
      JOIN approval_request r ON r.kind = ${KIND} AND r.subject_id = l.catalogue_change_id
     WHERE r.status = 'PENDING'
       AND ((l.op IN ('SERVICE_CREATE', 'SERVICE_UPDATE', 'SERVICE_DEACTIVATE') AND l.code = ANY(${serviceCodes}::text[]))
         OR (l.op IN ('PRICE_LIST_CREATE', 'PRICE_LIST_DEACTIVATE') AND l.code = ANY(${priceListCodes}::text[])))
     ORDER BY r.created_at, r.id`;
}

/** Inserts the change header: { id }. The database stamps who and when. */
export function insertChange(tx, { note, source, lineCount }) {
  return tx.catalogueChange.create({ data: { note, source, lineCount }, select: { id: true } });
}

/** Inserts the change's lines (before its approval request: the lines freeze then). */
export async function insertLines(tx, changeId, lines) {
  await tx.catalogueChangeLine.createMany({
    data: lines.map((l) => ({
      catalogueChangeId: changeId,
      lineNo: l.lineNo,
      sourceRow: l.sourceRow ?? null,
      op: l.op,
      code: l.code,
      serviceId: l.serviceId,
      priceListId: l.priceListId,
      basisVersion: l.basisVersion,
      name: l.name,
      category: l.category,
      departmentId: l.departmentId,
      doctorPricing: l.doctorPricing,
      payerType: l.payerType,
      fallbackToCash: l.fallbackToCash,
    })),
  });
}

/** The change header, or null: { id, note, source, fileName, fileSha256, lineCount }. */
export async function findChange(db, id) {
  const [row] = await db.$queryRaw`
    SELECT id::text AS id, note, source::text AS source, file_name AS "fileName", file_sha256 AS "fileSha256", line_count AS "lineCount"
      FROM catalogue_change WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** The change's lines by line_no, each with its department's code, name and whether it is still active. */
export function linesOfChange(db, changeId) {
  return db.$queryRaw`
    SELECT l.id::text AS "lineId", l.line_no AS "lineNo", l.source_row AS "sourceRow", l.op::text AS op, l.code,
           l.service_id::text AS "serviceId", l.price_list_id::text AS "priceListId", l.basis_version AS "basisVersion",
           l.name, l.category::text AS category, l.department_id::text AS "departmentId",
           d.code AS "departmentCode", d.name AS "departmentName", d.active AS "departmentActive",
           l.doctor_pricing AS "doctorPricing", l.payer_type::text AS "payerType", l.fallback_to_cash AS "fallbackToCash"
      FROM catalogue_change_line l
      LEFT JOIN department d ON d.id = l.department_id
     WHERE l.catalogue_change_id = ${changeId}::uuid
     ORDER BY l.line_no`;
}

/** The catalogue change a billing.catalogue_change request is about, or null. */
export async function changeOfRequest(db, approvalRequestId) {
  const [row] = await db.$queryRaw`
    SELECT subject_id::text AS id FROM approval_request WHERE id = ${approvalRequestId}::uuid AND kind = ${KIND}`;
  return row?.id ?? null;
}

// ---- The apply handler's writes. The triggers check each row against its
// APPROVED line (HIS06 otherwise); each UPDATE also requires the basis
// version and an active row, so a line can never apply twice.

/** Creates panels: [{ code, name, payerType, fallbackToCash }]. Returns the count. */
export async function insertPanels(tx, panels) {
  if (panels.length === 0) return 0;
  const { count } = await tx.priceList.createMany({
    data: panels.map((p) => ({ code: p.code, name: p.name, payerType: p.payerType, fallbackToCash: p.fallbackToCash })),
  });
  return count;
}

/** Creates services: [{ code, name, category, departmentId, doctorPricing }]. Returns the count. */
export async function insertServices(tx, services) {
  if (services.length === 0) return 0;
  const { count } = await tx.billableService.createMany({
    data: services.map((s) => ({ code: s.code, name: s.name, category: s.category, departmentId: s.departmentId, doctorPricing: s.doctorPricing })),
  });
  return count;
}

/**
 * Updates services as one statement: [{ id, basisVersion, name, category,
 * departmentId, doctorPricing }]. Only a row still active at its basis
 * version is touched; returns the count (the caller checks it).
 */
export function updateServices(tx, updates) {
  if (updates.length === 0) return 0;
  return tx.$executeRaw`
    UPDATE billable_service s
       SET name = v.name, category = v.category::billing_service_category, department_id = v.department_id,
           doctor_pricing = v.doctor_pricing, version = s.version + 1
      FROM unnest(${updates.map((u) => u.id)}::uuid[], ${updates.map((u) => u.basisVersion)}::int[], ${updates.map((u) => u.name)}::text[],
                  ${updates.map((u) => u.category)}::text[], ${updates.map((u) => u.departmentId)}::uuid[],
                  ${updates.map((u) => u.doctorPricing)}::boolean[])
           AS v(id, basis, name, category, department_id, doctor_pricing)
     WHERE s.id = v.id AND s.version = v.basis AND s.active`;
}

/** Deactivates services as one statement: [{ id, basisVersion }]. Returns the count. */
export function deactivateServices(tx, targets) {
  if (targets.length === 0) return 0;
  return tx.$executeRaw`
    UPDATE billable_service s SET active = false, version = s.version + 1
      FROM unnest(${targets.map((t) => t.id)}::uuid[], ${targets.map((t) => t.basisVersion)}::int[]) AS v(id, basis)
     WHERE s.id = v.id AND s.version = v.basis AND s.active`;
}

/** Deactivates panels as one statement: [{ id, basisVersion }]. Returns the count. */
export function deactivatePanels(tx, targets) {
  if (targets.length === 0) return 0;
  return tx.$executeRaw`
    UPDATE price_list p SET active = false, version = p.version + 1
      FROM unnest(${targets.map((t) => t.id)}::uuid[], ${targets.map((t) => t.basisVersion)}::int[]) AS v(id, basis)
     WHERE p.id = v.id AND p.version = v.basis AND p.active`;
}
