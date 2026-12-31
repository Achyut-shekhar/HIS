// Monthly measure rad.tat_median_minutes (slice 37, M3): the median minutes from the study being done to the first released report. The report is version 1 of the booking's report
// (rad_report_version.released_at; an amendment is a later version); the study's done time is rad_booking.finished_at, and when a booking has none, its booked start (starts_at).
// (A finished study always has finished_at, so the fallback is a safety net.) Counted in the month of the release (hospital date, Asia/Kolkata). percentile_cont(0.5) over minutes,
// rounded half up to whole minutes; null when nothing was released in the month. A release stamped before the study time is left out.
export const radTatMonthlyMeasure = () => ({
  code: "rad.tat_median_minutes",
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`
      SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (v.released_at - COALESCE(b.finished_at, b.starts_at))) / 60))::numeric)::int AS minutes
        FROM rad_report_version v
        JOIN rad_booking b ON b.id = v.booking_id
       WHERE v.version_no = 1 AND v.released_at >= COALESCE(b.finished_at, b.starts_at)
         AND hospital_date(v.released_at) BETWEEN ${from}::date AND ${to}::date`;
    return r?.minutes ?? null;
  },
});
