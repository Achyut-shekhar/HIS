// Attendance (slice 30, Hospital HR 4, spec E4). The rules:
// - The devices' punch file is imported by HR as CSV text in the body (never kept): parsePunchCsv reads it, the server refuses a row for an unknown employee number, a time in the
//   future, older than 62 days or after the person's last working date (punchProblem: the same rule as a manual mark), and the rest is written in one statement that skips what is
//   already there, so importing a file again adds 0. Imports take one lock, so two racing imports of one file never both add a punch. Refused rows are listed by line number and
//   reason code only, never the row's text.
// - A manual punch (a time and a reason) is made by HR for anyone, or by the keeper of a roster for a person on it; never for oneself (here, and a database guard).
// - Attendance rows: the rostered shifts of PUBLISHED rosters with status, in, out, hours and LEFT_EARLY. The status is decided in SQL (hr_attendance_status) for the filter and in the
//   shared rule (attendanceOf) for the fields shown; a test proves they agree. A head of department sees their department's rosters, the nursing superintendent the unit rosters,
//   HR and the medical superintendent everything.
// - The Staff this shift card (the unit's current shift) is for the unit's nurses, the nursing superintendent and the attendance readers; it never carries a leave reason.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { PUNCH_FILE_MAX_BYTES, PUNCH_FILE_MAX_ROWS, attendanceOf, parsePunchCsv, punchProblem } from "@his/shared/attendance-rules";
import { mondayOf, rosterShiftBounds } from "@his/shared/roster-rules";
import { shiftKeyOf } from "@his/shared/shifts";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import * as repo from "./attendance.repo.js";
import { attendanceScopeOf, factsOf } from "./roster.service.js";
import { findUnit } from "./roster.repo.js";

export const IMPORT_SCOPE = "hr.attendance_import";
export const PUNCH_SCOPE = "hr.attendance_punch";
export const IMPORT_LOCK = "hr.attendance_import";
export const IMPORT_TX_MS = 60_000;
export const ATTENDANCE_PAGE = 100;
export const REFUSED_ROWS_SHOWN = 200;
export const IMPORTS_SHOWN = 50;

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---- What the caller may read and mark
/**
 * { scope: { all, allUnits, departmentId, unitIds }, markAll, keeper: { unitKeeper, departmentId } }. Everything is for attendance.read holders: HR and the medical superintendent read
 * everything; the nursing superintendent every UNIT roster; a head of department their department's; anyone else only the units of their own grant.
 */
async function accessOf(db, caller) {
  const f = await factsOf(db, caller);
  const scope = attendanceScopeOf(caller, f);
  const mark = caller.perms.get("hr.attendance.mark") ?? null;
  const markAll = mark?.all === true && !caller.perms.has("hr.roster.write");
  return { scope, markAll, hasMark: mark !== null, keeper: { unitKeeper: f.unitKeeper && caller.perms.has("hr.attendance.mark"), departmentId: mark !== null ? f.departmentId : null }, facts: f };
}
const scopeCoversUnit = (s, unitId) => s.all || s.allUnits || s.unitIds.includes(unitId);
const scopeCoversDepartment = (s, departmentId) => s.all || (s.departmentId !== null && s.departmentId === departmentId);

// ---- Rows
function rowView(r, canMarkRow) {
  const a = attendanceOf(
    { id: r.entryId, staffId: r.staffId, startsAt: iso(r.startsAt), endsAt: iso(r.endsAt), status: r.entryStatus },
    r.n >= 2 ? [iso(r.firstAt), iso(r.lastAt)] : r.n === 1 ? [iso(r.firstAt)] : [],
    r.now,
  );
  return { a, view: { staffId: r.staffId, fullName: r.fullName, employeeNo: r.employeeNo, designation: r.designationName ?? null, hand: r.byHand === true, canMark: canMarkRow } };
}

/** POST /hr/attendance/search: a page of rostered shifts with their attendance. */
export async function search({ prisma, caller, body, now }) {
  const access = await accessOf(prisma, caller);
  if (!caller.perms.has("hr.attendance.read")) throw problems.forbidden();
  if (body.unitId !== undefined) {
    const unit = await findUnit(prisma, body.unitId);
    if (!unit || !scopeCoversUnit(access.scope, body.unitId)) throw problems.notFound();
  }
  if (body.departmentId !== undefined && !scopeCoversDepartment(access.scope, body.departmentId)) throw problems.notFound();
  let after = null;
  if (body.cursor !== undefined) {
    try {
      const parsed = JSON.parse(Buffer.from(body.cursor, "base64url").toString("utf8"));
      if (typeof parsed.s !== "string" || Number.isNaN(Date.parse(parsed.s)) || !UUID.test(parsed.i)) throw new Error("bad");
      after = { startsAt: new Date(parsed.s).toISOString(), id: parsed.i };
    } catch {
      throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
    }
  }
  const at = now().toISOString();
  const rows = await repo.attendanceRows(prisma, {
    scope: access.scope,
    unitId: body.unitId ?? null,
    departmentId: body.departmentId ?? null,
    from: body.from,
    to: body.to,
    filter: body.filter,
    after,
    limit: ATTENDANCE_PAGE + 1,
    now: at,
  });
  const shown = rows.slice(0, ATTENDANCE_PAGE);
  const own = caller.staffId;
  const out = shown.map((r) => {
    const canRow = access.hasMark && r.entryStatus === "ON_DUTY" && r.staffId !== own && (access.markAll || (r.unitId ? access.keeper.unitKeeper : access.keeper.departmentId !== null && access.keeper.departmentId === r.departmentId));
    const { a, view } = rowView({ ...r, now: at }, canRow);
    return {
      entryId: r.entryId,
      rosterId: r.rosterId,
      date: r.date,
      shift: r.shift,
      startsAt: iso(r.startsAt),
      endsAt: iso(r.endsAt),
      staff: { id: view.staffId, fullName: view.fullName, employeeNo: view.employeeNo, designation: view.designation },
      scopeName: r.scopeName,
      status: a.status,
      leftEarly: a.leftEarly,
      inAt: a.inAt,
      outAt: a.outAt,
      minutes: a.minutes,
      hours: a.hours,
      markedByHand: view.hand,
      canMark: view.canMark,
    };
  });
  const last = shown[shown.length - 1];
  const nextCursor = rows.length > ATTENDANCE_PAGE && last ? Buffer.from(JSON.stringify({ s: iso(last.startsAt), i: last.entryId }), "utf8").toString("base64url") : null;
  return { rows: out, nextCursor };
}

// ---- Import
const importSummary = (i) => ({ id: i.id, fileName: i.fileName, added: i.added, alreadyThere: i.alreadyThere, refused: i.refused, byName: i.byName ?? null, at: iso(i.at) });

/** Route middleware: a file text over the limit is 413 punch_file_too_large before the schema (which would answer 422). */
export function refuseOversizeFile(req, res, next) {
  const csv = req.body?.csv;
  if (typeof csv === "string" && csv.length > PUNCH_FILE_MAX_BYTES) {
    throw new HttpProblem(413, PROBLEM.PUNCH_FILE_TOO_LARGE, "The punch file is over 2 MB", { reason: "TOO_LARGE", limit: PUNCH_FILE_MAX_BYTES });
  }
  next();
}

/** POST /hr/attendance/imports. Returns { status: 201, replayed, import }. */
export async function importPunches({ prisma, ctx, caller, idem, body, now }) {
  const parsed = parsePunchCsv(body.csv);
  if (parsed.error) {
    const limit = parsed.error === "TOO_LARGE" ? PUNCH_FILE_MAX_BYTES : PUNCH_FILE_MAX_ROWS;
    throw new HttpProblem(413, PROBLEM.PUNCH_FILE_TOO_LARGE, parsed.error === "TOO_LARGE" ? "The punch file is over 2 MB" : "The punch file has more than 20,000 rows", { reason: parsed.error, limit });
  }
  const at = now();
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await tx.$executeRaw`SELECT set_config('lock_timeout', '10s', true)`;
        await lockByName(tx, IMPORT_LOCK);
        const staff = await repo.staffByEmployeeNumbers(tx, [...new Set(parsed.rows.map((r) => r.employeeNo))]);
        const refused = [...parsed.refused];
        const good = [];
        for (const row of parsed.rows) {
          const person = staff.get(row.employeeNo);
          if (!person) {
            refused.push({ line: row.line, reason: "UNKNOWN_EMPLOYEE" });
            continue;
          }
          // Nobody marks their own attendance, by a pasted file either: the importer's own rows are refused (the database's punch guard refuses them too).
          if (caller.staffId !== null && person.id === caller.staffId) {
            refused.push({ line: row.line, reason: "OWN_PUNCH" });
            continue;
          }
          const why = punchProblem(row.at, at, person.lastWorkingDate);
          if (why) {
            refused.push({ line: row.line, reason: why });
            continue;
          }
          good.push({ staffId: person.id, at: row.at, deviceCode: row.deviceCode });
        }
        refused.sort((a, b) => a.line - b.line);
        const id = randomUUID();
        await repo.insertImport(tx, { id, fileName: body.fileName.trim(), rows: good, refused: refused.length, refusedRows: refused.slice(0, REFUSED_ROWS_SHOWN) });
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: IMPORT_TX_MS },
  );
  const row = await repo.findImport(prisma, out.resourceId);
  const shown = (row.refusedRows ?? []).slice(0, REFUSED_ROWS_SHOWN);
  return { status: out.status, replayed: out.replayed, import: { ...importSummary(row), refusedRows: shown, refusedRowsShown: shown.length } };
}

/** GET /hr/attendance/imports: the last 50 imports. */
export async function listImports({ prisma }) {
  return { imports: (await repo.recentImports(prisma, IMPORTS_SHOWN)).map(importSummary) };
}

// ---- A manual punch
/** POST /hr/attendance/punches. Returns { status: 201, replayed, punch }. */
export async function markByHand({ prisma, ctx, caller, idem, body, now }) {
  if (caller.staffId !== null && body.staffId === caller.staffId) throw new HttpProblem(403, PROBLEM.OWN_ATTENDANCE, "Nobody marks their own attendance");
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        const staff = await repo.findStaff(tx, body.staffId);
        if (!staff) throw problems.notFound();
        const access = await accessOf(tx, caller);
        if (!access.hasMark) throw problems.forbidden();
        if (!access.markAll) {
          const kept = await repo.onKeptRoster(tx, { staffId: staff.id, at: body.punchedAt, unitKeeper: access.keeper.unitKeeper, departmentId: access.keeper.departmentId });
          if (!kept) throw problems.notFound();
        }
        const why = punchProblem(body.punchedAt, now(), staff.lastWorkingDate);
        if (why) throw new HttpProblem(422, PROBLEM.PUNCH_NOT_ALLOWED, "This time cannot be marked", { reason: why });
        const id = await repo.insertManualPunch(tx, { staffId: staff.id, punchedAt: body.punchedAt, reason: body.reason.trim(), userId: ctx.userId });
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: 10_000 },
  );
  const p = await repo.findPunch(prisma, out.resourceId);
  return { status: out.status, replayed: out.replayed, punch: { id: p.id, staffId: p.staffId, punchedAt: iso(p.punchedAt), source: p.source, reason: p.reason, recordedByName: p.recordedByName ?? null } };
}

// ---- The Staff this shift card
/** GET /hr/units/:unitId/shift-staff: the unit's current shift and who is on it. A unit out of the caller's reach is a 404. */
export async function shiftStaff({ prisma, caller, unitId, now }) {
  const unit = await findUnit(prisma, unitId);
  if (!unit || !unit.active) throw problems.notFound();
  const access = await accessOf(prisma, caller);
  const f = access.facts;
  const read = caller.perms.get("hr.roster.read");
  const attendance = caller.perms.has("hr.attendance.read") && scopeCoversUnit(access.scope, unitId);
  const nurse = !!read && (read.units.has(unitId) || (read.all === true && !f.fullReader && f.nurseAllKinds.includes(unit.kind)));
  if (!attendance && !f.unitKeeper && !nurse) throw problems.notFound();
  const at = now();
  const key = shiftKeyOf(at.toISOString());
  const bounds = rosterShiftBounds(key);
  const roster = await repo.publishedRosterOfUnit(prisma, { unitId, weekStart: mondayOf(key.date) });
  const required = await repo.requiredFor(prisma, { unitId, shift: key.shift, date: key.date });
  const staff = [];
  let absentCount = 0;
  if (roster) {
    const rows = await repo.attendanceRows(prisma, {
      scope: { all: true, allUnits: true, departmentId: null, unitIds: [] },
      unitId,
      shift: key.shift,
      from: key.date,
      to: key.date,
      limit: 500,
      now: at.toISOString(),
    });
    for (const r of rows.sort((a, b) => a.fullName.localeCompare(b.fullName) || a.entryId.localeCompare(b.entryId))) {
      const { a } = rowView({ ...r, now: at.toISOString() }, false);
      if (a.status === "ABSENT") absentCount += 1;
      staff.push({ staffId: r.staffId, fullName: r.fullName, designation: r.designationName ?? null, status: a.status, inAt: a.inAt });
    }
  }
  return {
    card: { unit: { id: unit.id, name: unit.name }, date: hospitalDate(new Date(bounds.start)), shift: key.shift, startsAt: bounds.start, endsAt: bounds.end, rosterPublished: roster !== null, required, staff, absentCount },
  };
}
