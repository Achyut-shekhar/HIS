// The calendar, the alerts, "my licences and duties", the menu counts and the pickers (spec E5, E6). Everything is judged with the shared rules (calendarItems, licenceFlags, dutyFlags) on the hospital
// date of the app clock, so a screen is right even when a job is late. Nobody is messaged about an alert (FB21).
import { calendarItems, dutyFlags, licenceFlags } from "@his/shared/facilities-compliance-rules";
import { problems } from "#platform/http/problem.js";
import { todayOf } from "../../internal/facilities-common.js";
import { mayRead, mayWork } from "./compliance-scope.js";
import { alertView, decodeCursor, encodeCursor, PAGE, staffRef } from "./compliance-views.js";
import * as repo from "./compliance.repo.js";

const groupTerms = (terms) => {
  const m = new Map();
  for (const t of terms) m.set(t.licenceId, [...(m.get(t.licenceId) ?? []), { validFrom: t.validFrom, validUntil: t.validUntil }]);
  return m;
};

/** POST /facilities/compliance/calendar: { from, to, items } up to 12 months (the contract refuses more). Every item carries its owner. */
export async function calendar({ prisma, body }) {
  const [licences, duties, terms] = await Promise.all([repo.licenceRows(prisma, { state: "ACTIVE" }), repo.dutyRows(prisma, { active: "ACTIVE" }), repo.termsOfActiveLicences(prisma)]);
  const termsBy = groupTerms(terms);
  const filter = {};
  if (body.ownerId) filter.ownerId = body.ownerId;
  if (body.unitId) filter.unitId = body.unitId;
  if (body.kind) filter.kind = body.kind;
  const items = calendarItems(
    {
      licences: licences.map((l) => ({ id: l.id, name: l.name, kind: l.kind, ownerId: l.ownerId, unitId: l.unitId, state: l.state, leadDays: l.leadDays, terms: termsBy.get(l.id) ?? [] })),
      duties: duties.map((d) => ({ id: d.id, name: d.name, kind: d.kind, ownerId: d.ownerId, unitId: d.unitId, active: d.active, dueOn: d.dueOn })),
    },
    body.from,
    body.to,
    filter,
  );
  const ownerBy = new Map([...licences.map((l) => [`LICENCE:${l.id}`, l]), ...duties.map((d) => [`DUTY:${d.id}`, d])]);
  return {
    from: body.from,
    to: body.to,
    items: items.map((i) => {
      const r = ownerBy.get(`${i.subjectKind}:${i.subjectId}`);
      return { ...i, owner: staffRef(r.ownerId, r.ownerName, r.ownerNo) };
    }),
  };
}

/** Whether the caller reads every alert (the admin head, the readers); otherwise a caller with facilities.compliance.work sees only their own. */
const readsAll = (caller) => mayRead(caller);

/** POST /facilities/compliance/alerts/search: { alerts, nextCursor }, newest first. */
export async function searchAlerts({ prisma, caller, body }) {
  const all = readsAll(caller);
  if (!all && !mayWork(caller)) throw problems.forbidden();
  const cursor = decodeCursor(body.cursor, (k) => typeof k === "string" && /^\d{4}-\d{2}-\d{2}$/.test(k));
  const rows = await repo.searchAlerts(prisma, {
    subjectKind: body.subjectKind,
    threshold: body.threshold,
    ownerId: all ? body.ownerId : undefined,
    onlyOwnerId: all ? undefined : (caller.staffId ?? "00000000-0000-0000-0000-000000000000"),
    openOnly: body.openOnly !== false,
    cursor: cursor ? { d: cursor.k, id: cursor.id } : null,
    limit: PAGE + 1,
  });
  const shown = rows.slice(0, PAGE);
  return { alerts: shown.map(alertView), nextCursor: rows.length > PAGE ? encodeCursor(shown.at(-1).raisedOn, shown.at(-1).id) : null };
}

/** The caller's own active licences and duties with their flags (flagged first, then by due date). */
async function myItemsOf(db, staffId, today) {
  const licences = await repo.licenceRows(db, { ownerId: staffId, state: "ACTIVE" });
  const ids = licences.map((l) => l.id);
  const [terms, renewals, duties] = await Promise.all([ids.length ? repo.termsOf(db, ids) : [], ids.length ? repo.renewalsOf(db, ids) : [], repo.dutyRows(db, { ownerId: staffId, active: "ACTIVE" })]);
  const items = [];
  for (const l of licences) {
    const ts = terms.filter((t) => t.licenceId === l.id);
    const hasOpenRenewal = renewals.some((r) => r.licenceId === l.id && r.status === "OPEN");
    const flags = licenceFlags({ state: l.state, leadDays: l.leadDays, hasOpenRenewal }, ts, today);
    const cur = ts.find((t) => t.validFrom <= today && (t.validUntil === null || t.validUntil >= today));
    const ended = ts.filter((t) => t.validUntil !== null && t.validUntil < today).sort((a, b) => (a.validUntil < b.validUntil ? 1 : -1))[0];
    items.push({ subjectKind: "LICENCE", subjectId: l.id, name: l.name, subjectType: l.kind, dueOn: (cur ?? ended)?.validUntil ?? null, flags });
  }
  for (const d of duties) items.push({ subjectKind: "DUTY", subjectId: d.id, name: d.name, subjectType: d.kind, dueOn: d.dueOn, flags: dutyFlags({ active: d.active, dueOn: d.dueOn, leadDays: d.leadDays }, today) });
  return items.sort((a, b) => (b.flags.length > 0) - (a.flags.length > 0) || (a.dueOn ?? "9999-12-31").localeCompare(b.dueOn ?? "9999-12-31") || a.name.localeCompare(b.name) || (a.subjectId < b.subjectId ? -1 : 1));
}
/** Flags that ask for action: a licence with no expiry, or one with a renewal started, is information. */
const needsAction = (item) => item.flags.some((f) => f !== "NO_EXPIRY" && f !== "RENEWAL_STARTED");

/** GET /facilities/compliance/mine: { items }. */
export async function mine({ prisma, caller, now }) {
  if (!caller.staffId) return { items: [] };
  return { items: await myItemsOf(prisma, caller.staffId, todayOf(now)) };
}

/** GET /facilities/compliance/counts: { openAlerts, mine }. 0 for what the caller may not see. */
export async function counts({ prisma, caller, now }) {
  const all = readsAll(caller);
  const own = mayWork(caller) && caller.staffId !== null;
  const [openAlerts, items] = await Promise.all([
    all ? repo.openAlertCount(prisma, {}) : own ? repo.openAlertCount(prisma, { onlyOwnerId: caller.staffId }) : 0,
    own ? myItemsOf(prisma, caller.staffId, todayOf(now)) : [],
  ]);
  return { openAlerts, mine: items.filter(needsAction).length };
}

/** GET /facilities/compliance/lookups: { owners, units }. */
export async function lookups({ prisma }) {
  const [owners, units] = await Promise.all([repo.owners(prisma), repo.activeUnits(prisma)]);
  return { owners, units };
}

/** POST /facilities/compliance/lookups/assets: { assets } (active, not retired, at most 50). */
export async function assetPicker({ prisma, body }) {
  return { assets: await repo.assetsByPrefix(prisma, body.q) };
}
