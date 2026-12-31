// platform.alert_unacknowledged (slice 36, E2): open alerts at their last level for more than `threshold` hours. Lists the KIND of alert and its level, never its title (a title names a department or a number, and the
// reader opens the alert itself if they may). The digest's own alert (mis.digest) is left out: it is told, not acknowledged on a clock, and it would flag itself. Items are the oldest first.
import { ALERT_KINDS, ALERT_KIND_LABELS, nextLevel } from "@his/shared/alert-rules";
import { RED_FLAG_ITEM_LIMITS } from "@his/shared/red-flag-rules";

const HOUR = 3_600_000;

export const alertUnacknowledgedSignal = Object.freeze({
  code: "platform.alert_unacknowledged",
  async evaluate(db, { now, threshold }) {
    const rows = await db.$queryRaw`
      SELECT id::text AS id, kind, level, level_started_at AS "levelStartedAt" FROM alert WHERE status = 'OPEN' AND kind <> 'mis.digest' ORDER BY level_started_at, id`;
    const cutoff = now.getTime() - threshold * HOUR;
    const stuck = rows.filter((r) => Object.hasOwn(ALERT_KINDS, r.kind) && nextLevel(r.kind, r.level) === null && new Date(r.levelStartedAt).getTime() < cutoff);
    return {
      count: stuck.length,
      items: stuck.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax).map((r) => ({
        ref: (ALERT_KIND_LABELS[r.kind] ?? r.kind).slice(0, RED_FLAG_ITEM_LIMITS.refMax),
        label: `${ALERT_KIND_LABELS[r.kind] ?? r.kind}, level ${r.level}: nobody has acknowledged it`.slice(0, RED_FLAG_ITEM_LIMITS.labelMax),
        ownerStaffId: null,
        since: new Date(r.levelStartedAt).toISOString(),
        linkKey: "alert",
        linkId: r.id,
      })),
    };
  },
});
