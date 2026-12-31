// The rosters, attendance, leave and swap cases of slice 30 (E9): RO-A, RO-B, RO-C, AT-A, AT-B, LV-A, LV-B, LV-C, SW-A and SW-B. Only the demo seed (src/demo-seed.js) calls this, after the
// wards and the ICU exist and the workforce staff are made (demo-workforce-staff.js). Everything goes through the real services as the person the workflow names, never a direct insert:
// the nursing superintendent (Kusum Dimri) keeps the unit rosters and decides a nurse's leave and swap, the head of the Medicine department (Dr Surendra Panwar) keeps the department's
// roster, the HR manager (Meenakshi Dobhal) imports the punch file, the HR executive (Pooja Bhatt) records leave, the nurses ask for their own leave and propose and agree to swaps.
// Nothing needs the owner connection: a punch in the past, a shift that has started and a roster of a week with days gone are all allowed by the rules.
//
//   norms  the staffing norms of every ward, the ICU, the HDU, the emergency unit, the OT and the Medicine department (the defaults of seedDemoStaffingNorms), except the medical ward's:
//          a minimum of 2 nurses on a morning and an evening and 1 at night (the demo's stays have given it 39 beds, which one nurse in six would turn into 19 a shift).
//   RO-A   the medical ward's roster for this week, published with one shortfall acknowledged (the last evening is one nurse short); and next week's, copied from it and published.
//   RO-B   the ICU's roster for next week, a DRAFT: two nurses on a morning and an evening, one at night, against a norm of one nurse a bed, so every shift is short and none is
//          acknowledged yet (Publish is refused until each is).
//   RO-C   the Medicine department's doctors' roster for this week (two doctors by day, one at night), published.
//   AT-A   the medical ward's shifts that started at least 45 minutes ago: one nurse with no punch (absent), one punching in on time (present), one in 20 minutes late (late), and one
//          whose punch is a manual mark with a reason. The punches of the file are imported as the HR manager; the mark is the nursing superintendent's.
//   AT-B   a small punch file for yesterday for the demo to import (demoPunchCsv): importing it adds 12 punches, refuses 2 rows, and the second time adds 0.
//   LV-A   a ward nurse's casual leave, next week, waiting for the nursing superintendent, with a cover named for her first shift.
//   LV-B   another nurse's sick leave for one day, waiting, no cover (her shift will be a shortfall).
//   LV-C   a third nurse's earned leave recorded by HR, approved, with a cover: the roster shows her ON_LEAVE and the cover on duty.
//   SW-A   a swap proposed (another nurse takes the shift), waiting for the other nurse to agree.
//   SW-B   a swap agreed by the other nurse, waiting for the nursing superintendent.
//
// The leave and swap cases work on NEXT week's medical ward roster (published, copied from this week's), so they are the same whatever day of the week the seed runs (on a Sunday
// this week has nothing left to ask for). A second run adds nothing: a roster is found by its scope and week, a punch file by its name, a leave by its person and reason, a swap by its
// proposer. A run on a later day finds them and does only what is missing (a roster for a week that has none yet is made the same way, by copying). Leave reasons are invented.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { ABSENT_AFTER_MINUTES } from "@his/shared/attendance-rules";
import { REST_MIN_HOURS, WEEK_MAX_HOURS, mondayOf, rosterShiftBounds, shiftHours } from "@his/shared/roster-rules";
import { addEntriesRequest, copyRosterRequest, createRosterRequest, importPunchesRequest, manualPunchRequest, proposeSwapRequest, publishRosterRequest, setStaffingNormRequest, recordLeaveRequest, requestLeaveRequest, coverOptionsRequest } from "@his/shared/contracts/workforce";
import { actorFromAuth, createApprovals } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { HttpProblem } from "#platform/http/problem.js";
import { IMPORT_SCOPE, PUNCH_SCOPE, importPunches, markByHand } from "../features/workforce/attendance.service.js";
import { LEAVE_RECORD_SCOPE, LEAVE_REQUEST_SCOPE, coverOptions, recordLeave, requestLeave } from "../features/workforce/leave.service.js";
import { ADD_ENTRIES_SCOPE, COPY_ROSTER_SCOPE, CREATE_ROSTER_SCOPE, SET_NORM_SCOPE, addEntries, copyFromPrevious, createRoster, getRoster, publishRoster, setNorm } from "../features/workforce/roster.service.js";
import { SWAP_PROPOSE_SCOPE, agreeSwap, proposeSwap, swapOptions } from "../features/workforce/swap.service.js";
import { leaveKind } from "../features/workforce/leave.kind.js";
import { swapKind } from "../features/workforce/swap.kind.js";
import { DEFAULT_NORMS_FROM, seedDemoStaffingNorms } from "./demo-staffing-norms.js";

const PEOPLE = { superintendent: "kusum.dimri", head: "surendra.panwar", hrManager: "meenakshi.dobhal", hrExecutive: "pooja.bhatt" };
/** The medical ward's six nurses, the ICU's six and the Medicine department's five doctors, by employee number (the ones demo-workforce-staff.js makes, and the ones that were already there). */
export const WARD_POOL = Object.freeze(["EMP-1040", "EMP-1033", "EMP-1053", "EMP-1054", "EMP-1055", "EMP-1056"]);
export const ICU_POOL = Object.freeze(["EMP-1034", "EMP-1057", "EMP-1058", "EMP-1059", "EMP-1060", "EMP-1061"]);
export const DOCTOR_POOL = Object.freeze(["EMP-1012", "EMP-1003", "EMP-1062", "EMP-1063", "EMP-1064"]);
/** Who the leave and swap cases are about, by employee number. */
const CASE_STAFF = Object.freeze({ geeta: "EMP-1040", pushpa: "EMP-1033", leaveB: "EMP-1053", leaveC: "EMP-1054", swapA: "EMP-1055", swapB: "EMP-1056" });
const INVOLVED = Object.freeze(Object.values(CASE_STAFF));
const WARD_CODE = "WARD-MED";
const ICU_CODE = "ICU";
const DEPARTMENT_CODE = "MEDICINE";
const AT_A_FILE = "ward-medical-today.csv";
const AT_A_DEVICE = "DEV-01";
const AT_A_MARK = "The ward's punch reader was not working at the start of the shift";
const REASONS = Object.freeze({
  "LV-A": "My sister's wedding is in Dehradun that week",
  "LV-B": "Down with a fever; the doctor has advised rest",
  "LV-C": "Family pilgrimage that was planned months ago",
});
const ACK_NOTES = Object.freeze({
  planned: "One nurse short on this evening: the second nurse is on a training course",
  other: "Not enough staff of the pool for this shift: the head of the department will cover",
});
const AT_B_FILE = "demo-punches.csv";

const idemOf = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const ctxOf = (a) => ({ userId: a.userId, sessionId: null, requestId: null });
const callerOf = (a) => ({ userId: a.userId, staffId: a.staffId, perms: a.permissions });

/** What the services take from a request: the codes the person truly holds (the grants in effect now) and a login that has just confirmed itself. */
async function authOf(prisma, username, at) {
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!user) return null;
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  return { userId: user.id, staffId: user.staffId, sessionId: null, requestId: null, permissions, reauthAt: at, authenticatedAt: at };
}

/**
 * One week of shifts for a pool of people, without rest under REST_MIN_HOURS, more than WEEK_MAX_HOURS, two shifts in a day or a shift of someone's rest day: each slot goes to the person
 * with the fewest hours so far (ties: pool order). `want` is [{ date, shift, count }] in date order (a day's shifts in nursing order); `omit` is a list of "date|shift" slots that lose
 * one place. Returns { entries: [{ staffId, date, shift }], unfilled: [{ date, shift, short }] } (the slots no one could take).
 */
export function planWeek({ pool, want, omit = [] }) {
  // The same pattern is copied onto the next week, so a person's last shift of the week must leave their rest before their first shift of the next: the plan is repeated with each
  // person's last end (a week earlier) as the end of the shift before, until it stops changing.
  let plan = planOnce({ pool, want, omit, carry: new Map() });
  for (let i = 0; i < 8; i++) {
    const carry = new Map();
    for (const e of plan.entries) carry.set(e.staffId, Math.max(carry.get(e.staffId) ?? -Infinity, Date.parse(rosterShiftBounds(e).end) - WEEK_MS));
    const again = planOnce({ pool, want, omit, carry });
    const same = JSON.stringify(again.entries) === JSON.stringify(plan.entries);
    plan = again;
    if (same) break;
  }
  return plan;
}

const WEEK_MS = 7 * 24 * 3_600_000;

function planOnce({ pool, want, omit, carry }) {
  const hours = new Map(pool.map((id) => [id, 0]));
  const lastEnd = new Map(pool.map((id) => [id, carry.get(id) ?? -Infinity]));
  const busyOn = new Set();
  const entries = [];
  const unfilled = [];
  const left = new Map(omit.map((k) => [k, 1]));
  for (const { date, shift, count } of want) {
    const drop = left.get(`${date}|${shift}`) ?? 0;
    const need = Math.max(0, count - drop);
    const bounds = rosterShiftBounds({ date, shift });
    const start = Date.parse(bounds.start);
    let short = drop;
    for (let k = 0; k < need; k++) {
      const choice = pool
        .map((id, order) => ({ id, order }))
        .filter(({ id }) => !busyOn.has(`${id}|${date}`) && start - lastEnd.get(id) >= REST_MIN_HOURS * 3_600_000 && hours.get(id) + shiftHours(shift) <= WEEK_MAX_HOURS)
        .sort((a, b) => hours.get(a.id) - hours.get(b.id) || a.order - b.order)[0];
      if (!choice) {
        short++;
        continue;
      }
      entries.push({ staffId: choice.id, date, shift });
      busyOn.add(`${choice.id}|${date}`);
      hours.set(choice.id, hours.get(choice.id) + shiftHours(shift));
      lastEnd.set(choice.id, Date.parse(bounds.end));
    }
    if (short > 0) unfilled.push({ date, shift, short });
  }
  return { entries, unfilled };
}

/** The punch file AT-B: yesterday's in and out of four nurses (12 punches), one unknown employee number and one bad time (2 refused rows), device DEV-02. */
export function demoPunchCsv({ today }) {
  const day = addDays(today, -1);
  const rows = [
    ["EMP-1053", "07:52:10"], ["EMP-1053", "14:06:40"],
    ["EMP-1054", "07:58:03"], ["EMP-1054", "14:01:12"],
    ["EMP-1055", "13:49:30"], ["EMP-1055", "20:04:55"],
    ["EMP-1056", "13:52:20"], ["EMP-1056", "20:03:20"],
    ["EMP-1033", "08:11:09"], ["EMP-1033", "14:02:58"],
    ["EMP-1040", "13:57:36"], ["EMP-1040", "20:09:17"],
  ];
  const lines = ["employee_no,date_time,device"];
  for (const [no, time] of rows) lines.push(`${no},${day} ${time},DEV-02`);
  lines.push(`EMP-9999,${day} 08:01:00,DEV-02`, `EMP-1053,${day} 25:61:00,DEV-02`);
  return { fileName: AT_B_FILE, csv: `${lines.join("\r\n")}\r\n`, added: 12, refused: 2 };
}

const IST_MS = 330 * 60_000;
const hospitalTime = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 19).replace("T", " ");

/** Seeds the cases. Returns { skipped: true, reason } or { skipped: false, cases: { key: outcome }, punchFile }. */
export async function seedDemoWorkforce(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const thisMonday = mondayOf(today);
  const nextMonday = addDays(thisMonday, 7);
  const people = {};
  for (const [role, username] of Object.entries(PEOPLE)) {
    people[role] = await authOf(prisma, username, at);
    if (people[role] === null) return { skipped: true, reason: `NO_LOGIN_${role.toUpperCase()}` };
  }
  const staff = new Map((await prisma.$queryRaw`SELECT id::text AS id, employee_no AS "employeeNo" FROM staff WHERE employee_no = ANY(${[...WARD_POOL, ...ICU_POOL, ...DOCTOR_POOL]}::text[])`).map((s) => [s.employeeNo, s.id]));
  const missing = [...WARD_POOL, ...ICU_POOL, ...DOCTOR_POOL].filter((no) => !staff.has(no));
  if (missing.length > 0) return { skipped: true, reason: "NO_STAFF" };
  const [ward] = await prisma.$queryRaw`SELECT id::text AS id FROM unit WHERE code = ${WARD_CODE} AND active`;
  const [icu] = await prisma.$queryRaw`SELECT id::text AS id FROM unit WHERE code = ${ICU_CODE} AND active`;
  const [department] = await prisma.$queryRaw`SELECT id::text AS id FROM department WHERE code = ${DEPARTMENT_CODE} AND active`;
  if (!ward || !icu || !department) return { skipped: true, reason: "NO_UNITS" };

  const approvals = createApprovals();
  for (const kind of [leaveKind, swapKind]) approvals.registerKind(kind);
  approvals.module(); // freezes the registry: this instance only requests and decides
  const decide = async (decider, requestId) => {
    const [row] = await prisma.$queryRaw`SELECT payload_hash AS "payloadHash" FROM approval_request WHERE id = ${requestId}::uuid`;
    return approvals.decide({ prisma, actor: actorFromAuth(decider), id: requestId, action: "approve", note: null, expectedPayloadHash: row.payloadHash, now: at });
  };
  const cases = {};

  // ---- The norms: every unit of a nursing roster kind and the Medicine department that has none yet.
  // The medical ward's norm is a minimum of nurses (2, 2 and 1), set by the nursing superintendent before the defaults: the demo patients' stays have given the ward 39 beds, and a nurse
  // for every 6 of them is 19 nurses a shift, more than a demo can staff; a ward with no norm of its own at all takes the defaults below.
  const [wardNorms] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM hr_staffing_norm WHERE unit_id = ${ward.id}::uuid`;
  if (wardNorms.n === 0) {
    for (const [shift, minimumStaff] of [["MORNING", 2], ["EVENING", 2], ["NIGHT", 1]]) {
      const body = setStaffingNormRequest.parse({ unitId: ward.id, shift, patientsPerStaff: null, minimumStaff, validFrom: DEFAULT_NORMS_FROM });
      await setNorm({ prisma, ctx: ctxOf(people.superintendent), caller: callerOf(people.superintendent), idem: idemOf(SET_NORM_SCOPE, body), body });
    }
  }
  const norms = await seedDemoStaffingNorms(prisma, { departmentCodes: [DEPARTMENT_CODE] });
  cases.norms = { units: norms.units.length, departments: norms.departments.length };

  // ---- Rosters
  const rosterOf = async ({ unitId = null, departmentId = null, weekStart }) =>
    (await prisma.$queryRaw`SELECT id::text AS id, status::text AS status, version FROM hr_roster WHERE week_start = ${weekStart}::date AND unit_id IS NOT DISTINCT FROM ${unitId}::uuid AND department_id IS NOT DISTINCT FROM ${departmentId}::uuid`)[0] ?? null;
  const emptyRoster = async (keeper, scope, weekStart) => {
    const body = createRosterRequest.parse({ ...scope, weekStart });
    const out = await createRoster({ prisma, ctx: ctxOf(keeper), caller: callerOf(keeper), idem: idemOf(CREATE_ROSTER_SCOPE, body), body, now });
    return out.roster;
  };
  /** The slots of an empty roster: its coverage rows (a norm in force that date), each wanting `count(row)` people. */
  const slotsOf = (roster, count) => roster.coverage.map((c) => ({ date: c.date, shift: c.shift, count: count(c) }));
  const fill = async (keeper, roster, plan) => {
    let version = roster.version;
    for (let i = 0; i < plan.entries.length; i += 100) {
      const body = addEntriesRequest.parse({ version, entries: plan.entries.slice(i, i + 100).map((e) => ({ staffId: staff.get(e.staffId) ?? e.staffId, date: e.date, shift: e.shift })) });
      const out = await addEntries({ prisma, ctx: ctxOf(keeper), caller: callerOf(keeper), idem: idemOf(ADD_ENTRIES_SCOPE, body), id: roster.id, body });
      version = out.roster.version;
    }
    return version;
  };
  const publish = async (keeper, id, shortfalls, notes) => {
    const current = (await getRoster({ prisma, caller: callerOf(keeper), id })).roster;
    const body = publishRosterRequest.parse({ version: current.version, acknowledgements: shortfalls.map((s) => ({ date: s.date, shift: s.shift, note: notes.get(`${s.date}|${s.shift}`) ?? ACK_NOTES.other })) });
    await publishRoster({ prisma, ctx: ctxOf(keeper), caller: callerOf(keeper), id, body });
  };
  const shortOf = async (keeper, id) => (await getRoster({ prisma, caller: callerOf(keeper), id })).roster.shortfalls;

  // RO-A: the medical ward, this week (planned, one slot left short and acknowledged) and next week (copied).
  {
    const keeper = people.superintendent;
    let outcome = "kept";
    if (!(await rosterOf({ unitId: ward.id, weekStart: thisMonday }))) {
      const empty = await emptyRoster(keeper, { unitId: ward.id }, thisMonday);
      const slots = slotsOf(empty, (c) => c.required);
      const last = [...slots].reverse().find((s) => s.shift === "EVENING" && s.count >= 2) ?? slots.at(-1);
      const plan = planWeek({ pool: WARD_POOL, want: slots, omit: last ? [`${last.date}|${last.shift}`] : [] });
      await fill(keeper, empty, plan);
      await publish(keeper, empty.id, await shortOf(keeper, empty.id), new Map(plan.unfilled.map((u) => [`${u.date}|${u.shift}`, ACK_NOTES.planned])));
      outcome = "created";
    }
    const thisWeek = await rosterOf({ unitId: ward.id, weekStart: thisMonday });
    if (!(await rosterOf({ unitId: ward.id, weekStart: nextMonday })) && thisWeek) {
      const next = await emptyRoster(keeper, { unitId: ward.id }, nextMonday);
      const body = copyRosterRequest.parse({ version: next.version });
      await copyFromPrevious({ prisma, ctx: ctxOf(keeper), caller: callerOf(keeper), idem: idemOf(COPY_ROSTER_SCOPE, { id: next.id, ...body }), id: next.id, body });
      const copied = await shortOf(keeper, next.id);
      await publish(keeper, next.id, copied, new Map(copied.map((s) => [`${s.date}|${s.shift}`, ACK_NOTES.planned])));
      outcome = `${outcome}, next week copied`;
    }
    cases["RO-A"] = outcome;
  }

  // RO-B: the ICU, next week: a draft, two nurses on a morning and an evening and one at night against a norm of one a bed; nothing acknowledged.
  if (await rosterOf({ unitId: icu.id, weekStart: nextMonday })) cases["RO-B"] = "kept";
  else {
    const keeper = people.superintendent;
    const empty = await emptyRoster(keeper, { unitId: icu.id }, nextMonday);
    const partial = { MORNING: 2, EVENING: 2, NIGHT: 1 };
    const plan = planWeek({ pool: ICU_POOL, want: slotsOf(empty, (c) => Math.min(c.required, partial[c.shift] ?? 1)) });
    await fill(keeper, empty, plan);
    cases["RO-B"] = "created";
  }

  // RO-C: the Medicine department's doctors, this week, published.
  if (await rosterOf({ departmentId: department.id, weekStart: thisMonday })) cases["RO-C"] = "kept";
  else {
    const keeper = people.head;
    const empty = await emptyRoster(keeper, { departmentId: department.id }, thisMonday);
    const plan = planWeek({ pool: DOCTOR_POOL, want: slotsOf(empty, (c) => c.required) });
    await fill(keeper, empty, plan);
    await publish(keeper, empty.id, await shortOf(keeper, empty.id), new Map());
    cases["RO-C"] = "created";
  }

  // ---- AT-A: the medical ward's started shifts, as punches.
  cases["AT-A"] = await attendanceCase(prisma, { at, people, rosterId: (await rosterOf({ unitId: ward.id, weekStart: thisMonday }))?.id ?? null });

  // ---- The leave and swap cases, on the earliest published medical ward roster that starts after today.
  const [target] = await prisma.$queryRaw`SELECT id::text AS id, week_start::text AS "weekStart" FROM hr_roster WHERE unit_id = ${ward.id}::uuid AND status = 'PUBLISHED' AND week_start > ${today}::date ORDER BY week_start LIMIT 1`;
  if (!target) {
    for (const key of ["LV-A", "LV-B", "LV-C", "SW-A", "SW-B"]) cases[key] = "skipped: NO_ROSTER_AHEAD";
  } else {
    const staffNo = (no) => prisma.$queryRaw`SELECT id::text AS id FROM staff WHERE employee_no = ${no}`.then((r) => r[0]?.id ?? null);
    const dutyOf = (no) => prisma.$queryRaw`
      SELECT e.id::text AS id, e.date::text AS date, e.shift::text AS shift FROM hr_roster_entry e JOIN staff s ON s.id = e.staff_id
       WHERE e.roster_id = ${target.id}::uuid AND s.employee_no = ${no} AND e.status = 'ON_DUTY' AND e.removed_at IS NULL ORDER BY e.starts_at`;
    const leaveOf = async (no, reason) => (await prisma.$queryRaw`SELECT l.id::text AS id, l.status::text AS status FROM hr_leave l JOIN staff s ON s.id = l.staff_id WHERE s.employee_no = ${no} AND l.reason = ${reason}`)[0] ?? null;
    const requestOf = async (kind, subjectId) => (await prisma.$queryRaw`SELECT id::text AS id, status::text AS status FROM approval_request WHERE kind = ${kind} AND subject_id = ${subjectId}::uuid`)[0] ?? null;

    const leaveCase = async ({ key, no, type, days, withCover, by, decider }) => {
      const reason = REASONS[key];
      let leave = await leaveOf(no, reason);
      let outcome = "kept";
      if (!leave) {
        const duty = await dutyOf(no);
        if (duty.length === 0) return "skipped: NO_SHIFT";
        const from = duty[0].date;
        const to = addDays(from, days - 1);
        const person = by === "self" ? await authOf(prisma, await usernameOf(prisma, no), at) : people.hrExecutive;
        if (!person) return "skipped: NO_LOGIN";
        let covers = [];
        if (withCover) {
          const options = await coverOptions({ prisma, staffId: await staffNo(no), body: coverOptionsRequest.parse({ from, to }) });
          const first = options.shifts[0];
          const chosen = first?.options.find((o) => !INVOLVED.includes(o.employeeNo));
          if (!chosen) return "skipped: NO_COVER";
          covers = [{ entryId: first.entryId, coverStaffId: chosen.id }];
        }
        if (by === "hrExecutive") {
          const body = recordLeaveRequest.parse({ staffId: await staffNo(no), type, from, to, reason, covers });
          await recordLeave({ prisma, ctx: ctxOf(people.hrExecutive), caller: callerOf(people.hrExecutive), approvals, idem: idemOf(LEAVE_RECORD_SCOPE, body), body, now });
        } else {
          const body = requestLeaveRequest.parse({ type, from, to, reason, covers });
          await requestLeave({ prisma, ctx: ctxOf(person), caller: callerOf(person), approvals, idem: idemOf(LEAVE_REQUEST_SCOPE, body), body, now });
        }
        leave = await leaveOf(no, reason);
        outcome = "created";
      }
      if (decider && leave.status === "WAITING") {
        const request = await requestOf("hr.leave", leave.id);
        if (request?.status === "PENDING") {
          await decide(people[decider], request.id);
          outcome = `${outcome}, approved`;
        }
      }
      return outcome;
    };
    // A rule that refuses a case (the roster changed under it) skips that case with the reason; it never stops the seed.
    const soft = async (fn) => {
      try {
        return await fn();
      } catch (err) {
        if (!(err instanceof HttpProblem) || err.status >= 500) throw err;
        return `skipped: ${err.code}${err.extra?.reason ? ` ${err.extra.reason}` : ""}`;
      }
    };
    cases["LV-A"] = await soft(() => leaveCase({ key: "LV-A", no: CASE_STAFF.pushpa, type: "CASUAL", days: 2, withCover: true, by: "self", decider: null }));
    cases["LV-B"] = await soft(() => leaveCase({ key: "LV-B", no: CASE_STAFF.leaveB, type: "SICK", days: 1, withCover: false, by: "self", decider: null }));
    cases["LV-C"] = await soft(() => leaveCase({ key: "LV-C", no: CASE_STAFF.leaveC, type: "EARNED", days: 2, withCover: true, by: "hrExecutive", decider: "superintendent" }));

    /** Whether the person has no duty overlapping the entry's shift. */
    const freeFor = async (staffId, entryId) =>
      (
        await prisma.$queryRaw`
          SELECT NOT EXISTS (SELECT 1 FROM hr_roster_entry x JOIN hr_roster_entry g ON g.id = ${entryId}::uuid WHERE x.staff_id = ${staffId}::uuid AND x.status = 'ON_DUTY' AND x.removed_at IS NULL
                                AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(g.starts_at, g.ends_at, '[)')) AS free`
      )[0].free;
    const swapCase = async ({ proposerNo, partnerNo, agree, exchange }) => {
      const [there] = await prisma.$queryRaw`
        SELECT w.id::text AS id, w.status::text AS status, w.partner_staff_id::text AS "partnerId" FROM hr_shift_swap w JOIN staff s ON s.id = w.proposer_staff_id
         WHERE s.employee_no = ${proposerNo} AND w.status IN ('PROPOSED', 'AGREED', 'APPROVED')`;
      let swap = there ?? null;
      let outcome = "kept";
      if (!swap) {
        const proposer = await authOf(prisma, await usernameOf(prisma, proposerNo), at);
        const duty = (await dutyOf(proposerNo)).filter((d) => d.date >= addDays(target.weekStart, 2));
        const give = duty[0] ?? (await dutyOf(proposerNo))[0];
        if (!proposer || !give) return "skipped: NO_SHIFT";
        const options = await swapOptions({ prisma, caller: callerOf(proposer), body: { entryId: give.id }, now });
        // An exchange needs a partner with a shift to give in return (not on the first days of next week, where LV-A and LV-C sit); a take-over a partner who is free for the shift.
        const first = addDays(target.weekStart, 2);
        const swaps = exchange ? options.partners.map((p) => ({ ...p, shifts: p.shifts.filter((x) => x.date >= first) })).filter((p) => p.shifts.length > 0) : [];
        const frees = [];
        for (const p of options.partners) if (await freeFor(p.staff.id, give.id)) frees.push(p);
        const pool = swaps.length > 0 ? swaps : frees;
        const partner = pool.find((p) => p.staff.employeeNo === partnerNo) ?? pool[0];
        if (!partner) return "skipped: NO_PARTNER";
        const propose = async (partnerEntryId) => {
          const body = proposeSwapRequest.parse({ entryId: give.id, partnerStaffId: partner.staff.id, partnerEntryId });
          await proposeSwap({ prisma, ctx: ctxOf(proposer), caller: callerOf(proposer), idem: idemOf(SWAP_PROPOSE_SCOPE, body), body, now });
        };
        try {
          await propose(swaps.length > 0 ? partner.shifts[0].entryId : null);
        } catch (err) {
          const next = frees.find((p) => p.staff.id === partner.staff.id) ?? frees[0];
          if (!(err instanceof HttpProblem) || err.status !== 409 || swaps.length === 0 || !next) throw err;
          partner.staff = next.staff;
          await propose(null); // an exchange the checks refuse (rest, overlap): a free partner takes the shift over instead
        }
        [swap] = await prisma.$queryRaw`
          SELECT w.id::text AS id, w.status::text AS status, w.partner_staff_id::text AS "partnerId" FROM hr_shift_swap w JOIN staff s ON s.id = w.proposer_staff_id
           WHERE s.employee_no = ${proposerNo} AND w.status = 'PROPOSED'`;
        outcome = "created";
      }
      if (agree && swap.status === "PROPOSED") {
        const [partnerUser] = await prisma.$queryRaw`SELECT u.username FROM app_user u WHERE u.staff_id = ${swap.partnerId}::uuid`;
        const partner = partnerUser ? await authOf(prisma, partnerUser.username, at) : null;
        if (!partner) return `${outcome}, skipped: NO_PARTNER_LOGIN`;
        await agreeSwap({ prisma, ctx: ctxOf(partner), caller: callerOf(partner), approvals, id: swap.id, now });
        outcome = `${outcome}, agreed`;
      }
      return outcome;
    };
    cases["SW-A"] = await soft(() => swapCase({ proposerNo: CASE_STAFF.swapA, partnerNo: CASE_STAFF.geeta, agree: false, exchange: false }));
    cases["SW-B"] = await soft(() => swapCase({ proposerNo: CASE_STAFF.swapB, partnerNo: CASE_STAFF.pushpa, agree: true, exchange: true }));
  }
  cases["AT-B"] = "file";
  return { skipped: false, cases, punchFile: demoPunchCsv({ today }) };
}

async function usernameOf(prisma, employeeNo) {
  const [row] = await prisma.$queryRaw`SELECT u.username FROM app_user u JOIN staff s ON s.id = u.staff_id WHERE s.employee_no = ${employeeNo}`;
  return row?.username ?? "";
}

/**
 * AT-A: of the shifts of this week's medical ward roster that started at least 45 minutes ago (newest first, one per person), the first has no punch (absent), the second punches in
 * 5 minutes after the start (present), the third 20 minutes after (late: the file's rows), the fourth is marked by hand 10 minutes after the start with a reason (the superintendent).
 */
async function attendanceCase(prisma, { at, people, rosterId }) {
  if (!rosterId) return "skipped: NO_ROSTER";
  const cutoff = new Date(at.getTime() - (ABSENT_AFTER_MINUTES + 15) * 60_000).toISOString();
  const started = await prisma.$queryRaw`
    SELECT s.employee_no AS "employeeNo", s.id::text AS "staffId", e.starts_at AS "startsAt"
      FROM hr_roster_entry e JOIN staff s ON s.id = e.staff_id
     WHERE e.roster_id = ${rosterId}::uuid AND e.status = 'ON_DUTY' AND e.removed_at IS NULL AND e.starts_at <= ${cutoff}::timestamptz
     ORDER BY e.starts_at DESC, e.id`;
  const seen = new Set();
  const people4 = started.filter((r) => !seen.has(r.employeeNo) && seen.add(r.employeeNo)).slice(0, 4);
  if (people4.length < 2) return "skipped: NO_SHIFT_STARTED";
  const [, present, late, marked] = people4; // the first (the newest shift) has no punch: absent; early in a week fewer shifts have started, and the cases that have no one are left out
  const at_ = (row, minutes) => row.startsAt.getTime() + minutes * 60_000;
  const outcome = [];
  const [file] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM hr_attendance_import WHERE file_name = ${AT_A_FILE}`;
  if (file.n === 0 && present) {
    const rows = [`${present.employeeNo},${hospitalTime(at_(present, 5))},${AT_A_DEVICE}`, ...(late ? [`${late.employeeNo},${hospitalTime(at_(late, 20))},${AT_A_DEVICE}`] : [])];
    const csv = `${["employee_no,date_time,device", ...rows].join("\r\n")}\r\n`;
    const body = importPunchesRequest.parse({ fileName: AT_A_FILE, csv });
    await importPunches({ prisma, ctx: ctxOf(people.hrManager), caller: callerOf(people.hrManager), idem: idemOf(IMPORT_SCOPE, body), body, now: () => at });
    outcome.push("punches imported");
  }
  const [mark] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM hr_attendance_punch WHERE reason = ${AT_A_MARK}`;
  if (mark.n === 0 && marked) {
    const body = manualPunchRequest.parse({ staffId: marked.staffId, punchedAt: new Date(at_(marked, 10)).toISOString(), reason: AT_A_MARK });
    await markByHand({ prisma, ctx: ctxOf(people.superintendent), caller: callerOf(people.superintendent), idem: idemOf(PUNCH_SCOPE, body), body, now: () => at });
    outcome.push("marked by hand");
  }
  return outcome.length > 0 ? outcome.join(", ") : "kept";
}
