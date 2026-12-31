// Measures ed.arrivals and ed.admitted (slice 36, E3). A case belongs to the hospital date of its arrival time (ed_case.arrived_at): a late entry of an arrival
// (registerCase with `arrivedAt`) lands on the date it arrived. Admitted: the case's disposition is ADMIT (a disposition never changes once written).
export const edArrivalsMeasure = () => ({
  code: "ed.arrivals",
  async count(db, { date }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM ed_case WHERE hospital_date(arrived_at) = ${date}::date`;
    return r.n;
  },
});

export const edAdmittedMeasure = () => ({
  code: "ed.admitted",
  async count(db, { date }) {
    const [r] = await db.$queryRaw`
      SELECT count(*)::int AS n FROM ed_case c JOIN ed_disposition x ON x.ed_case_id = c.id WHERE hospital_date(c.arrived_at) = ${date}::date AND x.kind = 'ADMIT'`;
    return r.n;
  },
});
