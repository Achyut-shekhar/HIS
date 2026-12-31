// Shift swaps (slice 30, Hospital HR 5; spec E6, WF12). A swap is proposed by the person who gives a published ON_DUTY shift starting more than 2 hours from now; the other person
// (and only they) agrees or declines under their own My shifts and leave; on agreement an approval request is raised through the engine (kind hr.shift_swap, swap.kind.js), decided by
// the roster's keeper, and approving makes the shifts change hands in the same transaction, checked again (swap_unavailable). A swap stays within one roster. Self-service: the staff
// id is the session's, never the request's; a swap that is not the caller's to act on is a 404.
import { PROBLEM } from "@his/shared/problems";
import { SWAP_MIN_LEAD_HOURS, swapLeadOk } from "@his/shared/roster-rules";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockRosters, ownStaffId, ROSTER_TX_MS } from "./roster.service.js";
import * as repo from "./swap.repo.js";
import { staffRefOf } from "./roster.repo.js";

export const SWAP_KIND = "hr.shift_swap";
export const SWAP_PROPOSE_SCOPE = "hr.swap_propose";

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const refusal = (reason) => new HttpProblem(409, PROBLEM.SWAP_UNAVAILABLE, "This swap cannot be done now", { reason });
const notOpen = () => new HttpProblem(409, PROBLEM.SWAP_NOT_OPEN, "This swap is not waiting for that");

/** The reason (SWAP_REFUSALS) a swap cannot be applied now, or null. `swap` is { proposerId, partnerId, giveEntryId, takeEntryId }; `now` the app clock's Date. */
export async function swapProblem(db, swap, now) {
  const [give, take] = await Promise.all([repo.entryFacts(db, swap.giveEntryId), swap.takeEntryId ? repo.entryFacts(db, swap.takeEntryId) : null]);
  const intact = (e, staffId) => e && !e.removed && e.status === "ON_DUTY" && e.staffId === staffId;
  if (give && !give.removed && give.status === "ON_LEAVE") return "ON_LEAVE";
  if (take && !take.removed && take.status === "ON_LEAVE") return "ON_LEAVE";
  if (!intact(give, swap.proposerId) || (swap.takeEntryId && !intact(take, swap.partnerId)) || give.rosterStatus !== "PUBLISHED") return "SHIFT_CHANGED";
  if (take && take.rosterId !== give.rosterId) return "NOT_ROSTERABLE";
  if (new Date(give.startsAt) <= now || (take && new Date(take.startsAt) <= now)) return "ALREADY_STARTED";
  if (!(await repo.staffWorks(db, swap.proposerId)) || !(await repo.staffWorks(db, swap.partnerId))) return "NOT_ACTIVE";
  if (take && take.date === give.date && take.shift === give.shift) return "DOUBLE_BOOKED";
  const asReason = (why) => (why === null ? null : why === "ON_LEAVE" ? "ON_LEAVE" : why === "NOT_ACTIVE" || why === "AFTER_LAST_WORKING_DAY" ? "NOT_ACTIVE" : "NOT_ROSTERABLE");
  const partnerWhy = asReason(await repo.notRosterableReason(db, { staffId: swap.partnerId, date: give.date, unitId: give.unitId, departmentId: give.departmentId }));
  if (partnerWhy) return partnerWhy;
  if (take) {
    const proposerWhy = asReason(await repo.notRosterableReason(db, { staffId: swap.proposerId, date: take.date, unitId: take.unitId, departmentId: take.departmentId }));
    if (proposerWhy) return proposerWhy;
  }
  const excludeIds = [swap.giveEntryId, swap.takeEntryId].filter(Boolean);
  if (await repo.dutyOverlaps(db, { staffId: swap.partnerId, startsAt: give.startsAt, endsAt: give.endsAt, excludeIds, rosterId: give.rosterId, date: give.date, shift: give.shift })) return "DOUBLE_BOOKED";
  if (take && (await repo.dutyOverlaps(db, { staffId: swap.proposerId, startsAt: take.startsAt, endsAt: take.endsAt, excludeIds, rosterId: take.rosterId, date: take.date, shift: take.shift }))) return "DOUBLE_BOOKED";
  return null;
}

// ---- Views
const staffRef = (id, fullName, employeeNo, designation) => ({ id, fullName, employeeNo, designation: designation ?? null });
const entryRef = (r, p) => ({ entryId: r[`${p}EntryId`] ?? null, rosterId: r[`${p}RosterId`], scopeName: r[`${p}Scope`], date: r[`${p}Date`], shift: r[`${p}Shift`], startsAt: iso(r[`${p}StartsAt`]), endsAt: iso(r[`${p}EndsAt`]) });

export function swapView(r) {
  const open = r.status === "PROPOSED";
  return {
    id: r.id,
    status: r.status,
    proposer: staffRef(r.proposerId, r.proposerName, r.proposerEmployeeNo, r.proposerDesignation),
    partner: staffRef(r.partnerId, r.partnerName, r.partnerEmployeeNo, r.partnerDesignation),
    give: { ...entryRef(r, "give"), entryId: r.giveEntryId },
    take: r.takeEntryId ? { ...entryRef(r, "take"), entryId: r.takeEntryId } : null,
    approvalRequestId: r.approvalRequestId ?? null,
    decidedByName: r.decidedByName ?? null,
    createdAt: iso(r.createdAt),
    youCan: { agree: open && r.viewerIsPartner === true, decline: open && r.viewerIsPartner === true, withdraw: (open && r.viewerIsProposer === true) || (r.status === "AGREED" && r.viewerIsPartner === true) },
  };
}

async function read(db, id, staffId) {
  const row = await repo.findSwap(db, id, { staffId });
  return row ? swapView(row) : null;
}

/** GET /hr/me/swaps. */
export async function mySwaps({ prisma, caller }) {
  const staffId = ownStaffId(caller);
  return { swaps: (await repo.swapsOfStaff(prisma, staffId)).map(swapView) };
}

// ---- Options
/** POST /hr/swaps/options: who the caller's shift could be swapped with. */
export async function swapOptions({ prisma, caller, body, now }) {
  const staffId = ownStaffId(caller);
  const give = await repo.entryFacts(prisma, body.entryId);
  if (!give || give.staffId !== staffId || give.removed || give.status !== "ON_DUTY" || give.rosterStatus !== "PUBLISHED") throw problems.notFound();
  if (!swapLeadOk(give.startsAt, now())) throw refusal("ALREADY_STARTED");
  const leadAfter = new Date(now().getTime() + SWAP_MIN_LEAD_HOURS * 3_600_000).toISOString();
  const partners = await repo.swapPartners(prisma, { entryId: give.id, proposerId: staffId, leadAfter });
  const shifts = partners.length === 0 ? [] : await repo.exchangeShifts(prisma, { entryId: give.id, partnerIds: partners.map((p) => p.id), proposerId: staffId, leadAfter });
  return {
    entry: { entryId: give.id, rosterId: give.rosterId, scopeName: give.scopeName, date: give.date, shift: give.shift, startsAt: iso(give.startsAt), endsAt: iso(give.endsAt) },
    partners: partners.map((p) => ({
      staff: staffRef(p.id, p.fullName, p.employeeNo, p.designation),
      shifts: shifts
        .filter((s) => s.staffId === p.id)
        .map((s) => ({ entryId: s.entryId, rosterId: s.rosterId, scopeName: s.scopeName, date: s.date, shift: s.shift, startsAt: iso(s.startsAt), endsAt: iso(s.endsAt) })),
    })),
  };
}

// ---- Proposing, agreeing, declining, withdrawing
/** POST /hr/swaps. Returns { status: 201, replayed, swap }. */
export async function proposeSwap({ prisma, ctx, caller, idem, body, now }) {
  const proposerId = ownStaffId(caller);
  if (body.partnerStaffId === proposerId) throw problems.validation([{ field: "partnerStaffId", message: "Choose someone else" }]);
  const out = await withTx(
    prisma,
    ctx,
    async (tx) =>
      idempotent(tx, idem, async () => {
        await lockRosters(tx);
        const give = await repo.entryFacts(tx, body.entryId);
        if (!give || give.staffId !== proposerId || give.removed || give.status !== "ON_DUTY" || give.rosterStatus !== "PUBLISHED") throw problems.notFound();
        if (!(await staffRefOf(tx, body.partnerStaffId))) throw problems.notFound();
        let take = null;
        if (body.partnerEntryId !== null) {
          take = await repo.entryFacts(tx, body.partnerEntryId);
          if (!take || take.staffId !== body.partnerStaffId || take.removed || take.status !== "ON_DUTY") throw problems.notFound();
          if (take.rosterId !== give.rosterId) throw refusal("NOT_ROSTERABLE"); // WF12: a swap stays within one roster
        }
        if (!swapLeadOk(give.startsAt, now()) || (take && !swapLeadOk(take.startsAt, now()))) throw refusal("ALREADY_STARTED");
        const open = await repo.openSwapEntryIds(tx, [give.id, ...(take ? [take.id] : [])]);
        if (open.size > 0) throw problems.conflict("A swap is already waiting on one of these shifts");
        const swap = { proposerId, partnerId: body.partnerStaffId, giveEntryId: give.id, takeEntryId: take?.id ?? null };
        const why = await swapProblem(tx, swap, now());
        if (why) throw refusal(why);
        const id = await repo.insertSwap(tx, swap);
        return { status: 201, resourceId: id };
      }),
    { timeoutMs: ROSTER_TX_MS },
  );
  return { status: out.status, replayed: out.replayed, swap: await read(prisma, out.resourceId, proposerId) };
}

/** POST /hr/swaps/:id/agree: the partner, and only the partner, agrees; the keeper's approval is asked for. Returns { swap }. */
export async function agreeSwap({ prisma, ctx, caller, approvals, id, now }) {
  const staffId = ownStaffId(caller);
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockRosters(tx);
      const w = await repo.lockSwap(tx, id);
      if (!w || w.partnerId !== staffId) throw problems.notFound();
      if (w.status !== "PROPOSED") throw notOpen();
      const why = await swapProblem(tx, w, now());
      if (why) throw refusal(why);
      if ((await repo.setAgreed(tx, id)) !== 1) throw notOpen();
      const row = await repo.findSwap(tx, id, { staffId });
      await approvals.requestApproval(tx, {
        kind: SWAP_KIND,
        subjectId: id,
        summary: `Shift swap: ${row.proposerName} and ${row.partnerName}, ${row.giveDate} ${row.giveShift}`,
      });
    },
    { timeoutMs: ROSTER_TX_MS },
  );
  return { swap: await read(prisma, id, staffId) };
}

/** POST /hr/swaps/:id/decline. */
export async function declineSwap({ prisma, ctx, caller, id, body }) {
  const staffId = ownStaffId(caller);
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockRosters(tx);
      const w = await repo.lockSwap(tx, id);
      if (!w || w.partnerId !== staffId) throw problems.notFound();
      if (w.status !== "PROPOSED") throw notOpen();
      await repo.setDeclined(tx, id, body.note ? body.note.trim() : null);
    },
    { timeoutMs: ROSTER_TX_MS },
  );
  return { swap: await read(prisma, id, staffId) };
}

/** POST /hr/swaps/:id/withdraw: the proposer withdraws a PROPOSED swap (an AGREED one is withdrawn through its approval request). */
export async function withdrawSwap({ prisma, ctx, caller, id }) {
  const staffId = ownStaffId(caller);
  await withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockRosters(tx);
      const w = await repo.lockSwap(tx, id);
      if (!w || w.proposerId !== staffId) throw problems.notFound();
      if (w.status !== "PROPOSED") throw notOpen();
      await repo.setWithdrawn(tx, id);
    },
    { timeoutMs: ROSTER_TX_MS },
  );
  return { swap: await read(prisma, id, staffId) };
}

