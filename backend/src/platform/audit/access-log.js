// Who opened which record, and who looked up whom. Two logs, two purposes:
//
// - recordAccess: "who opened this chart". One ACCESS row in audit_event per
//   user, table and row per 15 minutes, written by the database function
//   his_record_access (SECURITY DEFINER: the app cannot read or forge
//   audit_event). Call it in the same withTx as the read, so if logging fails
//   nothing is returned, and only after the record was found. For answers
//   that show one whole record: GET /patients/:id, every 200 from
//   PATCH /patients/:id (a change that alters nothing included), and an
//   idempotent replay of a registration.
// - recordLookup: "who searched, how, and which records came back". One
//   security_event row (kind record_lookup) per search, misses included
//   ({ results: 0 }). It holds the mode and the ids found, never what was
//   typed: the ids must be UUIDs, so a name or a phone number cannot slip in.

const TABLE = /^[a-z][a-z0-9_]{0,62}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The security_event kind recordLookup writes. */
export const RECORD_LOOKUP = "record_lookup";

/** How a lookup searched. */
export const LOOKUP_MODES = Object.freeze(["uhid", "mobile", "legacy_mrn", "name", "duplicate_check", "mlc_register", "appointment_no"]);

/**
 * The most ids one lookup row may list: it bounds the row (about 20 KB of JSON)
 * and stays above the most any lookup retrieves (search 21; the duplicate
 * check at most 200 by name + 50 by mobile + 1 by old number).
 */
export const MAX_LOOKUP_IDS = 500;

/**
 * Logs that the acting user opened row `rowId` of `table` (the table whose
 * changes are audited, such as "patient"). `tx` is the caller's withTx
 * transaction. Returns true when a row was written, false when this user
 * already opened it in the last 15 minutes.
 */
export async function recordAccess(tx, table, rowId) {
  if (typeof table !== "string" || !TABLE.test(table)) throw new TypeError("recordAccess needs a table name such as 'patient'");
  if (typeof rowId !== "string" || !UUID.test(rowId)) throw new TypeError("recordAccess needs the opened row's id (a UUID)");
  const [row] = await tx.$queryRaw`SELECT his_record_access(${table}, ${rowId.toLowerCase()}) AS written`;
  if (typeof row?.written !== "boolean") throw new Error("recordAccess: his_record_access gave no answer");
  return row.written;
}

/**
 * Logs one search: `subject` is what was searched for ("patient"), `mode` one
 * of LOOKUP_MODES, `ids` the ids of the records returned (empty for a miss).
 * `ctx` is requestContext(req, res). `db` is a transaction or the client:
 * security_event needs no user context.
 */
export async function recordLookup(db, ctx, { subject, mode, ids } = {}) {
  if (!ctx || typeof ctx.userId !== "string" || !UUID.test(ctx.userId)) throw new TypeError("recordLookup needs ctx.userId (a UUID)");
  const sessionId = ctx.sessionId ?? null;
  if (sessionId !== null && (typeof sessionId !== "string" || !UUID.test(sessionId))) {
    throw new TypeError("recordLookup: ctx.sessionId must be a UUID or null");
  }
  if (typeof subject !== "string" || !TABLE.test(subject)) throw new TypeError("recordLookup needs a subject such as 'patient'");
  if (!LOOKUP_MODES.includes(mode)) throw new TypeError(`recordLookup: mode must be one of ${LOOKUP_MODES.join(", ")}`);
  if (!Array.isArray(ids) || ids.length > MAX_LOOKUP_IDS || !ids.every((id) => typeof id === "string" && UUID.test(id))) {
    throw new TypeError(`recordLookup: ids must be an array of at most ${MAX_LOOKUP_IDS} record ids (UUIDs), never searched values`);
  }
  const found = ids.map((id) => id.toLowerCase());
  await db.securityEvent.create({
    data: {
      kind: RECORD_LOOKUP,
      userId: ctx.userId.toLowerCase(),
      sessionId: sessionId?.toLowerCase() ?? null,
      detail: { subject, mode, results: found.length, ids: found },
    },
    select: { id: true },
  });
}
