// Monthly measures of the incident work (slice 37, M3): qa.incidents, qa.incidents_serious, qa.falls, qa.medication_errors, qa.pressure_injuries.
// All read qa_incident: an incident counts in the month of its reported_at (the instant of the report), as a hospital date (Asia/Kolkata). A DECLINED incident (not an
// incident, or a duplicate of another report) is left out. The category is the graded one when the quality team has graded it, else the one the reporter chose. "Serious" is the
// column the guard sets (reported or graded harm SEVERE or DEATH). Counts only: no number, unit, reporter, patient or text leaves.
const countWhere = (db, { from, to }, category) =>
  db.$queryRaw`
    SELECT count(*)::int AS n FROM qa_incident
     WHERE status <> 'DECLINED' AND hospital_date(reported_at) BETWEEN ${from}::date AND ${to}::date
       AND (${category}::text IS NULL OR COALESCE(graded_category, category) = ${category}::text)`;

const ofCategory = (code, category) => ({ code, hospital: async (db, month) => (await countWhere(db, month, category))[0].n });

export const incidentMonthlyMeasures = () => [
  ofCategory("qa.incidents", null),
  {
    code: "qa.incidents_serious",
    hospital: async (db, { from, to }) => {
      const [r] = await db.$queryRaw`
        SELECT count(*)::int AS n FROM qa_incident
         WHERE status <> 'DECLINED' AND serious AND hospital_date(reported_at) BETWEEN ${from}::date AND ${to}::date`;
      return r.n;
    },
  },
  ofCategory("qa.falls", "PATIENT_FALL"),
  ofCategory("qa.medication_errors", "MEDICATION_ERROR"),
  ofCategory("qa.pressure_injuries", "PRESSURE_INJURY"),
];
