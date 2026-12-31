// Measures ipd.admissions, ipd.admissions_from_opd, ipd.discharges, ipd.deaths and ipd.lama (slice 36, E3).
//  - Admissions: admission records started on the hospital date (admission.started_at), the cancelled ones left out. From OPD: of those, the admission request came from
//    an OPD visit (the others came from the emergency department).
//  - Stays that ended: one admission_end row per ended stay, by the hospital date of its ended_at and its kind (DISCHARGED, DEATH, LAMA). A referral out or an
//    absconding is not one of the three numbers.
const endedMeasure = (code, kind) => ({
  code,
  async count(db, { date }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM admission_end WHERE kind = ${kind}::admission_end_kind AND hospital_date(ended_at) = ${date}::date`;
    return r.n;
  },
});

export const admissionsMeasure = () => ({
  code: "ipd.admissions",
  async count(db, { date }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM admission WHERE status <> 'CANCELLED' AND hospital_date(started_at) = ${date}::date`;
    return r.n;
  },
});

export const admissionsFromOpdMeasure = () => ({
  code: "ipd.admissions_from_opd",
  async count(db, { date }) {
    const [r] = await db.$queryRaw`
      SELECT count(*)::int AS n FROM admission a
        JOIN admission_request q ON q.id = a.admission_request_id JOIN encounter se ON se.id = q.source_encounter_id
       WHERE a.status <> 'CANCELLED' AND hospital_date(a.started_at) = ${date}::date AND se.type = 'OPD'`;
    return r.n;
  },
});

export const dischargesMeasure = () => endedMeasure("ipd.discharges", "DISCHARGED");
export const deathsMeasure = () => endedMeasure("ipd.deaths", "DEATH");
export const lamaMeasure = () => endedMeasure("ipd.lama", "LAMA");
