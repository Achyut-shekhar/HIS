// Red flag opd.visits_left_open (slice 36, E2) and the measure opd.visits. The left-open rule is that of the Visits left open list (visits.repo.js leftOpenVisits):
// OPD visits REGISTERED, WAITING or IN_CONSULTATION whose service date has passed; the signal asks for those `threshold` or more days before today. One item per
// department (oldest first); the count is the number of visits. Items carry the department and how many only (no patient, visit number or doctor).
import { addDays } from "@his/shared/dates";

export const VISITS_LEFT_OPEN = "opd.visits_left_open";

export const visitsLeftOpenSignal = () => ({
  code: VISITS_LEFT_OPEN,
  async evaluate(db, { today, threshold }) {
    const rows = await db.$queryRaw`
      SELECT d.name AS department, count(*)::int AS n, min(e.service_date)::text AS oldest
        FROM encounter e JOIN department d ON d.id = e.department_id
       WHERE e.type = 'OPD' AND e.status IN ('REGISTERED', 'WAITING', 'IN_CONSULTATION') AND e.service_date <= ${addDays(today, -threshold)}::date
       GROUP BY d.id, d.name ORDER BY min(e.service_date), d.name`;
    const items = rows.map((r) => ({
      ref: r.department.slice(0, 60),
      label: `${r.n} OPD ${r.n === 1 ? "visit" : "visits"} still open, the oldest from ${r.oldest}`,
      ownerStaffId: null,
      since: r.oldest,
      linkKey: "visits_left_open",
      linkId: null,
    }));
    return { count: rows.reduce((a, r) => a + r.n, 0), items: items.slice(0, 50) };
  },
});

/** opd.visits: OPD visits dated `date`, not cancelled (a visit closed as not seen still came; a cancelled one is left out, even if cancelled later: the recount then restates). */
export const opdVisitsMeasure = () => ({
  code: "opd.visits",
  async count(db, { date }) {
    const [r] = await db.$queryRaw`SELECT count(*)::int AS n FROM encounter WHERE type = 'OPD' AND status <> 'CANCELLED' AND service_date = ${date}::date`;
    return r.n;
  },
});
