// Measure patients.registrations (slice 36, E3): patients registered on a hospital date (by the hospital date of the record's creation), the ones merged away left
// out (so merging a duplicate later lowers the count of the date it was registered: a restatement). Unidentified emergency patients are patients too and count.
export const registrationsMeasure = () => ({
  code: "patients.registrations",
  async count(db, { date }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM patient WHERE status <> 'MERGED' AND hospital_date(created_at) = ${date}::date`;
    return r.n;
  },
});
