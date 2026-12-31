// Measure billing.collections (slice 36, E3): receipts less refunds paid on a hospital date, in paise. Receipts by the hospital date of their creation, refunds by
// the hospital date they were paid (PAID only), both the whole hospital (charges and deposits alike, as the day close counts). May be below zero (a day with more
// refunds paid than takings); never null (the source always exists).
import { fromDbSignedPaise } from "../../internal/signed-paise.js";

export const collectionsMeasure = () => ({
  code: "billing.collections",
  async count(db, { date }) {
    const [r] = await db.$queryRaw`
      SELECT (coalesce((SELECT sum(amount_paise) FROM receipt WHERE hospital_date(created_at) = ${date}::date), 0)
            - coalesce((SELECT sum(amount_paise) FROM billing_refund WHERE status = 'PAID' AND hospital_date(paid_at) = ${date}::date), 0))::text AS net`;
    return fromDbSignedPaise(r.net);
  },
});
