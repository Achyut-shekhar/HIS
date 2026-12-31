// Staffing norms and rosters (slice 30, Hospital HR 3; spec E1 to E3). The rules:
// - A roster belongs to one UNIT (nursing staff; the nursing superintendent keeps every unit roster) or one DEPARTMENT (the head of department keeps the rosters of the
//   department of their OWN staff record). Who keeps what is asked of the database's own functions (hr_user_keeps_units, hr_user_keeps_department: from live grants), the
//   same ones the HIS39 guards use, so the service and the database cannot disagree.
// - Who READS: the hospital-wide readers that also hold attendance, roster-writing or norm powers (HR manager, medical superintendent, the superintendents, a
//   hospital-wide head of department) see every roster in every status; a keeper sees what they keep; a unit's nurses see the PUBLISHED roster of their unit only (a nurse role
//   granted hospital-wide, the OPD and the emergency nurse, sees the published rosters of OPD and emergency units only). A roster outside the caller's reach, or unknown, is a 404.
// - Every write takes the hr.roster lock (after the idempotency key) and the roster row, so two racing writes to different rosters cannot both book one person; the
//   exclusion constraint is the backstop. Shift bounds come from shared/src/roster-rules.js (rosterShiftBounds); the database mirrors them (hr_shift_starts_at / _ends_at).
// - Warnings (rest, hours, registration) are never refusals. Publishing and a new shortfall after publishing need each shortfall acknowledged with a note.
import { addDays, hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import {
  ENTRY_SOURCES,
  ROSTER_SHIFTS,
  UNIT_ROSTER_SHIFTS,
  isAllowedWeekStart,
  normInForce,
  requiredStaff,
  rosterCoverage,
  rosterShiftBounds,
  rosterWarnings,
  shiftAllowedInScope,
  swapLeadOk,
  unacknowledgedShortfalls,
  weekDates,
} from "@his/shared/roster-rules";
import { isCurrentRegistration } from "#platform/authz/registrations.js";
import { lockByName } from "#platform/db/locks.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import * as repo from "./roster.repo.js";
import { openSwapEntryIds } from "./swap.repo.js";

/** The lock every roster, leave-cover and swap write takes (after the idempotency key, before row locks). */
export const ROSTER_LOCK = "hr.roster";
export const ROSTER_LOCK_TIMEOUT = "3s";
export const ROSTER_TX_MS = 20_000;
export const CREATE_ROSTER_SCOPE = "hr.roster_create";
export const ADD_ENTRIES_SCOPE = "hr.roster_entries_add";
export const COPY_ROSTER_SCOPE = "hr.roster_copy";
export const AMEND_ROSTER_SCOPE = "hr.roster_amend";
export const SET_NORM_SCOPE = "hr.staffing_norm_set";
export const ROSTERS_PAGE = 30;

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const keyOf = (r) => `${r.date}|${r.shift}`;

/** The caller as the services take them: { userId, staffId, perms (Map of code -> { all, units }) }. */
export const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });

const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${ROSTER_LOCK_TIMEOUT}, true)`;
/** Takes the roster lock inside a withTx transaction (after any idempotency key). */
export async function lockRosters(tx) {
  await lockTimeout(tx);
  await lockByName(tx, ROSTER_LOCK);
}

// ---- What the caller keeps and reads
/**
 * { fullReader, unitKeeper (every unit roster), departmentId (the department whose rosters they keep, or null), normUnitKeeper, normDepartmentId, nurseUnits (ids),
 * nurseAllKinds (the unit kinds of the caller's own hospital-wide nurse grants: opd_nurse OPD, emergency_nurse EMERGENCY) }.
 */
export async function factsOf(db, caller) {
  const read = caller.perms.get("hr.roster.read") ?? null;
  const has = (code) => caller.perms.has(code);
  const unitKeeper = has("hr.roster.write") && (await repo.keepsUnits(db, caller.userId, "hr.roster.write"));
  const departmentId = has("hr.roster.write") ? await repo.keepsDepartment(db, caller.userId, "hr.roster.write") : null;
  const normUnitKeeper = has("hr.staffing_norm.set") && (await repo.keepsUnits(db, caller.userId, "hr.staffing_norm.set"));
  const normDepartmentId = has("hr.staffing_norm.set") ? await repo.keepsDepartment(db, caller.userId, "hr.staffing_norm.set") : null;
  const fullReader = read?.all === true && (has("hr.attendance.read") || has("hr.roster.write") || has("hr.staffing_norm.set"));
  return {
    fullReader,
    unitKeeper,
    departmentId,
    normUnitKeeper,
    normDepartmentId,
    nurseUnits: read ? [...read.units] : [],
    nurseAllKinds: read?.all === true && !fullReader ? await repo.nurseAllKinds(db, caller.userId) : [],
    read: read !== null,
  };
}

/** Whether the caller may see this roster ({ unitId, unitKind, departmentId, status }). */
export function canSeeRoster(f, r) {
  if (f.fullReader) return true;
  if (r.unitId) {
    if (f.unitKeeper) return true;
    return r.status === "PUBLISHED" && (f.nurseUnits.includes(r.unitId) || (f.nurseAllKinds.includes(r.unitKind)));
  }
  return f.departmentId !== null && f.departmentId === r.departmentId;
}
/** Whether the caller keeps this roster (writes it). */
export const keepsRoster = (f, r) => (r.unitId ? f.unitKeeper : f.departmentId !== null && f.departmentId === r.departmentId);
const keepsNorms = (f, s) => (s.unitId ? f.normUnitKeeper : f.normDepartmentId !== null && f.normDepartmentId === s.departmentId);
/** Whether the caller may see a scope (a unit or a department) and its norms. */
function canSeeScope(f, s) {
  if (f.fullReader) return true;
  if (s.unitId) return f.unitKeeper || f.normUnitKeeper || f.nurseUnits.includes(s.unitId) || (f.nurseAllKinds.includes(s.unitKind));
  return (f.departmentId !== null && f.departmentId === s.departmentId) || (f.normDepartmentId !== null && f.normDepartmentId === s.departmentId);
}
const scopeRef = (r) =>
  r.unitId
    ? { kind: "UNIT", id: r.unitId, code: r.unitCode ?? r.code ?? null, name: r.unitName ?? r.name, unitKind: r.unitKind ?? r.kind ?? null }
    : { kind: "DEPARTMENT", id: r.departmentId, code: r.departmentCode ?? r.code ?? null, name: r.departmentName ?? r.name, unitKind: null };
const staffRef = (e) => ({ id: e.staffId ?? e.id, fullName: e.fullName, employeeNo: e.employeeNo, designation: e.designationName ?? e.designation ?? null });

// ---- Norms
const normRow = (n, activeBeds) => ({
  id: n.id,
  shift: n.shift,
  patientsPerStaff: n.patientsPerStaff,
  minimumStaff: n.minimumStaff,
  validFrom: n.validFrom,
  required: requiredStaff(n, activeBeds),
  setByName: n.setByName ?? null,
  setAt: iso(n.setAt),
});

async function loadScope(db, { unitId, departmentId }) {
  if (unitId) {
    const u = await repo.findUnit(db, unitId);
    return u && u.active ? { unitId: u.id, unitKind: u.kind, unitCode: u.code, unitName: u.name, departmentId: null } : null;
  }
  const d = await repo.findDepartment(db, departmentId);
  return d && d.active ? { unitId: null, unitKind: null, departmentId: d.id, departmentCode: d.code, departmentName: d.name } : null;
}

/**
 * What the caller reads of attendance (hr.attendance.read): { all, allUnits, departmentId, unitIds }. Fails closed: a keeper (nursing superintendent, head of department) reads only
 * what they keep, even a head whose staff record has no department; only readers who keep nothing (HR manager, medical superintendent) read everything.
 */
export function attendanceScopeOf(caller, f) {
  const read = caller.perms.get("hr.attendance.read") ?? null;
  return {
    all: read?.all === true && !caller.perms.has("hr.roster.write"),
    allUnits: read !== null && f.unitKeeper,
    departmentId: read !== null ? f.departmentId : null,
    unitIds: read !== null && read.all !== true ? [...read.units] : [],
  };
}
const attendanceCovers = (a, s) => (s.unitId ? a.all || a.allUnits || a.unitIds.includes(s.unitId) : a.all || (a.departmentId !== null && a.departmentId === s.departmentId));

/** GET /hr/roster-scopes: the units and departments the caller may see, with what they keep. */
export async function listScopes({ prisma, caller }) {
  const f = await factsOf(prisma, caller);
  const att = caller.perms.has("hr.attendance.read") ? attendanceScopeOf(caller, f) : null;
  const scopes = [];
  for (const u of await repo.rosterUnits(prisma)) {
    const s = { unitId: u.id, unitKind: u.kind, departmentId: null };
    if (!canSeeScope(f, s)) continue;
    scopes.push({ ...scopeRef({ unitId: u.id, unitCode: u.code, unitName: u.name, unitKind: u.kind }), activeBeds: u.activeBeds, canWrite: f.unitKeeper, canSetNorms: keepsNorms(f, s), canReadAttendance: att !== null && attendanceCovers(att, s) });
  }
  for (const d of await repo.activeDepartments(prisma)) {
    const s = { unitId: null, departmentId: d.id };
    if (!canSeeScope(f, s)) continue;
    scopes.push({ ...scopeRef({ departmentId: d.id, departmentCode: d.code, departmentName: d.name }), activeBeds: null, canWrite: f.departmentId === d.id, canSetNorms: keepsNorms(f, s), canReadAttendance: att !== null && attendanceCovers(att, s) });
  }
  return { scopes };
}

/** GET /hr/staffing-norms: the norm in force on `asOf` per shift, and the history. */
export async function getNorms({ prisma, caller, query, now }) {
  const f = await factsOf(prisma, caller);
  const scope = await loadScope(prisma, query);
  // The norms are for the people who set or read them as managers (the keepers and the full readers), not for a nurse who reads her unit's roster.
  if (!scope || !canSeeScope(f, scope) || !(f.fullReader || f.normUnitKeeper || f.normDepartmentId !== null)) throw problems.notFound();
  const asOf = query.asOf ?? hospitalDate(now());
  const beds = scope.unitId ? await repo.activeBeds(prisma, scope.unitId) : null;
  const rows = await repo.normsOf(prisma, query);
  const shifts = scope.unitId ? UNIT_ROSTER_SHIFTS : ROSTER_SHIFTS;
  const inForce = shifts.map((s) => normInForce(rows, s, asOf)).filter((n) => n !== null);
  return {
    scope: scopeRef(scope),
    activeBeds: beds,
    asOf,
    norms: inForce.map((n) => normRow(n, beds)),
    history: [...rows].reverse().map((n) => normRow(n, beds)),
    youCan: { set: keepsNorms(f, scope) },
  };
}

/** POST /hr/staffing-norms: adds a row (history kept). Returns { status: 201, replayed, norm }. */
export async function setNorm({ prisma, ctx, caller, idem, body }) {
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockRosters(tx);
        const scope = await loadScope(tx, body);
        if (!scope) throw problems.notFound();
        const f = await factsOf(tx, caller);
        if (!keepsNorms(f, scope)) throw problems.forbidden();
        const id = await repo.insertNorm(tx, {
          unitId: body.unitId ?? null,
          departmentId: body.departmentId ?? null,
          shift: body.shift,
          patientsPerStaff: body.patientsPerStaff,
          minimumStaff: body.minimumStaff,
          validFrom: body.validFrom,
        });
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: ROSTER_TX_MS },
  );
  const row = await repo.findNorm(prisma, out.resourceId);
  const beds = row.unitId ? await repo.activeBeds(prisma, row.unitId) : null;
  return { status: out.status, replayed: out.replayed, norm: normRow(row, beds) };
}

// ---- Coverage, shortfalls, warnings
const latestAcks = (acks) => {
  const map = new Map();
  for (const a of acks) map.set(keyOf(a), a); // oldest first: the latest wins
  return map;
};

function shortfallRows(coverage, ackMap, published) {
  return coverage
    .filter((c) => c.rostered < c.required)
    .map((c) => {
      const ack = ackMap.get(keyOf(c));
      const acknowledged = !!ack && (!published || ack.rostered <= c.rostered);
      return { ...c, acknowledged, note: ack?.note ?? null, afterPublishing: published && !acknowledged };
    });
}

/** Coverage, norms and beds of a roster from its current entries (read inside the writing transaction when called there). */
async function coverageOf(db, r, entries) {
  const norms = await repo.normsOf(db, { unitId: r.unitId, departmentId: r.departmentId });
  const activeBeds = r.unitId ? await repo.activeBeds(db, r.unitId) : null;
  // A person who can no longer be rostered on the date (suspended, moved, left) does not count toward the target (the database's publish guard counts the same way).
  const coverage = rosterCoverage({ weekStart: r.weekStart, entries: entries.filter((e) => !e.notRosterable), norms, activeBeds });
  return { norms, activeBeds, coverage, shortfalls: coverage.filter((c) => c.rostered < c.required) };
}

async function warningsOf(db, r, entries) {
  const onDuty = entries.filter((e) => e.status === "ON_DUTY");
  const staffIds = [...new Set(onDuty.map((e) => e.staffId))];
  if (staffIds.length === 0) return [];
  const names = new Map(entries.map((e) => [e.staffId, e.fullName]));
  const weekEnd = addDays(r.weekStart, 6);
  const around = (await repo.dutyAround(db, { staffIds, from: addDays(r.weekStart, -1), to: weekEnd })).map((e) => ({ staffId: e.staffId, date: e.date, shift: e.shift, status: e.status }));
  // Rest counts the day before the week (a NIGHT shift spills over midnight) and every roster; the week's hours count only the week's own shifts.
  const rest = rosterWarnings(around).filter((w) => w.kind === "REST_UNDER_8H" && w.date >= r.weekStart && w.date <= weekEnd);
  const hours = rosterWarnings(around.filter((e) => e.date >= r.weekStart)).filter((w) => w.kind === "OVER_48H");
  const result = [...rest, ...hours];
  for (const e of onDuty) if (e.notRosterable) result.push({ kind: "NOT_ROSTERABLE", staffId: e.staffId, date: e.date, shift: e.shift, hours: null });
  // Registration not current on the shift's date, for people whose designation suggests a clinical role.
  const [professions, registrations] = await Promise.all([repo.designationProfessions(db, staffIds), repo.registrationsOf(db, staffIds)]);
  const needs = new Map();
  for (const p of professions) (needs.get(p.staffId) ?? needs.set(p.staffId, new Set()).get(p.staffId)).add(p.profession);
  for (const e of onDuty) {
    const wanted = needs.get(e.staffId);
    if (!wanted) continue;
    const ok = registrations.some((g) => g.staffId === e.staffId && wanted.has(g.profession) && isCurrentRegistration({ ...g, verifiedAt: g.verifiedAt, revokedAt: g.revokedAt }, e.date));
    if (!ok) result.push({ kind: "REGISTRATION_NOT_CURRENT", staffId: e.staffId, date: e.date, shift: e.shift, hours: null });
  }
  return result.map((w) => ({ kind: w.kind, staffId: w.staffId, staffName: names.get(w.staffId) ?? "", date: w.date ?? null, shift: w.shift ?? null, hours: w.hours ?? null }));
}

const entryView = (e) => ({
  id: e.id,
  staff: staffRef(e),
  date: e.date,
  shift: e.shift,
  startsAt: iso(e.startsAt),
  endsAt: iso(e.endsAt),
  status: e.status,
  source: e.source,
  note: e.note ?? null,
  leaveId: e.leaveId ?? null,
});

function youCan(f, r, caller) {
  const write = keepsRoster(f, r);
  const markAll = caller.perms.get("hr.attendance.mark")?.all === true && !caller.perms.has("hr.roster.write");
  return { write, publish: write && r.status === "DRAFT", amend: write && r.status === "PUBLISHED", mark: write || markAll };
}

/** The whole roster as the screens show it. */
async function rosterView(db, caller, f, r, now) {
  const entries = await repo.entriesOf(db, r.id, now);
  const { activeBeds, coverage } = await coverageOf(db, r, entries);
  const acks = await repo.acksOfMany(db, [r.id]);
  const ackMap = latestAcks(acks);
  const manager = keepsRoster(f, r) || f.fullReader;
  return {
    id: r.id,
    scope: scopeRef(r),
    weekStart: r.weekStart,
    status: r.status,
    version: r.version,
    publishedAt: iso(r.publishedAt),
    publishedByName: r.publishedByName ?? null,
    activeBeds,
    entries: entries.map(entryView),
    coverage,
    shortfalls: shortfallRows(coverage, ackMap, r.status === "PUBLISHED"),
    warnings: manager ? await warningsOf(db, r, entries) : [],
    acknowledgements: [...ackMap.values()].map((a) => ({ date: a.date, shift: a.shift, required: a.required, rostered: a.rostered, note: a.note, byName: a.byName ?? "", at: iso(a.at) })),
    youCan: youCan(f, r, caller),
  };
}

/** Loads a roster the caller may see, or throws 404. */
async function visibleRoster(db, caller, id) {
  const r = await repo.findRoster(db, id);
  const f = await factsOf(db, caller);
  if (!r || !canSeeRoster(f, r)) throw problems.notFound();
  return { r, f };
}

export async function getRoster({ prisma, caller, id, now }) {
  const { r, f } = await visibleRoster(prisma, caller, id);
  return { roster: await rosterView(prisma, caller, f, r, now) };
}

/** GET /hr/rosters: a page, latest week first, filtered in SQL by what the caller may see. */
export async function listRosters({ prisma, caller, query, now }) {
  const f = await factsOf(prisma, caller);
  let after = null;
  if (query.cursor !== undefined) {
    try {
      const parsed = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(parsed.w) || !/^[0-9a-f-]{36}$/.test(parsed.i)) throw new Error("bad");
      after = { weekStart: parsed.w, id: parsed.i };
    } catch {
      throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
    }
  }
  const rows = await repo.listRosters(prisma, {
    scope: { all: f.fullReader, unitKeeper: f.unitKeeper, departmentId: f.departmentId, publishedUnitIds: f.nurseUnits, publishedKinds: f.nurseAllKinds },
    unitId: query.unitId ?? null,
    departmentId: query.departmentId ?? null,
    from: query.from ?? null,
    to: query.to ?? null,
    status: query.status ?? null,
    after,
    limit: ROSTERS_PAGE + 1,
  });
  const shown = rows.slice(0, ROSTERS_PAGE);
  const ids = shown.map((r) => r.id);
  const unitIds = [...new Set(shown.map((r) => r.unitId).filter(Boolean))];
  const departmentIds = [...new Set(shown.map((r) => r.departmentId).filter(Boolean))];
  const [normRows, counts, acks] = ids.length === 0 ? [[], [], []] : await Promise.all([repo.normsOfMany(prisma, { unitIds, departmentIds }), repo.dutyCounts(prisma, ids, now), repo.acksOfMany(prisma, ids)]);
  const beds = new Map();
  for (const id of unitIds) beds.set(id, await repo.activeBeds(prisma, id));
  const summaries = shown.map((r) => {
    const norms = normRows.filter((n) => (r.unitId ? n.unitId === r.unitId : n.departmentId === r.departmentId));
    const entries = [];
    for (const c of counts) if (c.rosterId === r.id) for (let i = 0; i < c.n; i++) entries.push({ date: c.date, shift: c.shift, status: "ON_DUTY" });
    const coverage = rosterCoverage({ weekStart: r.weekStart, entries, norms, activeBeds: r.unitId ? beds.get(r.unitId) : null });
    const ackMap = latestAcks(acks.filter((a) => a.rosterId === r.id));
    const open = shortfallRows(coverage, ackMap, r.status === "PUBLISHED").filter((s) => !s.acknowledged).length;
    return { id: r.id, scope: scopeRef(r), weekStart: r.weekStart, status: r.status, version: r.version, entryCount: r.entryCount, shortfallCount: open, publishedAt: iso(r.publishedAt) };
  });
  const last = shown.at(-1);
  return { rosters: summaries, nextCursor: rows.length > ROSTERS_PAGE ? Buffer.from(JSON.stringify({ w: last.weekStart, i: last.id })).toString("base64url") : null };
}

export async function candidates({ prisma, caller, id }) {
  const { r, f } = await visibleRoster(prisma, caller, id);
  if (!keepsRoster(f, r)) throw problems.forbidden();
  return { staff: await repo.candidates(prisma, { unitId: r.unitId, departmentId: r.departmentId, weekStart: r.weekStart }) };
}

// ---- Writing
const notDraft = () => new HttpProblem(409, PROBLEM.ROSTER_NOT_DRAFT, "This roster is published: change it by amending it, an approved leave or an approved swap");

/** Locks the roster, checks the caller keeps it and the version is the one they saw; the roster row (with scope names) is returned. */
async function lockKept(tx, caller, id, version) {
  const locked = await repo.lockRoster(tx, id);
  const r = locked ? await repo.findRoster(tx, id) : null;
  const f = await factsOf(tx, caller);
  if (!r || !canSeeRoster(f, r)) throw problems.notFound();
  if (!keepsRoster(f, r)) throw problems.forbidden();
  if (version !== undefined && locked.version !== version) throw problems.conflict();
  return { r, f };
}

/**
 * Checks shifts to add to roster `r`: not rostereable first (409 not_rosterable { entries: [{ index, reason }] }), then double booking against every roster and within the
 * request (409 double_booked { entries: [{ index, staffId, date, shift }] }). Returns the bounds of each.
 */
async function checkEntries(tx, r, items) {
  const week = new Set(weekDates(r.weekStart));
  const reasons = new Map();
  const toAsk = [];
  items.forEach((it, i) => {
    if (!week.has(it.date)) reasons.set(i, "OUTSIDE_WEEK");
    else if (!shiftAllowedInScope(r.unitId ? "UNIT" : "DEPARTMENT", it.shift)) reasons.set(i, "SHIFT_NOT_ALLOWED");
    else toAsk.push(i);
  });
  if (toAsk.length > 0) {
    const refused = await repo.notRosterable(tx, { staffIds: toAsk.map((i) => items[i].staffId), dates: toAsk.map((i) => items[i].date), unitId: r.unitId, departmentId: r.departmentId });
    for (const x of refused) reasons.set(toAsk[x.idx - 1], x.reason);
  }
  if (reasons.size > 0) {
    throw new HttpProblem(409, PROBLEM.NOT_ROSTERABLE, "Some of these people cannot be rostered on that date", {
      entries: [...reasons].sort((a, b) => a[0] - b[0]).map(([index, reason]) => ({ index, reason })),
    });
  }
  const bounds = items.map((it) => rosterShiftBounds({ date: it.date, shift: it.shift }));
  const clash = new Set();
  const found = await repo.overlapping(tx, { staffIds: items.map((i) => i.staffId), starts: bounds.map((b) => b.start), ends: bounds.map((b) => b.end) });
  for (const x of found) clash.add(x.idx - 1);
  for (let i = 0; i < items.length; i++) {
    for (let j = 0; j < i; j++) {
      if (items[i].staffId === items[j].staffId && bounds[i].start < bounds[j].end && bounds[j].start < bounds[i].end) clash.add(i);
    }
  }
  if (clash.size > 0) {
    throw new HttpProblem(409, PROBLEM.DOUBLE_BOOKED, "Some of these people are already on duty at that time", {
      entries: [...clash].sort((a, b) => a - b).map((index) => ({ index, staffId: items[index].staffId, date: items[index].date, shift: items[index].shift })),
    });
  }
  return bounds;
}

/** POST /hr/rosters: an empty DRAFT for a scope and a Monday. Returns { status: 201, replayed, roster }. */
export async function createRoster({ prisma, ctx, caller, idem, body, now }) {
  if (!isAllowedWeekStart(body.weekStart, hospitalDate(now()))) {
    throw new HttpProblem(422, PROBLEM.ROSTER_WEEK_NOT_ALLOWED, "Choose a Monday from this week up to 8 weeks ahead");
  }
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockRosters(tx);
        const scope = await loadScope(tx, body);
        if (!scope) throw problems.notFound();
        const f = await factsOf(tx, caller);
        if (!keepsRoster(f, scope)) throw problems.forbidden();
        const existing = await repo.findRosterOf(tx, { unitId: body.unitId ?? null, departmentId: body.departmentId ?? null, weekStart: body.weekStart });
        if (existing) throw new HttpProblem(409, PROBLEM.ROSTER_EXISTS, "This week already has a roster", { rosterId: existing.id });
        const id = await repo.insertRoster(tx, { unitId: body.unitId ?? null, departmentId: body.departmentId ?? null, weekStart: body.weekStart });
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: ROSTER_TX_MS },
  );
  return { status: out.status, replayed: out.replayed, ...(await getRoster({ prisma, caller, id: out.resourceId })) };
}

/** POST /hr/rosters/:id/entries: shifts added to a DRAFT. Returns { replayed, roster }. */
export async function addEntries({ prisma, ctx, caller, idem, id, body }) {
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockRosters(tx);
        const { r } = await lockKept(tx, caller, id, body.version);
        if (r.status !== "DRAFT") throw notDraft();
        await checkEntries(tx, r, body.entries);
        for (const e of body.entries) await repo.insertEntry(tx, { rosterId: id, staffId: e.staffId, date: e.date, shift: e.shift, source: "PLANNED" });
        return { status: 200, resourceId: id };
      }),
    { timeoutMs: ROSTER_TX_MS },
  );
  return { replayed: out.replayed, ...(await getRoster({ prisma, caller, id })) };
}

/** Takes shifts off (inside a transaction that holds the lock): an id that is not on this roster is a 404. */
async function takeOff(tx, id, entryIds) {
  const found = await repo.lockEntries(tx, id, entryIds);
  if (found.length !== entryIds.length) throw problems.notFound();
  await repo.removeEntries(tx, entryIds);
}

/** POST /hr/rosters/:id/entries/remove. */
export async function removeEntries({ prisma, ctx, caller, id, body }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockRosters(tx);
      const { r } = await lockKept(tx, caller, id, body.version);
      if (r.status !== "DRAFT") throw notDraft();
      await takeOff(tx, id, body.entryIds);
    },
    { timeoutMs: ROSTER_TX_MS },
  );
  return getRoster({ prisma, caller, id });
}

/**
 * POST /hr/rosters/:id/copy-from-previous: last week's ON_DUTY shifts of people still rosterable, moved a week on, into this empty DRAFT. A shift of someone who cannot be
 * rostered now (exited, past the last working date, on leave, not of the scope) or already on duty elsewhere then is skipped. Returns { replayed, roster, copied, skipped }
 * (a replay of a copy answers copied 0, skipped 0: the copy is already there).
 */
export async function copyFromPrevious({ prisma, ctx, caller, idem, id, body }) {
  let counts = { copied: 0, skipped: 0 };
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockRosters(tx);
        const { r } = await lockKept(tx, caller, id, body.version);
        if (r.status !== "DRAFT") throw notDraft();
        if ((await repo.entriesOf(tx, id)).length > 0) throw problems.conflict("This roster already has shifts: copy into an empty roster");
        const previous = await repo.findRosterOf(tx, { unitId: r.unitId, departmentId: r.departmentId, weekStart: addDays(r.weekStart, -7) });
        const wanted = previous === null ? [] : (await repo.entriesOf(tx, previous.id)).filter((e) => e.status === "ON_DUTY");
        const items = wanted.map((e) => ({ staffId: e.staffId, date: addDays(e.date, 7), shift: e.shift }));
        const keep = new Array(items.length).fill(true);
        if (items.length > 0) {
          for (const x of await repo.notRosterable(tx, { staffIds: items.map((i) => i.staffId), dates: items.map((i) => i.date), unitId: r.unitId, departmentId: r.departmentId })) keep[x.idx - 1] = false;
          const bounds = items.map((it) => rosterShiftBounds(it));
          for (const x of await repo.overlapping(tx, { staffIds: items.map((i) => i.staffId), starts: bounds.map((b) => b.start), ends: bounds.map((b) => b.end) })) keep[x.idx - 1] = false;
        }
        for (let i = 0; i < items.length; i++) if (keep[i]) await repo.insertEntry(tx, { rosterId: id, staffId: items[i].staffId, date: items[i].date, shift: items[i].shift, source: "PLANNED" });
        counts = { copied: keep.filter(Boolean).length, skipped: keep.filter((k) => !k).length };
        return { status: 200, resourceId: id };
      }),
    { timeoutMs: ROSTER_TX_MS },
  );
  return { replayed: out.replayed, ...(await getRoster({ prisma, caller, id })), ...counts };
}

const shortfallProblem = (list) =>
  new HttpProblem(409, PROBLEM.ROSTER_SHORTFALL, "Some shifts have fewer staff than the target: acknowledge each with a note", {
    shortfalls: list.map(({ date, shift, required, rostered }) => ({ date, shift, required, rostered })),
  });
const writeAcks = async (tx, id, shortfalls, acknowledgements) => {
  for (const s of shortfalls) {
    const ack = acknowledgements.find((a) => a.date === s.date && a.shift === s.shift);
    if (ack) await repo.insertAck(tx, { rosterId: id, date: s.date, shift: s.shift, required: s.required, rostered: s.rostered, note: ack.note.trim() });
  }
};

/** POST /hr/rosters/:id/publish: refused (409 roster_shortfall) unless every shortfall is acknowledged with a note. */
export async function publishRoster({ prisma, ctx, caller, id, body }) {
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockRosters(tx);
      const { r } = await lockKept(tx, caller, id, body.version);
      if (r.status !== "DRAFT") throw notDraft();
      const { shortfalls } = await coverageOf(tx, r, await repo.entriesOf(tx, id));
      const missing = unacknowledgedShortfalls(shortfalls, body.acknowledgements);
      if (missing.length > 0) throw shortfallProblem(missing);
      await writeAcks(tx, id, shortfalls, body.acknowledgements);
      await repo.publishRoster(tx, id);
    },
    { timeoutMs: ROSTER_TX_MS },
  );
  return getRoster({ prisma, caller, id });
}

/**
 * POST /hr/rosters/:id/amend: shifts taken off and added to a PUBLISHED roster, with the reason, by the keeper. A shortfall the amendment creates (or deepens past what
 * was acknowledged) needs acknowledging (409 roster_shortfall); shifts added take source AMENDED.
 */
export async function amendRoster({ prisma, ctx, caller, idem, id, body }) {
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockRosters(tx);
        const { r } = await lockKept(tx, caller, id, body.version);
        if (r.status !== "PUBLISHED") throw problems.conflict("This roster is a draft: change its shifts directly");
        const before = (await coverageOf(tx, r, await repo.entriesOf(tx, id))).shortfalls;
        const acksBefore = latestAcks(await repo.acksOfMany(tx, [id]));
        await repo.insertAmendment(tx, { rosterId: id, reason: body.reason.trim() });
        if (body.remove.length > 0) await takeOff(tx, id, body.remove);
        if (body.add.length > 0) {
          await checkEntries(tx, r, body.add);
          for (const e of body.add) await repo.insertEntry(tx, { rosterId: id, staffId: e.staffId, date: e.date, shift: e.shift, source: "AMENDED" });
        }
        const after = (await coverageOf(tx, r, await repo.entriesOf(tx, id))).shortfalls;
        const prior = new Map(before.map((s) => [keyOf(s), s]));
        const created = after.filter((s) => {
          const was = prior.get(keyOf(s));
          const worse = !was || was.rostered > s.rostered;
          const ack = acksBefore.get(keyOf(s));
          return worse && !(ack && ack.rostered <= s.rostered);
        });
        const missing = unacknowledgedShortfalls(created, body.acknowledgements);
        if (missing.length > 0) throw shortfallProblem(missing);
        await writeAcks(tx, id, created, body.acknowledgements);
        return { status: 200, resourceId: id };
      }),
    { timeoutMs: ROSTER_TX_MS },
  );
  return { replayed: out.replayed, ...(await getRoster({ prisma, caller, id })) };
}

// ---- My shifts (self-service: the staff id is the session's)
/** The caller's staff id, or 403 no_staff_record. */
export function ownStaffId(caller) {
  if (!caller.staffId) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  return caller.staffId;
}

/**
 * Shifts of published rosters that may have a swap proposed (ON_DUTY and starting more than 2 hours from now). The swap part of the slice narrows this further (a swap
 * already open on the shift): it replaces `entryIdsWithOpenSwap` (defined here as none) with its own question.
 */
export const entryIdsWithOpenSwap = openSwapEntryIds;

/** GET /hr/me/shifts: my published shifts in a date range (default today to 27 days ahead). */
export async function myShifts({ prisma, caller, query, now }) {
  const staffId = ownStaffId(caller);
  const today = hospitalDate(now());
  const from = query.from ?? today;
  const to = query.to ?? addDays(today, 27);
  const staff = await repo.staffRefOf(prisma, staffId);
  if (!staff) throw new HttpProblem(403, PROBLEM.NO_STAFF_RECORD, "This login is not linked to a staff record");
  const rows = await repo.shiftsOfStaff(prisma, { staffId, from, to });
  const open = await entryIdsWithOpenSwap(prisma, rows.map((r) => r.entryId));
  return {
    staff,
    from,
    to,
    shifts: rows.map((r) => ({
      entryId: r.entryId,
      rosterId: r.rosterId,
      scopeName: r.scopeName,
      date: r.date,
      shift: r.shift,
      startsAt: iso(r.startsAt),
      endsAt: iso(r.endsAt),
      status: r.status,
      source: ENTRY_SOURCES.includes(r.source) ? r.source : "PLANNED",
      youCan: { proposeSwap: r.status === "ON_DUTY" && swapLeadOk(r.startsAt, now()) && !open.has(r.entryId) },
    })),
  };
}
