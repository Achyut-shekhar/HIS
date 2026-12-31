// The billing settings (slice 28, E6): the one row of billing_setting. Raw SQL.
/** { interimEveryDays, version, changedAt, changedBy } of the one row; changedAt and changedBy are null until it is first changed. */
export async function readSettings(db) {
  const [r] = await db.$queryRaw`
    SELECT s.interim_every_days AS "interimEveryDays", s.version, s.updated_at AS "updatedAt",
           coalesce(his_user_staff_id(s.updated_by_id)::text, s.updated_by_id::text) AS "staffId", coalesce(his_user_staff_name(s.updated_by_id), u.display_name) AS "fullName"
      FROM billing_setting s LEFT JOIN app_user u ON u.id = s.updated_by_id`;
  return {
    interimEveryDays: r.interimEveryDays,
    version: r.version,
    changedAt: r.version > 0 && r.updatedAt ? r.updatedAt.toISOString() : null,
    changedBy: r.version > 0 && r.staffId ? { staffId: r.staffId, fullName: r.fullName } : null,
  };
}

/** Sets N if the row is still at `version`: true when it changed, false for a stale version. */
export async function updateSettings(tx, { interimEveryDays, version }) {
  const n = await tx.$executeRaw`UPDATE billing_setting SET interim_every_days = ${interimEveryDays}, version = version + 1 WHERE version = ${version}`;
  return n === 1;
}
