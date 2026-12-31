// Exits and clearance (slice 31, Hospital HR 8, spec E4). The rules:
// - An exit is recorded (re-authentication, in the route) by whoever manages exits, never about oneself, for a person who works here (ACTIVE, NOTICE or SUSPENDED), with a last working day of
//   today or later. In one transaction: the exit and its clearance items, staff.last_working_date, ACTIVE becomes NOTICE, the login's access_ends_at (00:00 IST of the next day, shared
//   exit-rules.js), and NOTIFY (D5). The staff status EXITED is the nightly job's alone (exits.job.js; the database refuses any other path).
// - D3: recording, moving the date earlier and ending access now are refused (409 last_admin) when the person is an IT administrator and no other permanent administrator would still
//   qualify when this access ends. Lock order: platform.admins, the staff row, the exit row.
// - Clearance never holds back the end of access (TE11). An item is cleared by a holder of hr.exit.clear who holds one of the item's roles hospital-wide, never the leaver (the database
//   repeats this); HR reopens a wrong clearance with a reason. Clearing is allowed after the job has completed the exit.
// - The exit's note is shown only to a holder of hr.exit.manage, never to the leaver; lists, the clearance page, logs and approvals never carry it.
import { daysBetween, hospitalDate } from "@his/shared/dates";
import {
  CLEARANCE_ROLE_CODES,
  EXITABLE_STAFF_STATUSES,
  accessEndsAtFor,
  clearanceComplete,
  lastWorkingDateAfterEndNow,
  lastWorkingDateProblem,
  statusAfterRecording,
  statusAfterWithdrawal,
  CLEARANCE_ITEMS,
} from "@his/shared/exit-rules";
import { PROBLEM } from "@his/shared/problems";
import { adminCounts, endAllSessionsOf, lastAdmin, lockAdmins, notifyUserAccess } from "#platform/admin/index.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { callerOf } from "../workforce/roster.service.js";
import { staffRef } from "../training/scope.js";
import * as repo from "./exits.repo.js";

export { callerOf };
export const EXIT_RECORD_SCOPE = "hr.exit_record";
export const EXIT_TX_MS = 20_000;
export const EXITS_PAGE = 100;
export const CLEARANCE_PAGE = 100;
export const EXIT_ACCESS_ENDED_REASON = "staff_exit_access_ended";

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const wide = (caller, code) => caller.perms.get(code)?.all === true;
const own = (what) => problems.forbidden(PROBLEM.OWN_RECORD, what);
const encode = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
const decode = (cursor) => {
  if (cursor === undefined) return null;
  try {
    const p = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.d) || !/^[0-9a-f-]{36}$/.test(p.i)) throw new Error("bad");
    return { d: p.d, i: p.i };
  } catch {
    throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
};
const notOpen = () => new HttpProblem(409, PROBLEM.EXIT_NOT_OPEN, "This exit is completed or withdrawn; it can no longer be changed");
const alreadyEnded = () => new HttpProblem(409, PROBLEM.ACCESS_ALREADY_ENDED, "This person's access has already ended");
/** Access has ended when End access now was used, or the access end is not after `at`. */
const accessEnded = (row, at) => (row.accessEndedAt !== null && row.accessEndedAt !== undefined ? true : new Date(row.accessEndsAt).getTime() <= at.getTime());

/** D3 for an exit: refused when `loginId` is an administrator now and no other permanent administrator still qualifies at `at` (the instant this access ends). */
async function assertAdminRemains(tx, loginId, at) {
  const { target, others } = await adminCounts(tx, loginId, at);
  if (target && others === 0) throw lastAdmin();
}

// ---- Shapes
function summaryOf(r, today, at) {
  const open = r.status === "OPEN";
  return {
    id: r.id,
    staff: staffRef({
      id: r.staffId,
      fullName: r.fullName,
      employeeNo: r.employeeNo,
      designation: r.designation,
      department: r.department,
    }),
    kind: r.kind,
    status: r.status,
    noticeGivenOn: r.noticeGivenOn,
    lastWorkingDate: r.lastWorkingDate,
    daysLeft: open ? daysBetween(today, r.lastWorkingDate) : null,
    accessEndsAt: r.status === "WITHDRAWN" ? null : iso(r.accessEndsAt),
    accessEndedAt: r.status === "WITHDRAWN" ? null : iso(r.accessEndedAt),
    clearanceCleared: r.clearanceCleared,
    clearanceTotal: r.clearanceTotal,
    _ended: accessEnded(r, at),
  };
}
const publicSummary = ({ _ended, ...rest }) => rest;

/** The full record for `caller` (the note only for a holder of hr.exit.manage who is not the leaver). */
async function recordView(db, id, caller, now) {
  const at = now();
  const today = hospitalDate(at);
  const manage = wide(caller, "hr.exit.manage");
  const ownRecord = caller.staffId !== null && caller.staffId !== undefined;
  const base = await repo.exitSummaryRow(db, id);
  if (!base) throw problems.notFound();
  const leaverIsCaller = ownRecord && caller.staffId === base.staffId;
  const row = await repo.exitRecordRow(db, id, {
    withNote: manage && !leaverIsCaller,
  });
  const summary = summaryOf(row, today, at);
  const canClear = wide(caller, "hr.exit.clear");
  const items = (
    await Promise.all(
      (await repo.clearanceRows(db, id)).map(async (c) => {
        const cleared = c.clearedAt !== null;
        const live = row.status !== "WITHDRAWN";
        return {
          id: c.id,
          item: c.item,
          state: cleared ? "CLEARED" : "WAITING",
          outcome: c.outcome ?? null,
          note: c.note ?? null,
          clearedByName: c.clearedByName ?? null,
          clearedAt: iso(c.clearedAt),
          youCanClear: live && !cleared && !leaverIsCaller && canClear && (await repo.userClearsItem(db, caller.userId, c.item, row.staffId)),
          youCanReopen: live && cleared && manage && !leaverIsCaller,
        };
      }),
    )
  ).sort((a, b) => CLEARANCE_ITEMS.indexOf(a.item) - CLEARANCE_ITEMS.indexOf(b.item));
  const open = row.status === "OPEN";
  const mayChange = open && manage && !leaverIsCaller && !summary._ended;
  return {
    ...publicSummary(summary),
    version: row.version,
    note: manage && !leaverIsCaller ? (row.note ?? null) : null,
    endedNowReason: manage && !leaverIsCaller ? (row.endedNowReason ?? null) : null,
    recordedByName: row.recordedByName ?? null,
    clearance: items,
    clearanceComplete: clearanceComplete(items),
    warnings: open ? await repo.warningsFor(db, row.staffId, row.lastWorkingDate) : [],
    youCan: {
      changeDate: mayChange,
      withdraw: mayChange,
      endAccess: mayChange,
    },
  };
}
const clearanceRowView = (r, at) => ({
  id: r.id,
  exitId: r.exitId,
  item: r.item,
  state: r.clearedAt !== null ? "CLEARED" : "WAITING",
  staff: staffRef({
    id: r.staffId,
    fullName: r.fullName,
    employeeNo: r.employeeNo,
    designation: r.designation,
    department: r.department,
  }),
  lastWorkingDate: r.lastWorkingDate,
  accessEnded: r.status === "COMPLETED" || accessEnded(r, at),
  outcome: r.outcome ?? null,
  clearedByName: r.clearedByName ?? null,
  clearedAt: iso(r.clearedAt),
});

// ---- Record, change, withdraw, end now
/** POST /hr/exits (the route checked: not about the caller; Idempotency-Key; re-authentication). */
export async function recordExit({ prisma, auth, ctx, idem, caller, body, now }) {
  if (caller.staffId && caller.staffId === body.staffId) throw own("Nobody records their own exit");
  const t = now();
  const today = hospitalDate(t);
  let loginId = null;
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockAdmins(tx); // platform.admins first, then the staff row, then the exit row
        const staff = await repo.lockStaff(tx, body.staffId);
        if (!staff) throw problems.notFound();
        if (!EXITABLE_STAFF_STATUSES.includes(staff.status))
          throw new HttpProblem(409, PROBLEM.EXIT_NOT_ALLOWED, "This person has left; a new staff record is made if they return", { reason: "STAFF_EXITED" });
        if (body.noticeGivenOn > today)
          throw problems.validation([
            {
              field: "noticeGivenOn",
              message: "The notice date cannot be in the future",
            },
          ]);
        const open = await repo.openExitIdOf(tx, staff.id);
        if (open) throw new HttpProblem(409, PROBLEM.EXIT_OPEN, "This person already has an open exit", { exitId: open });
        const problem = lastWorkingDateProblem(body.lastWorkingDate, body.noticeGivenOn, today);
        if (problem)
          throw new HttpProblem(
            422,
            PROBLEM.LAST_WORKING_DATE_NOT_ALLOWED,
            problem === "BEFORE_NOTICE" ? "The last working day is before the notice date" : "The last working day is today or later",
            { reason: problem },
          );
        const accessEndsAt = accessEndsAtFor(body.lastWorkingDate);
        if (staff.loginId) await assertAdminRemains(tx, staff.loginId, new Date(accessEndsAt));
        const id = await repo.insertExit(tx, {
          staffId: staff.id,
          kind: body.kind,
          noticeGivenOn: body.noticeGivenOn,
          lastWorkingDate: body.lastWorkingDate,
          note: body.note,
          accessEndsAt,
        });
        await repo.setStaff(tx, {
          id: staff.id,
          status: statusAfterRecording(staff.status),
          lastWorkingDate: body.lastWorkingDate,
        });
        if (staff.loginId) {
          await repo.setLoginAccessEnd(tx, {
            loginId: staff.loginId,
            staffId: staff.id,
          });
          await notifyUserAccess(tx, staff.loginId); // D5
          loginId = staff.loginId;
        }
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: EXIT_TX_MS },
  );
  if (loginId) auth.cache.invalidateUser(loginId);
  return {
    status: out.status,
    replayed: out.replayed,
    exit: await recordView(prisma, out.resourceId, caller, now),
  };
}

/** Runs `change` on an exit under the lock order, after the shared checks: unknown (404), the leaver (403), not open (409), access already ended (409), stale version (409). */
async function changeOpenExit({ prisma, auth, ctx, caller, id, version, now, change }) {
  const t = now();
  const today = hospitalDate(t);
  let loginId = null;
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      const staffId = await repo.staffIdOfExit(tx, id);
      if (!staffId) throw problems.notFound();
      await lockAdmins(tx);
      const staff = await repo.lockStaff(tx, staffId);
      const exit = await repo.lockExit(tx, id);
      if (!staff || !exit) throw problems.notFound();
      if (caller.staffId && caller.staffId === staff.id) throw own("Nobody changes their own exit");
      if (exit.status !== "OPEN") throw notOpen();
      if (accessEnded(exit, t)) throw alreadyEnded();
      if (exit.version !== version) throw problems.conflict();
      loginId = staff.loginId;
      await change({ tx, staff, exit, today, t });
      if (staff.loginId) await notifyUserAccess(tx, staff.loginId); // D5
    },
    { timeoutMs: EXIT_TX_MS },
  );
  if (loginId) auth.cache.invalidateUser(loginId);
  return { exit: await recordView(prisma, id, caller, now) };
}

/** POST /hr/exits/:id/last-working-date. */
export function changeLastWorkingDate({ prisma, auth, ctx, caller, id, body, now }) {
  return changeOpenExit({
    prisma,
    auth,
    ctx,
    caller,
    id,
    version: body.version,
    now,
    change: async ({ tx, staff, exit, today }) => {
      const problem = lastWorkingDateProblem(body.lastWorkingDate, exit.noticeGivenOn, today);
      if (problem)
        throw new HttpProblem(
          422,
          PROBLEM.LAST_WORKING_DATE_NOT_ALLOWED,
          problem === "BEFORE_NOTICE" ? "The last working day is before the notice date" : "The last working day is today or later",
          { reason: problem },
        );
      if (body.lastWorkingDate === exit.lastWorkingDate)
        throw problems.validation([
          {
            field: "lastWorkingDate",
            message: "This is already the last working day",
          },
        ]);
      const accessEndsAt = accessEndsAtFor(body.lastWorkingDate);
      if (staff.loginId) await assertAdminRemains(tx, staff.loginId, new Date(accessEndsAt));
      if (
        (await repo.changeDate(tx, {
          id: exit.id,
          version: exit.version,
          lastWorkingDate: body.lastWorkingDate,
          accessEndsAt,
          reason: body.reason,
        })) !== 1
      )
        throw problems.conflict();
      await repo.setStaff(tx, {
        id: staff.id,
        status: staff.status,
        lastWorkingDate: body.lastWorkingDate,
      });
      if (staff.loginId)
        await repo.setLoginAccessEnd(tx, {
          loginId: staff.loginId,
          staffId: staff.id,
        });
    },
  });
}

/** POST /hr/exits/:id/withdraw: the exit is WITHDRAWN, the last working date and access end are cleared, a NOTICE person returns to ACTIVE. */
export function withdrawExit({ prisma, auth, ctx, caller, id, body, now }) {
  return changeOpenExit({
    prisma,
    auth,
    ctx,
    caller,
    id,
    version: body.version,
    now,
    change: async ({ tx, staff, exit }) => {
      if (
        (await repo.withdraw(tx, {
          id: exit.id,
          version: exit.version,
          reason: body.reason,
          userId: ctx.userId,
        })) !== 1
      )
        throw problems.conflict();
      await repo.setStaff(tx, {
        id: staff.id,
        status: statusAfterWithdrawal(staff.status),
        lastWorkingDate: null,
      });
      if (staff.loginId) await repo.clearLoginAccessEnd(tx, staff.loginId);
    },
  });
}

/** POST /hr/exits/:id/end-access (re-authentication in the route): the access end becomes now, every session and refresh token is revoked, the last working day becomes today if it was later. */
export function endAccessNow({ prisma, auth, ctx, caller, id, body, now }) {
  return changeOpenExit({
    prisma,
    auth,
    ctx,
    caller,
    id,
    version: body.version,
    now,
    change: async ({ tx, staff, exit, today, t }) => {
      if (staff.loginId) await assertAdminRemains(tx, staff.loginId, t);
      if (
        (await repo.endNow(tx, {
          id: exit.id,
          version: exit.version,
          reason: body.reason,
          today,
        })) !== 1
      )
        throw problems.conflict();
      await repo.setStaff(tx, {
        id: staff.id,
        status: staff.status,
        lastWorkingDate: lastWorkingDateAfterEndNow(exit.lastWorkingDate, today),
      });
      if (staff.loginId) {
        await repo.setLoginAccessEnd(tx, {
          loginId: staff.loginId,
          staffId: staff.id,
        });
        await endAllSessionsOf(tx, staff.loginId, t, EXIT_ACCESS_ENDED_REASON); // token_version + 1, every session and unused refresh token revoked
      }
    },
  });
}

// ---- Clearance
/** POST /hr/exits/:id/clearance/:itemId/clear. */
export async function clearItem({ prisma, ctx, caller, id, itemId, body, now }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`;
      const exit = await repo.lockExit(tx, id);
      if (!exit) throw problems.notFound();
      if (caller.staffId && caller.staffId === exit.staffId) throw own("Nobody clears an item of their own exit");
      if (exit.status === "WITHDRAWN") throw notOpen();
      const item = await repo.lockItem(tx, id, itemId);
      if (!item) throw problems.notFound();
      if (item.cleared) throw problems.conflict("This item is already cleared");
      if (!(await repo.userClearsItem(tx, caller.userId, item.item, exit.staffId)))
        throw problems.forbidden(PROBLEM.CLEARANCE_NOT_YOURS, "This item is cleared by another function");
      if (
        (await repo.clearItem(tx, {
          id: itemId,
          outcome: body.outcome,
          note: body.note,
          userId: ctx.userId,
        })) !== 1
      )
        throw problems.conflict("This item is already cleared");
    },
    { timeoutMs: EXIT_TX_MS },
  );
  return {
    item: clearanceRowView(await repo.clearanceRowById(prisma, itemId), now()),
  };
}

/** POST /hr/exits/:id/clearance/:itemId/reopen. */
export async function reopenItem({ prisma, ctx, caller, id, itemId, body, now }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`;
      const exit = await repo.lockExit(tx, id);
      if (!exit) throw problems.notFound();
      if (caller.staffId && caller.staffId === exit.staffId) throw own("Nobody reopens an item of their own exit");
      if (exit.status === "WITHDRAWN") throw notOpen();
      const item = await repo.lockItem(tx, id, itemId);
      if (!item) throw problems.notFound();
      if (!item.cleared) throw problems.conflict("This item is not cleared");
      if (
        (await repo.reopenItem(tx, {
          id: itemId,
          reason: body.reason,
          userId: ctx.userId,
        })) !== 1
      )
        throw problems.conflict("This item is not cleared");
    },
    { timeoutMs: EXIT_TX_MS },
  );
  return { exit: await recordView(prisma, id, caller, now) };
}

// ---- Reads
/** GET /hr/exits/:id. */
export async function getExit({ prisma, caller, id, now }) {
  return { exit: await recordView(prisma, id, caller, now) };
}

/** POST /hr/exits/search: no note; open exits soonest first, the others newest first. */
export async function searchExits({ prisma, body, now }) {
  const at = now();
  const today = hospitalDate(at);
  const rows = await repo.searchExits(prisma, {
    status: body.status,
    kind: body.kind,
    departmentId: body.departmentId,
    after: decode(body.cursor),
    ascending: body.status === "OPEN",
    limit: EXITS_PAGE + 1,
  });
  const shown = rows.slice(0, EXITS_PAGE);
  const last = shown.at(-1);
  return {
    exits: shown.map((r) => publicSummary(summaryOf(r, today, at))),
    nextCursor: rows.length > EXITS_PAGE ? encode({ d: last.lastWorkingDate, i: last.id }) : null,
  };
}

/** GET /hr/staff/:id/exit. */
export async function staffExit({ prisma, caller, staffId, now }) {
  if (!(await repo.staffExists(prisma, staffId))) throw problems.notFound();
  const at = now();
  const today = hospitalDate(at);
  const currentId = await repo.currentExitIdOf(prisma, staffId);
  const history = (await repo.exitsOfStaff(prisma, staffId)).filter((r) => r.id !== currentId).map((r) => publicSummary(summaryOf(r, today, at)));
  const open = currentId ? await repo.openExitIdOf(prisma, staffId) : null;
  const [{ status }] = await prisma.$queryRaw`SELECT status::text AS status FROM staff WHERE id = ${staffId}::uuid`;
  const mayRecord = wide(caller, "hr.exit.manage") && caller.staffId !== staffId && open === null && EXITABLE_STAFF_STATUSES.includes(status);
  return {
    exit: currentId ? await recordView(prisma, currentId, caller, now) : null,
    history,
    youCan: { record: mayRecord },
  };
}

/** POST /hr/clearance/search: the items of the functions the caller holds (no exit kind, no note). */
export async function searchClearance({ prisma, caller, body, now }) {
  const myRoles = await repo.rolesHeldForClearing(prisma, caller.userId, CLEARANCE_ROLE_CODES);
  if (myRoles.length === 0) return { items: [], nextCursor: null };
  const at = now();
  const rows = await repo.clearanceForRoles(prisma, {
    userId: caller.userId,
    ownStaffId: caller.staffId ?? null,
    state: body.state,
    item: body.item,
    after: decode(body.cursor),
    limit: CLEARANCE_PAGE + 1,
  });
  const shown = rows.slice(0, CLEARANCE_PAGE);
  const last = shown.at(-1);
  return {
    items: shown.map((r) => clearanceRowView(r, at)),
    nextCursor: rows.length > CLEARANCE_PAGE ? encode({ d: last.lastWorkingDate, i: last.id }) : null,
  };
}
