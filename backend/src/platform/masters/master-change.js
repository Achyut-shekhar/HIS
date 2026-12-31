// The subject of a masters approval request (slice 13, docs/decisions/0017-masters.md).
// Pharmacy's formulary, the lab's test setup and radiology's study setup each register one approval kind
// (pharmacy.formulary_change, lab.test_setup_change, radiology.study_setup_change). A request is about one
// master_change row: one op and its payload, exactly as the contract validated it ({ note, change }). The
// rows are insert only. This file holds what the three kinds share: writing and reading that row, the
// "waiting for approval" marks on the lists, the propose and check flows, and the paging of the lists.
// Nothing here is logged: payloads and notes never reach a log.
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "../db/tx.js";
import { lockByName } from "../db/locks.js";
import { HttpProblem, problems } from "../http/problem.js";
import { idempotent } from "../idempotency/index.js";

/** Rows per page of a masters list. */
export const MASTERS_PAGE = 50;
/** How long a proposal waits for the kind's lock (then 503 try_again). */
export const MASTERS_LOCK_TIMEOUT = "3s";

/** A list cursor is the number of rows already shown ("o50"): the lists are short and live. */
export function decodeOffset(cursor) {
  if (cursor === undefined || cursor === null) return 0;
  const m = /^o(\d{1,6})$/.exec(cursor);
  if (!m) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return Number(m[1]);
}

/** { rows, nextCursor } from MASTERS_PAGE + 1 fetched rows starting at `offset`. */
export function pageOf(rows, offset) {
  const more = rows.length > MASTERS_PAGE;
  return { rows: more ? rows.slice(0, MASTERS_PAGE) : rows, nextCursor: more ? `o${offset + MASTERS_PAGE}` : null };
}

/** 422 rule_violated { errors: [{ path, code, message }] } (a form field path, a stable code and the words). */
export function ruleViolated(errors) {
  return new HttpProblem(422, PROBLEM.RULE_VIOLATED, "This change breaks a rule", { errors });
}

/** The change as stored, for a request: { id, kind, op, targetId, payload: { note, change } } or null. */
export async function findMasterChange(db, id) {
  const [row] = await db.$queryRaw`SELECT id::text AS id, kind, op, target_id::text AS "targetId", payload FROM master_change WHERE id = ${id}::uuid`;
  return row ?? null;
}

/** Writes the subject row; its id. */
export async function insertMasterChange(tx, { kind, op, targetId = null, payload }) {
  const [row] = await tx.$queryRaw`
    INSERT INTO master_change (kind, op, target_id, payload)
    VALUES (${kind}, ${op}, ${targetId}::uuid, ${JSON.stringify(payload)}::jsonb) RETURNING id::text AS id`;
  return row;
}

/**
 * The waiting (PENDING) requests of `kind`, as Pending marks, oldest first: a Map from target id to
 * [{ requestId, op, proposedBy: { staffId, fullName }, proposedAt, note, summary }]. `targetIds` limits it to
 * those subjects; `ops` to those ops. A change with no target (a create of a new row, DOSE_RULES) is under "".
 */
export async function pendingByTarget(db, kind, { targetIds = null, ops = null } = {}) {
  if (targetIds !== null && targetIds.length === 0) return new Map();
  const rows = await db.$queryRaw`
    SELECT r.id::text AS "requestId", c.op, coalesce(c.target_id::text, '') AS target, r.created_at AS "proposedAt", r.summary,
           c.payload->>'note' AS note, his_user_staff_id(r.created_by_id)::text AS "staffId", his_user_staff_name(r.created_by_id) AS "fullName"
      FROM approval_request r JOIN master_change c ON c.id = r.subject_id
     WHERE r.kind = ${kind} AND r.status = 'PENDING' AND c.kind = ${kind}
       AND (${targetIds}::uuid[] IS NULL OR c.target_id = ANY(${targetIds}::uuid[]))
       AND (${ops}::text[] IS NULL OR c.op = ANY(${ops}::text[]))
     ORDER BY r.created_at, r.id`;
  const out = new Map();
  for (const r of rows) {
    const list = out.get(r.target) ?? [];
    list.push({
      requestId: r.requestId,
      op: r.op,
      proposedBy: { staffId: r.staffId, fullName: r.fullName ?? "Unknown" },
      proposedAt: r.proposedAt.toISOString(),
      note: r.note ?? null,
      summary: r.summary,
    });
    out.set(r.target, list);
  }
  return out;
}

/** The Pending marks of one target (or []). */
export const pendingOf = (map, id) => map.get(id) ?? [];

/**
 * POST .../changes: once per Idempotency-Key. `prepare(tx, body, { today })` runs inside the transaction, holding the
 * kind's lock, and returns { op, targetId, summary } or throws (422 rule_violated, 404, 409); it is where a change is
 * checked against the master as it is now. Answers { status: 201, requestId, replayed }.
 */
export async function proposeMasterChange({ prisma, ctx, idem, approvals, kind, lockName, body, today, prepare }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${MASTERS_LOCK_TIMEOUT}, true)`;
    const result = await idempotent(tx, idem, async () => {
      await lockByName(tx, lockName);
      const { op, targetId = null, summary } = await prepare(tx, body, { today });
      const change = await insertMasterChange(tx, { kind, op, targetId, payload: body });
      const { id } = await approvals.requestApproval(tx, { kind, subjectId: change.id, summary });
      return { status: 201, resourceId: id };
    });
    // A replay answers with what the request is now: it may have been decided since.
    const [row] = await tx.$queryRaw`SELECT status::text AS status FROM approval_request WHERE id = ${result.resourceId}::uuid`;
    return { ...result, requestStatus: row?.status ?? "PENDING" };
  });
  return { status: out.status, requestId: out.resourceId, requestStatus: out.requestStatus, replayed: out.replayed };
}

/** POST .../changes/check: the same checks, nothing saved. Answers { ok: true } or throws the problem. */
export async function checkMasterChange({ prisma, ctx, body, today, prepare }) {
  await withTx(prisma, ctx, (tx) => prepare(tx, body, { today }));
  return { ok: true };
}

/** 409 master_changed: a request written against a version (or a master) that is no longer what it was. */
export const masterChanged = (text = "This master changed since it was proposed; withdraw this request and propose again from the current version") =>
  new HttpProblem(409, PROBLEM.MASTER_CHANGED, text);

/** 409 with a stable code and a sentence. */
export const conflictOf = (code, text, extra = {}) => new HttpProblem(409, code, text, extra);

/** Whether a PENDING request of `kind` has this op about this target (a second create of the same thing is refused). */
export async function pendingExists(db, kind, { op, targetId }) {
  const [row] = await db.$queryRaw`
    SELECT 1 AS ok FROM approval_request r JOIN master_change c ON c.id = r.subject_id
     WHERE r.kind = ${kind} AND r.status = 'PENDING' AND c.op = ${op} AND c.target_id = ${targetId}::uuid LIMIT 1`;
  return row !== undefined;
}

/**
 * A summary the approvals engine accepts (1 to 200 characters, one line, no control characters and no run of 10 digits: it
 * could be a phone number) from words that include a user's text. Long text is cut with an ellipsis.
 */
export function safeSummary(text) {
  const clean = String(text)
    .replace(/(?![\u200C\u200D])[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, " ")
    .replace(/[0-9]{10,}/g, (run) => `${run.slice(0, 4)}...`)
    .replace(/\s+/g, " ")
    .trim();
  const cut = clean.length > 200 ? `${clean.slice(0, 197).trimEnd()}...` : clean;
  return cut === "" ? "Change" : cut;
}
