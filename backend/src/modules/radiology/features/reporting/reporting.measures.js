// Measure rad.studies_reported (slice 36, E3): studies whose report was released (verified by the radiologist) on a hospital date. Version 1 of a report is its
// release (later versions are amendments, with a reason, and are not new studies), counted by the hospital date of its release time.
export const radStudiesReportedMeasure = () => ({
  code: "rad.studies_reported",
  async count(db, { date }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM rad_report_version WHERE version_no = 1 AND hospital_date(released_at) = ${date}::date`;
    return r.n;
  },
});
