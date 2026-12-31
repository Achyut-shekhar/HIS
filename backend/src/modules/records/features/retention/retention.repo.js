// The retention rules and their proposals (slice 26, E8): raw SQL. Rules are insert-only; a change is a new rule with a later effective date, entered when the proposal is approved.

/** Every rule, oldest effective date first, with who approved it (null for the four defaults). */
export function rulesWithApprover(db) {
  return db.$queryRaw`
    SELECT r.id::text AS id, r.class, r.years, r.minor_until_age AS "minorUntilAge", r.hold, r.effective_from::text AS "effectiveFrom", r.approved_at AS "approvedAt",
           s.id::text AS "approvedById", s.full_name AS "approvedByName"
      FROM mrd_retention_rule r LEFT JOIN staff s ON s.id = r.approved_by_staff_id ORDER BY r.effective_from, r.class`;
}

export async function ruleExists(db, { class: cls, effectiveFrom }) {
  const [r] = await db.$queryRaw`SELECT 1 AS one FROM mrd_retention_rule WHERE class = ${cls} AND effective_from = ${effectiveFrom}::date`;
  return Boolean(r);
}

/** The proposal of this class that waits for a decision: { proposalId, approvalRequestId } or null. */
export async function pendingProposalOf(db, cls) {
  const [r] = await db.$queryRaw`
    SELECT p.id::text AS "proposalId", a.id::text AS "approvalRequestId"
      FROM mrd_retention_proposal p JOIN approval_request a ON a.kind = 'records.retention_change' AND a.subject_id = p.id AND a.status = 'PENDING'
     WHERE p.class = ${cls} LIMIT 1`;
  return r ?? null;
}

export async function insertProposal(tx, { class: cls, hold, years, minorUntilAge, effectiveFrom, reason, staffId }) {
  const [r] = await tx.$queryRaw`
    INSERT INTO mrd_retention_proposal (class, hold, years, minor_until_age, effective_from, reason, proposed_by_staff_id)
    VALUES (${cls}, ${hold}, ${years}, ${minorUntilAge}, ${effectiveFrom}::date, ${reason}, ${staffId}::uuid) RETURNING id::text AS id`;
  return r.id;
}

export async function proposalById(db, id) {
  const [r] = await db.$queryRaw`
    SELECT p.id::text AS id, p.class, p.hold, p.years, p.minor_until_age AS "minorUntilAge", p.effective_from::text AS "effectiveFrom", p.reason, p.created_at AS "proposedAt",
           p.proposed_by_staff_id::text AS "proposedById", s.full_name AS "proposedByName"
      FROM mrd_retention_proposal p JOIN staff s ON s.id = p.proposed_by_staff_id WHERE p.id = ${id}::uuid`;
  return r ?? null;
}

export function insertRule(tx, { class: cls, hold, years, minorUntilAge, effectiveFrom, approvalRequestId, staffId }) {
  return tx.$executeRaw`
    INSERT INTO mrd_retention_rule (class, hold, years, minor_until_age, effective_from, approval_request_id, approved_by_staff_id, approved_at)
    VALUES (${cls}, ${hold}, ${years}, ${minorUntilAge}, ${effectiveFrom}::date, ${approvalRequestId}::uuid, ${staffId}::uuid, now())`;
}

export async function staffOfUser(db, userId) {
  const [r] = await db.$queryRaw`SELECT staff_id::text AS id FROM app_user WHERE id = ${userId}::uuid`;
  return r?.id ?? null;
}
