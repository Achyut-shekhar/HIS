// The early-warning scale master as the server reads it (tables ews_scale_version, ews_scale_band): the LATEST version, rebuilt into the
// shape the shared rules take (shared/ews-rules.js: { version, status, name, thresholds, intervalMinutes, bands }). New observations
// are scored against the latest version; each stores the version it was scored with.

/** { id, version, status, provisional, name, thresholds, intervalMinutes, bands } of the latest scale version. */
export async function loadScale(db) {
  const [v] = await db.$queryRaw`
    SELECT id::text AS id, version, status, name, medium_from AS "medium", high_from AS "high", single_parameter_points AS "single",
           interval_zero_min AS "zero", interval_low_min AS "low", interval_low_medium_min AS "lowMedium", interval_medium_min AS "mediumInterval",
           interval_high_min AS "highInterval"
      FROM ews_scale_version ORDER BY version DESC LIMIT 1`;
  if (!v) throw new Error("the early-warning scale is not set up: run the platform seed (npm run db:seed)");
  const bands = await db.$queryRaw`SELECT parameter, low, high, points FROM ews_scale_band WHERE version_id = ${v.id}::uuid ORDER BY parameter, low NULLS FIRST`;
  return {
    id: v.id,
    version: v.version,
    status: v.status,
    provisional: v.status !== "APPROVED",
    name: v.name,
    thresholds: { medium: v.medium, high: v.high, singleParameterPoints: v.single },
    intervalMinutes: { ZERO: v.zero, LOW: v.low, LOW_MEDIUM: v.lowMedium, MEDIUM: v.mediumInterval, HIGH: v.highInterval },
    bands,
  };
}

/** The scale block of an answer: { version, status, provisional, name }. */
export const scaleView = (s) => ({ version: s.version, status: s.status, provisional: s.provisional, name: s.name });
