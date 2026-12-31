// Monthly measures of the complaints (slice 37, M3): qa.complaints_due, qa.complaints_replied_on_time, qa.complaints_linked.
// A WITHDRAWN complaint is left out of all three (it was taken back; it is not owed a reply and is not a complaint to count).
// Due: reply_due_on is in the month. Replied on time: of those, replied_at is set and its hospital date is on or before reply_due_on (a complaint closed without a reply, which the
// database allows only when no contact was wanted, has no replied_at and is due but not replied).
// Linked: received in the month (received_on) and tied to an OPD visit or a stay. byDoctor: the linked visit's doctor, or the linked stay's consultant (a complaint with both counts
// for the visit's doctor only); a visit with no doctor yet adds no one. Counts only.
export const complaintMonthlyMeasures = () => [
  {
    code: "qa.complaints_due",
    hospital: async (db, { from, to }) => {
      const [r] = await db.$queryRaw`
        SELECT count(*)::int AS n FROM qa_complaint WHERE status <> 'WITHDRAWN' AND reply_due_on BETWEEN ${from}::date AND ${to}::date`;
      return r.n;
    },
  },
  {
    code: "qa.complaints_replied_on_time",
    hospital: async (db, { from, to }) => {
      const [r] = await db.$queryRaw`
        SELECT count(*)::int AS n FROM qa_complaint
         WHERE status <> 'WITHDRAWN' AND reply_due_on BETWEEN ${from}::date AND ${to}::date AND replied_at IS NOT NULL AND hospital_date(replied_at) <= reply_due_on`;
      return r.n;
    },
  },
  {
    code: "qa.complaints_linked",
    hospital: async (db, { from, to }) => {
      const [r] = await db.$queryRaw`
        SELECT count(*)::int AS n FROM qa_complaint
         WHERE status <> 'WITHDRAWN' AND received_on BETWEEN ${from}::date AND ${to}::date AND (encounter_id IS NOT NULL OR admission_id IS NOT NULL)`;
      return r.n;
    },
    byDoctor: async (db, { from, to }) => {
      const rows = await db.$queryRaw`
        SELECT COALESCE(e.doctor_staff_id, a.consultant_staff_id)::text AS "staffId", count(*)::int AS n
          FROM qa_complaint c
          LEFT JOIN encounter e ON e.id = c.encounter_id
          LEFT JOIN admission a ON a.id = c.admission_id
         WHERE c.status <> 'WITHDRAWN' AND c.received_on BETWEEN ${from}::date AND ${to}::date AND (c.encounter_id IS NOT NULL OR c.admission_id IS NOT NULL)
           AND COALESCE(e.doctor_staff_id, a.consultant_staff_id) IS NOT NULL
         GROUP BY 1 HAVING count(*) > 0`;
      return new Map(rows.map((r) => [r.staffId, r.n]));
    },
  },
];
