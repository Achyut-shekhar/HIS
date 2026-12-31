// The red-flag signals of the licences and statutory duties (slice 36, E1/E2): facilities.licence_expired and facilities.duty_overdue. Read only; any database handle.
// Both use the digest code the Expired licences list uses (expiredLicencesOn, overdueDutiesOn: the shared rules licenceStanding, daysExpired and dutyDaysOverdue), then keep the ones past
// `threshold` days (daysSince > threshold), so the flag, the list and the alerts agree. The item names the licence or duty NAME and kind; the owner is the licence or duty owner.
import { DUTY_KIND_LABELS, LICENCE_KIND_LABELS } from "@his/shared/facilities-compliance-rules";
import { RED_FLAG_ITEM_LIMITS } from "@his/shared/red-flag-rules";
import { expiredLicencesOn, overdueDutiesOn } from "./compliance.digest.js";

const days = (n) => `${n} ${n === 1 ? "day" : "days"}`;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function licenceExpiredSignal() {
  return {
    code: "facilities.licence_expired",
    evaluate: async (db, { today, threshold }) => {
      const rows = (await expiredLicencesOn(db, today)).filter((l) => l.daysSince > threshold);
      return {
        count: rows.length,
        items: rows.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax).map((l) => ({
          ref: cut(l.name, RED_FLAG_ITEM_LIMITS.refMax),
          label: cut(`${LICENCE_KIND_LABELS[l.kind] ?? "Licence"}: expired ${days(l.daysSince)} ago`, RED_FLAG_ITEM_LIMITS.labelMax),
          ownerStaffId: l.ownerStaffId ?? null,
          since: l.expiredOn,
          linkKey: "licence",
          linkId: l.id,
        })),
      };
    },
  };
}

export function dutyOverdueSignal() {
  return {
    code: "facilities.duty_overdue",
    evaluate: async (db, { today, threshold }) => {
      const rows = (await overdueDutiesOn(db, today)).filter((d) => d.daysSince > threshold);
      return {
        count: rows.length,
        items: rows.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax).map((d) => ({
          ref: cut(d.name, RED_FLAG_ITEM_LIMITS.refMax),
          label: cut(`${DUTY_KIND_LABELS[d.kind] ?? "Duty"}: ${days(d.daysSince)} overdue`, RED_FLAG_ITEM_LIMITS.labelMax),
          ownerStaffId: d.ownerStaffId ?? null,
          since: d.dueOn,
          linkKey: "duty",
          linkId: d.id,
        })),
      };
    },
  };
}
