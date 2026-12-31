// Monthly measures of the emergency department (slice 37, M3): ed.arrivals_month (ed_case.arrived_at with a hospital date in the month) and ed.returns_72h (of those, cases whose
// patient had another emergency arrival in the 72 hours before this arrival). Counts only; hospital-wide.
export const edArrivalsMonthly = () => ({
  code: "ed.arrivals_month",
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM ed_case WHERE hospital_date(arrived_at) BETWEEN ${from}::date AND ${to}::date`;
    return r.n;
  },
});

export const edReturnsMonthly = () => ({
  code: "ed.returns_72h",
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`
      SELECT count(*)::int AS n FROM ed_case a
       WHERE hospital_date(a.arrived_at) BETWEEN ${from}::date AND ${to}::date
         AND EXISTS (SELECT 1 FROM ed_case b WHERE b.patient_id = a.patient_id AND b.id <> a.id AND b.arrived_at < a.arrived_at AND b.arrived_at >= a.arrived_at - interval '72 hours')`;
    return r.n;
  },
});
