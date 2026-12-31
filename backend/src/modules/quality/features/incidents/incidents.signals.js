// The red-flag signal of the incident work (slice 36, E1/E2): quality.incident_overdue. Read only; any database handle.
// It counts the investigations still being worked (status INVESTIGATING) and the not-done actions (status OPEN, on an incident that is not CLOSED or DECLINED) whose due date plus `threshold`
// days is before `today`; one item per investigation or action, longest overdue first. The days come from the shared daysBetween (a due date that is today is never overdue).
// The item names the incident NUMBER and the unit, never the description, the reporter (confidential) or the patient. The owner is the investigator or the action owner.
import { daysBetween } from "@his/shared/dates";
import { RED_FLAG_ITEM_LIMITS } from "@his/shared/red-flag-rules";

export function incidentOverdueSignal() {
  return {
    code: "quality.incident_overdue",
    evaluate: async (db, { today, threshold }) => {
      const investigations = await db.$queryRaw`
        SELECT i.id::text AS id, i.number, u.name AS unit, i.investigator_staff_id::text AS "ownerId", i.investigation_due_on::text AS "dueOn"
          FROM qa_incident i JOIN unit u ON u.id = i.unit_id
         WHERE i.status = 'INVESTIGATING' AND i.investigation_due_on < ${today}::date`;
      const actions = await db.$queryRaw`
        SELECT a.id::text AS id, i.id::text AS "incidentId", i.number, u.name AS unit, a.owner_staff_id::text AS "ownerId", a.due_on::text AS "dueOn"
          FROM qa_incident_action a JOIN qa_incident i ON i.id = a.incident_id JOIN unit u ON u.id = i.unit_id
         WHERE a.status = 'OPEN' AND i.status NOT IN ('CLOSED', 'DECLINED') AND a.due_on < ${today}::date`;
      const all = [
        ...investigations.map((r) => ({ what: "Investigation", incidentId: r.id, ...r })),
        ...actions.map((r) => ({ what: "Action", ...r })),
      ]
        .map((r) => ({ ...r, days: daysBetween(r.dueOn, today) }))
        .filter((r) => r.days > threshold)
        .sort((a, b) => b.days - a.days || a.number.localeCompare(b.number) || a.what.localeCompare(b.what) || (a.id < b.id ? -1 : 1));
      return {
        count: all.length,
        items: all.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax).map((r) => ({
          ref: r.number,
          label: `${r.what} ${r.days} ${r.days === 1 ? "day" : "days"} overdue, ${r.unit}`.slice(0, RED_FLAG_ITEM_LIMITS.labelMax),
          ownerStaffId: r.ownerId ?? null,
          since: r.dueOn,
          linkKey: "incident",
          linkId: r.incidentId,
        })),
      };
    },
  };
}
