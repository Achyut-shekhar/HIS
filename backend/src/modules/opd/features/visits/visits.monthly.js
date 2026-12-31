// Monthly measures of OPD visits (slice 37, M3): opd.consultations, opd.consultations_new and opd.wait_median_minutes. The visits are encounters of type OPD with status COMPLETED and a
// service_date in the month (a visit that was cancelled, closed as not seen, or is still open is left out; an emergency or inpatient encounter is not an OPD visit).
//  - consultations: how many; by doctor: encounter.doctor_staff_id. consultations_new: of those, visit_type NEW.
//  - wait median: percentile_cont(0.5) of (called_at - token_issued_at) in minutes over those visits that have both, rounded to whole minutes; null with no such visit.
// Counts and minutes only.
const toMap = (rows) => new Map(rows.filter((r) => r.n > 0).map((r) => [r.staff_id, r.n]));

const consultations = (code, newOnly) => ({
  code,
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`
      SELECT count(*)::int AS n FROM encounter
       WHERE type = 'OPD' AND status = 'COMPLETED' AND service_date BETWEEN ${from}::date AND ${to}::date AND (NOT ${newOnly}::boolean OR visit_type = 'NEW')`;
    return r.n;
  },
  async byDoctor(db, { from, to }) {
    return toMap(
      await db.$queryRaw`
        SELECT doctor_staff_id::text AS staff_id, count(*)::int AS n FROM encounter
         WHERE type = 'OPD' AND status = 'COMPLETED' AND doctor_staff_id IS NOT NULL AND service_date BETWEEN ${from}::date AND ${to}::date AND (NOT ${newOnly}::boolean OR visit_type = 'NEW')
         GROUP BY doctor_staff_id`,
    );
  },
});

export const consultationsMonthly = () => consultations("opd.consultations", false);
export const consultationsNewMonthly = () => consultations("opd.consultations_new", true);

export const waitMedianMonthly = () => ({
  code: "opd.wait_median_minutes",
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`
      SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (called_at - token_issued_at)) / 60))::numeric)::int AS m
        FROM encounter
       WHERE type = 'OPD' AND status = 'COMPLETED' AND service_date BETWEEN ${from}::date AND ${to}::date AND called_at IS NOT NULL AND token_issued_at IS NOT NULL`;
    return r.m;
  },
});
