// The imaging study setup as the masters screens read and write it (tables rad_study_definition, rad_definition_version).
// The writers are the approval's apply only; the guards HIS19 (frozen versions, the next number) and HIS20 (an approved
// version names its approval) are the backstop.
import { Prisma } from "@prisma/client";

const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

const SETUP_SELECT = Prisma.sql`
  SELECT s.id::text AS "serviceId", s.code, s.name, d.modality::text AS modality, cur.version, cur.status::text AS status,
         cur.slot_minutes AS "slotMinutes", cur.uses_contrast AS "usesContrast",
         CASE WHEN d.id IS NOT NULL THEN cur.status::text
              WHEN EXISTS (SELECT 1 FROM master_change c JOIN approval_request r ON r.subject_id = c.id
                            WHERE c.kind = 'radiology.study_setup_change' AND r.kind = c.kind AND r.status = 'PENDING'
                              AND c.op = 'DEFINITION_CREATE' AND c.target_id = s.id) THEN 'WAITING'
              ELSE 'NOT_SET_UP' END AS state
    FROM billable_service s
    JOIN department dept ON dept.id = s.department_id AND dept.code = 'RADIOLOGY'
    LEFT JOIN rad_study_definition d ON d.service_id = s.id
    LEFT JOIN LATERAL (SELECT v.version, v.status, v.slot_minutes, v.uses_contrast FROM rad_definition_version v WHERE v.definition_id = d.id ORDER BY v.version DESC LIMIT 1) cur ON true`;

/** One page of the Radiology investigations with their setup state. */
export function searchSetups(db, { q, state, modality, offset, limit }) {
  const words = q === null ? [] : q.split(/\s+/).filter(Boolean).slice(0, 6);
  const text = words.length === 0
    ? Prisma.empty
    : Prisma.sql`AND ${Prisma.join(words.map((w) => Prisma.sql`(s.code ILIKE '%' || ${escapeLike(w)} || '%' ESCAPE '\\' OR s.name ILIKE '%' || ${escapeLike(w)} || '%' ESCAPE '\\')`), " AND ")}`;
  const filters = [state === null ? null : Prisma.sql`x.state = ${state}`, modality === null ? null : Prisma.sql`x.modality = ${modality}`].filter(Boolean);
  const where = filters.length === 0 ? Prisma.empty : Prisma.sql`WHERE ${Prisma.join(filters, " AND ")}`;
  return db.$queryRaw`
    SELECT * FROM (${SETUP_SELECT} WHERE s.active AND s.category = 'INVESTIGATION' ${text}) x ${where}
    ORDER BY x.name, x.code OFFSET ${offset} LIMIT ${limit}`;
}

/** One Radiology investigation (active or not) as the list shows it, or null. */
export async function setupOfService(db, serviceId) {
  const [row] = await db.$queryRaw`SELECT x.* FROM (${SETUP_SELECT} WHERE s.category = 'INVESTIGATION' AND s.id = ${serviceId}::uuid) x`;
  return row ?? null;
}

/** The service as a study can be defined for it: { id, code, name, active, eligible } or null. */
export async function serviceForSetup(db, serviceId) {
  const [row] = await db.$queryRaw`
    SELECT s.id::text AS id, s.code, s.name, s.active, (s.category = 'INVESTIGATION' AND d.code = 'RADIOLOGY') AS eligible
      FROM billable_service s LEFT JOIN department d ON d.id = s.department_id WHERE s.id = ${serviceId}::uuid`;
  return row ?? null;
}

export async function definitionIdOfService(db, serviceId) {
  const [row] = await db.$queryRaw`SELECT id::text AS id FROM rad_study_definition WHERE service_id = ${serviceId}::uuid`;
  return row?.id ?? null;
}

/** The definition ids of these services: a Map from service id to definition id. */
export async function definitionIdsOfServices(db, serviceIds) {
  if (serviceIds.length === 0) return new Map();
  const rows = await db.$queryRaw`SELECT service_id::text AS "serviceId", id::text AS id FROM rad_study_definition WHERE service_id = ANY(${serviceIds}::uuid[])`;
  return new Map(rows.map((x) => [x.serviceId, x.id]));
}

export async function definitionById(db, id) {
  const [row] = await db.$queryRaw`
    SELECT d.id::text AS id, d.service_id::text AS "serviceId", s.code, s.name, d.modality::text AS modality
      FROM rad_study_definition d JOIN billable_service s ON s.id = d.service_id WHERE d.id = ${id}::uuid`;
  return row ?? null;
}

/** All versions of a definition, newest first, with the values. */
export function versionsOf(db, definitionId) {
  return db.$queryRaw`
    SELECT id::text AS id, version, status::text AS status, effective_from::text AS "effectiveFrom", slot_minutes AS "slotMinutes", uses_contrast AS "usesContrast",
           preparation, template_technique AS "templateTechnique", template_findings AS "templateFindings", template_impression AS "templateImpression", note
      FROM rad_definition_version WHERE definition_id = ${definitionId}::uuid ORDER BY version DESC`;
}

// ---- Writers
export async function insertDefinition(tx, { serviceId, modality }) {
  const [row] = await tx.$queryRaw`INSERT INTO rad_study_definition (service_id, modality) VALUES (${serviceId}::uuid, ${modality}::rad_modality) RETURNING id::text AS id`;
  return row.id;
}

/** Writes an APPROVED version (naming its request); its id. */
export async function insertApprovedVersion(tx, { definitionId, version, effectiveFrom, note, approvalRequestId, c }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO rad_definition_version (definition_id, version, status, effective_from, slot_minutes, uses_contrast, preparation,
                                        template_technique, template_findings, template_impression, note, approval_request_id)
    VALUES (${definitionId}::uuid, ${version}, 'APPROVED', ${effectiveFrom}::date, ${c.slotMinutes}::int, ${c.usesContrast}, ${c.preparation},
            ${c.templateTechnique}, ${c.templateFindings}, ${c.templateImpression}, ${note}, ${approvalRequestId}::uuid) RETURNING id::text AS id`;
  return row.id;
}
