// Monthly measures of the death and LAMA case reviews (slice 37, M3): qa.reviews_due and qa.reviews_on_time.
// Due: DEATH and LAMA reviews (a referral review is another measure, and a VOID one never was a case) whose due_date (the guard's: 7 days after the event's hospital date) is in the
// month. On time: of those, CLOSED with the hospital date of closed_at on or before the due date. A review still OPEN is due and not on time, even if its day has not come yet.
// Counts only: no patient, department or finding leaves.
export const reviewMonthlyMeasures = () => [
  {
    code: "qa.reviews_due",
    hospital: async (db, { from, to }) => {
      const [r] = await db.$queryRaw`
        SELECT count(*)::int AS n FROM case_review
         WHERE kind IN ('DEATH', 'LAMA') AND status <> 'VOID' AND due_date BETWEEN ${from}::date AND ${to}::date`;
      return r.n;
    },
  },
  {
    code: "qa.reviews_on_time",
    hospital: async (db, { from, to }) => {
      const [r] = await db.$queryRaw`
        SELECT count(*)::int AS n FROM case_review
         WHERE kind IN ('DEATH', 'LAMA') AND status = 'CLOSED' AND due_date BETWEEN ${from}::date AND ${to}::date AND hospital_date(closed_at) <= due_date`;
      return r.n;
    },
  },
];
