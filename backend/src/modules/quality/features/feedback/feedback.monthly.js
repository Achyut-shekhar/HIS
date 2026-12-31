// Monthly measures of the patient feedback (slice 37, M3): qa.feedback_answers (responses received in the month) and qa.feedback_score_sum (the sum of their overall score, 1 to 5).
// received_on is the hospital date the response came in (online or a paper form). byDoctor groups by the response's doctor_staff_id (responses without a doctor add no one).
// Counts and sums only: no comment, patient or contact leaves.
const byDoctorOf = (select) => async (db, { from, to }) => {
  const rows = await select(db, from, to);
  return new Map(rows.map((r) => [r.staffId, r.n]));
};

export const feedbackMonthlyMeasures = () => [
  {
    code: "qa.feedback_answers",
    hospital: async (db, { from, to }) => {
      const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM qa_feedback_response WHERE received_on BETWEEN ${from}::date AND ${to}::date`;
      return r.n;
    },
    byDoctor: byDoctorOf((db, from, to) => db.$queryRaw`
      SELECT doctor_staff_id::text AS "staffId", count(*)::int AS n FROM qa_feedback_response
       WHERE doctor_staff_id IS NOT NULL AND received_on BETWEEN ${from}::date AND ${to}::date GROUP BY 1 HAVING count(*) > 0`),
  },
  {
    code: "qa.feedback_score_sum",
    hospital: async (db, { from, to }) => {
      const [r] = await db.$queryRaw`SELECT COALESCE(sum(overall), 0)::int AS n FROM qa_feedback_response WHERE received_on BETWEEN ${from}::date AND ${to}::date`;
      return r.n;
    },
    byDoctor: byDoctorOf((db, from, to) => db.$queryRaw`
      SELECT doctor_staff_id::text AS "staffId", sum(overall)::int AS n FROM qa_feedback_response
       WHERE doctor_staff_id IS NOT NULL AND received_on BETWEEN ${from}::date AND ${to}::date GROUP BY 1 HAVING sum(overall) > 0`),
  },
];
