// Red flag billing.not_billed (slice 36, E2): work done and not billed, from the billing_not_billed view (the same three lists as the Not billed screen: done
// with no charge, done after the charge was reversed, charge exceptions waiting). An item is older than `threshold` days when its date (the day the work was
// done, or the exception's date) is before today minus the threshold. One item per department (oldest first); the count is the number of records. No patient, visit
// or service name: only the department, how many, and the oldest date.
import { addDays } from "@his/shared/dates";

export const NOT_BILLED = "billing.not_billed";

export const notBilledSignal = () => ({
  code: NOT_BILLED,
  async evaluate(db, { today, threshold }) {
    const rows = await db.$queryRaw`
      SELECT coalesce(dep.name, 'No department') AS department, count(*)::int AS n, min(v.done_on)::text AS oldest
        FROM billing_not_billed v LEFT JOIN department dep ON dep.id = v.department_id
       WHERE v.done_on < ${addDays(today, -threshold)}::date
       GROUP BY dep.id, dep.name ORDER BY min(v.done_on), dep.name NULLS LAST`;
    const items = rows.map((r) => ({
      ref: r.department.slice(0, 60),
      label: `${r.n} ${r.n === 1 ? "item" : "items"} done and not billed, the oldest from ${r.oldest}`,
      ownerStaffId: null,
      since: r.oldest,
      linkKey: "not_billed",
      linkId: null,
    }));
    return { count: rows.reduce((a, r) => a + r.n, 0), items: items.slice(0, 50) };
  },
});
