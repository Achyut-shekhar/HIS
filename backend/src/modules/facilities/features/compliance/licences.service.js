// Licences (spec E4). The flags, the terms' overlap and the standing come from the shared rules (facilities-compliance-rules.js); the database guards (HIS41) and the exclusion constraint say the
// same as a backstop. Every write locks the licence row FOR UPDATE first, so a renewal, a term, an edit and a surrender queue behind each other and the answer is read after the wait. The staff id of
// an action is the session's, never the request's. Whoever may act: the admin head (facilities.licence.manage) on any licence, the owner (facilities.compliance.work) on theirs (403 not_owner otherwise).
import { daysBetween } from "@his/shared/dates";
import {
  currentTerm,
  daysExpired,
  flaggedTerm,
  licenceFlags,
  licenceStanding,
  overlappingTerm,
} from "@his/shared/facilities-compliance-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockTimeout, ownStaffId, todayOf } from "../../internal/facilities-common.js";
import { mayAct, mayManage, maySee } from "./compliance-scope.js";
import { withoutSortKey, alertView, assetOf, checkLinks, decodeCursor, iso, ownerOf, pageOf, sortKeyOf, staffRef, unitOf } from "./compliance-views.js";
import { expiredLicencesOn } from "./compliance.digest.js";
import * as repo from "./compliance.repo.js";

export const LICENCE_SCOPE = "facilities.licence";
export const RENEWAL_SCOPE = "facilities.licence_renewal";
export const TERM_SCOPE = "facilities.licence_term";

const notFound = () => problems.notFound();
const surrendered = () => new HttpProblem(409, PROBLEM.LICENCE_SURRENDERED, "This licence was surrendered, so it takes no change, renewal or term");
const validation = (field, message) => problems.validation([{ field, message }]);

// ---- Views
const termView = (t, cur) => ({
  id: t.id,
  licenceNumber: t.licenceNumber,
  validFrom: t.validFrom,
  validUntil: t.validUntil,
  noExpiryReason: t.noExpiryReason,
  filedAt: t.filedAt,
  recordedAt: iso(t.recordedAt),
  recordedBy: staffRef(t.recordedById, t.recordedByName, t.recordedByNo),
  current: cur !== null && cur.id === t.id,
});
const renewalView = (r) => ({
  id: r.id,
  status: r.status,
  appliedOn: r.appliedOn,
  applicationRef: r.applicationRef,
  note: r.note,
  startedAt: iso(r.startedAt),
  startedBy: staffRef(r.startedById, r.startedByName, r.startedByNo),
  closedAt: iso(r.closedAt),
  abandonReason: r.abandonReason,
  termId: r.termId,
});
/** The summary of one licence on `today`: terms (newest first, with detail) and renewals of the licence. */
export function summaryOf(row, terms, renewals, today) {
  const cur = currentTerm(terms, today);
  const standing = licenceStanding(terms, today);
  const hasOpenRenewal = renewals.some((r) => r.status === "OPEN");
  const last = standing === "EXPIRED" ? flaggedTerm(terms, today) : null;
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    authority: row.authority,
    unit: unitOf(row),
    asset: assetOf(row),
    owner: ownerOf(row),
    state: row.state,
    leadDays: row.leadDays,
    currentTerm: cur ? termView(cur, cur) : null,
    lastTerm: last ? termView(last, null) : null,
    standing,
    flags: licenceFlags({ state: row.state, leadDays: row.leadDays, hasOpenRenewal }, terms, today),
    daysToExpiry: cur && cur.validUntil ? daysBetween(today, cur.validUntil) : null,
    daysExpired: daysExpired(terms, today),
    hasOpenRenewal,
    surrenderedAt: iso(row.surrenderedAt),
    version: row.version,
  };
}
const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) m.set(r[key], [...(m.get(r[key]) ?? []), r]);
  return m;
};

async function detailOf(db, caller, id, today) {
  const row = await repo.licenceById(db, id);
  if (!row) throw notFound();
  const [terms, renewals, alerts] = await Promise.all([repo.termsOf(db, [id]), repo.renewalsOf(db, [id]), repo.alertsOfSubject(db, "LICENCE", id)]);
  const summary = summaryOf(row, terms, renewals, today);
  const active = row.state === "ACTIVE";
  const acts = mayAct(caller, row.ownerId);
  return {
    ...summary,
    terms: terms.map((t) => termView(t, currentTerm(terms, today))),
    renewals: renewals.map(renewalView),
    alerts: alerts.map(alertView),
    surrenderReason: row.surrenderReason,
    surrenderedBy: staffRef(row.surrenderedById, row.surrenderedByName, row.surrenderedByNo),
    youCan: {
      edit: active && mayManage(caller),
      changeOwner: active && mayManage(caller),
      startRenewal: active && acts && !summary.hasOpenRenewal,
      recordTerm: active && acts,
      abandonRenewal: active && acts && summary.hasOpenRenewal,
      surrender: active && mayManage(caller),
    },
  };
}
const answer = async (db, caller, id, now) => ({ licence: await detailOf(db, caller, id, todayOf(now)) });

// ---- Writes
/** POST /facilities/licences: { replayed, status, licence }. 404 unit, asset or owner; 422 owner_not_allowed. The first term (when given) is recorded in the same transaction. */
export async function createLicence({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      await checkLinks(tx, { unitId: body.unitId, assetId: body.assetId, ownerId: body.ownerId });
      const id = await repo.insertLicence(tx, { kind: body.kind, name: body.name, authority: body.authority, unitId: body.unitId, assetId: body.assetId, ownerId: body.ownerId, leadDays: body.renewalLeadDays });
      if (body.firstTerm) await repo.insertTerm(tx, { licenceId: id, staffId, term: body.firstTerm });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, ...(await answer(tx, caller, out.resourceId, now)) };
  });
}

/** POST /facilities/licences/search: { licences, nextCursor }. Judged on the hospital date of the app clock; the flag filter is applied after the flags are computed. */
export async function searchLicences({ prisma, body, now }) {
  const today = todayOf(now);
  const rows = await repo.licenceRows(prisma, { q: body.q, kind: body.kind, ownerId: body.ownerId, state: body.state });
  const ids = rows.map((r) => r.id);
  const [terms, renewals] = ids.length ? await Promise.all([repo.termsOf(prisma, ids), repo.renewalsOf(prisma, ids)]) : [[], []];
  const termsBy = groupBy(terms, "licenceId");
  const renewalsBy = groupBy(renewals, "licenceId");
  const all = rows
    .map((r) => ({ ...summaryOf(r, termsBy.get(r.id) ?? [], renewalsBy.get(r.id) ?? [], today), sortKey: sortKeyOf(r.name) }))
    .filter((s) => !body.flag || s.flags.includes(body.flag));
  const page = pageOf(all, decodeCursor(body.cursor));
  return { licences: page.rows.map(withoutSortKey), nextCursor: page.nextCursor };
}

/** GET /facilities/licences/expired: the licences that are expired today, longest expired first. */
export async function expired({ prisma, now }) {
  const rows = await expiredLicencesOn(prisma, todayOf(now));
  const people = await repo.staffByIds(prisma, [...new Set(rows.map((r) => r.ownerStaffId).filter(Boolean))]);
  return { licences: rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, owner: r.ownerStaffId ? staffRef(r.ownerStaffId, people.get(r.ownerStaffId)?.fullName ?? "", people.get(r.ownerStaffId)?.employeeNo ?? "") : null, expiredOn: r.expiredOn, daysSince: r.daysSince })) };
}

/** GET /facilities/licences/:id. The owner with facilities.compliance.work may open their own; anyone else without the read permission gets 404. */
export async function getLicence({ prisma, caller, id, now }) {
  const row = await repo.licenceById(prisma, id);
  if (!row || !maySee(caller, row.ownerId)) throw notFound();
  return answer(prisma, caller, id, now);
}

/** PATCH /facilities/licences/:id: { licence }. 404; 409 conflict (stale version), licence_surrendered. unitId and assetId may be set to null. */
export async function updateLicence({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockLicence(tx, id);
    if (!row) throw notFound();
    if (row.state === "SURRENDERED") throw surrendered();
    if (row.version !== body.version) throw problems.conflict();
    const unitId = body.unitId === undefined ? row.unitId : body.unitId;
    const assetId = body.assetId === undefined ? row.assetId : body.assetId;
    await checkLinks(tx, { unitId: unitId !== row.unitId ? unitId : null, assetId: assetId !== row.assetId ? assetId : null });
    const n = await repo.updateLicence(tx, {
      id,
      version: row.version,
      kind: body.kind ?? row.kind,
      name: body.name ?? row.name,
      authority: body.authority ?? row.authority,
      unitId,
      assetId,
      leadDays: body.renewalLeadDays ?? row.leadDays,
    });
    if (n !== 1) throw problems.conflict();
    return answer(tx, caller, id, now);
  });
}

/** POST /facilities/licences/:id/owner: { licence }. 422 owner_not_allowed; 409 licence_surrendered. */
export async function changeOwner({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockLicence(tx, id);
    if (!row) throw notFound();
    if (row.state === "SURRENDERED") throw surrendered();
    await checkLinks(tx, { ownerId: body.ownerId });
    await repo.setLicenceOwner(tx, { id, ownerId: body.ownerId });
    return answer(tx, caller, id, now);
  });
}

/** The locked licence the caller may act on: 404; 409 licence_surrendered; 403 not_owner. */
async function lockedForAction(tx, caller, id) {
  await lockTimeout(tx);
  const row = await repo.lockLicence(tx, id);
  if (!row) throw notFound();
  if (!maySee(caller, row.ownerId)) throw notFound();
  if (row.state === "SURRENDERED") throw surrendered();
  if (!mayAct(caller, row.ownerId)) throw new HttpProblem(403, PROBLEM.NOT_OWNER, "Only the owner or the administration head can act on this licence");
  return row;
}

/** POST /facilities/licences/:id/renewals: { replayed, status, licence }. 409 renewal_open { renewalId }; 422 for a date applied in the future. */
export async function startRenewal({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockedForAction(tx, caller, id);
      const open = (await repo.renewalsOf(tx, [id])).find((r) => r.status === "OPEN");
      if (open) throw new HttpProblem(409, PROBLEM.RENEWAL_OPEN, "This licence has a renewal open already", { renewalId: open.id });
      if (body.appliedOn > (await repo.hospitalToday(tx))) throw validation("appliedOn", "The date applied cannot be in the future");
      await repo.insertRenewal(tx, { licenceId: id, staffId, appliedOn: body.appliedOn, applicationRef: body.applicationRef, note: body.note ?? null });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, ...(await answer(tx, caller, id, now)) };
  });
}

/** POST /facilities/licences/:id/terms: { replayed, status, licence }. 409 term_overlaps. Closes the open renewal (RENEWED) in the same transaction. */
export async function recordTerm({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockedForAction(tx, caller, id);
      const terms = await repo.termsOf(tx, [id]);
      if (overlappingTerm(terms, { validFrom: body.validFrom, validUntil: body.validUntil ?? null })) {
        throw new HttpProblem(409, PROBLEM.TERM_OVERLAPS, "That period overlaps another term of this licence");
      }
      const termId = await repo.insertTerm(tx, { licenceId: id, staffId, term: body });
      const open = (await repo.renewalsOf(tx, [id])).find((r) => r.status === "OPEN");
      // Only a term that follows every earlier term renews the licence; an older period recorded for the history leaves the renewal open.
      const renews = terms.every((t) => t.validUntil !== null && body.validFrom > t.validUntil);
      if (open && renews && (await repo.closeRenewalRenewed(tx, { id: open.id, staffId, termId })) !== 1) throw problems.conflict();
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, ...(await answer(tx, caller, id, now)) };
  });
}

/** POST /facilities/licences/renewals/:id/abandon: { licence }. 404; 409 renewal_not_open; 403 not_owner. */
export async function abandonRenewal({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const renewal = await repo.renewalById(tx, id);
    if (!renewal) throw notFound();
    await lockedForAction(tx, caller, renewal.licenceId);
    if ((await repo.closeRenewalAbandoned(tx, { id, staffId, reason: body.reason })) !== 1) {
      throw new HttpProblem(409, PROBLEM.RENEWAL_NOT_OPEN, "This renewal was closed or abandoned already");
    }
    return answer(tx, caller, renewal.licenceId, now);
  });
}

/** POST /facilities/licences/:id/surrender: { licence }. An open renewal is abandoned with it. 409 licence_surrendered. */
export async function surrender({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockLicence(tx, id);
    if (!row) throw notFound();
    if (row.state === "SURRENDERED") throw surrendered();
    const open = (await repo.renewalsOf(tx, [id])).find((r) => r.status === "OPEN");
    if (open) await repo.closeRenewalAbandoned(tx, { id: open.id, staffId, reason: "The licence was surrendered" });
    if ((await repo.surrenderLicence(tx, { id, staffId, reason: body.reason })) !== 1) throw problems.conflict();
    return answer(tx, caller, id, now);
  });
}
