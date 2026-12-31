// The approvals engine: a request for a second person's decision on any
// registered kind (§3.2). A kind's maker service calls requestApproval inside
// its own transaction; the /approvals routes call decide and the reads.
//
// Guarantees, and where each one lives:
// - maker != checker: decide() refuses the requester (403 approval_own_request);
//   the CHECK approval_request_maker_checker refuses it whatever the code does.
// - decided once: the request row is locked and must be PENDING (409
//   approval_already_decided); the trigger approval_request_guard is the backstop.
// - the approver signs what they saw: expectedPayloadHash must equal the
//   stored hash (409 approval_payload_changed), and the subject must still
//   hash the same (else a 500: the kind's own triggers forbid the change).
// - approval and its effect are one step: apply runs in the transaction that
//   records the decision, so any throw rolls the decision back too.
// Lock order everywhere: the idempotency key (makers only), then the kind's
// named lock, then the approval_request row.
//
// Not logged: summaries, notes and payloads.
import { createHash } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { isRecentAuth } from "../auth/index.js";
import { lockByName } from "../db/locks.js";
import { withTx } from "../db/tx.js";
import { HttpProblem, problems } from "../http/problem.js";
import { canonicalJson } from "../idempotency/index.js";
import { canDecide, mayView, summaryProblem } from "./approvals.policy.js";
import * as repo from "./approvals.repo.js";

/** decide()'s actions and the status each one records. */
export const DECISIONS = Object.freeze({ approve: "APPROVED", reject: "REJECTED", withdraw: "WITHDRAWN" });
/** How long a decision waits for the kind's lock or the request row, then 503 try_again. */
export const APPROVAL_LOCK_TIMEOUT = "3s";
/** Requests the inbox shows (oldest first); `total` counts them all. */
export const INBOX_LIMIT = 100;
/** Requests per page of "my requests". */
export const MINE_PAGE = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR = /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** SHA-256 (lower-case hex) of canonicalJson({ kind, subjectId, payload }): what an approver signs. */
export function payloadHashOf(kind, subjectId, payload) {
  return createHash("sha256").update(canonicalJson({ kind, subjectId, payload }), "utf8").digest("hex");
}

function checkActor(actor) {
  if (!actor || typeof actor.userId !== "string" || !UUID.test(actor.userId) || typeof actor.mayApprove !== "function") {
    throw new TypeError("approvals: actor is { userId, mayApprove(def), mayRead(def) }");
  }
}

async function payloadOf(def, tx, subjectId) {
  const payload = await def.payload(tx, subjectId);
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError(`${def.kind}: payload must return a plain object`);
  }
  return payload;
}

/**
 * Creates a PENDING request for `kind` about `subjectId`, inside the maker's
 * withTx transaction `tx`. Returns { id, payloadHash }. Throws (a 500: a bug
 * in the kind's code) for an unregistered kind, a bad subject id or summary,
 * or a subject the kind's payload cannot find. A second request for the same
 * subject is 23505 (approval_request_kind_subject_id_key).
 */
export async function requestApproval(registry, tx, { kind, subjectId, summary } = {}) {
  const def = registry.get(kind);
  if (!def) throw new Error("requestApproval: that approval kind is not registered");
  if (typeof subjectId !== "string" || !UUID.test(subjectId)) throw new TypeError("requestApproval needs the subject's id (a UUID)");
  const problem = summaryProblem(summary);
  if (problem) throw new TypeError(`requestApproval: ${problem}`);
  const subject = subjectId.toLowerCase(); // as PostgreSQL prints it, so decide() hashes the same text
  const payloadHash = payloadHashOf(def.kind, subject, await payloadOf(def, tx, subject));
  const { id } = await repo.insertRequest(tx, { kind: def.kind, subjectId: subject, summary, payloadHash });
  return { id, payloadHash };
}

/** ApprovalSummary (§4) for a row read with names. */
export function toSummary(row, def, actor, blockedBy = null, canDecideOverride = null) {
  return {
    id: row.id,
    kind: row.kind,
    title: def.title,
    summary: row.summary,
    status: row.status,
    requestedAt: row.createdAt,
    requestedBy: { id: row.createdById, displayName: row.requestedByName ?? null },
    decidedAt: row.decidedAt ?? null,
    decidedBy: row.decidedById ? { id: row.decidedById, displayName: row.decidedByName ?? null } : null,
    decisionNote: row.decisionNote ?? null,
    mine: row.createdById === actor.userId,
    canDecide: canDecide(actor, def, row) && canDecideOverride !== false,
    blockedBy,
  };
}

/** The request as kinds see it (no display names), frozen so a kind cannot change what the engine holds. */
function requestView(row) {
  return Object.freeze({
    id: row.id,
    kind: row.kind,
    subjectId: row.subjectId,
    summary: row.summary,
    payloadHash: row.payloadHash,
    status: row.status,
    createdAt: row.createdAt,
    createdById: row.createdById,
    decidedAt: row.decidedAt ?? null,
    decidedById: row.decidedById ?? null,
    decisionNote: row.decisionNote ?? null,
  });
}

function forbiddenToDecide(actor, def) {
  if (typeof actor.unitsOnly === "function" && actor.unitsOnly(def.approvePermission)) {
    return problems.forbidden(PROBLEM.FORBIDDEN, "You hold this permission only for some units; this needs it hospital-wide");
  }
  return problems.forbidden();
}

/**
 * Approves, rejects or withdraws request `id` as `actor` ({ userId,
 * mayApprove(def), unitsOnly?(code) }). `now` is the app clock's Date; today
 * is its hospital date. Returns { request: ApprovalSummary, result }, where
 * result is what the kind's apply returned (approve) or null.
 */
export async function decide({ prisma, registry, auth = null, actor, id, action, note = null, expectedPayloadHash, now, ip = null, requestId = null }) {
  const status = Object.hasOwn(DECISIONS, action) ? DECISIONS[action] : null;
  if (!status) throw new TypeError("decide: action is approve, reject or withdraw");
  checkActor(actor);
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new TypeError("decide: now is the app clock's Date");
  if (typeof id !== "string" || !UUID.test(id)) throw problems.notFound();
  const today = hospitalDate(now);

  // The kind and the requester never change, so both are read before the
  // transaction: its timeout is the kind's, and a refusal costs no lock.
  const head = await repo.findHead(prisma, id);
  const def = head ? registry.get(head.kind) : null;
  if (!def) throw problems.notFound();
  if (action === "withdraw") {
    if (head.createdById !== actor.userId) throw problems.forbidden();
  } else if (!actor.mayApprove(def)) {
    throw forbiddenToDecide(actor, def);
  } else {
    if (def.requiresTwoFactor && actor.mfaEnrolled !== true) {
      throw new HttpProblem(403, PROBLEM.MFA_ENROLMENT_REQUIRED, "Set up two-step login to continue");
    }
    if (def.requiresRecentAuth && !isRecentAuth(actor)) {
      throw new HttpProblem(403, PROBLEM.REAUTH_REQUIRED, "Confirm it is you to continue");
    }
  }

  const afterCommit = [];
  const out = await withTx(
    prisma,
    { userId: actor.userId, requestId },
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${APPROVAL_LOCK_TIMEOUT}, true)`;
      await lockByName(tx, def.lockName);
      const request = await repo.lockRequest(tx, id);
      if (!request) throw new Error("decide: the request cannot be read back"); // rows are never deleted: a bug
      if (request.status !== "PENDING") {
        throw new HttpProblem(409, PROBLEM.APPROVAL_ALREADY_DECIDED, "This request has already been decided", {
          status: request.status,
          decidedAt: request.decidedAt,
          decidedByYou: request.decidedById === actor.userId,
        });
      }
      if (action !== "withdraw" && request.createdById === actor.userId) {
        throw new HttpProblem(403, PROBLEM.APPROVAL_OWN_REQUEST, "Someone else must decide a request you made");
      }
      if (action !== "withdraw" && def.checkDecider) {
        await def.checkDecider(tx, requestView(request), actor, action);
      }
      if (action === "approve") {
        if (expectedPayloadHash !== request.payloadHash) {
          throw new HttpProblem(409, PROBLEM.APPROVAL_PAYLOAD_CHANGED, "This request is not the one on your screen; reload it");
        }
        const current = payloadHashOf(def.kind, request.subjectId, await payloadOf(def, tx, request.subjectId));
        if (current !== request.payloadHash) {
          // The kind's triggers freeze a submitted subject, so this is a broken guarantee: a 500, logged.
          throw new Error(`approvals: the subject of a ${def.kind} request changed after it was submitted`);
        }
      }
      const decided = await repo.decideRequest(tx, id, status, note);
      if (!decided) throw new Error("decide: the decision was not recorded");
      // A rejection or a withdrawal has no apply; a kind that keeps its own status follows it here, in the same transaction.
      if (action !== "approve" && def.onDecided) await def.onDecided(tx, requestView(decided), { action, actor });
      const result =
        action === "approve"
          ? await def.apply(tx, requestView(decided), {
              today,
              now,
              actor,
              ip,
              onCommit: (fn) => {
                if (typeof fn === "function") afterCommit.push(fn);
              },
            })
          : null;
      const row = await repo.findWithNames(tx, id);
      return { request: toSummary(row, def, actor), result: result ?? null };
    },
    { timeoutMs: def.txTimeoutMs },
  );
  for (const fn of afterCommit) await fn(auth);
  return out;
}

/** blockedBy per request id, from each kind's optional annotate (one call per kind). */
async function annotate(db, registry, rows, { today, now = new Date(), actor = null }) {
  const out = new Map();
  const byKind = new Map();
  for (const r of rows) if (r.status === "PENDING") (byKind.get(r.kind) ?? byKind.set(r.kind, []).get(r.kind)).push(r);
  for (const [kind, list] of byKind) {
    const def = registry.get(kind);
    if (!def?.annotate) continue;
    const marks = await def.annotate(db, list.map(requestView), { today, now, actor });
    if (!(marks instanceof Map)) throw new TypeError(`${kind}: annotate must return a Map of request id -> { blockedBy }`);
    for (const r of list) out.set(r.id, marks.get(r.id)?.blockedBy ?? null);
  }
  return out;
}

/** Request ids that `actor` cannot decide even though the generic policy says yes (e.g. target user). */
async function cannotDecideIds(db, registry, rows, actor) {
  const out = new Set();
  const byKind = new Map();
  for (const r of rows) if (r.status === "PENDING") (byKind.get(r.kind) ?? byKind.set(r.kind, []).get(r.kind)).push(r);
  for (const [kind, list] of byKind) {
    const def = registry.get(kind);
    if (!def?.canDecideFor) continue;
    const allowed = await def.canDecideFor(db, list.map(requestView), actor);
    for (const r of list) if (allowed.get(r.id) === false) out.add(r.id);
  }
  return out;
}

/**
 * The actor's inbox: PENDING requests of the kinds they may approve
 * (hospital-wide), made by someone else, oldest first, at most INBOX_LIMIT,
 * with `total`. Empty for someone who may approve nothing.
 */
export async function listInbox(db, registry, actor, { today, now = new Date() }) {
  checkActor(actor);
  const kinds = registry.list().filter((def) => actor.mayApprove(def) === true).map((def) => def.kind);
  if (kinds.length === 0) return { data: [], total: 0 };
  const rows = await repo.listPending(db, { kinds, userId: actor.userId, limit: INBOX_LIMIT });
  const [blocked, blockedDecider] = await Promise.all([
    annotate(db, registry, rows, { today, now, actor }),
    cannotDecideIds(db, registry, rows, actor),
  ]);
  return {
    data: rows.map((r) => toSummary(r, registry.get(r.kind), actor, blocked.get(r.id) ?? null, !blockedDecider.has(r.id))),
    total: rows[0]?.total ?? 0,
  };
}

/** A cursor for "my requests": the row's exact creation time and its id. */
export function encodeMineCursor(row) {
  return `${row.createdAtExact}_${row.id}`;
}

/** { createdAt, id } from a cursor, or null when it is not one this server made. */
export function decodeMineCursor(cursor) {
  const m = typeof cursor === "string" ? CURSOR.exec(cursor) : null;
  return m ? { createdAt: m[1], id: m[2] } : null;
}

/** The actor's own requests (registered kinds), PENDING or DECIDED, newest first, MINE_PAGE per page. */
export async function listMine(db, registry, actor, { status = "PENDING", cursor, today, now = new Date() }) {
  checkActor(actor);
  let after = null;
  if (cursor !== undefined && cursor !== null) {
    after = decodeMineCursor(cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const kinds = registry.list().map((def) => def.kind);
  if (kinds.length === 0) return { data: [], nextCursor: null };
  const rows = await repo.listOwn(db, { userId: actor.userId, kinds, decided: status === "DECIDED", after, limit: MINE_PAGE + 1 });
  const page = rows.slice(0, MINE_PAGE);
  const blocked = await annotate(db, registry, page, { today, now, actor });
  return {
    data: page.map((r) => toSummary(r, registry.get(r.kind), actor, blocked.get(r.id) ?? null)),
    nextCursor: rows.length > MINE_PAGE ? encodeMineCursor(page.at(-1)) : null,
  };
}

/**
 * One request as an ApprovalSummary (no payload hash, no detail), for the
 * requester or a hospital-wide holder of the kind's read or approve
 * permission (else 403); 404 for an unknown id or kind. A maker's 201 answers
 * with it.
 */
export async function getSummary(db, registry, actor, id, { today, now = new Date() }) {
  checkActor(actor);
  const row = await repo.findWithNames(db, id);
  const def = row ? registry.get(row.kind) : null;
  if (!def) throw problems.notFound();
  if (!mayView(actor, def, row)) throw problems.forbidden();
  const [blocked, blockedDecider] = await Promise.all([
    annotate(db, registry, [row], { today, now, actor }),
    cannotDecideIds(db, registry, [row], actor),
  ]);
  return toSummary(row, def, actor, blocked.get(row.id) ?? null, !blockedDecider.has(row.id));
}

/**
 * One request with its payload hash and the kind's detail, for the requester
 * or a hospital-wide holder of the kind's read or approve permission (else
 * 403). An unknown id, or a kind no longer registered, is 404.
 */
export async function getDetail(db, registry, actor, id, { today, now }) {
  checkActor(actor);
  const row = await repo.findWithNames(db, id);
  const def = row ? registry.get(row.kind) : null;
  if (!def) throw problems.notFound();
  if (!mayView(actor, def, row)) throw problems.forbidden();
  const [blocked, blockedDecider] = await Promise.all([
    annotate(db, registry, [row], { today, now, actor }),
    cannotDecideIds(db, registry, [row], actor),
  ]);
  const detail = await def.describe(db, requestView(row), { today, now, actor });
  return { ...toSummary(row, def, actor, blocked.get(row.id) ?? null, !blockedDecider.has(row.id)), payloadHash: row.payloadHash, detail };
}
