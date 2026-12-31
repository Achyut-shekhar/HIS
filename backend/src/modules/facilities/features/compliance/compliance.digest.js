// What the digest (Quality and governance) and the Expired licences list read (spec E6): the licences expired on a date and the duties overdue on it. Both judge with the shared rules
// (licenceStanding, daysExpired, dutyDaysOverdue), never with SQL of their own, so the list, the flags and the alerts agree. They take any database handle (a transaction or the client) and read only.
import { daysExpired, dutyDaysOverdue, flaggedTerm, licenceStanding } from "@his/shared/facilities-compliance-rules";
import * as repo from "./compliance.repo.js";

const groupTerms = (terms) => {
  const m = new Map();
  for (const t of terms) m.set(t.licenceId, [...(m.get(t.licenceId) ?? []), t]);
  return m;
};

/**
 * The ACTIVE licences that are expired on `date` (YYYY-MM-DD): no term in force and a term ended before it. Longest expired first, then by name.
 * [{ id, name, kind, ownerStaffId, expiredOn (the last day the licence was valid), daysSince (1 the day after) }].
 */
export async function expiredLicencesOn(db, date) {
  const [licences, terms] = await Promise.all([repo.activeLicences(db), repo.termsOfActiveLicences(db)]);
  const termsBy = groupTerms(terms);
  const out = [];
  for (const l of licences) {
    const ts = termsBy.get(l.id) ?? [];
    if (licenceStanding(ts, date) !== "EXPIRED") continue;
    out.push({ id: l.id, name: l.name, kind: l.kind, ownerStaffId: l.ownerId, expiredOn: flaggedTerm(ts, date).validUntil, daysSince: daysExpired(ts, date) });
  }
  return out.sort((a, b) => b.daysSince - a.daysSince || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/**
 * The active duties overdue on `date`: the next due date is before it. Longest overdue first, then by name.
 * [{ id, name, kind, ownerStaffId, dueOn, daysSince (1 the day after the due date) }].
 */
export async function overdueDutiesOn(db, date) {
  const out = [];
  for (const d of await repo.activeDuties(db)) {
    const daysSince = dutyDaysOverdue({ active: true, dueOn: d.dueOn }, date);
    if (daysSince !== null) out.push({ id: d.id, name: d.name, kind: d.kind, ownerStaffId: d.ownerId, dueOn: d.dueOn, daysSince });
  }
  return out.sort((a, b) => b.daysSince - a.daysSince || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}
