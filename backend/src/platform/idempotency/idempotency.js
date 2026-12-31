// Idempotency keys for creating POSTs. The client sends one random
// Idempotency-Key (a UUID) per attempt to create something and repeats it on
// every retry of that attempt: a lost response, a double click, or the
// resubmit after a duplicate review. The server creates the record at most once
// and answers every repeat with the same record.
//
//   router.post("/", validate({ body }), requireIdempotencyKey("patients.register"), async (req, res) => {
//     const out = await withTx(prisma, requestContext(req, res), async (tx) => {
//       await tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`;
//       return idempotent(tx, res.locals.idempotency, async () => {
//         await lockByName(tx, "patients.register"); // other locks after the key
//         ...create...
//         return { status: 201, resourceId: created.id };
//       });
//     });
//     // out.replayed: re-read the record, answer out.status with the same
//     // Location and the header Idempotent-Replayed: true
//   });
//
// How it holds:
// - The key is claimed inside the business transaction, so a row survives only
//   if the request committed. Any failure (a 422, a 409 duplicate review, a
//   503) rolls the claim back with everything else, and the same key then
//   works on a corrected resubmit. There is no IN_PROGRESS state, so nothing
//   stale is ever left behind.
// - Twins: a second request with the same key waits on the unique index until
//   the first ends. If the first commits, the second replays it; if it rolls
//   back, the second does the work. The wait is bounded by lock_timeout (3 s
//   unless the caller set one), then 503 try_again.
// - Lock order: the key is always the first lock a creating request takes;
//   named locks (lockByName) come after it, so two requests never wait on each
//   other in a cycle.
// - Keys belong to the user who sent them (the database stamps created_by_id),
//   so another user's identical key is a different key.
// - The row holds the scope, a SHA-256 of the parsed request and the outcome
//   (status and the created record's id), never the body.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem } from "../http/problem.js";
import { fingerprint, isIdempotencyScope } from "./fingerprint.js";

// What clients send: crypto.randomUUID() (version 4), any letter case.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// What the server keeps and compares: lower case, as PostgreSQL prints a uuid.
const UUID_LOWER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID_ANY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;

/** How long a request waits for a twin holding the same key, unless the transaction already set lock_timeout. */
export const IDEMPOTENCY_LOCK_TIMEOUT = "3s";

/**
 * Middleware for a creating POST, after validate(): requires an
 * Idempotency-Key header holding a UUID and leaves
 * res.locals.idempotency = { key, scope, requestHash } for idempotent().
 * The scope is checked when the router is built.
 */
export function requireIdempotencyKey(scope) {
  if (!isIdempotencyScope(scope)) {
    throw new TypeError("requireIdempotencyKey needs a scope such as 'patients.register'");
  }
  return (req, res, next) => {
    const raw = req.get("Idempotency-Key"); // two headers arrive joined by ", " and fail the pattern
    if (typeof raw !== "string" || !UUID_V4.test(raw)) {
      throw new HttpProblem(400, PROBLEM.IDEMPOTENCY_KEY_REQUIRED, "Send an Idempotency-Key header (a UUID) with this request");
    }
    res.locals.idempotency = Object.freeze({ key: raw.toLowerCase(), scope, requestHash: fingerprint(scope, req.body) });
    next();
  };
}

function checkIdem(idem) {
  if (
    !idem ||
    typeof idem.key !== "string" ||
    !UUID_LOWER.test(idem.key) ||
    !isIdempotencyScope(idem.scope) ||
    typeof idem.requestHash !== "string" ||
    !HASH.test(idem.requestHash)
  ) {
    throw new TypeError("idempotent needs res.locals.idempotency, set by requireIdempotencyKey(scope)");
  }
}

function checkOutcome(out) {
  if (
    !out ||
    typeof out !== "object" ||
    !Number.isInteger(out.status) ||
    out.status < 200 ||
    out.status > 299 ||
    typeof out.resourceId !== "string" ||
    !UUID_ANY.test(out.resourceId)
  ) {
    throw new TypeError("idempotent: fn must return { status: a 2xx number, resourceId: the created record's uuid }");
  }
}

/**
 * Runs fn() once per (user, key) inside the caller's withTx transaction `tx`.
 * fn must create the record with `tx` and return { status, resourceId } (it
 * may return more; the extra fields come back on the first run only).
 *
 * Returns { replayed: false, ...fn's result } on the first run and
 * { replayed: true, status, resourceId } on a repeat of the same request.
 * Throws 422 idempotency_key_reused when the key was used for a different
 * request ({ resourceId } when it was the same kind of request).
 */
export async function idempotent(tx, idem, fn) {
  checkIdem(idem);
  if (typeof fn !== "function") throw new TypeError("idempotent: fn must be a function");

  // Bound the wait on a twin's uncommitted claim. A lock_timeout the caller set
  // in this transaction (registration sets 3s) is left as it is.
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${IDEMPOTENCY_LOCK_TIMEOUT}, true) WHERE current_setting('lock_timeout') = '0'`;

  // created_by_id is stamped by the database (his_stamp), never by code.
  const claimed = await tx.$queryRaw`
    INSERT INTO idempotency_key (key, scope, request_hash)
    VALUES (${idem.key}::uuid, ${idem.scope}, ${idem.requestHash})
    ON CONFLICT (created_by_id, key) DO NOTHING
    RETURNING id::text AS id`;

  if (claimed.length === 0) {
    // The key was committed earlier (or by a twin we just waited for). In READ
    // COMMITTED this new statement sees that row.
    const [prior] = await tx.$queryRaw`
      SELECT scope, request_hash, response_status, resource_id::text AS resource_id
        FROM idempotency_key
       WHERE created_by_id = his_current_user_id() AND key = ${idem.key}::uuid`;
    if (!prior) throw new Error("idempotent: the key conflicted but no row is visible");
    if (prior.scope !== idem.scope || prior.request_hash !== idem.requestHash) {
      throw new HttpProblem(
        422,
        PROBLEM.IDEMPOTENCY_KEY_REUSED,
        "This request key was already used for a different request",
        prior.scope === idem.scope && prior.resource_id ? { resourceId: prior.resource_id } : {},
      );
    }
    if (!prior.resource_id || !Number.isInteger(prior.response_status)) {
      throw new Error("idempotent: a committed key has no outcome"); // the CHECKs forbid it: a bug, 500
    }
    return { replayed: true, status: prior.response_status, resourceId: prior.resource_id };
  }

  const out = await fn();
  checkOutcome(out);
  const resourceId = out.resourceId.toLowerCase();
  const recorded = await tx.$executeRaw`
    UPDATE idempotency_key
       SET response_status = ${out.status}::smallint, resource_id = ${resourceId}::uuid
     WHERE id = ${claimed[0].id}::uuid AND response_status IS NULL`;
  if (recorded !== 1) throw new Error("idempotent: the outcome was not recorded");
  return { ...out, status: out.status, resourceId, replayed: false };
}
