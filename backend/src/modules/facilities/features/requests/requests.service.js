// Maintenance requests (spec E2, E2a, E2c): raise (any staff login; the staff id comes from the session), assign, re-assign, start, waiting for parts, done, sign off, close without sign-off, cancel,
// the one photo, and the lists. The request state machine and its separation rules are shared/facilities-rules.js (actionRefusal); the database repeats them (HIS41).
// Lock order of a writer: Idempotency-Key, the asset FOR SHARE (raise), the limit rows FOR SHARE (raise), the request row FOR UPDATE (every state change), the counter last (raise).
// Overdue and repeat faults are computed on read from the shared rules (the lists filter on the SQL mirror in requests.repo.js).
import { createHash } from "node:crypto";
import {
  actionRefusal,
  allowedActions,
  assigneeRefusal,
  categoryForAsset,
  closeWithoutSignOffOpensAt,
  DEFAULT_PRIORITY_LIMITS,
  deadlineFor,
  overdueKinds,
  PHOTO_MAX_BYTES,
  PRIORITIES,
  PRIORITY_LABELS,
  photoProblem,
  REPEAT_FAULT_OTHER_REQUESTS,
} from "@his/shared/facilities-rules";
import { financialYearLabel } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { pgCode, withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/series.js";
import { iso, lockTimeout, ownStaffId, todayOf } from "../../internal/facilities-common.js";
import {
  coveredUnits,
  MAINTENANCE_RECORD,
  mayManageCategory,
  mayReadRequest,
  maySignOffUnit,
  REQUEST_MANAGE,
  REQUEST_READ,
  REQUEST_SIGN_OFF,
  REQUEST_WORK,
} from "../../internal/requests-scope.js";
import { cleanPhoto, PhotoRefused } from "./photo-clean.js";
import * as repo from "./requests.repo.js";

export const REQUEST_SCOPE = "facilities.request";
export const REQUESTS_PAGE = 30;
export const REQUEST_SERIES = "facilities.request";

const validation = (field, message) => problems.validation([{ field, message }]);
const notFound = () => problems.notFound();

// ---- Cursors: base64url of { t, id } (the sort instant as the database wrote it, and the row id)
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

/** The limits of a request as numbers: the row's (the history row in force at the raise), else the starting values. */
const limitsOf = (row) => ({
  assignWithinMinutes: row.assignWithinMinutes ?? DEFAULT_PRIORITY_LIMITS[row.priority].assignWithinMinutes,
  doneWithinMinutes: row.doneWithinMinutes ?? DEFAULT_PRIORITY_LIMITS[row.priority].doneWithinMinutes,
});

export function summaryOf(row, at) {
  const limits = limitsOf(row);
  return {
    id: row.id,
    number: row.number,
    state: row.state,
    priority: row.priority,
    suggestedPriority: row.suggestedPriority,
    category: row.category,
    unit: { id: row.unitId, name: row.unitName },
    place: row.place,
    description: row.description,
    asset: row.assetId ? { id: row.assetId, code: row.assetCode, name: row.assetName, kind: row.assetKind, category: row.assetCategory, status: row.assetStatus } : null,
    raisedAt: iso(row.raisedAt),
    raisedBy: staffRef(row.raisedById, row.raisedByName, row.raisedByNo),
    assignee: staffRef(row.assigneeId, row.assigneeName, row.assigneeNo),
    assignedAt: iso(row.assignedAt),
    doneAt: iso(row.doneAt),
    closedAt: iso(row.closedAt),
    overdue: overdueKinds({ state: row.state, raisedAt: iso(row.raisedAt), ...limits }, at),
    escalated: row.escalated,
    repeatFault: row.repeatCount >= REPEAT_FAULT_OTHER_REQUESTS,
    waitingForParts: row.waitingForPartsSince !== null,
    reopenCount: row.reopenCount,
    closedWithoutSignOff: row.closedWithoutSignOff,
    hasPhoto: row.hasPhoto,
  };
}

/** The shared rule's view of what this caller may do with the request now. */
function actionContext(caller, row, at, workedByIds = []) {
  return {
    actor: { staffId: caller.staffId, mayManage: mayManageCategory(caller, row.category), maySignOff: maySignOffUnit(caller, row.unitId) },
    request: { state: row.state, raisedById: row.raisedById, assigneeId: row.assigneeId, doneById: row.doneById, doneAt: iso(row.doneAt), workedByIds },
    now: at,
  };
}

function youCanOf(caller, row, at, openBreakdownId, workedByIds) {
  const allowed = new Set(allowedActions(actionContext(caller, row, at, workedByIds)));
  const open = !["CLOSED", "CANCELLED"].includes(row.state);
  return {
    assign: allowed.has("ASSIGN"),
    reassign: allowed.has("REASSIGN"),
    start: allowed.has("START"),
    waitingParts: allowed.has("WAITING_PARTS"),
    workDone: allowed.has("WORK_DONE"),
    signOff: allowed.has("SIGN_OFF_FIXED"),
    closeWithoutSignOff: allowed.has("CLOSE_WITHOUT_SIGN_OFF"),
    cancel: allowed.has("CANCEL"),
    addPhoto: allowed.has("ADD_PHOTO") && !row.hasPhoto,
    logBreakdown:
      open && row.assetKind === "BIOMEDICAL" && row.assetStatus === "IN_SERVICE" && caller.kinds.has("BIOMEDICAL") && caller.perms.has(MAINTENANCE_RECORD) && openBreakdownId === null,
  };
}

/** The whole request page: the summary row, events, escalations, limits, photo, open breakdown and the caller's youCan. */
export async function detailOf(db, { caller, id, now }) {
  const at = now();
  const row = await repo.requestSummaryById(db, id);
  if (!row) throw notFound();
  const [events, escalations, photo, openBreakdownId] = await Promise.all([
    repo.eventsOf(db, id),
    repo.escalationsOf(db, id),
    row.hasPhoto ? repo.photoMeta(db, id) : null,
    repo.openBreakdownIdOfAsset(db, row.assetId),
  ]);
  const limits = limitsOf(row);
  return {
    ...summaryOf(row, at),
    events: events.map((e) => ({ id: e.id, kind: e.kind, at: iso(e.at), by: staffRef(e.byId, e.byName, e.byNo), fromState: e.fromState, toState: e.toState, note: e.note })),
    escalations: escalations.map((e) => ({ kind: e.kind, escalatedAt: iso(e.escalatedAt) })),
    limits: { ...limits, assignDueAt: deadlineFor(iso(row.raisedAt), limits.assignWithinMinutes), doneDueAt: deadlineFor(iso(row.raisedAt), limits.doneWithinMinutes) },
    repeatFaultCount: row.repeatCount,
    actionTaken: row.actionTaken,
    partsNote: row.partsNote,
    waitingForPartsSince: iso(row.waitingForPartsSince),
    closeWithoutSignOffOpensAt: row.state === "DONE" ? closeWithoutSignOffOpensAt(iso(row.doneAt)) : null,
    photo: photo ? { mediaType: photo.mediaType, byteSize: photo.byteSize } : null,
    openBreakdownId,
    youCan: youCanOf(caller, row, at, openBreakdownId, events.filter((e) => e.kind === "WORK_DONE" && e.byId).map((e) => e.byId)),
  };
}

// ---- Raise
/** MR-2627-000001 from a financial year label and the counter's value. */
export const requestNumber = (label, n) => `MR-${label}-${String(n).padStart(6, "0")}`;

/** POST /facilities/requests: { replayed, status, request }. 403 no_staff_record; 404 unknown unit or asset; 409 asset_retired; 422 an asset of another unit. */
export async function raiseRequest({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      if (!(await repo.unitIsActive(tx, body.unitId))) throw notFound();
      let category = body.category;
      if (body.assetId !== null) {
        const asset = await repo.shareAsset(tx, body.assetId);
        if (!asset) throw notFound();
        if (asset.status === "RETIRED") throw new HttpProblem(409, PROBLEM.ASSET_RETIRED, "This asset is retired");
        if (asset.unitId !== body.unitId) throw validation("assetId", "This asset is not in the chosen unit");
        category = categoryForAsset(asset.kind, body.category);
      }
      await repo.shareLimits(tx); // a limit change and a raise do not interleave: the raise sees the limit it will be judged by
      // The counter is the last lock of the transaction; a failed insert rolls it back with the rest (no gap).
      const n = await nextInSeries(tx, { series: REQUEST_SERIES, period: financialYearLabel(todayOf(now)) });
      const id = await repo.insertRequest(tx, { number: requestNumber(financialYearLabel(todayOf(now)), n), priority: body.priority, category, unitId: body.unitId, place: body.place, description: body.description, assetId: body.assetId, raisedById: staffId });
      await repo.insertEvent(tx, { requestId: id, kind: "RAISED", byId: staffId, fromState: null, toState: "NEW" });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, request: await detailOf(tx, { caller, id: out.resourceId, now }) };
  });
}

// ---- State changes
function refusalProblem(refusal, row) {
  switch (refusal) {
    case "WRONG_STATE":
      return new HttpProblem(409, PROBLEM.REQUEST_NOT_OPEN, "This request has moved on: reload it");
    case "NOT_ASSIGNEE":
      return new HttpProblem(403, PROBLEM.NOT_YOUR_REQUEST, "Only the person this request is assigned to can do this");
    case "DID_THE_WORK":
      return new HttpProblem(403, PROBLEM.SIGN_OFF_NOT_ALLOWED, "Nobody signs off work they did or were given");
    case "TOO_EARLY":
      return new HttpProblem(409, PROBLEM.CLOSE_TOO_EARLY, "A request waits 72 hours for sign-off before it can be closed without it", { opensAt: closeWithoutSignOffOpensAt(iso(row.doneAt)) });
    default:
      return problems.forbidden();
  }
}

/** Opens a state change: the row locked, readable by the caller, and allowed for them by the shared rule. Returns the row. */
async function begin(tx, caller, id, action, now) {
  await lockTimeout(tx);
  const row = await repo.lockRequest(tx, id);
  if (!row || !mayReadRequest(caller, row)) throw notFound();
  const refusal = actionRefusal(action, actionContext(caller, row, now(), await repo.workDoneByIds(tx, id)));
  if (refusal) throw refusalProblem(refusal, row);
  return row;
}
const changed = (n) => {
  if (n !== 1) throw problems.conflict();
};
const answer = async (tx, caller, id, now) => ({ request: await detailOf(tx, { caller, id, now }) });

/** Why a person may not be given this request, or null: unknown or no active work login, not a biomedical engineer for a BIOMEDICAL request, or the person who raised it. */
async function assigneeProblem(db, row, assigneeId) {
  const facts = await repo.assigneeFacts(db, assigneeId);
  if (!facts) return "NOT_A_TECHNICIAN";
  if (!facts.active) return "NOT_ACTIVE";
  if (!facts.mayWork) return "NOT_A_TECHNICIAN";
  if (row.category === "BIOMEDICAL" && !facts.biomedical) return "NOT_A_BIOMEDICAL_ENGINEER";
  return assigneeRefusal({ assigneeStaffId: assigneeId, raisedById: row.raisedById });
}
async function checkAssignee(db, row, assigneeId) {
  const reason = await assigneeProblem(db, row, assigneeId);
  if (reason) throw new HttpProblem(422, PROBLEM.ASSIGNEE_NOT_ALLOWED, "This person cannot be given this request", { reason });
}

/** POST /facilities/requests/:id/assign */
export function assignRequest({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const row = await begin(tx, caller, id, "ASSIGN", now);
    await checkAssignee(tx, row, body.assigneeId);
    changed(await repo.assign(tx, { id, version: row.version, assigneeId: body.assigneeId, priority: body.priority }));
    const note = body.note ? `Priority ${PRIORITY_LABELS[body.priority]}. ${body.note}` : `Priority ${PRIORITY_LABELS[body.priority]}.`;
    await repo.insertEvent(tx, { requestId: id, kind: "ASSIGNED", byId: staffId, fromState: row.state, toState: "ASSIGNED", note });
    return answer(tx, caller, id, now);
  });
}

/** POST /facilities/requests/:id/reassign: to another person, with a reason. */
export function reassignRequest({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const row = await begin(tx, caller, id, "REASSIGN", now);
    if (body.assigneeId === row.assigneeId) throw validation("assigneeId", "Choose someone other than the person it is assigned to");
    await checkAssignee(tx, row, body.assigneeId);
    const priority = body.priority ?? row.priority;
    changed(await repo.assign(tx, { id, version: row.version, assigneeId: body.assigneeId, priority }));
    await repo.insertEvent(tx, { requestId: id, kind: "REASSIGNED", byId: staffId, fromState: row.state, toState: "ASSIGNED", note: `Priority ${PRIORITY_LABELS[priority]}. ${body.reason}` });
    return answer(tx, caller, id, now);
  });
}

/** POST /facilities/requests/:id/start */
export function startRequest({ prisma, ctx, caller, id, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const row = await begin(tx, caller, id, "START", now);
    changed(await repo.start(tx, { id, version: row.version }));
    await repo.insertEvent(tx, { requestId: id, kind: "STARTED", byId: staffId, fromState: row.state, toState: "IN_PROGRESS" });
    return answer(tx, caller, id, now);
  });
}

/** POST /facilities/requests/:id/waiting-parts: sets or clears the flag (the clock keeps running, FA4). */
export function waitingPartsRequest({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const row = await begin(tx, caller, id, "WAITING_PARTS", now);
    const waiting = row.waitingForPartsSince !== null;
    if (waiting === body.waiting) throw new HttpProblem(409, PROBLEM.REQUEST_NOT_OPEN, waiting ? "This request is already waiting for parts" : "This request is not waiting for parts");
    changed(await repo.setWaiting(tx, { id, version: row.version, waiting: body.waiting }));
    await repo.insertEvent(tx, { requestId: id, kind: body.waiting ? "WAITING_FOR_PARTS" : "PARTS_RECEIVED", byId: staffId, fromState: row.state, toState: row.state, note: body.note });
    return answer(tx, caller, id, now);
  });
}

/** POST /facilities/requests/:id/done */
export function workDoneRequest({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const row = await begin(tx, caller, id, "WORK_DONE", now);
    changed(await repo.done(tx, { id, version: row.version, doneById: staffId, actionTaken: body.actionTaken, partsNote: body.partsNote }));
    await repo.insertEvent(tx, { requestId: id, kind: "WORK_DONE", byId: staffId, fromState: row.state, toState: "DONE", note: body.actionTaken });
    return answer(tx, caller, id, now);
  });
}

/** POST /facilities/requests/:id/sign-off: FIXED closes it; NOT_FIXED sends it back to the same technician. */
export function signOffRequest({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const fixed = body.outcome === "FIXED";
    const row = await begin(tx, caller, id, fixed ? "SIGN_OFF_FIXED" : "SIGN_OFF_NOT_FIXED", now);
    if (fixed) {
      changed(await repo.close(tx, { id, version: row.version, closedById: staffId, withoutSignOff: false }));
      await repo.insertEvent(tx, { requestId: id, kind: "SIGNED_OFF", byId: staffId, fromState: row.state, toState: "CLOSED", note: body.reason });
    } else {
      changed(await repo.reopen(tx, { id, version: row.version }));
      await repo.insertEvent(tx, { requestId: id, kind: "NOT_FIXED", byId: staffId, fromState: row.state, toState: "ASSIGNED", note: body.reason });
    }
    return answer(tx, caller, id, now);
  });
}

/** POST /facilities/requests/:id/close: without sign-off, only after more than 72 hours waiting. */
export function closeWithoutSignOffRequest({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const row = await begin(tx, caller, id, "CLOSE_WITHOUT_SIGN_OFF", now);
    changed(await repo.close(tx, { id, version: row.version, closedById: staffId, withoutSignOff: true }));
    await repo.insertEvent(tx, { requestId: id, kind: "CLOSED_WITHOUT_SIGN_OFF", byId: staffId, fromState: row.state, toState: "CLOSED", note: body.note });
    return answer(tx, caller, id, now);
  });
}

/** POST /facilities/requests/:id/cancel */
export function cancelRequest({ prisma, ctx, caller, id, body, now }) {
  const staffId = ownStaffId(caller);
  return withTx(prisma, ctx, async (tx) => {
    const row = await begin(tx, caller, id, "CANCEL", now);
    changed(await repo.cancel(tx, { id, version: row.version, cancelledById: staffId }));
    await repo.insertEvent(tx, { requestId: id, kind: "CANCELLED", byId: staffId, fromState: row.state, toState: "CANCELLED", note: body.reason });
    return answer(tx, caller, id, now);
  });
}

// ---- Reads
/** GET /facilities/requests/:id */
export async function getRequest({ prisma, caller, id, now }) {
  const header = await repo.requestHeader(prisma, id);
  if (!header || !mayReadRequest(caller, header)) throw notFound();
  return { request: await detailOf(prisma, { caller, id, now }) };
}

async function page(db, { parts, cursorText, now }) {
  const rows = await repo.listRequests(db, { parts, cursor: decodeCursor(cursorText), limit: REQUESTS_PAGE + 1 });
  const shown = rows.slice(0, REQUESTS_PAGE);
  const at = now();
  return { requests: shown.map((r) => summaryOf(r, at)), nextCursor: rows.length > REQUESTS_PAGE ? encodeCursor(shown.at(-1).raisedAtKey, shown.at(-1).id) : null };
}

/** POST /facilities/requests/search: the queue (facilities.request.read, hospital-wide). */
export function searchQueue({ prisma, body, now }) {
  return page(prisma, { parts: repo.queuePartsOf(body, now()), cursorText: body.cursor, now });
}
/** POST /facilities/requests/mine/search */
export function searchMine({ prisma, caller, body, now }) {
  return page(prisma, { parts: repo.minePartsOf(ownStaffId(caller), body.state), cursorText: body.cursor, now });
}
/** POST /facilities/requests/work/search */
export function searchWork({ prisma, caller, body, now }) {
  return page(prisma, { parts: repo.workPartsOf(ownStaffId(caller), body.state), cursorText: body.cursor, now });
}
/** POST /facilities/requests/sign-off/search: DONE requests in the units the caller may sign off for, or that they raised. */
export function searchSignOff({ prisma, caller, body, now }) {
  const covered = coveredUnits(caller, REQUEST_SIGN_OFF);
  return page(prisma, { parts: repo.signOffPartsOf(ownStaffId(caller), covered, body.unitId), cursorText: body.cursor, now });
}

/** GET /facilities/requests/counts: 0 for what the caller may not see. */
export async function counts({ prisma, caller }) {
  const out = { new: 0, assigned: 0, inProgress: 0, waitingForSignOff: 0, escalated: 0, criticalEscalated: 0, myWork: 0, toSignOff: 0 };
  if (caller.perms.get(REQUEST_READ)?.all === true) Object.assign(out, await repo.queueCounts(prisma));
  if (caller.staffId) {
    if (caller.perms.has(REQUEST_WORK)) out.myWork = await repo.countRequests(prisma, [...repo.workPartsOf(caller.staffId, "OPEN")]);
    out.toSignOff = await repo.countRequests(prisma, repo.signOffPartsOf(caller.staffId, coveredUnits(caller, REQUEST_SIGN_OFF), undefined));
  }
  return out;
}

/** POST /facilities/escalations/search */
export async function searchEscalations({ prisma, body, now }) {
  const rows = await repo.listEscalations(prisma, { priority: body.priority, kind: body.kind, openOnly: body.openOnly, cursor: decodeCursor(body.cursor), limit: REQUESTS_PAGE + 1 });
  const shown = rows.slice(0, REQUESTS_PAGE);
  const at = now();
  return {
    escalations: shown.map((r) => ({ id: r.escalationId, kind: r.escalationKind, escalatedAt: iso(r.escalatedAt), request: summaryOf(r, at) })),
    nextCursor: rows.length > REQUESTS_PAGE ? encodeCursor(shown.at(-1).escalatedAtKey, shown.at(-1).escalationId) : null,
  };
}

// ---- The photo
/** PUT /facilities/requests/:id/photo: { mediaType, byteSize } of the stored (cleaned) photo. */
export async function putPhoto({ prisma, ctx, caller, id, bytes }) {
  const staffId = ownStaffId(caller);
  const header = await repo.requestHeader(prisma, id);
  if (!header || !mayReadRequest(caller, header)) throw notFound();
  if (header.raisedById !== staffId) throw new HttpProblem(403, PROBLEM.NOT_YOUR_REQUEST, "Only the person who raised the request adds its photo");
  const problem = photoProblem(bytes);
  if (problem === "TOO_LARGE") throw new HttpProblem(413, PROBLEM.PHOTO_TOO_LARGE, "The photo is larger than 2 MB", { limit: PHOTO_MAX_BYTES });
  if (problem) throw new HttpProblem(415, PROBLEM.PHOTO_NOT_IMAGE, "Send a JPEG, PNG or WebP photo");
  let cleaned;
  try {
    cleaned = cleanPhoto(bytes);
  } catch (e) {
    if (e instanceof PhotoRefused) throw new HttpProblem(415, PROBLEM.PHOTO_NOT_IMAGE, "This photo could not be read: send a JPEG, PNG or WebP photo");
    throw e;
  }
  const sha256 = createHash("sha256").update(cleaned.bytes).digest("hex");
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockRequest(tx, id);
    if (!row) throw notFound();
    if (row.state !== "NEW") throw new HttpProblem(409, PROBLEM.REQUEST_NOT_OPEN, "A photo can be added only while the request is new");
    if (await repo.photoMeta(tx, id)) throw new HttpProblem(409, PROBLEM.PHOTO_EXISTS, "This request already has its photo");
    try {
      await repo.insertPhoto(tx, { requestId: id, mediaType: cleaned.mediaType, bytes: cleaned.bytes, sha256 });
    } catch (e) {
      if (pgCode(e) === "23505") throw new HttpProblem(409, PROBLEM.PHOTO_EXISTS, "This request already has its photo");
      throw e;
    }
    await repo.insertEvent(tx, { requestId: id, kind: "PHOTO_ADDED", byId: staffId, fromState: "NEW", toState: "NEW" });
    return { mediaType: cleaned.mediaType, byteSize: cleaned.bytes.length };
  });
}

/** GET /facilities/requests/:id/photo: { mediaType, byteSize, bytes } for anyone who may read the request; 404 when it has none. */
export async function getPhoto({ prisma, caller, id }) {
  const header = await repo.requestHeader(prisma, id);
  if (!header || !mayReadRequest(caller, header)) throw notFound();
  const photo = await repo.photoOf(prisma, id);
  if (!photo) throw notFound();
  return { mediaType: photo.mediaType, byteSize: photo.byteSize, bytes: Buffer.from(photo.bytes) };
}

// ---- Priority limits (E2b)
const toLimit = (row, history) => ({
  priority: row.priority,
  assignWithinMinutes: row.assignWithinMinutes,
  doneWithinMinutes: row.doneWithinMinutes,
  version: row.version,
  history: history
    .filter((h) => h.priority === row.priority)
    .map((h) => ({ assignWithinMinutes: h.assignWithinMinutes, doneWithinMinutes: h.doneWithinMinutes, effectiveFrom: iso(h.effectiveFrom), changedBy: staffRef(h.byId, h.byName, h.byNo), reason: h.reason })),
});
/** GET /facilities/limits: the four limits in the order Critical, High, Normal, Low, each with its history (newest first). */
export async function getLimits({ prisma }) {
  const [rows, history] = await Promise.all([repo.limitRows(prisma), repo.limitHistory(prisma)]);
  const byPriority = new Map(rows.map((r) => [r.priority, r]));
  return { limits: PRIORITIES.filter((p) => byPriority.has(p)).map((p) => toLimit(byPriority.get(p), history)) };
}
/** PUT /facilities/limits/:priority: the history row first, then the limit (the guard checks both). 409 conflict for a stale version; 422 nothing changed. */
export function updateLimit({ prisma, ctx, priority, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await repo.lockLimit(tx, priority);
    if (!row) throw notFound();
    if (row.version !== body.version) throw problems.conflict();
    if (row.assignWithinMinutes === body.assignWithinMinutes && row.doneWithinMinutes === body.doneWithinMinutes) throw validation("assignWithinMinutes", "Change at least one of the two limits");
    await repo.insertLimitHistory(tx, { priority, assignWithinMinutes: body.assignWithinMinutes, doneWithinMinutes: body.doneWithinMinutes, reason: body.reason });
    changed(await repo.updateLimit(tx, { priority, version: row.version, assignWithinMinutes: body.assignWithinMinutes, doneWithinMinutes: body.doneWithinMinutes }));
    const [rows, history] = await Promise.all([repo.limitRows(tx), repo.limitHistory(tx)]);
    return { limit: toLimit(rows.find((r) => r.priority === priority), history) };
  });
}

// ---- Pickers
/** GET /facilities/lookups: { units, technicians } (technicians only for a caller who may assign; an engineer alone sees engineers only). */
export async function lookups({ prisma, caller }) {
  ownStaffId(caller);
  const mayAssign = caller.perms.has(REQUEST_MANAGE) && caller.kinds.size > 0;
  const [units, techs] = await Promise.all([repo.units(prisma), mayAssign ? repo.technicians(prisma) : []]);
  const onlyEngineers = !caller.kinds.has("FACILITY");
  return { units, technicians: techs.filter((t) => !onlyEngineers || t.biomedical) };
}
/** POST /facilities/lookups/assets */
export async function lookupAssets({ prisma, caller, body }) {
  ownStaffId(caller);
  return { assets: await repo.assetsOfUnit(prisma, body.unitId) };
}
/** POST /facilities/lookups/staff */
export async function lookupStaff({ prisma, body }) {
  return { staff: await repo.staffByPrefix(prisma, body.q) };
}
