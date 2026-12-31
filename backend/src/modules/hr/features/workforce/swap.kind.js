// The hr.shift_swap approval kind (slice 30, E6; title "Shift swap"). Raised when the OTHER person agrees to a swap (swap.service.js); decided by the keeper of the swap's roster
// (the nursing superintendent for a unit roster, the head of department for their own department's), never by either person in it. The engine records the decision and runs apply in
// the SAME transaction as the approver: the swap is checked again now (a shift changed, started or taken off, either person on leave, no longer active, not rosterable, an overlapping
// duty: 409 swap_unavailable { reason }), then the shifts change hands (source SWAP) with the double-booking constraint deferred inside the transaction (an exchange holds two people
// on overlapping shifts for a moment), then the constraint is checked. Re-authentication is required. The lock is the roster lock every roster write takes, so a swap and a leave of
// the same person cannot both win.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import * as repo from "./swap.repo.js";
import { SWAP_KIND, swapProblem, swapView } from "./swap.service.js";
import { ROSTER_LOCK } from "./roster.service.js";

async function payload(db, subjectId) {
  const w = await repo.swapCore(db, subjectId);
  if (!w) throw new Error("hr.shift_swap: no such swap"); // never deleted: a bug
  return { giveEntryId: w.giveEntryId, takeEntryId: w.takeEntryId, proposerId: w.proposerId, partnerId: w.partnerId };
}

async function annotate(db, requests, { now }) {
  const out = new Map();
  for (const r of requests) {
    const w = await repo.swapCore(db, r.subjectId);
    out.set(r.id, { blockedBy: w && w.status === "AGREED" && (await swapProblem(db, w, now)) !== null ? "swap_unavailable" : null });
  }
  return out;
}

async function describe(db, request, { now, actor }) {
  const w = await repo.swapCore(db, request.subjectId);
  const viewerStaff = await repo.staffOfUser(db, actor.userId);
  const row = await repo.findSwap(db, request.subjectId, { staffId: viewerStaff });
  if (!w || !row) throw new Error("hr.shift_swap: no such swap");
  const out = { swap: swapView(row) };
  if (w.status !== "AGREED") out.stale = true;
  else if ((await swapProblem(db, w, now)) !== null) out.cannotApprove = "swap_unavailable";
  return out;
}

/** The two people in a swap never decide it (403 self_change_forbidden); only the keeper of its roster does (403 forbidden). Runs for approve and reject. */
async function checkDecider(tx, request, actor) {
  const w = await repo.swapCore(tx, request.subjectId);
  if (!w) throw new Error("hr.shift_swap: no such swap");
  const own = await repo.staffOfUser(tx, actor.userId);
  if (own !== null && (own === w.proposerId || own === w.partnerId)) throw problems.forbidden(PROBLEM.SELF_CHANGE_FORBIDDEN, "You cannot decide a swap you are part of");
  const give = await repo.entryFacts(tx, w.giveEntryId);
  if (!give || !(await repo.keepsForSwap(tx, actor.userId, give))) throw problems.forbidden(PROBLEM.FORBIDDEN, "This swap is decided by the keeper of its roster");
}

async function canDecideFor(db, requests, actor) {
  const keeps = await repo.keepsForSwapMany(db, actor.userId, requests.map((r) => r.subjectId));
  const own = await repo.staffOfUser(db, actor.userId);
  const cores = new Map();
  for (const r of requests) cores.set(r.subjectId, await repo.swapCore(db, r.subjectId));
  return new Map(
    requests.map((r) => {
      const w = cores.get(r.subjectId);
      const party = own !== null && w && (own === w.proposerId || own === w.partnerId);
      return [r.id, keeps.get(r.subjectId) === true && !party];
    }),
  );
}

/** A rejection or a withdrawal: the swap follows the request in the same transaction. */
async function onDecided(tx, request, { action }) {
  if (action === "reject") await repo.setDecided(tx, request.subjectId, "REJECTED");
  else if (action === "withdraw") await repo.setWithdrawn(tx, request.subjectId);
}

/** Exchanges (or hands over) the shifts and approves the swap, inside the approving transaction. */
async function apply(tx, request, { now }) {
  const w = await repo.lockSwap(tx, request.subjectId);
  if (!w || w.status !== "AGREED") throw new Error("hr.shift_swap: the swap is not agreed"); // a pending request has an agreed swap: a bug
  await repo.lockEntries(tx, [w.giveEntryId, w.takeEntryId].filter(Boolean));
  const why = await swapProblem(tx, w, now);
  if (why) throw new HttpProblem(409, PROBLEM.SWAP_UNAVAILABLE, "This swap can no longer be done: reject it", { reason: why });
  await repo.deferDoubleBooking(tx);
  if ((await repo.changeHands(tx, w.giveEntryId, w.partnerId)) !== 1) throw new Error("hr.shift_swap: the shift did not change hands");
  if (w.takeEntryId && (await repo.changeHands(tx, w.takeEntryId, w.proposerId)) !== 1) throw new Error("hr.shift_swap: the shift did not change hands");
  await repo.checkDoubleBooking(tx);
  if ((await repo.setDecided(tx, w.id, "APPROVED")) !== 1) throw new Error("hr.shift_swap: the swap was already decided");
  return { exchanged: w.takeEntryId !== null };
}

export const swapKind = Object.freeze({
  kind: SWAP_KIND,
  title: "Shift swap",
  approvePermission: "hr.swap.approve",
  readPermission: "hr.swap.approve",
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
