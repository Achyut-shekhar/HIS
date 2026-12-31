// Monthly measure ot.cases_closed (slice 37, M3): OT cases CLOSED (ot_case.closed_at) with a hospital date in the month, as the daily ot.surgeries. By doctor: the booking's surgeon
// (ot_booking.surgeon_staff_id). Counts only.
export const casesClosedMonthly = () => ({
  code: "ot.cases_closed",
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM ot_case WHERE status = 'CLOSED' AND hospital_date(closed_at) BETWEEN ${from}::date AND ${to}::date`;
    return r.n;
  },
  async byDoctor(db, { from, to }) {
    const rows = await db.$queryRaw`
      SELECT b.surgeon_staff_id::text AS staff_id, count(*)::int AS n FROM ot_case c JOIN ot_booking b ON b.id = c.booking_id
       WHERE c.status = 'CLOSED' AND hospital_date(c.closed_at) BETWEEN ${from}::date AND ${to}::date GROUP BY b.surgeon_staff_id`;
    return new Map(rows.filter((r) => r.n > 0).map((r) => [r.staff_id, r.n]));
  },
});
