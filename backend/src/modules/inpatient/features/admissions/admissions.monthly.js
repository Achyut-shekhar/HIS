// Monthly measures of the inpatient stays (slice 37, M3): ip.stays_ended, ip.stays_ended_death, ip.stays_ended_lama, ip.stay_days_tenths, ip.admissions, ip.readmissions_30d.
// `from` and `to` are the month's first and last hospital dates (inclusive); a timestamp belongs to the month of its hospital date (Asia/Kolkata). Counts only, no patient data.
//  - Stays ended: admission_end rows whose ended_at falls in the month (every kind; DEATH and LAMA are the kinds of the second and third).
//  - Stay days (tenths): over those stays, (admission_end.ended_at - admission.started_at) in tenths of a day, each stay rounded half up.
//  - Admissions: admission rows started_at in the month, the cancelled left out.
//  - Readmissions: of those admissions, the ones whose patient had ANOTHER admission end (admission_end.ended_at, any kind) in the 30 days up to the start.
// byDoctor groups by admission.consultant_staff_id (the consultant now; a change of consultant moves the stay with it) and keeps only values above 0.

const toMap = (rows) => new Map(rows.filter((r) => r.n > 0).map((r) => [r.staff_id, r.n]));

const endedCount = (kind) => async (db, { from, to }) => {
  const [r] = await db.$queryRaw`
    SELECT count(*)::int AS n FROM admission_end e
     WHERE (${kind}::text IS NULL OR e.kind = ${kind}::admission_end_kind) AND hospital_date(e.ended_at) BETWEEN ${from}::date AND ${to}::date`;
  return r.n;
};
const endedByDoctor = (kind) => async (db, { from, to }) =>
  toMap(
    await db.$queryRaw`
      SELECT a.consultant_staff_id::text AS staff_id, count(*)::int AS n FROM admission_end e JOIN admission a ON a.id = e.admission_id
       WHERE (${kind}::text IS NULL OR e.kind = ${kind}::admission_end_kind) AND hospital_date(e.ended_at) BETWEEN ${from}::date AND ${to}::date
       GROUP BY a.consultant_staff_id`,
  );

const ended = (code, kind) => ({ code, hospital: endedCount(kind), byDoctor: endedByDoctor(kind) });

export const staysEndedMonthly = () => ended("ip.stays_ended", null);
export const staysEndedDeathMonthly = () => ended("ip.stays_ended_death", "DEATH");
export const staysEndedLamaMonthly = () => ended("ip.stays_ended_lama", "LAMA");

export const stayDaysTenthsMonthly = () => ({
  code: "ip.stay_days_tenths",
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`
      SELECT coalesce(sum(floor(extract(epoch FROM (e.ended_at - a.started_at))::numeric / 8640 + 0.5)), 0)::int AS n
        FROM admission_end e JOIN admission a ON a.id = e.admission_id WHERE hospital_date(e.ended_at) BETWEEN ${from}::date AND ${to}::date`;
    return r.n;
  },
  async byDoctor(db, { from, to }) {
    return toMap(
      await db.$queryRaw`
        SELECT a.consultant_staff_id::text AS staff_id, sum(floor(extract(epoch FROM (e.ended_at - a.started_at))::numeric / 8640 + 0.5))::int AS n
          FROM admission_end e JOIN admission a ON a.id = e.admission_id WHERE hospital_date(e.ended_at) BETWEEN ${from}::date AND ${to}::date
         GROUP BY a.consultant_staff_id`,
    );
  },
});

export const admissionsMonthly = () => ({
  code: "ip.admissions",
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM admission WHERE status <> 'CANCELLED' AND hospital_date(started_at) BETWEEN ${from}::date AND ${to}::date`;
    return r.n;
  },
  async byDoctor(db, { from, to }) {
    return toMap(
      await db.$queryRaw`
        SELECT consultant_staff_id::text AS staff_id, count(*)::int AS n FROM admission
         WHERE status <> 'CANCELLED' AND hospital_date(started_at) BETWEEN ${from}::date AND ${to}::date GROUP BY consultant_staff_id`,
    );
  },
});

export const readmissionsMonthly = () => ({
  code: "ip.readmissions_30d",
  async hospital(db, { from, to }) {
    const [r] = await db.$queryRaw`
      SELECT count(*)::int AS n FROM admission a
       WHERE a.status <> 'CANCELLED' AND hospital_date(a.started_at) BETWEEN ${from}::date AND ${to}::date
         AND EXISTS (SELECT 1 FROM admission_end e WHERE e.patient_id = a.patient_id AND e.admission_id <> a.id
                        AND e.ended_at <= a.started_at AND e.ended_at >= a.started_at - interval '30 days')`;
    return r.n;
  },
});
