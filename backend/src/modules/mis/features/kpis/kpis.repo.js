// The SQL of the KPI dictionary (slice 37, M4): proposals (the subject of the approval), signed versions and the pending ones. Rows are only ever inserted (HIS44 otherwise).

const VERSION = `v.id::text AS id, v.code, v.version, v.meaning, v.numerator, v.denominator, v.exclusions, v.target, v.formula_version AS "formulaVersion", v.reason,
  v.proposed_by_staff_id::text AS "proposedById", pb.full_name AS "proposedByName", v.signed_by_staff_id::text AS "signedById", sb.full_name AS "signedByName",
  v.signed_at AS "signedAt", v.approval_request_id::text AS "approvalId"`;
const FROM_VERSION = `FROM mis_kpi_definition_version v LEFT JOIN staff pb ON pb.id = v.proposed_by_staff_id LEFT JOIN staff sb ON sb.id = v.signed_by_staff_id`;

/** The newest signed version of each KPI: [version rows]. */
export function currentVersions(db) {
  return db.$queryRawUnsafe(`SELECT DISTINCT ON (v.code) ${VERSION} ${FROM_VERSION} ORDER BY v.code, v.version DESC`);
}

/** Every signed version of one KPI, newest first. */
export function versionsOf(db, code) {
  return db.$queryRawUnsafe(`SELECT ${VERSION} ${FROM_VERSION} WHERE v.code = $1 ORDER BY v.version DESC`, code);
}

/** The newest signed version of one KPI, or null. */
export async function latestVersion(db, code) {
  const [row] = await db.$queryRawUnsafe(`SELECT ${VERSION} ${FROM_VERSION} WHERE v.code = $1 ORDER BY v.version DESC LIMIT 1`, code);
  return row ?? null;
}

/** The proposals waiting for a signature, one per KPI at most: [{ code, approvalId, proposalId, proposedAt, proposedById, proposedByName }]. */
export function pendingProposals(db) {
  return db.$queryRaw`
    SELECT p.code, r.id::text AS "approvalId", p.id::text AS "proposalId", r.created_at AS "proposedAt", p.proposed_by_staff_id::text AS "proposedById", st.full_name AS "proposedByName"
      FROM mis_kpi_proposal p JOIN approval_request r ON r.kind = 'mis.kpi_definition' AND r.subject_id = p.id AND r.status::text = 'PENDING'
      LEFT JOIN staff st ON st.id = p.proposed_by_staff_id`;
}

export async function pendingOf(db, code) {
  const [row] = await db.$queryRaw`
    SELECT r.id::text AS "approvalId" FROM mis_kpi_proposal p JOIN approval_request r ON r.kind = 'mis.kpi_definition' AND r.subject_id = p.id AND r.status::text = 'PENDING' WHERE p.code = ${code} LIMIT 1`;
  return row ?? null;
}

export async function insertProposal(tx, p) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_kpi_proposal (code, meaning, numerator, denominator, exclusions, target, formula_version, reason, proposed_by_staff_id)
    VALUES (${p.code}, ${p.meaning}, ${p.numerator}, ${p.denominator}, ${p.exclusions}, ${p.target}::int, ${p.formulaVersion}::int, ${p.reason}, ${p.proposedById}::uuid) RETURNING id::text AS id`;
  return row.id;
}

export async function proposalById(db, id) {
  const [row] = await db.$queryRaw`
    SELECT p.id::text AS id, p.code, p.meaning, p.numerator, p.denominator, p.exclusions, p.target, p.formula_version AS "formulaVersion", p.reason,
           p.proposed_by_staff_id::text AS "proposedById", st.full_name AS "proposedByName", p.created_at AS "proposedAt"
      FROM mis_kpi_proposal p LEFT JOIN staff st ON st.id = p.proposed_by_staff_id WHERE p.id = ${id}::uuid`;
  return row ?? null;
}

export async function insertVersion(tx, v) {
  const [row] = await tx.$queryRaw`
    INSERT INTO mis_kpi_definition_version (code, version, meaning, numerator, denominator, exclusions, target, formula_version, reason, proposal_id, proposed_by_staff_id, signed_by_staff_id, signed_at, approval_request_id)
    VALUES (${v.code}, ${v.version}::int, ${v.meaning}, ${v.numerator}, ${v.denominator}, ${v.exclusions}, ${v.target}::int, ${v.formulaVersion}::int, ${v.reason}, ${v.proposalId}::uuid,
            ${v.proposedById}::uuid, ${v.signedById}::uuid, ${v.signedAt}::timestamptz, ${v.approvalId}::uuid) RETURNING id::text AS id`;
  return row.id;
}

/** The staff record of a login (null when it has none). */
export async function staffOfUser(db, userId) {
  const [row] = await db.$queryRaw`SELECT public.his_user_staff_id(${userId}::uuid)::text AS id`;
  return row?.id ?? null;
}
