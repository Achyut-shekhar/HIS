// Area cleaning schedules and rounds (spec E2). The round states, windows and who may do what are the shared rules (roundActionRefusal, roundIsLate, complianceCounts ...); the database guard
// (HIS41) says the same as a backstop. Every action on a round locks it FOR UPDATE first and judges the locked row, so two people (or the job) never both move it. A round or area outside the caller's
// units is 404; one the caller sees but may not act on is 403. The staff id of an action is the session's, never the request's.
import { addDays } from "@his/shared/dates";
import {
  allowedRoundActions,
  complianceCounts,
  dateRangeProblem,
  defaultWindowFor,
  EXTRA_WINDOW_MINUTES,
  MAX_ACTIVE_SLOTS,
  onTimeShare,
  roundActionRefusal,
  roundIsLate,
  roundOpensAt,
  roundWindowEnd,
  weekStart,
} from "@his/shared/facilities-compliance-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout, ownStaffId, todayOf } from "../../internal/facilities-common.js";
import { canSeeUnit, mayManage, mayRequestUnit, mayWorkUnit, READ_CODES, visibleUnits } from "./cleaning-scope.js";
import * as repo from "./cleaning.repo.js";

export const AREA_SCOPE = "facilities.clean_area";
export const SLOT_SCOPE = "facilities.clean_slot";
export const EXTRA_SCOPE = "facilities.clean_extra";
export const ROUNDS_PAGE = 50;
export const AREAS_LIMIT = 500;

const validation = (field, message) => problems.validation([{ field, message }]);
const notFound = () => problems.notFound();

// ---- Cursors: base64url of { t, id } (the due instant as the database wrote it, and the row id)
const TS = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?(\+00|Z)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encodeCursor = (t, id) => Buffer.from(JSON.stringify({ t, id }), "utf8").toString("base64url");
function decodeCursor(cursor) {
  if (cursor === undefined) return null;
  try {
    const { t, id } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof t === "string" && TS.test(t) && typeof id === "string" && UUID.test(id)) return { t, id };
  } catch {
    // falls through to the refusal
  }
  throw validation("cursor", "Not a valid page");
}

// ---- Views
const staffRef = (id, fullName, employeeNo) => (id ? { id, fullName, employeeNo } : null);
const unitRefOf = (row) => ({ id: row.unitId, name: row.unitName });
const areaRefOf = (row) => ({ id: row.areaId, name: row.areaName, riskLevel: row.riskLevel, unit: unitRefOf(row) });
const slotView = (s) => ({ id: s.id, areaId: s.areaId, timeOfDay: s.timeOfDay, kind: s.kind, weekdayMask: s.weekdayMask, windowMinutes: s.windowMinutes, active: s.active, version: s.version });
const areaView = (a, slots) => ({
  id: a.id,
  unit: unitRefOf(a),
  name: a.name,
  riskLevel: a.riskLevel,
  active: a.active,
  version: a.version,
  slots: slots.map(slotView),
  activeSlotCount: slots.filter((s) => s.active).length,
});
async function areaDetail(db, id) {
  const area = await repo.areaById(db, id);
  if (!area) throw notFound();
  return areaView(area, await repo.slotsOfAreas(db, [id]));
}

/** The facts the shared rules judge a round by. */
const factsOf = (row) => ({ state: row.state, dueAt: iso(row.dueAt), doneById: row.doneById });
const actorOf = (caller, unitId) => ({ staffId: caller.staffId, mayWork: mayWorkUnit(caller, unitId), mayManage: mayManage(caller) });
const youCanOf = (caller, row, at) => {
  const ctx = { actor: actorOf(caller, row.unitId), round: factsOf(row), now: at };
  const allowed = allowedRoundActions(ctx);
  return { done: allowed.includes("DONE"), inspect: allowed.includes("INSPECT"), cancel: allowed.includes("CANCEL") };
};
export function roundView(row, caller, at) {
  const dueAt = iso(row.dueAt);
  return {
    id: row.id,
    kind: row.kind,
    state: row.state,
    area: areaRefOf(row),
    roundOn: row.roundOn,
    dueAt,
    windowMinutes: row.windowMinutes,
    opensAt: roundOpensAt(dueAt),
    windowEndsAt: roundWindowEnd(dueAt, row.windowMinutes),
    late: roundIsLate({ state: row.state, dueAt, windowMinutes: row.windowMinutes, doneAt: iso(row.doneAt) }, at),
    slotId: row.slotId,
    doneAt: iso(row.doneAt),
    doneBy: staffRef(row.doneById, row.doneByName, row.doneByNo),
    doneNote: row.doneNote,
    inspectedAt: iso(row.inspectedAt),
    inspectedBy: staffRef(row.inspectedById, row.inspectedByName, row.inspectedByNo),
    inspectionReason: row.inspectionReason,
    cancelledAt: iso(row.cancelledAt),
    cancelledBy: staffRef(row.cancelledById, row.cancelledByName, row.cancelledByNo),
    cancelReason: row.cancelReason,
    requestedBy: staffRef(row.requestedById, row.requestedByName, row.requestedByNo),
    requestedAt: iso(row.requestedAt),
    urgency: row.urgency,
    requestReason: row.requestReason,
    redoOfId: row.redoOfId,
    redoRoundId: row.redoRoundId,
    youCan: youCanOf(caller, row, at),
  };
}
const roundAnswer = async (db, caller, id, now) => {
  const row = await repo.roundById(db, id);
  if (!row) throw notFound();
  return roundView(row, caller, now());
};

// ---- Areas and slots
/** GET /facilities/cleaning/areas: { areas }. */
export async function listAreas({ prisma, caller, query }) {
  const unitIds = visibleUnits(caller, READ_CODES);
  if (query.unitId && unitIds !== null && !unitIds.includes(query.unitId)) return { areas: [] };
  const rows = await repo.areasList(prisma, { unitIds, unitId: query.unitId, includeInactive: query.includeInactive === true, limit: AREAS_LIMIT });
  const slots = await repo.slotsOfAreas(prisma, rows.map((r) => r.id));
  return { areas: rows.map((a) => areaView(a, slots.filter((s) => s.areaId === a.id))) };
}
/** GET /facilities/cleaning/areas/:id: { area }. 404 outside the caller's units. */
export async function getArea({ prisma, caller, id }) {
  const area = await repo.areaById(prisma, id);
  if (!area || !canSeeUnit(caller, area.unitId, READ_CODES)) throw notFound();
  return { area: areaView(area, await repo.slotsOfAreas(prisma, [id])) };
}

/** POST /facilities/cleaning/areas: { replayed, status, area }. 404 unknown unit; 409 duplicate (the name in the unit: the unique index). */
export async function createArea({ prisma, ctx, idem, body }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      if (!(await repo.unitIsActive(tx, body.unitId))) throw notFound();
      return { status: 201, resourceId: await repo.insertArea(tx, body) };
    });
    return { replayed: out.replayed, status: out.status, area: await areaDetail(tx, out.resourceId) };
  });
}

/** PATCH /facilities/cleaning/areas/:id: { area }. 404; 409 conflict (stale version), duplicate. */
export async function updateArea({ prisma, ctx, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockArea(tx, id);
    if (!row) throw notFound();
    if (row.version !== body.version) throw problems.conflict();
    const n = await repo.updateArea(tx, { id, version: row.version, name: body.name ?? row.name, riskLevel: body.riskLevel ?? row.riskLevel, active: body.active ?? row.active });
    if (n !== 1) throw problems.conflict();
    return { area: await areaDetail(tx, id) };
  });
}

const slotLimit = () => new HttpProblem(409, PROBLEM.AREA_SLOT_LIMIT, `An area has at most ${MAX_ACTIVE_SLOTS} active slots`, { limit: MAX_ACTIVE_SLOTS });
const areaInactive = () => new HttpProblem(409, PROBLEM.AREA_INACTIVE, "This area is inactive");

/** POST /facilities/cleaning/areas/:id/slots: { replayed, status, slot, area }. A new slot makes its first round tomorrow (FB3). */
export async function createSlot({ prisma, ctx, idem, areaId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const area = await repo.lockArea(tx, areaId);
      if (!area) throw notFound();
      if (!area.active) throw areaInactive();
      if ((await repo.activeSlotCount(tx, areaId)) >= MAX_ACTIVE_SLOTS) throw slotLimit();
      const windowMinutes = body.windowMinutes ?? defaultWindowFor(body.kind);
      return { status: 201, resourceId: await repo.insertSlot(tx, { areaId, timeOfDay: body.timeOfDay, kind: body.kind, weekdayMask: body.weekdayMask, windowMinutes }) };
    });
    const slot = await repo.slotById(tx, out.resourceId);
    return { replayed: out.replayed, status: out.status, slot: slotView(slot), area: await areaDetail(tx, slot.areaId) };
  });
}

/** PATCH /facilities/cleaning/slots/:id: { slot, area }. Applies from the next day's rounds; made active again it starts tomorrow. 409 conflict, area_slot_limit, area_inactive. */
export async function updateSlot({ prisma, ctx, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const found = await repo.slotById(tx, id);
    if (!found) throw notFound();
    const area = await repo.lockArea(tx, found.areaId); // the area first, then the slot: the same order as adding a slot
    const row = await repo.lockSlot(tx, id);
    if (!row || !area) throw notFound();
    if (row.version !== body.version) throw problems.conflict();
    const others = Object.keys(body).filter((k) => !["version", "active"].includes(k) && body[k] !== undefined);
    const reactivated = body.active === true && !row.active;
    const deactivated = body.active === false && row.active;
    if (deactivated && others.length > 0) throw validation("active", "Make the slot inactive on its own, without other changes");
    if (!row.active && !reactivated) throw validation("active", "Make the slot active again to change it");
    if (!deactivated) {
      if (!area.active) throw areaInactive();
      if (reactivated && (await repo.activeSlotCount(tx, area.id, id)) >= MAX_ACTIVE_SLOTS) throw slotLimit();
    }
    const n = await repo.updateSlot(tx, {
      id,
      version: row.version,
      timeOfDay: body.timeOfDay ?? row.timeOfDay,
      kind: body.kind ?? row.kind,
      weekdayMask: body.weekdayMask ?? row.weekdayMask,
      windowMinutes: body.windowMinutes ?? row.windowMinutes,
      active: body.active ?? row.active,
      reactivated,
    });
    if (n !== 1) throw problems.conflict();
    return { slot: slotView(await repo.slotById(tx, id)), area: await areaDetail(tx, area.id) };
  });
}

// ---- Rounds
const DAY_RANGE = (day, today) => (day === "YESTERDAY" ? [addDays(today, -1), addDays(today, -1)] : day === "LAST_7_DAYS" ? [addDays(today, -6), today] : [today, today]);

/** POST /facilities/cleaning/rounds/search: { rounds, nextCursor }. Today's rounds come in due order, the other days newest first. */
export async function searchRounds({ prisma, caller, body, now }) {
  const at = now();
  const unitIds = visibleUnits(caller);
  if (body.unitId && unitIds !== null && !unitIds.includes(body.unitId)) return { rounds: [], nextCursor: null };
  const [from, to] = DAY_RANGE(body.day, todayOf(now));
  const parts = repo.searchPartsOf({ unitIds, unitId: body.unitId, areaId: body.areaId, state: body.state, kind: body.kind, queue: body.queue, from, to, now: at.toISOString(), staffId: caller.staffId ?? null });
  const desc = body.day !== "TODAY";
  const rows = await repo.listRounds(prisma, { parts, cursor: decodeCursor(body.cursor), limit: ROUNDS_PAGE + 1, desc });
  const shown = rows.slice(0, ROUNDS_PAGE);
  return { rounds: shown.map((r) => roundView(r, caller, at)), nextCursor: rows.length > ROUNDS_PAGE ? encodeCursor(shown.at(-1).dueAtKey, shown.at(-1).id) : null };
}

/** GET /facilities/cleaning/rounds/:id: { round }. 404 outside the caller's units. */
export async function getRound({ prisma, caller, id, now }) {
  const row = await repo.roundById(prisma, id);
  if (!row || !canSeeUnit(caller, row.unitId)) throw notFound();
  return { round: roundView(row, caller, now()) };
}

function refusalProblem(refusal, round) {
  switch (refusal) {
    case "WRONG_STATE":
      return new HttpProblem(409, PROBLEM.ROUND_NOT_DUE, "This round has moved on: reload it");
    case "TOO_EARLY":
      return new HttpProblem(409, PROBLEM.ROUND_WINDOW_NOT_OPEN, "This round can be marked done from 30 minutes before it is due", { opensAt: roundOpensAt(iso(round.dueAt)) });
    case "IS_DOER":
      return new HttpProblem(403, PROBLEM.INSPECT_OWN_ROUND, "Nobody inspects a round they did themselves");
    default:
      return problems.forbidden();
  }
}
/** The round locked, with the 404 for one the caller cannot see. */
async function lockVisibleRound(tx, caller, id) {
  const row = await repo.lockRound(tx, id);
  if (!row || !canSeeUnit(caller, row.unitId)) throw notFound();
  return row;
}

/** POST /facilities/cleaning/rounds/:id/done: { round }. 403 forbidden; 409 round_not_due, round_window_not_open. The done time is the database clock. */
export async function doneRound({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await lockVisibleRound(tx, caller, id);
    const refusal = roundActionRefusal("DONE", { actor: actorOf(caller, row.unitId), round: factsOf(row), now: now() });
    if (refusal) throw refusalProblem(refusal, row);
    if ((await repo.markDone(tx, { id, staffId, note: body.note })) !== 1) throw new HttpProblem(409, PROBLEM.ROUND_NOT_DUE, "This round has moved on: reload it");
    return { round: await roundAnswer(tx, caller, id, now) };
  });
}

/** POST /facilities/cleaning/rounds/:id/inspect: { round, redo }. 403 inspect_own_round; 409 round_not_due. A Fail makes a redo round (none when the area has been made inactive since). */
export async function inspectRound({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await lockVisibleRound(tx, caller, id);
    const refusal = roundActionRefusal("INSPECT", { actor: actorOf(caller, row.unitId), round: factsOf(row), now: now() });
    if (refusal) throw refusalProblem(refusal, row);
    if ((await repo.markInspected(tx, { id, staffId, result: body.result, reason: body.reason })) !== 1) throw new HttpProblem(409, PROBLEM.ROUND_NOT_DUE, "This round has moved on: reload it");
    let redoId = null;
    if (body.result === "FAIL" && row.areaActive) redoId = await repo.insertRedo(tx, { failedId: id, areaId: row.areaId });
    return { round: await roundAnswer(tx, caller, id, now), redo: redoId ? await roundAnswer(tx, caller, redoId, now) : null };
  });
}

/** POST /facilities/cleaning/rounds/:id/cancel: { round }. 409 round_not_due. */
export async function cancelRound({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await lockVisibleRound(tx, caller, id);
    const refusal = roundActionRefusal("CANCEL", { actor: actorOf(caller, row.unitId), round: factsOf(row), now: now() });
    if (refusal) throw refusalProblem(refusal, row);
    if ((await repo.markCancelled(tx, { id, staffId, reason: body.reason })) !== 1) throw new HttpProblem(409, PROBLEM.ROUND_NOT_DUE, "This round has moved on: reload it");
    return { round: await roundAnswer(tx, caller, id, now) };
  });
}

/** POST /facilities/cleaning/extra: { replayed, status, round }. 404 unknown unit or area; 403 not allowed for the unit; 409 area_inactive. */
export async function askForExtra({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      if (!canSeeUnit(caller, body.unitId)) throw notFound();
      if (!mayRequestUnit(caller, body.unitId)) throw problems.forbidden();
      const area = await repo.lockArea(tx, body.areaId);
      if (!area || area.unitId !== body.unitId) throw notFound();
      if (!area.active) throw areaInactive();
      const id = await repo.insertExtra(tx, { areaId: area.id, staffId, urgency: body.urgency, windowMinutes: EXTRA_WINDOW_MINUTES[body.urgency], reason: body.reason });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, round: await roundAnswer(tx, caller, out.resourceId, now) };
  });
}

// ---- The compliance report
const withShare = (counts) => ({ counts, onTimeSharePercent: onTimeShare(counts) });
/** POST /facilities/cleaning/compliance/report: { report }. Rounds count once their window has passed (the shared complianceCounts); every area (or day, or week) of the range has a row. */
export async function complianceReport({ prisma, caller, body, now }) {
  const problem = dateRangeProblem(body.from, body.to);
  if (problem) throw validation("to", "Choose dates up to 92 days apart, the first not after the last");
  const unitIds = visibleUnits(caller, READ_CODES);
  if (body.unitId && unitIds !== null && !unitIds.includes(body.unitId)) throw notFound();
  const at = now();
  const rounds = await repo.reportRounds(prisma, { unitIds, unitId: body.unitId, from: body.from, to: body.to });
  const asFacts = rounds.map((r) => ({ ...r, dueAt: iso(r.dueAt), doneAt: iso(r.doneAt) }));
  let rows;
  if (body.groupBy === "AREA") {
    const areas = await repo.reportAreas(prisma, { unitIds, unitId: body.unitId, from: body.from, to: body.to });
    rows = areas.map((a) => ({
      key: a.id,
      area: { id: a.id, name: a.name, riskLevel: a.riskLevel, unit: unitRefOf(a) },
      date: null,
      ...withShare(complianceCounts(asFacts.filter((r) => r.areaId === a.id), at)),
    }));
  } else if (body.groupBy === "RANGE") {
    rows = [{ key: "RANGE", area: null, date: null, ...withShare(complianceCounts(asFacts, at)) }];
  } else {
    const keyOf = body.groupBy === "WEEK" ? weekStart : (d) => d;
    const keys = [];
    for (let d = body.from; d <= body.to; d = addDays(d, 1)) {
      const k = keyOf(d);
      if (!keys.includes(k)) keys.push(k);
    }
    rows = keys.map((k) => ({ key: k, area: null, date: k, ...withShare(complianceCounts(asFacts.filter((r) => keyOf(r.roundOn) === k), at)) }));
  }
  const unit = body.unitId ? (await repo.lookupUnits(prisma, [body.unitId]))[0] ?? null : null;
  return { report: { from: body.from, to: body.to, groupBy: body.groupBy, unit: unit ? { id: unit.id, name: unit.name } : null, rows, total: withShare(complianceCounts(asFacts, at)) } };
}

// ---- Menu counts and the form pickers
/** GET /facilities/cleaning/counts: { lateRounds, toInspect }; 0 for what the caller may not see. */
export async function counts({ prisma, caller, now }) {
  const unitIds = visibleUnits(caller);
  const lateRounds = unitIds !== null && unitIds.length === 0 ? 0 : await repo.lateCount(prisma, { unitIds, now: now().toISOString() });
  const toInspect = mayManage(caller) ? await repo.toInspectCount(prisma, { staffId: caller.staffId }) : 0;
  return { lateRounds, toInspect };
}
/** GET /facilities/cleaning/lookups: { units, areas } (active ones in the caller's units). */
export async function lookups({ prisma, caller }) {
  const unitIds = visibleUnits(caller);
  if (unitIds !== null && unitIds.length === 0) return { units: [], areas: [] };
  const [units, areas] = await Promise.all([repo.lookupUnits(prisma, unitIds), repo.lookupAreas(prisma, unitIds)]);
  return {
    units: units.map((u) => ({ id: u.id, name: u.name, mayWork: mayWorkUnit(caller, u.id), mayRequest: mayRequestUnit(caller, u.id) })),
    areas: areas.map((a) => ({ id: a.id, name: a.name, riskLevel: a.riskLevel, unit: unitRefOf(a), active: a.active })),
  };
}
