// The red-flag signal of biomedical waste (slice 36, E1/E2): facilities.waste_stored_long. Read only; any database handle.
// It counts the UNITS that hold waste bags not yet handed over (entry not voided, handover_id null) recorded MORE than `threshold` hours before `now` (the same strict "more than" as the
// shared wasteIsOver48Hours, with the threshold in place of 48). One item per unit with its bag count and the time of its oldest such entry. A handed-over or voided entry never counts.
// The owner is the waste in-charge role (no single person), so ownerStaffId is null. Bags carry no patient data.
import { RED_FLAG_ITEM_LIMITS } from "@his/shared/red-flag-rules";

const HOUR = 3_600_000;

export function wasteStoredLongSignal() {
  return {
    code: "facilities.waste_stored_long",
    evaluate: async (db, { now, threshold }) => {
      const rows = await db.$queryRaw`
        SELECT e.unit_id::text AS "unitId", u.name AS unit, e.bags, e.recorded_at AS "recordedAt"
          FROM fac_waste_entry e JOIN unit u ON u.id = e.unit_id
         WHERE e.voided_at IS NULL AND e.handover_id IS NULL
         ORDER BY e.unit_id, e.recorded_at`;
      const nowMs = new Date(now).getTime();
      const byUnit = new Map();
      for (const r of rows) {
        if (nowMs - r.recordedAt.getTime() <= threshold * HOUR) continue;
        const u = byUnit.get(r.unitId) ?? { unitId: r.unitId, unit: r.unit, bags: 0, oldest: r.recordedAt };
        u.bags += r.bags;
        if (r.recordedAt < u.oldest) u.oldest = r.recordedAt;
        byUnit.set(r.unitId, u);
      }
      const units = [...byUnit.values()].sort((a, b) => a.oldest - b.oldest || a.unit.localeCompare(b.unit) || (a.unitId < b.unitId ? -1 : 1));
      return {
        count: units.length,
        items: units.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax).map((u) => ({
          ref: u.unit.slice(0, RED_FLAG_ITEM_LIMITS.refMax),
          label: `${u.bags} ${u.bags === 1 ? "bag" : "bags"} waiting over ${threshold} hours, oldest ${Math.floor((nowMs - u.oldest.getTime()) / HOUR)} hours`.slice(0, RED_FLAG_ITEM_LIMITS.labelMax),
          ownerStaffId: null,
          since: u.oldest.toISOString(),
          linkKey: "waste_handover",
          linkId: null,
        })),
      };
    },
  };
}
