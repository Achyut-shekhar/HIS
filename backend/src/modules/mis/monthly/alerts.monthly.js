// The mis module's own monthly measures (slice 37, M3), counted from the platform alert tables: the lab and radiology critical-value alerts raised in the month, and how many were acknowledged before their first
// level's due time (MM12). It counts alerts and nothing else: no title, no patient. A cancelled alert is left out of both counts (its source was withdrawn). An alert is "on time" when someone acknowledged it, it was never
// escalated by the clock (an escalation after the raise happens only once a level's due time has passed; a level with nobody to tell is skipped at the instant of the raise, which is not a late
// acknowledgement), and the acknowledgement came no later than the due time of the level it was at.
const CRITICAL_KINDS = ["lab.critical_value", "radiology.critical_finding"];

async function counts(db, { from, to }) {
  const [row] = await db.$queryRaw`
    SELECT count(*)::int AS raised,
           count(*) FILTER (
             WHERE a.acknowledged_at IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM alert_event e WHERE e.alert_id = a.id AND e.kind = 'ESCALATED' AND e.at > a.raised_at)
               AND (a.level_due_at IS NULL OR a.acknowledged_at <= a.level_due_at))::int AS "onTime"
      FROM alert a
     WHERE a.kind = ANY(${CRITICAL_KINDS}::text[]) AND a.status <> 'CANCELLED'
       AND public.hospital_date(a.raised_at) BETWEEN ${from}::date AND ${to}::date`;
  return row;
}

export const alertsMonthly = Object.freeze([
  Object.freeze({ code: "alerts.critical_raised", hospital: async (db, range) => (await counts(db, range)).raised }),
  Object.freeze({ code: "alerts.critical_on_time", hospital: async (db, range) => (await counts(db, range)).onTime }),
]);
