// Breakdowns and downtime (spec E5). A breakdown opens (one per asset: the unique index, after a check under the asset row) and the asset becomes OUT_OF_SERVICE in the same transaction; when the
// asset is a radiology machine, the machine is out of service too (radiology's index.js, the machine row FOR UPDATE: bookings take it FOR SHARE). Back in service reverses all three.
// LOCK ORDER: the Idempotency-Key, the asset row FOR UPDATE, the breakdown row FOR UPDATE, radiology's machine row FOR UPDATE, the request event. Never a booking or order-item lock.
// Instants: the breakdown's start and repair default to the APP clock (so one clock is used for the rule and the row); the database guards are the backstop (not in the future, 24 hours back).
import {
  breakdownStartProblem,
  downtimeInMonth,
  downtimeMinutes,
  monthWindow,
  repairedAtProblem,
  uptimePercent,
} from "@his/shared/facilities-rules";
import { PROBLEM } from "@his/shared/problems";
import { pgCode, withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { bookingsToMoveIn, setMachineOutOfServiceIn } from "#modules/radiology/index.js";
import { iso, lockTimeout, mayActOnKind } from "../../internal/facilities-common.js";
import * as assets from "../assets/assets.service.js";
import { RECORD, lockRecordableAsset, mayRead } from "../upkeep/upkeep-access.js";
import * as repo from "./breakdowns.repo.js";

export const BREAKDOWN_SCOPE = "facilities.breakdown";
export const BREAKDOWNS_PAGE = 30;


const validation = (field, message) => problems.validation([{ field, message }]);
const timeProblem = (reason) => new HttpProblem(422, PROBLEM.FACILITY_TIME_NOT_ALLOWED, "That time is not allowed", { reason });

// The reads the upkeep feature needs of breakdowns, through this service.
export { breakdownById, openBreakdownOfAsset, breakdownsOfAsset } from "./breakdowns.repo.js";

// ---- Views
/** A breakdown as the lists and the asset page show it. `now` is the app clock (an open breakdown counts to it). */
export function breakdownView(r, caller, now) {
  const open = r.repairedAt === null;
  const can = open && mayActOnKind(caller, RECORD, r.assetKind);
  return {
    id: r.id,
    asset: { id: r.assetId, code: r.assetCode, name: r.assetName, kind: r.assetKind, category: r.assetCategory, status: r.assetStatus, unit: { id: r.unitId, name: r.unitName } },
    status: open ? "OPEN" : "REPAIRED",
    startedAt: iso(r.startedAt),
    expectedBackAt: iso(r.expectedBackAt),
    repairedAt: iso(r.repairedAt),
    description: r.description,
    actionTaken: r.actionTaken,
    doneByKind: r.doneByKind,
    doneBy: r.doneBy,
    request: r.requestId ? { id: r.requestId, number: r.requestNumber } : null,
    downtimeMinutes: downtimeMinutes(r.startedAt, r.repairedAt, now()),
    version: r.version,
    youCan: { edit: can, backInService: can },
  };
}

// ---- Cursors (the start is the database's own text of started_at, to the microsecond)
const TIMESTAMP_TEXT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encode = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
function decode(cursor) {
  if (cursor === undefined) return null;
  try {
    const c = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if ((c.r === 0 || c.r === 1) && typeof c.t === "string" && TIMESTAMP_TEXT.test(c.t) && typeof c.i === "string" && UUID_TEXT.test(c.i)) return c;
  } catch {
    // falls through to the refusal
  }
  throw validation("cursor", "Not a valid page");
}

// ---- The core, also used by a failed calibration (the caller has the asset locked and has checked who may record)
/**
 * Opens a breakdown on the locked asset row and follows it everywhere in the caller's transaction: the asset OUT_OF_SERVICE, the radiology machine out of service, and the request's
 * BREAKDOWN_LOGGED event. Returns the breakdown's id. 409 asset_retired, breakdown_open { breakdownId }; 422 facility_time_not_allowed { reason }, a request that is not about this asset.
 */
export async function openBreakdownIn(tx, { caller, asset, startedAt, description, expectedBackAt = null, requestId = null, calibrationId = null, now }) {
  if (asset.status === "RETIRED") throw new HttpProblem(409, PROBLEM.ASSET_RETIRED, "This asset is retired");
  if (asset.status === "OUT_OF_SERVICE") {
    const open = await assets.openBreakdownId(tx, asset.id);
    throw new HttpProblem(409, PROBLEM.BREAKDOWN_OPEN, "This asset already has an open breakdown", { breakdownId: open });
  }
  const at = now();
  const start = startedAt ? new Date(startedAt) : at;
  if (startedAt) {
    const problem = breakdownStartProblem(start, at);
    if (problem) throw timeProblem(problem);
    // FC-M5: a back-dated start never falls inside a period the asset's history already records (the asset row is locked).
    const lastRepair = await repo.lastRepairedAt(tx, asset.id);
    if (lastRepair && start < lastRepair) throw timeProblem("BEFORE_LAST_REPAIR");
  }
  if (expectedBackAt !== null && new Date(expectedBackAt) <= start) throw validation("expectedBackAt", "Expected back must be after the start");
  if (requestId !== null) {
    const request = await repo.requestOf(tx, requestId);
    if (!request || request.assetId !== asset.id) throw validation("requestId", "This request is not about this asset");
  }
  let id;
  try {
    id = await repo.insertBreakdown(tx, { assetId: asset.id, startedAt: start, description, expectedBackAt, requestId, calibrationId });
  } catch (e) {
    if (pgCode(e) === "23505") throw new HttpProblem(409, PROBLEM.BREAKDOWN_OPEN, "This asset already has an open breakdown", { breakdownId: await assets.openBreakdownId(tx, asset.id) });
    throw e;
  }
  if ((await repo.setAssetStatus(tx, { id: asset.id, version: asset.version, from: "IN_SERVICE", to: "OUT_OF_SERVICE" })) !== 1) throw problems.conflict();
  await setMachineOutOfServiceIn(tx, { assetId: asset.id, since: start });
  if (requestId !== null) await repo.insertRequestEvent(tx, { requestId, byId: caller.staffId, note: `Breakdown logged on ${asset.code}` });
  return id;
}

/** The asset's answer after a change, read in the caller's transaction. */
const assetAnswer = async (tx, caller, id, now) => assets.assetDetailOf(tx, { caller, row: await assets.assetById(tx, id), now });

// ---- Writes
/** POST /facilities/assets/:id/breakdowns: { replayed, status, breakdown, asset }. */
export async function logBreakdown({ prisma, ctx, caller, idem, assetId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const asset = await lockRecordableAsset(tx, caller, assetId);
      const id = await openBreakdownIn(tx, { caller, asset, startedAt: body.startedAt, description: body.description, expectedBackAt: body.expectedBackAt, requestId: body.requestId, now });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, breakdown: breakdownView(await repo.breakdownById(tx, out.resourceId), caller, now), asset: await assetAnswer(tx, caller, assetId, now) };
  });
}

/** The breakdown to change: read to find its asset, then the asset row and the breakdown row locked in that order. 404 (also out of reach); 403 the other kind; 409 no_open_breakdown. */
async function lockOpenBreakdown(tx, caller, id) {
  const first = await repo.breakdownById(tx, id);
  if (!first) throw problems.notFound();
  await lockRecordableAsset(tx, caller, first.assetId);
  const row = await repo.lockBreakdown(tx, id);
  if (row.repairedAt !== null) throw new HttpProblem(409, PROBLEM.NO_OPEN_BREAKDOWN, "This breakdown is already closed");
  return row;
}

/** PATCH /facilities/breakdowns/:id: { breakdown }. 409 conflict (stale version), no_open_breakdown; 422 expectedBackAt. */
export async function updateBreakdown({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await lockOpenBreakdown(tx, caller, id);
    if (row.version !== body.version) throw problems.conflict();
    const expectedBackAt = body.expectedBackAt !== undefined ? body.expectedBackAt : row.expectedBackAt;
    if (expectedBackAt !== null && new Date(expectedBackAt) <= row.startedAt) throw validation("expectedBackAt", "Expected back must be after the start");
    const description = body.description ?? row.description;
    if ((await repo.updateOpen(tx, { id, version: row.version, description, expectedBackAt })) !== 1) throw problems.conflict();
    return { breakdown: breakdownView(await repo.breakdownById(tx, id), caller, now) };
  });
}

/** POST /facilities/breakdowns/:id/back-in-service: { breakdown, asset }. 409 no_open_breakdown; 422 facility_time_not_allowed { reason }, the person who did the work. */
export async function backInService({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await lockOpenBreakdown(tx, caller, id);
    const at = now();
    const repairedAt = body.repairedAt ? new Date(body.repairedAt) : at;
    const problem = repairedAtProblem(repairedAt, row.startedAt, at);
    if (problem) throw timeProblem(problem);
    if (body.doneByKind === "INTERNAL" && !(await repo.activeStaff(tx, body.doneByStaffId))) throw validation("doneByStaffId", "Choose one of our staff who is at work");
    // The asset row is locked (lockOpenBreakdown): read it again for its version, then the breakdown, the asset and the machine move together.
    const asset = await assets.assetById(tx, row.assetId);
    if ((await repo.repair(tx, { id, version: row.version, repairedAt, actionTaken: body.actionTaken, doneByKind: body.doneByKind, doneByStaffId: body.doneByStaffId, vendorName: body.vendorName })) !== 1) throw problems.conflict();
    if ((await repo.setAssetStatus(tx, { id: asset.id, version: asset.version, from: "OUT_OF_SERVICE", to: "IN_SERVICE" })) !== 1) throw problems.conflict();
    await setMachineOutOfServiceIn(tx, { assetId: asset.id, since: null });
    return { breakdown: breakdownView(await repo.breakdownById(tx, id), caller, now), asset: await assetAnswer(tx, caller, asset.id, now) };
  });
}

// ---- Reads
/** POST /facilities/breakdowns/search: { breakdowns, nextCursor }. */
export async function searchBreakdowns({ prisma, caller, body, now }) {
  const after = decode(body.cursor);
  const rows = await repo.searchBreakdowns(prisma, {
    status: body.status,
    kind: body.kind,
    unitId: body.unitId,
    category: body.category,
    assetId: body.assetId,
    readsAll: caller.readsAllAssets,
    cursor: after,
    limit: BREAKDOWNS_PAGE + 1,
  });
  const page = rows.slice(0, BREAKDOWNS_PAGE);
  const last = page.at(-1);
  return {
    breakdowns: page.map((r) => breakdownView(r, caller, now)),
    nextCursor: rows.length > BREAKDOWNS_PAGE ? encode({ r: last.repairedAt === null ? 0 : 1, t: last.startedKey, i: last.id }) : null,
  };
}

/** GET /facilities/breakdowns/:id: { breakdown, bookings } (the bookings still to move off the machine while it is open; none once repaired). */
export async function getBreakdown({ prisma, caller, id, now }) {
  const row = await repo.breakdownById(prisma, id);
  if (!row || !(await mayRead(prisma, caller, row.assetId))) throw problems.notFound();
  const bookings = row.repairedAt === null ? await bookingsToMoveIn(prisma, { assetId: row.assetId, after: row.startedAt }) : [];
  return {
    breakdown: breakdownView(row, caller, now),
    bookings: bookings.map((b) => ({ bookingId: b.bookingId, startsAt: iso(b.startsAt), endsAt: iso(b.endsAt), studyName: b.studyName })),
  };
}

/** GET /facilities/downtime/report?month=&kind=: per asset (those with a breakdown in the month) and per kind and category (every asset the report covers). The minutes are the shared rule's. */
export async function downtimeReport({ prisma, caller, query, now }) {
  const at = now();
  const w = monthWindow(query.month, at);
  const readsAll = caller.readsAllAssets;
  const [rows, groupRows] = await Promise.all([
    repo.breakdownsInWindow(prisma, { from: w.from, to: w.to, kind: query.kind, readsAll }),
    repo.assetGroups(prisma, { from: w.from, to: w.to, kind: query.kind, readsAll }),
  ]);
  const byAsset = new Map();
  for (const r of rows) {
    const minutes = downtimeInMonth({ startedAt: r.startedAt, repairedAt: r.repairedAt }, query.month, at);
    const entry = byAsset.get(r.assetId) ?? { asset: { id: r.assetId, code: r.assetCode, name: r.assetName, kind: r.assetKind, category: r.assetCategory, status: r.assetStatus, unit: { id: r.unitId, name: r.unitName } }, breakdowns: 0, downtimeMinutes: 0 };
    entry.breakdowns += 1;
    entry.downtimeMinutes += minutes;
    byAsset.set(r.assetId, entry);
  }
  const assetsOut = [...byAsset.values()]
    .map((e) => ({ ...e, uptimePercent: uptimePercent(e.downtimeMinutes, query.month, at) }))
    .sort((a, b) => b.downtimeMinutes - a.downtimeMinutes || (a.asset.code < b.asset.code ? -1 : 1));
  const groups = groupRows.map((g) => {
    const mine = [...byAsset.values()].filter((e) => e.asset.kind === g.kind && e.asset.category === g.category);
    const down = mine.reduce((n, e) => n + e.downtimeMinutes, 0);
    return { kind: g.kind, category: g.category, assetCount: g.assetCount, breakdowns: mine.reduce((n, e) => n + e.breakdowns, 0), downtimeMinutes: down, uptimePercent: uptimePercent(down / g.assetCount, query.month, at) };
  });
  return { month: query.month, from: w.from, to: w.to, assets: assetsOut, groups };
}

