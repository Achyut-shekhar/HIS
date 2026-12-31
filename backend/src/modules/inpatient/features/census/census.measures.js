// Measures ipd.beds_occupied and ipd.beds_in_service (slice 36, E3): from the midnight census of the date (the latest SUCCEEDED version of its run, the one the
// bed-day charges stand on), summing its per-ward counts. In service is every bed the census counted that was not blocked (occupied, vacant and clean, reserved,
// to clean, being cleaned). Null when no census of that date has finished: the number is not ready, which is not the same as zero.
async function censusCounts(db, date) {
  const [r] = await db.$queryRaw`
    WITH run AS (SELECT id FROM census_run WHERE census_date = ${date}::date AND status = 'SUCCEEDED' ORDER BY version DESC LIMIT 1)
    SELECT (SELECT count(*) FROM run)::int AS runs,
           coalesce(sum(c.occupied), 0)::int AS occupied,
           coalesce(sum(c.occupied + c.vacant_clean + c.reserved + c.to_clean + c.cleaning), 0)::int AS "inService"
      FROM run LEFT JOIN census_unit_count c ON c.run_id = run.id`;
  return r.runs === 0 ? null : r;
}

export const bedsOccupiedMeasure = () => ({
  code: "ipd.beds_occupied",
  async count(db, { date }) {
    return (await censusCounts(db, date))?.occupied ?? null;
  },
});

export const bedsInServiceMeasure = () => ({
  code: "ipd.beds_in_service",
  async count(db, { date }) {
    return (await censusCounts(db, date))?.inService ?? null;
  },
});
