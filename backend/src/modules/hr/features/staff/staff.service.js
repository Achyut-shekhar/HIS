// Staff records (spec section 4, HR): HR finds, opens, creates and edits
// them; IT reads them (D1: HR never creates logins, IT never edits staff).
//
// - A new record is ACTIVE; its employee number and joining date never change.
// - An edit carries the version the screen showed (optimistic: a crossed edit
//   is 409) and changes the name, designation, department or status (ACTIVE,
//   NOTICE, SUSPENDED; EXITED is the staff exit's, a later slice, and an
//   exited record is closed to edits).
// - Nobody edits their own staff record (D2: a status is access).
// - A status change is an access change (D5): NOTIFY in the same
//   transaction for the staff member's login. A change that takes access
//   away (ACTIVE or NOTICE to SUSPENDED) also ends every session of that
//   login, so restoring the record later never brings an old session back.
//   Suspending the last IT administrator's record is refused (D3), under the
//   platform.admins lock.
// - A name change is an access change too: a professional registration
//   counts only under the name it was entered with, so a clinical role may
//   stop (or, renamed back, start) counting. Every rename of a record with a
//   login sends the NOTIFY and drops the cached session check, as a status
//   change does (it ends no session).
import { PROBLEM } from "@his/shared/problems";
import { assertNotLastAdmin, endAllSessionsOf, lockAdmins, notifyUserAccess } from "#platform/admin/index.js";
import { toDbDate } from "#platform/db/dates.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import * as repo from "./staff.repo.js";

/** Staff per page of GET /hr/staff. */
export const STAFF_PAGE = 50;
/** The Idempotency-Key scope of POST /hr/staff. */
export const CREATE_STAFF_SCOPE = "hr.staff_create";
/** How long an edit waits for a row (or the platform.admins lock) another change holds, before 503 try_again. */
export const STAFF_LOCK_TIMEOUT = "3s";
/** Why a login's sessions ended when its staff record lost access (session.revoked_reason). */
export const STAFF_ACCESS_ENDED = "staff_status";
/** Staff statuses that keep a login working (auth.policy.js). */
const WITH_ACCESS = new Set(["ACTIVE", "NOTICE"]);

// A page cursor is the last employee number shown (unique, and the order).
// Older records may hold lower-case letters, so the cursor allows them.
const CURSOR = /^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/;

/**
 * A staff row -> StaffSummary: { id, employeeNo, fullName, designation:
 * { id, code, name }, department: null | { id, code, name }, status,
 * joinedOn, login? }. `login` (null | { id, username, status }) only when
 * `withLogin` (the caller holds platform.users.read hospital-wide); otherwise
 * the key is absent, never a misleading null.
 */
export function toStaffSummary(row, { withLogin }) {
  return {
    id: row.id,
    employeeNo: row.employeeNo,
    fullName: row.fullName,
    designation: { id: row.designationId, code: row.designationCode, name: row.designationName },
    department: row.departmentId === null ? null : { id: row.departmentId, code: row.departmentCode, name: row.departmentName },
    status: row.status,
    joinedOn: row.joinedOn,
    ...(withLogin ? { login: row.loginId === null ? null : { id: row.loginId, username: row.loginUsername, status: row.loginStatus } } : {}),
  };
}

/** StaffDetail: StaffSummary and { version, lastWorkingDate }. */
export function toStaffDetail(row, opts) {
  return { ...toStaffSummary(row, opts), version: row.version, lastWorkingDate: row.lastWorkingDate ?? null };
}

/** GET /hr/staff: { data: StaffSummary[], nextCursor }. A cursor this server did not make is 422. */
export async function listStaff(db, { q, status, cursor, withLogin }) {
  if (cursor !== undefined && cursor !== null && !CURSOR.test(cursor)) {
    throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const rows = await repo.searchStaff(db, { q: q ?? null, status: status ?? null, afterEmployeeNo: cursor ?? null, limit: STAFF_PAGE + 1 });
  const shown = rows.slice(0, STAFF_PAGE);
  return { data: shown.map((r) => toStaffSummary(r, { withLogin })), nextCursor: rows.length > STAFF_PAGE ? shown.at(-1).employeeNo : null };
}

/** GET /hr/staff/:id: the StaffDetail, or 404. */
export async function getStaff(db, id, { withLogin }) {
  const row = await repo.findStaff(db, id);
  if (!row) throw problems.notFound();
  return toStaffDetail(row, { withLogin });
}

/** 422 errors for a designation (and a department, when given) that does not exist or is retired. */
async function referenceErrors(db, { designationId, departmentId }) {
  const errors = [];
  if (designationId !== undefined) {
    const d = await repo.findDesignation(db, designationId);
    if (!d || !d.active) errors.push({ field: "designationId", message: "There is no such active designation" });
  }
  if (departmentId !== undefined && departmentId !== null) {
    const d = await repo.findDepartment(db, departmentId);
    if (!d || !d.active) errors.push({ field: "departmentId", message: "There is no such active department" });
  }
  return errors;
}

/** The rules a new record needs today (no data read): a joining date not after `today`. Throws 422. */
export function checkNewStaff(body, today) {
  if (body.joinedOn > today) throw problems.validation([{ field: "joinedOn", message: "The joining date cannot be in the future" }]);
}

/**
 * POST /hr/staff: a new ACTIVE record, once per Idempotency-Key. Returns
 * { status: 201, replayed, staff: StaffDetail }.
 */
export async function createStaff({ prisma, ctx, idem, body, withLogin }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${STAFF_LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      const errors = await referenceErrors(tx, body);
      if (errors.length > 0) throw problems.validation(errors);
      // The unique index is the backstop (a race answers 409 duplicate too).
      if (await repo.employeeNoTaken(tx, body.employeeNo)) {
        throw new HttpProblem(409, PROBLEM.DUPLICATE, "A staff member with this employee number exists", { fields: ["employeeNo"] });
      }
      const created = await repo.insertStaff(tx, {
        employeeNo: body.employeeNo,
        fullName: body.fullName,
        designationId: body.designationId,
        departmentId: body.departmentId,
        joinedOn: toDbDate(body.joinedOn),
      });
      return { status: 201, resourceId: created.id };
    });
  });
  return { status: out.status, replayed: out.replayed, staff: await getStaff(prisma, out.resourceId, { withLogin }) };
}

const selfEdit = () =>
  new HttpProblem(403, PROBLEM.SELF_CHANGE_FORBIDDEN, "You cannot change your own staff record; ask another HR colleague");

/**
 * PATCH /hr/staff/:id: applies a parsed updateStaffRequest. Returns
 * { staff: StaffDetail, changed }. 404, 403 self_change_forbidden, 409
 * conflict (an exited record, or not at `version` any more), 409 last_admin,
 * 422. An edit that changes nothing answers with the record as it is.
 */
export async function updateStaff({ prisma, auth, ctx, id, body, now, withLogin }) {
  const t = now();
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${STAFF_LOCK_TIMEOUT}, true)`;
    // Lock order: platform.admins (a status change may remove an IT administrator), then the row.
    if (body.status !== undefined) await lockAdmins(tx);
    const current = await repo.lockStaff(tx, id);
    if (!current) throw problems.notFound();
    if (current.loginId !== null && current.loginId === ctx.userId) throw selfEdit();
    if (current.status === "EXITED") throw problems.conflict("This staff member has left; the record can no longer be edited");
    if (current.version !== body.version) throw problems.conflict();

    const data = {};
    if (body.fullName !== undefined && body.fullName !== current.fullName) data.fullName = body.fullName;
    if (body.designationId !== undefined && body.designationId !== current.designationId) data.designationId = body.designationId;
    if (body.departmentId !== undefined && body.departmentId !== current.departmentId) data.departmentId = body.departmentId;
    if (body.status !== undefined && body.status !== current.status) data.status = body.status;
    const errors = await referenceErrors(tx, { designationId: data.designationId, departmentId: data.departmentId });
    if (errors.length > 0) throw problems.validation(errors);
    if (Object.keys(data).length === 0) return { changed: false, loginId: null };

    const statusChanged = data.status !== undefined && current.loginId !== null;
    const renamed = data.fullName !== undefined && current.loginId !== null;
    const losesAccess = statusChanged && WITH_ACCESS.has(current.status) && !WITH_ACCESS.has(data.status);
    // D3: taking access away from the last IT administrator's record.
    if (losesAccess) await assertNotLastAdmin(tx, current.loginId, t);
    if ((await repo.updateStaff(tx, { id, version: current.version, data })) !== 1) throw problems.conflict();
    if (losesAccess) await endAllSessionsOf(tx, current.loginId, t, STAFF_ACCESS_ENDED);
    if (statusChanged || renamed) await notifyUserAccess(tx, current.loginId); // D5
    return { changed: true, loginId: statusChanged || renamed ? current.loginId : null };
  });
  if (out.loginId) auth.cache.invalidateUser(out.loginId);
  return { changed: out.changed, staff: await getStaff(prisma, id, { withLogin }) };
}
