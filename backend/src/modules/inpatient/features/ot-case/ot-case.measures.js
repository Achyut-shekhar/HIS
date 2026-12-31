// Measure ot.surgeries (slice 36, E3): OT cases completed on a hospital date, a case being completed when it is CLOSED (closed_at, the moment the three OT charges are
// posted). A case still in progress is not counted yet.
export const otSurgeriesMeasure = () => ({
  code: "ot.surgeries",
  async count(db, { date }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM ot_case WHERE status = 'CLOSED' AND hospital_date(closed_at) = ${date}::date`;
    return r.n;
  },
});
