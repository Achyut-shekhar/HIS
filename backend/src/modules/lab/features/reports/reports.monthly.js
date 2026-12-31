// Monthly measure lab.tat_median_minutes (slice 37, M3): the median minutes from the sample being received in the lab (lab_sample.received_at) to the release of the result
// (version 1 of its report, lab_report_version.released_at; an amendment is a later version and no new result). Counted in the month of the release (hospital date, Asia/Kolkata).
// percentile_cont(0.5) over minutes, rounded half up to whole minutes; null when nothing was released in the month. A release stamped before the receipt (never expected) is left out.
export const labTatMonthlyMeasure = () => ({
  code: "lab.tat_median_minutes",
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`
      SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (v.released_at - s.received_at)) / 60))::numeric)::int AS minutes
        FROM lab_report_version v
        JOIN lab_result res ON res.id = v.result_id
        JOIN lab_sample s ON s.id = res.sample_id
       WHERE v.version_no = 1 AND s.received_at IS NOT NULL AND v.released_at >= s.received_at
         AND hospital_date(v.released_at) BETWEEN ${from}::date AND ${to}::date`;
    return r?.minutes ?? null;
  },
});
