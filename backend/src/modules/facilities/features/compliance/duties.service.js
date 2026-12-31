// Statutory duties (spec E5). The next due date (both modes), the done-date rules and the flags come from the shared rules (nextDueOn, dutyDoneProblem, dutyFlags); the database guards (HIS41) say
// the same as a backstop. Every write locks the duty row FOR UPDATE first. The staff id of an action is the session's. Whoever may act: the admin head (facilities.licence.manage) on any duty, the
// owner (facilities.compliance.work) on theirs (403 not_owner otherwise).
import { dutyDaysOverdue, dutyDoneProblem, dutyFlags, nextDueOn } from "@his/shared/facilities-compliance-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockTimeout, ownStaffId, todayOf } from "../../internal/facilities-common.js";
import { mayAct, mayManage, maySee } from "./compliance-scope.js";
import { withoutSortKey, alertView, assetOf, checkLinks, decodeCursor, iso, ownerOf, pageOf, sortKeyOf, staffRef, unitOf } from "./compliance-views.js";
import * as repo from "./compliance.repo.js";

export const DUTY_SCOPE = "facilities.duty";
export const DONE_SCOPE = "facilities.duty_done";

const notFound = () => problems.notFound();
const validation = (field, message) => problems.validation([{ field, message }]);
const inactive = (title = "This duty is inactive or complete, so it takes no change or record") => new HttpProblem(409, PROBLEM.DUTY_INACTIVE, title);

export function summaryOf(row, today) {
  const duty = { active: row.active, dueOn: row.dueOn, leadDays: row.leadDays };
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    unit: unitOf(row),
    asset: assetOf(row),
    owner: ownerOf(row),
    leadDays: row.leadDays,
    frequencyMonths: row.frequencyMonths,
    mode: row.mode,
    firstDueOn: row.firstDueOn,
    dueOn: row.dueOn,
    complete: row.dueOn === null,
    active: row.active,
    flags: dutyFlags(duty, today),
    daysOverdue: dutyDaysOverdue(duty, today),
    lastDoneOn: row.lastDoneOn,
    version: row.version,
  };
}
async function detailOf(db, caller, id, today) {
  const row = await repo.dutyById(db, id);
  if (!row) throw notFound();
  const [history, alerts] = await Promise.all([repo.doneOf(db, id), repo.alertsOfSubject(db, "DUTY", id)]);
  const open = row.active && row.dueOn !== null;
  return {
    ...summaryOf(row, today),
    history: history.map((h) => ({
      id: h.id,
      doneOn: h.doneOn,
      reference: h.reference,
      note: h.note,
      filedAt: h.filedAt,
      recordedAt: iso(h.recordedAt),
      recordedBy: staffRef(h.recordedById, h.recordedByName, h.recordedByNo),
      dueOnBefore: h.dueOnBefore,
      dueOnAfter: h.dueOnAfter,
    })),
    alerts: alerts.map(alertView),
    deactivatedReason: row.deactivatedReason,
    youCan: { edit: row.active && mayManage(caller), changeOwner: row.active && mayManage(caller), recordDone: open && mayAct(caller, row.ownerId), deactivate: row.active && mayManage(caller) },
  };
}
const answer = async (db, caller, id, now) => ({ duty: await detailOf(db, caller, id, todayOf(now)) });

/** POST /facilities/duties: { replayed, status, duty }. 404 unit, asset or owner; 422 owner_not_allowed. */
export async function createDuty({ prisma, ctx, caller, idem, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      await checkLinks(tx, { unitId: body.unitId, assetId: body.assetId, ownerId: body.ownerId });
      return { status: 201, resourceId: await repo.insertDuty(tx, body) };
    });
    return { replayed: out.replayed, status: out.status, ...(await answer(tx, caller, out.resourceId, now)) };
  });
}

/** POST /facilities/duties/search: { duties, nextCursor }. */
export async function searchDuties({ prisma, body, now }) {
  const today = todayOf(now);
  const rows = await repo.dutyRows(prisma, { q: body.q, kind: body.kind, ownerId: body.ownerId, unitId: body.unitId, active: body.active });
  const all = rows.map((r) => ({ ...summaryOf(r, today), sortKey: sortKeyOf(r.name) })).filter((s) => !body.flag || s.flags.includes(body.flag));
  const page = pageOf(all, decodeCursor(body.cursor));
  return { duties: page.rows.map(withoutSortKey), nextCursor: page.nextCursor };
}

/** GET /facilities/duties/:id. The owner with facilities.compliance.work may open their own; anyone else without the read permission gets 404. */
export async function getDuty({ prisma, caller, id, now }) {
  const row = await repo.dutyById(prisma, id);
  if (!row || !maySee(caller, row.ownerId)) throw notFound();
  return answer(prisma, caller, id, now);
}

/**
 * PATCH /facilities/duties/:id: { duty }. 409 conflict (stale version), duty_inactive. dueOn corrects the NEXT due date and becomes the start of the fixed-date steps; it must be after the last
 * date done. A complete (Once, done) duty takes no change of its due date, frequency or mode.
 */
export async function updateDuty({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockDuty(tx, id);
    if (!row) throw notFound();
    if (!row.active) throw inactive();
    if (row.version !== body.version) throw problems.conflict();
    if (row.dueOn === null && (body.dueOn !== undefined || body.frequencyMonths !== undefined || body.mode !== undefined)) throw inactive();
    const frequencyMonths = body.frequencyMonths === undefined ? row.frequencyMonths : body.frequencyMonths;
    const mode = body.mode ?? row.mode;
    if (frequencyMonths === null && mode !== "FROM_DONE") throw validation("mode", "A duty done once has no fixed dates");
    if (body.dueOn !== undefined && row.lastDoneOn !== null && body.dueOn <= row.lastDoneOn) throw validation("dueOn", "The next due date must be after the last date done");
    const unitId = body.unitId === undefined ? row.unitId : body.unitId;
    const assetId = body.assetId === undefined ? row.assetId : body.assetId;
    await checkLinks(tx, { unitId: unitId !== row.unitId ? unitId : null, assetId: assetId !== row.assetId ? assetId : null });
    const dueOn = body.dueOn ?? row.dueOn;
    const n = await repo.updateDuty(tx, {
      id,
      version: row.version,
      name: body.name ?? row.name,
      kind: body.kind ?? row.kind,
      unitId,
      assetId,
      leadDays: body.leadDays ?? row.leadDays,
      frequencyMonths,
      mode,
      // A new frequency or mode re-anchors the fixed-date steps on the current due date (FB19: the next due date is the due date plus the frequency).
      firstDueOn: body.dueOn ?? (frequencyMonths !== row.frequencyMonths || mode !== row.mode ? row.dueOn : row.firstDueOn),
      dueOn,
    });
    if (n !== 1) throw problems.conflict();
    return answer(tx, caller, id, now);
  });
}

/** POST /facilities/duties/:id/owner: { duty }. 422 owner_not_allowed; 409 duty_inactive. */
export async function changeOwner({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockDuty(tx, id);
    if (!row) throw notFound();
    if (!row.active) throw inactive();
    await checkLinks(tx, { ownerId: body.ownerId });
    await repo.setDutyOwner(tx, { id, ownerId: body.ownerId });
    return answer(tx, caller, id, now);
  });
}

/**
 * POST /facilities/duties/:id/done: { replayed, status, duty }. The record and the move of the next due date are one transaction (a Once duty becomes complete).
 * 422 duty_done_not_allowed { reason: IN_THE_FUTURE | BEFORE_LAST_DONE }; 409 duty_inactive (inactive or complete); 403 not_owner.
 */
export async function recordDone({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const row = await repo.lockDuty(tx, id);
      if (!row || !maySee(caller, row.ownerId)) throw notFound();
      if (!row.active || row.dueOn === null) throw inactive();
      if (!mayAct(caller, row.ownerId)) throw new HttpProblem(403, PROBLEM.NOT_OWNER, "Only the owner or the administration head can record this duty done");
      const reason = dutyDoneProblem(body.doneOn, await repo.hospitalToday(tx), row.lastDoneOn);
      if (reason) throw new HttpProblem(422, PROBLEM.DUTY_DONE_NOT_ALLOWED, "That date done is not allowed for this duty", { reason });
      const next = nextDueOn({ mode: row.mode, frequencyMonths: row.frequencyMonths, dueOn: row.dueOn, doneOn: body.doneOn, anchorOn: row.firstDueOn });
      await repo.insertDone(tx, { dutyId: id, staffId, doneOn: body.doneOn, reference: body.reference, note: body.note ?? null, filedAt: body.filedAt ?? null, dueOnBefore: row.dueOn, dueOnAfter: next });
      await repo.moveDutyDue(tx, { id, dueOn: next });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, ...(await answer(tx, caller, id, now)) };
  });
}

/** POST /facilities/duties/:id/deactivate: { duty }. A reason is required. 409 duty_inactive. */
export async function deactivate({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockDuty(tx, id);
    if (!row) throw notFound();
    if (!row.active) throw inactive("This duty is inactive already");
    if ((await repo.deactivateDuty(tx, { id, staffId, reason: body.reason })) !== 1) throw problems.conflict();
    return answer(tx, caller, id, now);
  });
}
