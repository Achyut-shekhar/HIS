// The red-flag signal of the death and LAMA reviews (slice 36, E1/E2): quality.review_overdue. Read only; any database handle (a transaction or the client).
// It counts the OPEN death and LAMA case reviews whose event (the moment the case was queued: openReviewCase opens it in the event's own transaction) is MORE than `threshold`
// hospital days before `today`. The days are counted with the shared daysBetween, so a review queued exactly `threshold` days ago does not count and one more day does.
// No patient data leaves: the item names the kind and the department and carries the event DATE only, never a name, UHID or finding.
import { daysBetween, hospitalDate } from "@his/shared/dates";
import { RED_FLAG_ITEM_LIMITS } from "@his/shared/red-flag-rules";

const KIND_TITLE = { DEATH: "Death review", LAMA: "LAMA review" };

export function reviewOverdueSignal() {
  return {
    code: "quality.review_overdue",
    evaluate: async (db, { today, threshold }) => {
      const rows = await db.$queryRaw`
        SELECT r.id::text AS id, r.kind, r.event_at AS "eventAt", d.name AS department
          FROM case_review r JOIN department d ON d.id = r.department_id
         WHERE r.status = 'OPEN' AND r.kind IN ('DEATH', 'LAMA')
         ORDER BY r.event_at, r.id`;
      const late = [];
      for (const r of rows) {
        const queuedOn = hospitalDate(r.eventAt);
        const days = daysBetween(queuedOn, today);
        if (days > threshold) late.push({ ...r, queuedOn, days });
      }
      late.sort((a, b) => b.days - a.days || (a.id < b.id ? -1 : 1));
      return {
        count: late.length,
        items: late.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax).map((r) => ({
          ref: `${KIND_TITLE[r.kind]} of ${r.queuedOn}`,
          label: `${KIND_TITLE[r.kind]}, ${r.department}: queued ${r.days} days ago, not closed`.slice(0, RED_FLAG_ITEM_LIMITS.labelMax),
          ownerStaffId: null,
          since: r.queuedOn,
          linkKey: "review",
          linkId: r.id,
        })),
      };
    },
  };
}
