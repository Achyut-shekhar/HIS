// Every write runs inside withTx(ctx, fn). It sets app.user_id (and the request
// id) for this transaction only, so the database triggers stamp and audit the
// write. A write outside withTx fails in the database: there is no user to
// attribute it to.
//
// Rules for code inside fn:
// - keep it short: no password hashing, PDF rendering or HTTP calls
// - an error aborts the whole transaction (a unique violation included), so
//   never catch a database error and carry on; use ON CONFLICT DO NOTHING for
//   idempotent inserts, or withTxRetry to rerun the whole callback

export const SYSTEM_USER_ID = "4e6f11f8-7568-4f99-a722-9781243261c1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function withTx(prisma, ctx, fn, { timeoutMs = 5000, maxWaitMs = 2000, isolationLevel } = {}) {
  if (!ctx || !UUID.test(ctx.userId ?? "")) {
    throw new Error("withTx needs ctx.userId (a UUID): every write is attributed to a user");
  }
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${ctx.userId}, true), set_config('app.request_id', ${ctx.requestId ?? ""}, true)`;
      return fn(tx);
    },
    { timeout: timeoutMs, maxWait: maxWaitMs, isolationLevel },
  );
}

const RETRYABLE = new Set(["40001", "40P01", "23505"]); // serialization, deadlock, unique

/** Reruns the whole transaction on serialization, deadlock and unique-key races. */
export async function withTxRetry(prisma, ctx, fn, { attempts = 3, ...opts } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await withTx(prisma, ctx, fn, opts);
    } catch (err) {
      if (i >= attempts || !RETRYABLE.has(pgCode(err))) throw err;
      await new Promise((r) => setTimeout(r, 20 * 2 ** i + Math.floor(Math.random() * 20)));
    }
  }
}

// SQLSTATEs are five characters with at least one digit (so Node codes such as
// EPIPE are not one). Prisma's own codes (P1000-P6999) look the same and are
// not SQLSTATEs; PostgreSQL's P0001-P0004 (PL/pgSQL) are.
const SQLSTATE = /^(?=.*\d)[0-9A-Z]{5}$/;
const PRISMA_CODE = /^P[1-6]\d{3}$/;
const isSqlState = (c) => typeof c === "string" && SQLSTATE.test(c) && !PRISMA_CODE.test(c);

/** The PostgreSQL SQLSTATE behind a Prisma or pg error, if there is one. */
export function pgCode(err) {
  const seen = new Set();
  let e = err;
  while (e && typeof e === "object" && !seen.has(e)) {
    seen.add(e);
    const candidates = [
      e.meta?.driverAdapterError?.cause?.originalCode,
      e.cause?.originalCode,
      e.originalCode,
      e.meta?.code,
      e.code,
    ];
    for (const c of candidates) if (isSqlState(c)) return c;
    if (e.code === "P2002") return "23505";
    if (e.code === "P2034") return "40001";
    e = e.cause ?? e.meta?.driverAdapterError;
  }
  return undefined;
}
