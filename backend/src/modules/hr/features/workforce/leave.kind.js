// The hr.leave approval kind (slice 30, E5; title "Leave"). A leave is asked for by the person (or recorded by HR) in leave.service.js; the engine records the decision and then runs
// apply in the SAME transaction as the approver:
// - who may decide: hr.leave.approve hospital-wide (the engine) narrowed to the right person by the database's hr_user_decides_leave (WF14: the nursing superintendent for a nurse,
//   else the head of the person's department, else the HR manager; never the person; the maker is refused by the engine). checkDecider throws for approve and reject; canDecideFor
//   hides the buttons of the others in lists; a re-authentication is required (requiresRecentAuth).
// - apply: the leave is APPROVED, each rostered shift of the person inside the dates (draft and published rosters) becomes ON_LEAVE, and each named cover gets a COVER entry on the
//   same roster, checked again NOW under the roster lock (free, rosterable, no overlapping duty, not on leave): a cover no longer free refuses the approval (409 cover_unavailable
//   { shifts }), the decision rolls back and the request stays PENDING. A named cover whose shift has gone from the roster is dropped. Shifts without a cover become shortfalls.
// - the Review (describe): the leave, to the person, HR and the decider only (404 to any other approver); the reason is theirs to see too (WF16).
// - annotate: a waiting request whose cover is no longer free shows blockedBy "cover_unavailable".
// The lock is the roster lock every roster write takes, so a cover approved for two leaves, or a leave approved while its cover is rostered elsewhere, cannot both win.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import * as repo from "./leave.repo.js";
import { LEAVE_KIND, leaveViews, unavailableCovers } from "./leave.service.js";
import { ROSTER_LOCK } from "./roster.service.js";

/** What the approver signs: the person, the type, the dates and the covers named (never the reason). */
async function payload(db, subjectId) {
  const l = await repo.leaveCore(db, subjectId);
  if (!l) throw new Error("hr.leave: no such leave"); // never deleted: a bug
  const covers = await repo.coversOf(db, subjectId);
  return { staffId: l.staffId, type: l.type, from: l.fromDate, to: l.toDate, covers: covers.map((c) => ({ entryId: c.entryId, coverStaffId: c.coverStaffId })) };
}

/** The covers that are no longer free, as entry ids (from the live shifts of the person inside the dates). */
async function problemCovers(db, leave) {
  const [covers, shifts] = await Promise.all([repo.coversOf(db, leave.id), repo.dutyShifts(db, { staffId: leave.staffId, from: leave.fromDate, to: leave.toDate })]);
  if (covers.length === 0) return [];
  return unavailableCovers(db, leave.staffId, covers, new Map(shifts.map((s) => [s.entryId, s])));
}

async function annotate(db, requests) {
  const out = new Map();
  for (const r of requests) {
    const leave = await repo.leaveCore(db, r.subjectId);
    out.set(r.id, { blockedBy: leave && leave.status === "WAITING" && (await problemCovers(db, leave)).length > 0 ? "cover_unavailable" : null });
  }
  return out;
}

async function describe(db, request, { today, actor }) {
  const leave = await repo.leaveCore(db, request.subjectId);
  const row = await repo.findLeave(db, request.subjectId, { userId: actor.userId });
  if (!leave || !row) throw new Error("hr.leave: no such leave");
  // The same readers as GET /hr/leave/:id (WF14, WF16): the person, HR and the decider. An approver who holds hr.leave.approve hospital-wide but does not decide this leave (a head
  // of another department, the nursing superintendent for a doctor) must not read its type, dates and shifts through the approvals detail.
  if (!(row.isOwn || row.isHr || row.decides)) throw problems.notFound();
  const [view] = await leaveViews(db, [row], { today });
  const out = { leave: view };
  if (leave.status !== "WAITING") out.stale = true;
  else if ((await problemCovers(db, leave)).length > 0) out.cannotApprove = "cover_unavailable";
  return out;
}

/** The person on leave never decides it (403 self_change_forbidden), and only the leave's decider does (403 forbidden). Runs for approve and reject. */
async function checkDecider(tx, request, actor) {
  const f = await repo.deciderFacts(tx, actor.userId, request.subjectId);
  if (!f) throw new Error("hr.leave: no such leave");
  if (f.own) throw problems.forbidden(PROBLEM.SELF_CHANGE_FORBIDDEN, "You cannot decide your own leave");
  if (f.decides !== true) throw problems.forbidden(PROBLEM.FORBIDDEN, "This leave is decided by someone else");
}

async function canDecideFor(db, requests, actor) {
  const decides = await repo.decidesMany(db, actor.userId, requests.map((r) => r.subjectId));
  return new Map(requests.map((r) => [r.id, decides.get(r.subjectId) === true]));
}

/** A rejection or a withdrawal: the leave follows the request in the same transaction (the guard checks who). */
async function onDecided(tx, request, { action }) {
  if (action === "reject") await repo.setDecided(tx, request.subjectId, "REJECTED");
  else if (action === "withdraw") await repo.setWithdrawn(tx, request.subjectId);
}

/** Approves the leave and applies it to the rosters, inside the approving transaction. Returns { onLeave, covered }. */
async function apply(tx, request) {
  const leave = await repo.lockLeave(tx, request.subjectId);
  if (!leave || leave.status !== "WAITING") throw new Error("hr.leave: the leave is not waiting"); // a pending request has a waiting leave: a bug
  if ((await repo.setDecided(tx, leave.id, "APPROVED")) !== 1) throw new Error("hr.leave: the leave was already decided");
  const shifts = await repo.lockDutyShifts(tx, { staffId: leave.staffId, from: leave.fromDate, to: leave.toDate });
  const byId = new Map(shifts.map((s) => [s.id, { entryId: s.id, startsAt: s.startsAt, endsAt: s.endsAt, ...s }]));
  const covers = (await repo.coversOf(tx, leave.id)).filter((c) => byId.has(c.entryId));
  const bad = covers.length === 0 ? [] : await unavailableCovers(tx, leave.staffId, covers, byId);
  if (bad.length > 0) throw new HttpProblem(409, PROBLEM.COVER_UNAVAILABLE, "A cover named for this leave is no longer free: reject it, or ask for the leave again with another cover", { shifts: bad });
  if (shifts.length > 0) await repo.markOnLeave(tx, shifts.map((s) => s.id), leave.id);
  for (const c of covers) {
    const s = byId.get(c.entryId);
    await repo.insertCoverEntry(tx, { rosterId: s.rosterId, staffId: c.coverStaffId, date: s.date, shift: s.shift, leaveId: leave.id });
  }
  return { onLeave: shifts.length, covered: covers.length };
}

export const leaveKind = Object.freeze({
  kind: LEAVE_KIND,
  title: "Leave",
  approvePermission: "hr.leave.approve",
  readPermission: "hr.leave.record",
  lockName: ROSTER_LOCK,
  txTimeoutMs: 20_000,
  requiresTwoFactor: false,
  requiresRecentAuth: true,
  payload,
  describe,
  annotate,
  checkDecider,
  canDecideFor,
  onDecided,
  apply,
});

