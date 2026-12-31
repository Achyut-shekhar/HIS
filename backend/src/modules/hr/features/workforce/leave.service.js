// Leave (slice 30, Hospital HR 5; spec E5, WF9 to WF11, WF14, WF16). A person asks for leave for themself (the staff id is the session's, never the request's); HR records it for
// anyone. The request goes through the approvals engine (kind hr.leave, leave.kind.js): approving makes the person's rostered shifts inside the dates ON_LEAVE and gives each named
// cover a COVER entry, checked again in the same transaction. Who decides is the database's own hr_user_decides_leave (the nursing superintendent for a nurse, else the head of
// the person's department, else the HR manager; never the person), the same function the guards and the kind use.
// Privacy (WF16): a leave's reason and cancel reason are blanked for everyone but the person, HR and the decider; the summary of the approval request holds the name and the dates only
// (never the type or the reason); nothing here logs a leave. A leave id that is not the viewer's to see is a 404.
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { leaveCancellable, leaveDateProblem } from "@his/shared/roster-rules";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import * as repo from "./leave.repo.js";
import { factsOf, lockRosters, ownStaffId, ROSTER_TX_MS } from "./roster.service.js";

export const LEAVE_KIND = "hr.leave";
export const LEAVE_REQUEST_SCOPE = "hr.leave_request";
export const LEAVE_RECORD_SCOPE = "hr.leave_record";
export const LEAVE_PAGE = 30;

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const staffRef = (p) => ({ id: p.id, fullName: p.fullName, employeeNo: p.employeeNo, designation: p.designation ?? null });

/** The text of the approval request: the name and the dates, never the type or the reason (the inbox shows it to every approver). */
export const leaveSummary = ({ fullName, from, to }) => `Leave: ${fullName}, ${from} to ${to}`;

// ---- Covers
const overlaps = (a, b) => new Date(a.startsAt) < new Date(b.endsAt) && new Date(b.startsAt) < new Date(a.endsAt);

/**
 * The entry ids of the covers that cannot be had now. `covers` are [{ entryId, coverStaffId }]; `shiftsById` maps entry id to the person's ON_DUTY shift ({ startsAt, endsAt }); a cover
 * for a shift no longer there is not in the answer (nothing to cover). A cover is unavailable when it is the person themself, not rosterable on the date (not active, past the last
 * working day, not of the roster's scope, on leave), already on duty at that time on any roster, or already named for another shift of this leave that overlaps.
 */
export async function unavailableCovers(db, leaveStaffId, covers, shiftsById) {
  const unavailable = new Set();
  const live = covers.filter((c) => shiftsById.has(c.entryId));
  for (const c of live) if (c.coverStaffId === leaveStaffId) unavailable.add(c.entryId);
  const rest = live.filter((c) => !unavailable.has(c.entryId));
  if (rest.length > 0) {
    for (const x of await repo.uncoverable(db, { coverIds: rest.map((c) => c.coverStaffId), entryIds: rest.map((c) => c.entryId) })) unavailable.add(x.entryId);
  }
  for (let i = 0; i < rest.length; i++) {
    for (let j = 0; j < i; j++) {
      if (rest[i].coverStaffId === rest[j].coverStaffId && overlaps(shiftsById.get(rest[i].entryId), shiftsById.get(rest[j].entryId))) unavailable.add(rest[i].entryId);
    }
  }
  return [...unavailable];
}

const coverUnavailable = (shifts) => new HttpProblem(409, PROBLEM.COVER_UNAVAILABLE, "A cover you named is not free for that shift", { shifts });

// ---- Views
const viewerOf = (caller) => ({ userId: caller.userId });

function leaveView(row, shifts, { today }) {
  const sees = row.isOwn || row.isHr || row.decides; // WF16: the person, HR and the decider
  const mine = shifts.filter((s) => s.leaveId === row.id);
  return {
    id: row.id,
    staff: { id: row.staffId, fullName: row.fullName, employeeNo: row.employeeNo, designation: row.designation },
    type: row.type,
    from: row.fromDate,
    to: row.toDate,
    status: row.status,
    reason: sees ? (row.reason ?? null) : null,
    requestedByName: row.requestedByName,
    requestedByYou: row.requestedByYou,
    shifts: mine.map((s) => ({
      entryId: s.entryId,
      rosterId: s.rosterId,
      scopeName: s.scopeName,
      date: s.date,
      shift: s.shift,
      startsAt: iso(s.startsAt),
      endsAt: iso(s.endsAt),
      cover: s.coverId ? { id: s.coverId, fullName: s.coverName, employeeNo: s.coverEmployeeNo, designation: s.coverDesignation ?? null } : null,
    })),
    uncoveredCount: mine.filter((s) => !s.coverId).length,
    approvalRequestId: row.approvalRequestId ?? null,
    decidedByName: row.decidedByName ?? null,
    decidedAt: iso(row.decidedAt),
    cancelReason: sees ? (row.cancelReason ?? null) : null,
    createdAt: iso(row.createdAt),
    youCan: {
      cancel: leaveCancellable({ status: row.status, from: row.fromDate }, today) && !row.isOwn && (row.isHr || row.keepsShift),
      decide: row.status === "WAITING" && row.decides === true && !row.requestedByYou,
    },
  };
}

/** Leave rows as the Leave answer, in order. */
export async function leaveViews(db, rows, { today }) {
  if (rows.length === 0) return [];
  const shifts = await repo.shiftsOfLeaves(db, rows);
  return rows.map((r) => leaveView(r, shifts, { today }));
}

/** One leave as the viewer may see it, or null (not theirs to see). `caller` is { userId }. Used by the approval kind's detail too. */
export async function leaveFor(db, caller, id, { today, keeper = { unitKeeper: false, departmentId: null } }) {
  const row = await repo.findLeave(db, id, viewerOf(caller), keeper);
  if (!row) return null;
  if (!(row.isOwn || row.isHr || row.decides)) return null;
  return (await leaveViews(db, [row], { today }))[0];
}

const keeperOf = (f) => ({ unitKeeper: f.unitKeeper, departmentId: f.departmentId });

/** GET /hr/me/leave. */
export async function myLeave({ prisma, caller, now }) {
  const staffId = ownStaffId(caller);
  const rows = await repo.leaveOfStaff(prisma, staffId, viewerOf(caller));
  return { leave: await leaveViews(prisma, rows, { today: hospitalDate(now()) }) };
}

/** GET /hr/leave/:id: the person, HR and the decider; a 404 for anyone else (or an unknown id). */
export async function getLeave({ prisma, caller, id, now }) {
  const leave = await leaveFor(prisma, caller, id, { today: hospitalDate(now()), keeper: keeperOf(await factsOf(prisma, caller)) });
  if (!leave) throw problems.notFound();
  return { leave };
}

/** POST /hr/leave/search. */
export async function searchLeave({ prisma, caller, body, now }) {
  const f = await factsOf(prisma, caller);
  let after = null;
  if (body.cursor !== undefined) {
    try {
      const parsed = JSON.parse(Buffer.from(body.cursor, "base64url").toString("utf8"));
      if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(parsed.a) || !/^[0-9a-f-]{36}$/.test(parsed.i)) throw new Error("bad");
      after = { at: parsed.a, id: parsed.i };
    } catch {
      throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
    }
  }
  const scope = {
    isHr: caller.perms.get("hr.leave.record")?.all === true,
    canDecide: caller.perms.get("hr.leave.approve")?.all === true,
    unitKeeper: f.unitKeeper,
    departmentId: f.departmentId,
  };
  const rows = await repo.searchLeave(prisma, {
    viewer: viewerOf(caller),
    scope,
    status: body.status ?? null,
    staffId: body.staffId ?? null,
    from: body.from ?? null,
    to: body.to ?? null,
    after,
    limit: LEAVE_PAGE + 1,
  });
  const shown = rows.slice(0, LEAVE_PAGE);
  const last = shown.at(-1);
  return {
    leave: await leaveViews(prisma, shown, { today: hospitalDate(now()) }),
    nextCursor: rows.length > LEAVE_PAGE ? Buffer.from(JSON.stringify({ a: last.cursorAt, i: last.id })).toString("base64url") : null,
  };
}

// ---- Cover options
/** POST /hr/me/leave/cover-options and /hr/leave/cover-options: the person's rostered shifts inside the dates and who could cover each. */
export async function coverOptions({ prisma, staffId, body }) {
  const person = await repo.staffFacts(prisma, staffId);
  if (!person) throw problems.notFound();
  const shifts = (await repo.dutyShifts(prisma, { staffId, from: body.from, to: body.to })).slice(0, 400);
  const candidates = shifts.length === 0 ? [] : await repo.coverCandidates(prisma, { entryIds: shifts.map((s) => s.entryId) });
  return {
    staff: staffRef(person),
    shifts: shifts.map((s) => ({
      entryId: s.entryId,
      rosterId: s.rosterId,
      scopeName: s.scopeName,
      date: s.date,
      shift: s.shift,
      startsAt: iso(s.startsAt),
      endsAt: iso(s.endsAt),
      published: s.published === true,
      options: candidates.filter((c) => c.entryId === s.entryId).map((c) => staffRef({ id: c.id, fullName: c.fullName, employeeNo: c.employeeNo, designation: c.designation })),
    })),
  };
}

// ---- Asking
/**
 * Inside the maker's transaction (the roster lock taken): checks and writes a leave of `staffId` and asks for its approval. Returns { id }. The checks run in this order: the
 * person works here (404), no overlapping leave (409 leave_overlaps), each named cover is a shift of the person inside the dates (404) and is free now (409 cover_unavailable).
 */
async function createLeave(tx, { approvals, staffId, body }) {
  await lockRosters(tx);
  const person = await repo.staffFacts(tx, staffId);
  if (!person || !["ACTIVE", "NOTICE"].includes(person.status)) throw problems.notFound();
  const overlap = await repo.overlappingLeave(tx, { staffId, from: body.from, to: body.to });
  if (overlap) throw new HttpProblem(409, PROBLEM.LEAVE_OVERLAPS, "This person already has leave on some of these days", { leaveId: overlap });
  if (body.covers.length > 0) {
    const shifts = await repo.dutyShifts(tx, { staffId, from: body.from, to: body.to });
    const byId = new Map(shifts.map((s) => [s.entryId, s]));
    if (body.covers.some((c) => !byId.has(c.entryId))) throw problems.notFound();
    const bad = await unavailableCovers(tx, staffId, body.covers, byId);
    if (bad.length > 0) throw coverUnavailable(bad);
  }
  const id = await repo.insertLeave(tx, { staffId, type: body.type, from: body.from, to: body.to, reason: body.reason ?? null });
  for (const c of body.covers) await repo.insertCover(tx, { leaveId: id, entryId: c.entryId, coverStaffId: c.coverStaffId });
  await approvals.requestApproval(tx, { kind: LEAVE_KIND, subjectId: id, summary: leaveSummary({ fullName: person.fullName, from: body.from, to: body.to }) });
  return id;
}

function datesRefused(body, now) {
  const reason = leaveDateProblem(body.type, body.from, body.to, hospitalDate(now()));
  if (reason) throw new HttpProblem(422, PROBLEM.LEAVE_DATES_NOT_ALLOWED, "These dates are not allowed for this kind of leave", { reason });
}

async function ask({ prisma, ctx, approvals, idem, staffId, body, now }) {
  datesRefused(body, now);
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        const id = await createLeave(tx, { approvals, staffId, body });
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: ROSTER_TX_MS },
  );
  return out;
}

async function read(prisma, caller, id, now) {
  const row = await repo.findLeave(prisma, id, viewerOf(caller));
  return (await leaveViews(prisma, [row], { today: hospitalDate(now()) }))[0];
}

/** POST /hr/me/leave: the person asks for leave for themself. Returns { status: 201, replayed, leave }. */
export async function requestLeave({ prisma, ctx, caller, approvals, idem, body, now }) {
  const out = await ask({ prisma, ctx, approvals, idem, staffId: ownStaffId(caller), body, now });
  return { status: out.status, replayed: out.replayed, leave: await read(prisma, caller, out.resourceId, now) };
}

/** POST /hr/leave: HR records leave for a staff member (not for themself: that is asked for under My shifts and leave). Returns { status: 201, replayed, leave }. */
export async function recordLeave({ prisma, ctx, caller, approvals, idem, body, now }) {
  if (caller.staffId && caller.staffId === body.staffId) throw problems.forbidden(PROBLEM.SELF_CHANGE_FORBIDDEN, "Ask for your own leave under My shifts and leave");
  const out = await ask({ prisma, ctx, approvals, idem, staffId: body.staffId, body, now });
  return { status: out.status, replayed: out.replayed, leave: await read(prisma, caller, out.resourceId, now) };
}

// ---- Cancelling
/** POST /hr/leave/:id/cancel: an APPROVED leave before its first day, with a reason, by HR or the keeper of a roster it put a shift off on; its shifts are not restored (WF11). */
export async function cancelLeave({ prisma, ctx, caller, id, body, now }) {
  const today = hospitalDate(now());
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockRosters(tx);
      const locked = await repo.lockLeave(tx, id);
      const f = await factsOf(tx, caller);
      const row = locked ? await repo.findLeave(tx, id, viewerOf(caller), keeperOf(f)) : null;
      if (!row || !(row.isOwn || row.isHr || row.decides || row.keepsShift)) throw problems.notFound();
      if (row.isOwn || !(row.isHr || row.keepsShift)) throw problems.forbidden();
      if (!leaveCancellable({ status: row.status, from: row.fromDate }, today)) {
        throw new HttpProblem(409, PROBLEM.LEAVE_NOT_CANCELLABLE, "Only an approved leave can be cancelled, and only before its first day");
      }
      await repo.setCancelled(tx, id, body.reason.trim());
    },
    { timeoutMs: ROSTER_TX_MS },
  );
  return { leave: await read(prisma, caller, id, now) };
}

